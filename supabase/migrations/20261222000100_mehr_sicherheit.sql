-- Mehr Sicherheit für die Kinder:
--  1. Erlaubte Fahrer pro Kind   2. Ankunftsmeldung mit Warnung, wenn sie 15 Minuten ausbleibt
--  3. Kindersitz-Abgleich        4. Fahrzeug des Fahrers        5. Codewort pro Kind

alter table public.children
  add column codeword    text,                                       -- sehen nur die Eltern und der gebuchte Fahrer
  add column driver_rule text not null default 'all' check (driver_rule in ('all', 'list'));
create table public.child_drivers (
  child_id  bigint not null references public.children (id) on delete cascade,
  driver_id uuid not null references public.profiles (id) on delete cascade,
  primary key (child_id, driver_id)
);
create index on public.child_drivers (driver_id);
alter table public.child_drivers enable row level security;
revoke all on public.child_drivers from anon, authenticated;

alter table public.profiles
  add column car_model text,
  add column car_color text,
  add column car_plate text;

alter table public.bookings
  add column seat_ok          boolean,       -- Kindersitz: null = Fahrer hat noch nicht geantwortet
  add column arrival_alert_at timestamptz;   -- Warnung "keine Ankunftsmeldung" verschickt

alter table public.ride_series add column travel_min int check (travel_min between 1 and 240);  -- null = geschätzt
alter table public.rides       add column travel_min int check (travel_min between 1 and 240);

-- ---------- Geplante Ankunft ----------
-- Fahrzeit grob schätzen: Luftlinie x 1,35 bei 45 km/h plus 3 Minuten, auf 5 Minuten aufgerundet
create function public._travel_estimate(p_from text, p_to text) returns int
language sql stable security definer set search_path = '' as $$
  select least(240, ceil((sqrt(power((a.lat - b.lat) * 111.2, 2) + power((a.lon - b.lon) * 111.2 * cos(radians(a.lat)), 2))
    * 1.35 / 45 * 60 + 3) / 5) * 5)::int
  from public.stops a, public.stops b where a.id = p_from and b.id = p_to
$$;

create function public._set_travel_min() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.travel_min := coalesce(new.travel_min,
    (select travel_min from public.ride_series where id = new.series_id),
    (select travel_min from public.rides where id = new.return_of),
    public._travel_estimate(new.from_stop, new.to_stop));
  return new;
end $$;
create trigger rides_travel_min before insert on public.rides for each row execute function public._set_travel_min();
update public.rides set travel_min = public._travel_estimate(from_stop, to_stop);
alter table public.rides alter column travel_min set not null;

create function public._planned_arrival(r public.rides) returns timestamptz
language sql stable set search_path = '' as $$
  select r.depart_at + make_interval(mins => r.delay_min + r.travel_min)
$$;

-- Läuft jede Minute (pg_cron, siehe unten): Fehlt 15 Minuten nach der geplanten Ankunft "Angekommen", bekommen die Eltern
-- eine Warnung und der Fahrer eine Erinnerung. Pro Buchung nur einmal; nach 3 Stunden (z. B. Ausfall) nicht mehr.
create function public._check_arrivals() returns int
language plpgsql security definer set search_path = '' as $$
declare v_ids bigint[]; x record; r public.rides; w uuid;
begin
  with hit as (
    update public.bookings b set arrival_alert_at = now()
    from public.rides q
    where q.id = b.ride_id and q.status = 'open' and q.depart_at between now() - interval '10 hours' and now()
      and b.child_id is not null and b.arrived_at is null and b.arrival_alert_at is null
      and now() between public._planned_arrival(q) + interval '15 minutes' and public._planned_arrival(q) + interval '3 hours'
    returning b.id)
  select coalesce(array_agg(id), '{}') into v_ids from hit;

  for x in
    select b.*, public._first_name(c.name) first_name, public._first_name(d.name) driver
    from public.bookings b join public.children c on c.id = b.child_id
    join public.rides rr on rr.id = b.ride_id join public.profiles d on d.id = rr.driver_id
    where b.id = any (v_ids) order by b.id
  loop
    select * into r from public.rides where id = x.ride_id;
    for w in select public._booking_users(x.ride_id, x.booked_by, x.child_id) loop
      perform public._notify(w, 'no_arrival', 'Noch keine Ankunftsmeldung für ' || x.first_name,
        public._ride_label(r) || E'\n' || 'Geplante Ankunft war gegen ' || to_char(public._planned_arrival(r) at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr. '
        || case when x.picked_up_at is null then 'Auch das Einsteigen ist nicht abgehakt.'
                else x.first_name || ' ist um ' || to_char(x.picked_up_at at time zone 'Europe/Berlin', 'HH24:MI') || ' Uhr eingestiegen.' end
        || ' Vielleicht hat ' || x.driver || ' nur das Abhaken vergessen. Ruf am besten kurz an, die Nummer steht bei der Fahrt.');
    end loop;
  end loop;

  for x in
    select rr.driver_id, rr.id ride_id, string_agg(public._first_name(c.name), ' und ' order by b.id) who
    from public.bookings b join public.children c on c.id = b.child_id join public.rides rr on rr.id = b.ride_id
    where b.id = any (v_ids) group by rr.id, rr.driver_id
  loop
    select * into r from public.rides where id = x.ride_id;
    perform public._notify(x.driver_id, 'no_arrival', 'Ist ' || x.who || ' angekommen?',
      public._ride_label(r) || E'\n' || 'Bitte tippe bei der Fahrt auf „Angekommen“. Die Eltern warten auf die Meldung und wurden gerade benachrichtigt.');
  end loop;
  return cardinality(v_ids);
end $$;

-- ---------- Erlaubte Fahrer ----------
create function public._driver_allowed(p_driver uuid, p_child bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.children where id = p_child and driver_rule = 'all')
    or exists (select 1 from public.child_drivers where child_id = p_child and driver_id = p_driver)
    or public._is_parent(p_driver, p_child)
$$;
create function public._driver_allowed_all(p_driver uuid, p_children bigint[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(bool_and(public._driver_allowed(p_driver, x)), true) from unnest(p_children) x
$$;

-- Gilt für jeden Weg ins Auto: selbst gebucht, Rückfahrt oder über ein Gesuch mitgenommen
create function public._check_driver_allowed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.child_id is not null and not exists (select 1 from public.rides r where r.id = new.ride_id and public._driver_allowed(r.driver_id, new.child_id)) then
    raise exception '% darf nur bei ausgewählten Fahrern mitfahren, und dieser gehört nicht dazu. Die Eltern können das im Profil ändern.',
      (select public._first_name(name) from public.children where id = new.child_id);
  end if;
  return new;
end $$;
create trigger bookings_driver_allowed before insert on public.bookings
  for each row execute function public._check_driver_allowed();

-- Fahrer der noch bevorstehenden Fahrten eines Kindes
create function public._upcoming_drivers(p_child bigint) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select distinct r.driver_id from public.bookings b join public.rides r on r.id = b.ride_id
  where b.child_id = p_child and b.picked_up_at is null and b.arrived_at is null and r.status = 'open' and public._expected_at(r) > now()
$$;

-- Freigegebene Elterntaxis zur Auswahl (Namen sehen freigegebene Eltern auch bei jeder Fahrt)
create function public.list_drivers() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by name)
    from public.profiles where is_driver and status = 'active' and id <> u.id), '[]'::jsonb);
end $$;

-- Codewort und erlaubte Fahrer eines Kindes speichern. Schon gebuchte Fahrten bei nicht mehr erlaubten Fahrern
-- bleiben bestehen und werden zurückgemeldet, damit die Eltern selbst entscheiden.
create function public.update_child_pickup(p_child_id bigint, p_codeword text default null, p_driver_rule text default 'all',
  p_driver_ids uuid[] default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  c public.children;
  v_word text := public._clean(p_codeword, 40);
  v_new uuid[] := array(select id from public.profiles where id = any (coalesce(p_driver_ids, '{}')) and is_driver and status = 'active' order by id);
  v_old uuid[]; v_first text; v_rule_changed boolean; v_word_changed boolean; w uuid;
begin
  select * into c from public.children where id = p_child_id and status in ('pending', 'active') for update;
  if c.id is null or not public._is_parent(u.id, c.id) then raise exception 'Kind nicht gefunden.'; end if;
  if p_driver_rule is null or p_driver_rule not in ('all', 'list') then raise exception 'Bitte auswählen, wer fahren darf.'; end if;
  if p_driver_rule = 'all' then v_new := '{}'; end if;
  if p_driver_rule = 'list' and cardinality(v_new) = 0 then raise exception 'Bitte mindestens einen Fahrer auswählen.'; end if;
  v_old := array(select driver_id from public.child_drivers where child_id = c.id order by driver_id);
  v_rule_changed := c.driver_rule <> p_driver_rule or v_old <> v_new;
  v_word_changed := c.codeword is distinct from v_word;
  v_first := public._first_name(c.name);

  update public.children set codeword = v_word, driver_rule = p_driver_rule where id = c.id;
  delete from public.child_drivers where child_id = c.id;
  insert into public.child_drivers (child_id, driver_id) select c.id, x from unnest(v_new) x;

  -- Das Wort selbst steht nie in einer Nachricht (Sperrbildschirm, E-Mail)
  if v_rule_changed or v_word_changed then
    for w in select public._booking_users(null, null, c.id) loop
      if w <> u.id then
        perform public._notify(w, 'pickup', 'Abholung für ' || v_first || ' geändert', u.name || ' hat '
          || case when v_rule_changed and v_word_changed then 'die erlaubten Fahrer und das Codewort'
                  when v_rule_changed then 'die erlaubten Fahrer' else 'das Codewort' end || ' geändert. Den aktuellen Stand siehst du im Profil.', './#/profil');
      end if;
    end loop;
  end if;
  if v_word_changed then
    for w in select * from public._upcoming_drivers(c.id) loop
      if not public._is_parent(w, c.id) then
        perform public._notify(w, 'pickup', 'Codewort für ' || v_first || ' geändert', 'Das aktuelle Codewort steht bei deiner Fahrt.');
      end if;
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'conflicts', coalesce((
    select jsonb_agg(jsonb_build_object('depart_at', r.depart_at, 'driver_name', d.name) order by r.depart_at)
    from public.bookings b join public.rides r on r.id = b.ride_id join public.profiles d on d.id = r.driver_id
    where b.child_id = c.id and r.status = 'open' and r.depart_at > now() and not public._driver_allowed(r.driver_id, c.id)), '[]'::jsonb));
end $$;

-- ---------- Kindersitz ----------
create function public.confirm_seat(p_booking_id bigint, p_ok boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); b public.bookings; r public.rides; c public.children; w uuid; v_name text;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  select * into r from public.rides where id = b.ride_id;
  if b.id is null or r.driver_id <> u.id then raise exception 'Buchung nicht gefunden.'; end if;
  if r.status <> 'open' then raise exception 'Die Fahrt ist abgesagt.'; end if;
  select * into c from public.children where id = b.child_id;
  if c.id is null or not c.needs_seat then raise exception 'Hier ist kein Kindersitz nötig.'; end if;
  if p_ok is null then raise exception 'Unbekannte Aktion.'; end if;
  if b.seat_ok is not distinct from p_ok then return jsonb_build_object('ok', true); end if;
  update public.bookings set seat_ok = p_ok where id = b.id;
  v_name := public._first_name(c.name);
  -- "Ist da" steht nur bei der Buchung; eine Nachricht gibt es, wenn etwas zu tun ist oder sich erledigt hat
  if not p_ok or b.seat_ok is false then
    for w in select public._booking_users(r.id, b.booked_by, b.child_id) loop
      perform public._notify(w, 'seat', case when p_ok then 'Kindersitz für ' || v_name || ' ist jetzt da' else 'Kein Kindersitz für ' || v_name end,
        public._ride_label(r) || E'\n' || public._first_name(u.name)
        || case when p_ok then ' hat jetzt doch einen passenden Sitz.' else ' hat keinen passenden Sitz. Bitte gib einen mit oder such eine andere Fahrt.' end);
    end loop;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Fahrzeug ----------
create function public.update_vehicle(p_model text default null, p_color text default null, p_plate text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me();
  v_model text := public._clean(p_model, 60);
  v_plate text := upper(public._clean(p_plate, 15));
begin
  if v_plate is not null and v_plate !~ '^[A-ZÄÖÜ0-9][A-ZÄÖÜ0-9 -]{2,13}$' then
    raise exception 'Bitte ein gültiges Kennzeichen angeben, zum Beispiel TÖL-AB 123.';
  end if;
  if (v_model is null) <> (v_plate is null) or (v_model is null and public._clean(p_color, 30) is not null) then
    raise exception 'Bitte Automarke und Kennzeichen angeben.';
  end if;
  update public.profiles set car_model = v_model, car_color = public._clean(p_color, 30), car_plate = v_plate where id = u.id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Bestehende Funktionen erweitern ----------

create or replace function public._child_json(c public.children) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'name', c.name, 'school_class', c.school_class, 'home_stop', c.home_stop,
    'status', c.status, 'needs_seat', c.needs_seat, 'notes', c.notes,
    'emergency_name', c.emergency_name, 'emergency_phone', c.emergency_phone,
    'codeword', c.codeword, 'driver_rule', c.driver_rule,
    'driver_ids', coalesce((select jsonb_agg(d.driver_id) from public.child_drivers d where d.child_id = c.id), '[]'::jsonb))
$$;

create or replace function public.me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles;
begin
  select * into u from public.profiles where id = auth.uid();
  if u.id is null then return jsonb_build_object('user', null); end if;
  -- Passwort stimmt, aber der Code aus der Authenticator-App fehlt noch: keine Daten herausgeben
  if not public._second_step_ok(u.id) then return jsonb_build_object('user', null, 'code_needed', true); end if;
  return jsonb_build_object('user', public._public_user(u),
    'children', coalesce((select jsonb_agg(public._child_json(c) || jsonb_build_object('own', c.parent_id = u.id,
        -- die jeweils anderen Eltern
        'parents', coalesce((select jsonb_agg(jsonb_build_object('link_id', x.link_id, 'name', p.name, 'status', x.status, 'me', p.id = u.id) order by x.link_id nulls first)
          from (select null::bigint link_id, c.parent_id user_id, 'active' status
                union all select l.id, l.user_id, l.status from public.child_parents l
                  where l.child_id = c.id and (l.status = 'active' or (l.status = 'pending' and c.parent_id = u.id))) x
          join public.profiles p on p.id = x.user_id), '[]'::jsonb)) order by c.name)
      from public.children c where public._is_parent(u.id, c.id)), '[]'::jsonb),
    -- angenommene Einladungen, die noch auf die Admins warten: nur Vorname
    'waiting_children', coalesce((select jsonb_agg(public._first_name(c.name) order by c.name) from public.child_parents l
      join public.children c on c.id = l.child_id where l.user_id = u.id and l.status = 'pending'), '[]'::jsonb),
    'vehicle', jsonb_build_object('model', u.car_model, 'color', u.car_color, 'plate', u.car_plate),
    'two_factor', public._has_2fa(u.id),
    'privacy', jsonb_build_object('accepted_at', u.privacy_accepted_at, 'version', u.privacy_version),
    'notify', jsonb_build_object('email', u.notify_email, 'new_rides', u.notify_new_rides, 'watch_stops', u.watch_stops,
      'unread', (select count(*) from public.notifications n where n.user_id = u.id and n.read_at is null),
      'push_devices', (select count(*) from public.push_subscriptions s where s.user_id = u.id)));
end $$;

-- Admins prüfen Kinder, brauchen dafür aber weder Codewort noch erlaubte Fahrer
create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me public.profiles := public._me_admin();
begin
  return jsonb_build_object('me', me.id, 'required', 2,
    'users', coalesce((
      select jsonb_agg(x || jsonb_build_object('can_decide', x ->> 'status' = 'pending' and (x ->> 'id')::uuid <> me.id
               and not exists (select 1 from jsonb_array_elements(x -> 'approvals') a where (a ->> 'admin_id')::uuid = me.id))
             order by x ->> 'status' <> 'pending', x ->> 'name')
      from (select public._public_user(u) || jsonb_build_object('created_by_name', c.name,
                     'self_registered', u.created_by is null or u.created_by = u.id,
                     'approvals', public._approvals_for('user', u.id::text)) x
            from public.profiles u left join public.profiles c on c.id = u.created_by) s), '[]'::jsonb),
    'children', coalesce((
      select jsonb_agg(x || jsonb_build_object('can_decide', x ->> 'status' = 'pending' and (x ->> 'parent_id')::uuid <> me.id
               and not exists (select 1 from jsonb_array_elements(x -> 'approvals') a where (a ->> 'admin_id')::uuid = me.id))
             order by x ->> 'status' <> 'pending', x ->> 'name')
      from (select to_jsonb(ch) - 'codeword' - 'driver_rule' || jsonb_build_object('parent_name', p.name, 'approvals', public._approvals_for('child', ch.id::text)) x
            from public.children ch join public.profiles p on p.id = ch.parent_id) s), '[]'::jsonb),
    'links', coalesce((
      select jsonb_agg(x || jsonb_build_object('can_decide', x ->> 'status' = 'pending' and me.id not in ((x ->> 'user_id')::uuid, (x ->> 'parent_id')::uuid)
               and not exists (select 1 from jsonb_array_elements(x -> 'approvals') a where (a ->> 'admin_id')::uuid = me.id))
             order by (x ->> 'id')::bigint)
      from (select jsonb_build_object('id', l.id, 'child_id', l.child_id, 'user_id', l.user_id, 'status', l.status, 'created_at', l.created_at,
                     'child_name', c.name, 'parent_id', c.parent_id, 'parent_name', p.name, 'user_name', n.name, 'user_email', n.email,
                     'user_phone', n.phone, 'user_status', n.status, 'approvals', public._approvals_for('link', l.id::text)) x
            from public.child_parents l join public.children c on c.id = l.child_id
            join public.profiles p on p.id = c.parent_id join public.profiles n on n.id = l.user_id
            where l.status <> 'rejected') s), '[]'::jsonb));
end $$;

-- Übersicht: welche eigenen Kinder bei diesem Fahrer nicht mitfahren dürfen
create or replace function public.list_rides() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  perform public._materialize_series();
  return coalesce((
    select jsonb_agg(j || jsonb_build_object('i_booked',
             exists (select 1 from public.bookings b where b.ride_id = (j ->> 'id')::bigint and (b.booked_by = u.id or public._is_parent(u.id, b.child_id))),
             'blocked_children', coalesce((select jsonb_agg(c.id) from public.children c
               where public._is_parent(u.id, c.id) and not public._driver_allowed((j ->> 'driver_id')::uuid, c.id)), '[]'::jsonb))
           order by j ->> 'depart_at')
    from (
      select public._ride_json(r, u.id) j
      from public.rides r join public.profiles d on d.id = r.driver_id
      where r.status = 'open' and r.depart_at > now() and r.started_at is null and d.status = 'active'
    ) x
    where (j ->> 'free')::int > 0), '[]'::jsonb);
end $$;

-- Gesuche: nur Elterntaxis, bei denen alle gesuchten Kinder mitfahren dürfen, sehen sie und bekommen Bescheid
create or replace function public.list_requests() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  return jsonb_build_object(
    'others', case when not u.is_driver then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'from_stop', q.from_stop, 'to_stop', q.to_stop, 'depart_at', q.depart_at,
               'seats', public._request_seats(q), 'children', cardinality(q.child_ids),
               'child_seats', (select count(*) from public.children c where c.id = any (q.child_ids) and c.needs_seat), 'self', q.self, 'note', q.note,
               'requester_name', p.name,
               -- eigene passende Fahrten (gleiche Strecke, ±1 Stunde, genug Platz): Kinder dort mitnehmen
               'my_rides', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'depart_at', r.depart_at,
                   'free', r.seats - (select count(*) from public.bookings b where b.ride_id = r.id)) order by r.depart_at)
                 from public.rides r where r.driver_id = u.id and r.status = 'open' and r.depart_at > now()
                   and r.from_stop = q.from_stop and r.to_stop = q.to_stop
                   and r.depart_at between q.depart_at - interval '1 hour' and q.depart_at + interval '1 hour'
                   and r.seats - (select count(*) from public.bookings b where b.ride_id = r.id) >= public._request_seats(q)), '[]'::jsonb))
             order by q.depart_at)
      from public.ride_requests q join public.profiles p on p.id = q.user_id
      where q.status = 'open' and q.depart_at > now() and q.user_id <> u.id and p.status = 'active'
        and public._driver_allowed_all(u.id, q.child_ids)), '[]'::jsonb) end,
    'mine', coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'from_stop', q.from_stop, 'to_stop', q.to_stop, 'depart_at', q.depart_at,
               'seats', public._request_seats(q), 'self', q.self, 'note', q.note, 'status', q.status,
               'child_names', (select coalesce(jsonb_agg(c.name order by c.name), '[]'::jsonb) from public.children c where c.id = any (q.child_ids)),
               'ride_id', q.ride_id, 'ride_status', r.status, 'ride_depart_at', r.depart_at, 'driver_name', d.name)
             order by q.depart_at)
      from public.ride_requests q left join public.rides r on r.id = q.ride_id left join public.profiles d on d.id = r.driver_id
      where q.user_id = u.id and q.status <> 'withdrawn' and q.depart_at > now() - interval '12 hours'), '[]'::jsonb));
end $$;

create or replace function public.create_request(p_from_stop text, p_to_stop text, p_depart_at timestamptz,
  p_child_ids bigint[] default '{}', p_self boolean default false, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  v_from text := public._clean(p_from_stop, 50);
  v_to text := public._clean(p_to_stop, 50);
  v_ids bigint[] := array(select distinct x from unnest(coalesce(p_child_ids, '{}')) x where x is not null order by x);
  c public.children; cid bigint; q public.ride_requests; w uuid; v_n int;
begin
  perform public._validate_stop(v_from, 'Start');
  perform public._validate_stop(v_to, 'Ziel');
  if v_from is null or v_to is null or v_from = v_to then
    raise exception 'Bitte unterschiedliche Start- und Zielhaltestellen wählen.';
  end if;
  if p_depart_at is null then raise exception 'Bitte eine gültige Uhrzeit angeben.'; end if;
  if p_depart_at < now() + interval '5 minutes' then raise exception 'Die gewünschte Zeit liegt in der Vergangenheit.'; end if;
  if p_depart_at > now() + interval '14 days' then raise exception 'Gesuche gehen höchstens 14 Tage im Voraus.'; end if;
  if cardinality(v_ids) = 0 and not coalesce(p_self, false) then
    raise exception 'Bitte mindestens ein Kind (oder dich selbst) auswählen.';
  end if;
  if cardinality(v_ids) > 8 then raise exception 'Höchstens 8 Plätze pro Gesuch.'; end if;
  foreach cid in array v_ids loop
    select * into c from public.children where id = cid;
    if c.id is null or not public._is_parent(u.id, c.id) then raise exception 'Du kannst nur für deine eigenen Kinder suchen.'; end if;
    if c.status <> 'active' then raise exception '% ist noch nicht von zwei Admins freigegeben.', c.name; end if;
  end loop;
  if (select count(*) from public.ride_requests where user_id = u.id and status = 'open' and depart_at > now()) >= 10 then
    raise exception 'Du hast schon 10 offene Gesuche. Bitte zieh zuerst eines zurück.';
  end if;
  insert into public.ride_requests (user_id, from_stop, to_stop, depart_at, child_ids, self, note)
  values (u.id, v_from, v_to, date_trunc('minute', p_depart_at), v_ids, coalesce(p_self, false), public._clean(p_note, 300))
  returning * into q;
  -- Elterntaxis an diesen Haltestellen benachrichtigen
  v_n := public._request_seats(q);
  for w in select x from public._watchers(u.id, v_from, v_to) x
           where exists (select 1 from public.profiles p where p.id = x and p.is_driver)
             and public._driver_allowed_all(x, v_ids) loop
    perform public._notify(w, 'new_request', 'Gesucht: ' || v_n || case when v_n = 1 then ' Platz' else ' Plätze' end,
      public._request_label(q) || E'\n' || u.name || ' sucht eine Mitfahrgelegenheit.', './#/');
  end loop;
  return jsonb_build_object('ok', true, 'id', q.id);
end $$;

create or replace function public._on_bookings_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record;
begin
  for x in
    select r, p.name parent_name,
           string_agg(coalesce(c.name, p.name), ', ' order by nb.id) who, count(*) n,
           string_agg(public._first_name(c.name), ' und ' order by nb.id) filter (where c.needs_seat) seat_kids, count(*) filter (where c.needs_seat) seat_n,
           r.seats - (select count(*) from public.bookings b where b.ride_id = r.id) free
    from new_rows nb join public.rides r on r.id = nb.ride_id
    join public.profiles p on p.id = nb.booked_by left join public.children c on c.id = nb.child_id
    where r.driver_id is distinct from auth.uid()
    group by r.*, r.id, r.seats, p.id, p.name
  loop
    perform public._notify((x.r).driver_id, 'booking', 'Neue Buchung: ' || x.who,
      public._ride_label(x.r) || E'\n' || case when x.free > 0 then 'Noch ' || x.free || ' frei.' else 'Dein Auto ist jetzt voll.' end
      || ' Gebucht von ' || x.parent_name || '.'
      || coalesce(E'\n' || x.seat_kids || case when x.seat_n = 1 then ' braucht' else ' brauchen' end
           || ' einen Kindersitz. Bitte bestätige in der App, dass er da ist.', ''));
  end loop;
  return null;
end $$;

-- Wird erst nach der Buchung ein Kindersitz nötig, erfährt es der Fahrer
create or replace function public.update_child_info(p_child_id bigint, p_needs_seat boolean default false, p_notes text default null,
  p_emergency_name text default null, p_emergency_phone text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me();
  c public.children; d uuid;
  v_phone text := public._clean(p_emergency_phone, 30);
begin
  if v_phone is not null and v_phone !~ '^\+?[0-9 ()/-]{6,25}$' then
    raise exception 'Bitte eine gültige Telefonnummer für den Notfallkontakt angeben.';
  end if;
  select * into c from public.children where id = p_child_id;
  update public.children set needs_seat = coalesce(p_needs_seat, false), notes = public._clean(p_notes, 300),
    emergency_name = public._clean(p_emergency_name, 100), emergency_phone = v_phone
  where id = p_child_id and public._is_parent(u.id, id) and status in ('pending', 'active');
  if not found then raise exception 'Kind nicht gefunden.'; end if;
  if p_needs_seat and not c.needs_seat then
    for d in select * from public._upcoming_drivers(c.id) loop
      perform public._notify(d, 'seat', public._first_name(c.name) || ' braucht einen Kindersitz',
        'Das wurde gerade ergänzt. Bitte bestätige bei deiner Fahrt, dass ein Sitz da ist.');
    end loop;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Einsteigen erst, wenn der nötige Kindersitz bestätigt ist
create or replace function public.ride_checkin(p_booking_id bigint, p_step text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); b public.bookings; r public.rides;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if b.id is null then raise exception 'Buchung nicht gefunden.'; end if;
  select * into r from public.rides where id = b.ride_id;
  if r.driver_id <> u.id then raise exception 'Nur der Fahrer kann das bestätigen.'; end if;
  if r.status <> 'open' then raise exception 'Die Fahrt ist abgesagt.'; end if;
  if now() < r.depart_at - interval '2 hours' or now() > r.depart_at + interval '12 hours' then
    raise exception 'Das geht erst kurz vor der Abfahrt.';
  end if;
  if p_step = 'picked_up' then
    if b.picked_up_at is null and b.seat_ok is not true and exists (select 1 from public.children where id = b.child_id and needs_seat) then
      raise exception 'Bitte bestätige zuerst, dass der Kindersitz da ist.';
    end if;
    update public.bookings set picked_up_at = coalesce(picked_up_at, now()) where id = b.id;
  elsif p_step = 'arrived' then
    update public.bookings set picked_up_at = coalesce(picked_up_at, now()), arrived_at = coalesce(arrived_at, now()) where id = b.id;
  elsif p_step = 'undo' then
    update public.bookings set arrived_at = null, picked_up_at = case when b.arrived_at is null then null else picked_up_at end
    where id = b.id;
  else
    raise exception 'Unbekannte Aktion.';
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.my_rides() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); v_since timestamptz := now() - interval '12 hours';
begin
  perform public._materialize_series();
  return jsonb_build_object(
    'thanks_total', (select count(*) from public.ride_thanks where driver_id = u.id),
    'driving', coalesce((
      select jsonb_agg(public._ride_json(r, u.id) || jsonb_build_object(
          'checkin_open', r.status = 'open' and now() between r.depart_at - interval '2 hours' and r.depart_at + interval '12 hours',
          'return_ride', (select jsonb_build_object('id', rr.id, 'depart_at', rr.depart_at)
                          from public.rides rr where rr.return_of = r.id and rr.status = 'open' order by rr.id desc limit 1),
          'thanks', coalesce((
            select jsonb_agg(jsonb_build_object('name', public._first_name(p.name), 'message', t.message) order by t.id)
            from public.ride_thanks t join public.profiles p on p.id = t.from_user where t.ride_id = r.id), '[]'::jsonb),
          'passengers', coalesce((
          select jsonb_agg(jsonb_build_object('id', b.id, 'child_id', b.child_id, 'child_name', c.name,
                   'parent_name', p.name, 'parent_phone', p.phone, 'needs_seat', coalesce(c.needs_seat, false), 'seat_ok', b.seat_ok,
                   'codeword', case when r.status = 'open' and b.arrived_at is null then c.codeword end,
                   'notes', c.notes, 'emergency_name', c.emergency_name, 'emergency_phone', c.emergency_phone,
                   'picked_up_at', b.picked_up_at, 'arrived_at', b.arrived_at) order by b.id)
          from public.bookings b join public.profiles p on p.id = b.booked_by
          left join public.children c on c.id = b.child_id
          where b.ride_id = r.id), '[]'::jsonb)) order by r.depart_at)
      from public.rides r where r.driver_id = u.id and r.depart_at > v_since
        and (r.series_id is null or r.depart_at < now() + interval '24 hours'
             or exists (select 1 from public.bookings b where b.ride_id = r.id))), '[]'::jsonb),
    'booked', coalesce((
      select jsonb_agg(jsonb_build_object('booking_id', b.id, 'child_id', b.child_id, 'child_name', c.name,
               'ride_id', r.id, 'from_stop', r.from_stop, 'to_stop', r.to_stop, 'depart_at', r.depart_at,
               'status', r.status, 'cancel_reason', r.cancel_reason, 'series_id', r.series_id, 'note', r.note, 'return_of', r.return_of,
               'started_at', r.started_at, 'delay_min', r.delay_min,
               'absent_open', b.child_id is not null and b.picked_up_at is null and b.arrived_at is null and public._is_upcoming_today(r),
               'driver_name', d.name, 'driver_phone', d.phone,
               'vehicle', case when r.status = 'open' then jsonb_build_object('model', d.car_model, 'color', d.car_color, 'plate', d.car_plate) end,
               'needs_seat', coalesce(c.needs_seat, false), 'seat_ok', b.seat_ok, 'codeword', c.codeword,
               'travel_min', r.travel_min, 'arrival_missing', b.arrival_alert_at is not null and b.arrived_at is null and r.status = 'open',
               'booked_by_name', case when b.booked_by <> u.id then (select name from public.profiles where id = b.booked_by) end,
               'picked_up_at', b.picked_up_at, 'arrived_at', b.arrived_at,
               'can_thank', r.status = 'open' and now() >= r.depart_at - interval '15 minutes',
               'thanked', exists (select 1 from public.ride_thanks t where t.ride_id = r.id and t.from_user = u.id),
               -- Rückfahrt desselben Fahrers: noch freie Plätze und ob dieses Kind schon drin ist
               'return_ride', (select jsonb_build_object('id', rr.id, 'depart_at', rr.depart_at,
                                 'free', rr.seats - (select count(*) from public.bookings x where x.ride_id = rr.id),
                                 'booked', exists (select 1 from public.bookings x where x.ride_id = rr.id and x.child_id is not distinct from b.child_id
                                                     and (x.child_id is not null or x.booked_by = u.id)))
                               from public.rides rr where rr.return_of = r.id and rr.status = 'open' and rr.depart_at > now()
                               order by rr.id desc limit 1)) order by r.depart_at, b.id)
      from public.bookings b join public.rides r on r.id = b.ride_id join public.profiles d on d.id = r.driver_id
      left join public.children c on c.id = b.child_id
      where (b.booked_by = u.id or (r.driver_id <> u.id and public._is_parent(u.id, b.child_id))) and r.depart_at > v_since), '[]'::jsonb));
end $$;

-- Fahrzeit beim Anbieten (neuer Parameter, deshalb neu angelegt)
drop function public.create_ride(text, text, timestamptz, int, text);
create function public.create_ride(p_from_stop text, p_to_stop text, p_depart_at timestamptz, p_seats int, p_note text default null, p_travel_min int default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  v_from text := public._clean(p_from_stop, 50);
  v_to text := public._clean(p_to_stop, 50);
  v_id bigint;
  max_days constant int := 14; -- "kurzfristig"
begin
  if not u.is_driver then raise exception 'Nur freigegebene Elterntaxis können Fahrten anbieten.'; end if;
  perform public._validate_stop(v_from, 'Start');
  perform public._validate_stop(v_to, 'Ziel');
  if v_from is null or v_to is null or v_from = v_to then
    raise exception 'Bitte unterschiedliche Start- und Zielhaltestellen wählen.';
  end if;
  if p_depart_at is null then raise exception 'Bitte eine gültige Abfahrtszeit angeben.'; end if;
  if p_depart_at < now() - interval '1 minute' then raise exception 'Die Abfahrtszeit liegt in der Vergangenheit.'; end if;
  if p_depart_at > now() + make_interval(days => max_days) then
    raise exception 'Fahrten können höchstens % Tage im Voraus eingestellt werden.', max_days;
  end if;
  if p_seats is null or p_seats < 1 or p_seats > 8 then raise exception 'Bitte 1 bis 8 freie Plätze angeben.'; end if;
  if p_travel_min not between 1 and 240 then raise exception 'Bitte eine Fahrzeit von 1 bis 240 Minuten angeben.'; end if;
  insert into public.rides (driver_id, from_stop, to_stop, depart_at, seats, note, travel_min)
  values (u.id, v_from, v_to, p_depart_at, p_seats, public._clean(p_note, 300), p_travel_min) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

drop function public.create_series(text, text, time, int[], int, text, boolean, date, date);
create function public.create_series(p_from_stop text, p_to_stop text, p_depart_time time, p_weekdays int[], p_seats int,
  p_note text default null, p_skip_holidays boolean default true, p_starts_on date default null, p_ends_on date default null, p_travel_min int default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  v_from text := public._clean(p_from_stop, 50);
  v_to text := public._clean(p_to_stop, 50);
  v_days int[] := array(select distinct x from unnest(coalesce(p_weekdays, '{}')) x where x between 1 and 7 order by x);
  v_start date := coalesce(p_starts_on, (now() at time zone 'Europe/Berlin')::date);
  v_id bigint; n int;
begin
  if not u.is_driver then raise exception 'Nur freigegebene Elterntaxis können Fahrten anbieten.'; end if;
  perform public._validate_stop(v_from, 'Start');
  perform public._validate_stop(v_to, 'Ziel');
  if v_from is null or v_to is null or v_from = v_to then
    raise exception 'Bitte unterschiedliche Start- und Zielhaltestellen wählen.';
  end if;
  if p_depart_time is null then raise exception 'Bitte eine Abfahrtszeit angeben.'; end if;
  if cardinality(v_days) = 0 then raise exception 'Bitte mindestens einen Wochentag wählen.'; end if;
  if p_seats is null or p_seats < 1 or p_seats > 8 then raise exception 'Bitte 1 bis 8 freie Plätze angeben.'; end if;
  if v_start < (now() at time zone 'Europe/Berlin')::date then raise exception 'Der erste Tag liegt in der Vergangenheit.'; end if;
  if p_ends_on is not null and p_ends_on < v_start then raise exception 'Das Enddatum liegt vor dem ersten Tag.'; end if;
  if (select count(*) from public.ride_series where driver_id = u.id and active) >= 20 then
    raise exception 'Du hast schon 20 regelmäßige Fahrten. Bitte beende zuerst eine.';
  end if;
  if p_travel_min not between 1 and 240 then raise exception 'Bitte eine Fahrzeit von 1 bis 240 Minuten angeben.'; end if;
  insert into public.ride_series (driver_id, from_stop, to_stop, depart_time, weekdays, seats, note, skip_holidays, starts_on, ends_on, travel_min)
  values (u.id, v_from, v_to, date_trunc('minute', p_depart_time)::time, v_days, p_seats, public._clean(p_note, 300),
          coalesce(p_skip_holidays, true), v_start, p_ends_on, p_travel_min)
  returning id into v_id;
  n := public._materialize_series(v_id);
  return jsonb_build_object('ok', true, 'id', v_id, 'rides_created', n);
end $$;

-- ---------- Ausführungsrechte ----------
revoke execute on function public._travel_estimate(text, text), public._set_travel_min(), public._planned_arrival(public.rides),
  public._check_arrivals(), public._driver_allowed(uuid, bigint), public._driver_allowed_all(uuid, bigint[]), public._check_driver_allowed(),
  public._upcoming_drivers(bigint), public.list_drivers(), public.update_child_pickup(bigint, text, text, uuid[]),
  public.confirm_seat(bigint, boolean), public.update_vehicle(text, text, text),
  public.create_ride(text, text, timestamptz, int, text, int),
  public.create_series(text, text, time, int[], int, text, boolean, date, date, int)
from public, anon, authenticated;
grant execute on function public.list_drivers(), public.update_child_pickup(bigint, text, text, uuid[]),
  public.confirm_seat(bigint, boolean), public.update_vehicle(text, text, text),
  public.create_ride(text, text, timestamptz, int, text, int),
  public.create_series(text, text, time, int[], int, text, boolean, date, date, int)
to authenticated;

-- ---------- Jede Minute prüfen (pg_cron) ----------
-- Bei Supabase vorhanden; im einfachen Test-PostgreSQL fehlt die Erweiterung, dort ruft der Test die Funktion selbst auf.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and current_setting('cron.database_name', true) = current_database() then
    create extension if not exists pg_cron;
    perform cron.schedule('elterntaxi-ankunft', '* * * * *', 'select public._check_arrivals()');
    perform cron.schedule('elterntaxi-protokoll', '30 2 * * *', $c$delete from cron.job_run_details where end_time < now() - interval '3 days'$c$);
  else
    raise notice 'pg_cron nicht verfügbar – fehlende Ankunftsmeldungen werden nicht automatisch geprüft.';
  end if;
end $$;
