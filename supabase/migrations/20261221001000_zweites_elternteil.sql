-- Zweites Elternteil: Ein Kind kann mit weiteren Elternkonten verknüpft werden.
-- Ablauf: Das Elternteil, bei dem das Kind angelegt ist, lädt per Link ein. Die andere Person nimmt mit ihrem eigenen Konto an.
-- Danach geben zwei Admins die Verknüpfung frei (Vier-Augen-Prinzip). Erst dann sieht sie das Kind, kann es buchen und austragen
-- und bekommt die Nachrichten zu seinen Fahrten. children.parent_id bleibt das Konto, bei dem das Kind angelegt ist.

create table public.child_parents (
  id          bigint generated always as identity primary key,
  child_id    bigint not null references public.children (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  status      text not null default 'pending' check (status in ('pending', 'active', 'rejected')),
  created_at  timestamptz not null default now(),
  unique (child_id, user_id)
);
create index on public.child_parents (user_id);

create table public.child_invites (
  token       text primary key default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  child_id    bigint not null unique references public.children (id) on delete cascade,  -- pro Kind nur ein offener Link
  expires_at  timestamptz not null default now() + interval '14 days'
);
alter table public.child_parents enable row level security;
alter table public.child_invites enable row level security;
revoke all on public.child_parents, public.child_invites from anon, authenticated;

alter table public.approvals drop constraint approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type in ('user', 'child', 'link'));

-- ---------- Hilfsfunktionen ----------
create function public._is_parent(p_user uuid, p_child bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.children where id = p_child and parent_id = p_user)
    or exists (select 1 from public.child_parents where child_id = p_child and user_id = p_user and status = 'active')
$$;

-- Wer gehört zu einer Buchung? Wer gebucht hat und alle Eltern des Kindes (ohne den Fahrer selbst, falls er ein Elternteil ist)
create function public._booking_users(p_ride bigint, p_booked_by uuid, p_child bigint) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select x.id from (
    select p_booked_by id
    union select parent_id from public.children where id = p_child
    union select user_id from public.child_parents where child_id = p_child and status = 'active') x
  where x.id is not null and x.id is distinct from (select driver_id from public.rides where id = p_ride)
$$;

-- ---------- Einladen, annehmen, entfernen ----------
create function public.create_child_invite(p_child_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); i public.child_invites;
begin
  if not exists (select 1 from public.children where id = p_child_id and parent_id = u.id and status in ('pending', 'active')) then
    raise exception 'Einladen kann nur das Elternteil, bei dem das Kind angelegt ist.';
  end if;
  if (select count(*) from public.child_parents where child_id = p_child_id and status <> 'rejected') >= 3 then
    raise exception 'Mehr als vier Konten pro Kind sind nicht möglich.';
  end if;
  delete from public.child_invites where child_id = p_child_id;
  insert into public.child_invites (child_id) values (p_child_id) returning * into i;
  return jsonb_build_object('token', i.token, 'expires_at', i.expires_at);
end $$;

create function public._invite(p_token text) returns public.child_invites
language plpgsql stable security definer set search_path = '' as $$
declare i public.child_invites;
begin
  select * into i from public.child_invites where token = p_token and expires_at > now();
  if i.token is null then
    raise exception 'Diese Einladung gilt nicht mehr. Bitte lass dir einen neuen Link schicken.';
  end if;
  return i;
end $$;

create function public.child_invite_info(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me(); i public.child_invites := public._invite(p_token);
begin
  return (select jsonb_build_object('child', public._first_name(c.name), 'invited_by', p.name, 'own', c.parent_id = u.id)
    from public.children c join public.profiles p on p.id = c.parent_id where c.id = i.child_id);
end $$;

create function public.accept_child_invite(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me(); i public.child_invites := public._invite(p_token); c public.children;
begin
  select * into c from public.children where id = i.child_id for update;
  if c.parent_id = u.id then raise exception 'Das ist dein eigener Link. Schick ihn dem anderen Elternteil.'; end if;
  if exists (select 1 from public.child_parents where child_id = c.id and user_id = u.id and status <> 'rejected') then
    raise exception 'Du bist mit % schon verknüpft oder wartest auf die Freigabe.', public._first_name(c.name);
  end if;
  delete from public.child_invites where token = i.token;
  if not found then raise exception 'Diese Einladung gilt nicht mehr. Bitte lass dir einen neuen Link schicken.'; end if;
  delete from public.child_parents where child_id = c.id and user_id = u.id;
  insert into public.child_parents (child_id, user_id) values (c.id, u.id);
  perform public._notify(c.parent_id, 'co_parent', u.name || ' hat deine Einladung angenommen',
    'Sobald zwei Admins das geprüft haben, könnt ihr ' || public._first_name(c.name) || ' beide buchen und austragen. '
    || 'Kennst du die Person nicht? Dann entferne sie im Profil.', './#/profil');
  return jsonb_build_object('ok', true);
end $$;

-- Verknüpfung lösen: das einladende Elternteil, die verknüpfte Person selbst oder ein Admin.
-- Buchungen des Kindes bleiben bestehen und gehen an das Konto, bei dem das Kind angelegt ist.
create function public.remove_child_parent(p_link_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me(); l public.child_parents; c public.children;
begin
  select * into l from public.child_parents where id = p_link_id for update;
  select * into c from public.children where id = l.child_id;
  if l.id is null or (u.id not in (c.parent_id, l.user_id) and not (u.role = 'admin' and u.status = 'active')) then
    raise exception 'Verknüpfung nicht gefunden.';
  end if;
  update public.bookings set booked_by = c.parent_id where child_id = c.id and booked_by = l.user_id;
  update public.ride_requests set status = 'withdrawn' where user_id = l.user_id and status = 'open' and c.id = any (child_ids);
  delete from public.child_parents where id = l.id;
  if l.status = 'active' then
    if u.id <> l.user_id then
      perform public._notify(l.user_id, 'co_parent', 'Nicht mehr mit ' || public._first_name(c.name) || ' verknüpft',
        'Du bekommst keine Nachrichten mehr zu den Fahrten.', './#/profil');
    end if;
    if u.id <> c.parent_id then
      perform public._notify(c.parent_id, 'co_parent', 'Verknüpfung mit ' || public._first_name(c.name) || ' gelöst',
        (select name from public.profiles where id = l.user_id) || ' ist nicht mehr verknüpft. Bestehende Buchungen laufen über dein Konto weiter.', './#/profil');
    end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create function public._on_link_approved() returns trigger
language plpgsql security definer set search_path = '' as $$
declare c public.children; w uuid;
begin
  select * into c from public.children where id = new.child_id;
  foreach w in array array[new.user_id, c.parent_id] loop
    perform public._notify(w, 'approved', 'Zweites Elternteil für ' || public._first_name(c.name) || ' ist freigegeben',
      'Ihr könnt ' || public._first_name(c.name) || ' jetzt beide buchen und austragen und bekommt beide die Nachrichten.', './#/profil');
  end loop;
  return null;
end $$;
create trigger child_parents_notify_approved after update of status on public.child_parents
  for each row when (old.status = 'pending' and new.status = 'active') execute function public._on_link_approved();

-- ---------- Bestehende Funktionen: alle Eltern eines Kindes dürfen und erfahren dasselbe ----------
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
    'two_factor', public._has_2fa(u.id),
    'privacy', jsonb_build_object('accepted_at', u.privacy_accepted_at, 'version', u.privacy_version),
    'notify', jsonb_build_object('email', u.notify_email, 'new_rides', u.notify_new_rides, 'watch_stops', u.watch_stops,
      'unread', (select count(*) from public.notifications n where n.user_id = u.id and n.read_at is null),
      'push_devices', (select count(*) from public.push_subscriptions s where s.user_id = u.id)));
end $$;

create or replace function public.update_child_info(p_child_id bigint, p_needs_seat boolean default false, p_notes text default null,
  p_emergency_name text default null, p_emergency_phone text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me();
  v_phone text := public._clean(p_emergency_phone, 30);
begin
  if v_phone is not null and v_phone !~ '^\+?[0-9 ()/-]{6,25}$' then
    raise exception 'Bitte eine gültige Telefonnummer für den Notfallkontakt angeben.';
  end if;
  update public.children set needs_seat = coalesce(p_needs_seat, false), notes = public._clean(p_notes, 300),
    emergency_name = public._clean(p_emergency_name, 100), emergency_phone = v_phone
  where id = p_child_id and public._is_parent(u.id, id) and status in ('pending', 'active');
  if not found then raise exception 'Kind nicht gefunden.'; end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.book_ride(p_ride_id bigint, p_child_ids bigint[] default '{}', p_self boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  r public.rides;
  c public.children;
  v_ids bigint[] := array(select distinct x from unnest(coalesce(p_child_ids, '{}')) x where x is not null);
  v_booked int; v_free int; v_needed int;
  cid bigint;
begin
  if cardinality(v_ids) = 0 and not coalesce(p_self, false) then
    raise exception 'Bitte mindestens ein Kind (oder dich selbst) auswählen.';
  end if;
  -- Zeile sperren: gleichzeitige Buchungen derselben Fahrt laufen nacheinander, so wird nie überbucht
  select * into r from public.rides where id = p_ride_id for update;
  if r.id is null or r.status <> 'open' then raise exception 'Diese Fahrt gibt es nicht mehr.'; end if;
  if r.depart_at <= now() then raise exception 'Diese Fahrt ist bereits abgefahren.'; end if;
  if r.driver_id = u.id then raise exception 'Du kannst dich nicht in deine eigene Fahrt einbuchen.'; end if;
  foreach cid in array v_ids loop
    select * into c from public.children where id = cid;
    if c.id is null or not public._is_parent(u.id, c.id) then raise exception 'Du kannst nur deine eigenen Kinder einbuchen.'; end if;
    if c.status <> 'active' then raise exception '% ist noch nicht von zwei Admins freigegeben.', c.name; end if;
    if exists (select 1 from public.bookings where ride_id = r.id and child_id = cid) then
      raise exception '% ist bereits eingebucht.', c.name;
    end if;
  end loop;
  if p_self and exists (select 1 from public.bookings where ride_id = r.id and booked_by = u.id and child_id is null) then
    raise exception 'Du bist bereits eingebucht.';
  end if;
  select count(*) into v_booked from public.bookings where ride_id = r.id;
  v_free := r.seats - v_booked;
  v_needed := cardinality(v_ids) + case when p_self then 1 else 0 end;
  if v_needed > v_free then
    if v_free > 0 then raise exception 'Nur noch % Platz/Plätze frei.', v_free;
    else raise exception 'Leider ist kein Platz mehr frei.'; end if;
  end if;
  insert into public.bookings (ride_id, booked_by, child_id) select r.id, u.id, x from unnest(v_ids) x;
  if p_self then insert into public.bookings (ride_id, booked_by, child_id) values (r.id, u.id, null); end if;
  return jsonb_build_object('ok', true, 'free_after', v_free - v_needed);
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
           where exists (select 1 from public.profiles p where p.id = x and p.is_driver) loop
    perform public._notify(w, 'new_request', 'Gesucht: ' || v_n || case when v_n = 1 then ' Platz' else ' Plätze' end,
      public._request_label(q) || E'\n' || u.name || ' sucht eine Mitfahrgelegenheit.', './#/');
  end loop;
  return jsonb_build_object('ok', true, 'id', q.id);
end $$;

create or replace function public.offer_for_request(p_request_id bigint, p_ride_id bigint default null, p_seats int default null,
  p_depart_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  q public.ride_requests; r public.rides; c public.children;
  v_need int; v_free int; v_depart timestamptz; v_seats int; v_ride bigint; cid bigint; w uuid; v_who text;
begin
  if not u.is_driver then raise exception 'Nur freigegebene Elterntaxis können Fahrten anbieten.'; end if;
  select * into q from public.ride_requests where id = p_request_id for update;
  if q.id is null or q.status <> 'open' or q.depart_at <= now() then
    raise exception 'Dieses Gesuch ist nicht mehr offen – vielleicht war jemand schneller.';
  end if;
  if q.user_id = u.id then raise exception 'Das ist dein eigenes Gesuch.'; end if;
  if not exists (select 1 from public.profiles where id = q.user_id and status = 'active') then
    raise exception 'Dieses Gesuch ist nicht mehr offen.';
  end if;
  foreach cid in array q.child_ids loop
    select * into c from public.children where id = cid;
    if c.id is null or c.status <> 'active' then raise exception 'Ein Kind aus dem Gesuch ist nicht mehr freigegeben.'; end if;
  end loop;
  v_need := public._request_seats(q);

  if p_ride_id is not null then
    select * into r from public.rides where id = p_ride_id for update;
    if r.id is null or r.driver_id <> u.id then raise exception 'Fahrt nicht gefunden.'; end if;
    if r.status <> 'open' or r.depart_at <= now() then raise exception 'Diese Fahrt ist nicht mehr offen.'; end if;
    if exists (select 1 from public.bookings where ride_id = r.id
               and (child_id = any (q.child_ids) or (child_id is null and q.self and booked_by = q.user_id))) then
      raise exception 'Mindestens ein Kind ist in dieser Fahrt schon eingebucht.';
    end if;
    v_free := r.seats - (select count(*) from public.bookings where ride_id = r.id);
    if v_free < v_need then raise exception 'In dieser Fahrt sind nur noch % Plätze frei.', v_free; end if;
    v_ride := r.id;
  else
    v_depart := coalesce(p_depart_at, q.depart_at);
    v_seats := coalesce(p_seats, v_need);
    if v_depart < now() - interval '1 minute' then raise exception 'Die Abfahrtszeit liegt in der Vergangenheit.'; end if;
    if v_depart > now() + interval '14 days' then raise exception 'Fahrten können höchstens 14 Tage im Voraus eingestellt werden.'; end if;
    if v_seats < v_need or v_seats > 8 then
      raise exception 'Bitte % bis 8 Plätze angeben.', v_need;
    end if;
    insert into public.rides (driver_id, from_stop, to_stop, depart_at, seats, request_id)
    values (u.id, q.from_stop, q.to_stop, v_depart, v_seats, q.id)
    returning * into r;
    v_ride := r.id;
  end if;

  insert into public.bookings (ride_id, booked_by, child_id) select v_ride, q.user_id, x from unnest(q.child_ids) x;
  if q.self then insert into public.bookings (ride_id, booked_by, child_id) values (v_ride, q.user_id, null); end if;
  update public.ride_requests set status = 'matched', ride_id = v_ride, matched_by = u.id where id = q.id;

  select coalesce(string_agg(public._first_name(name), ' und ' order by name), 'Du') into v_who
  from public.children where id = any (q.child_ids);
  perform public._notify(q.user_id, 'request_matched', u.name || ' nimmt ' || v_who || ' mit',
    public._ride_label(r) || E'\n' || 'Schon eingebucht. Telefonnummer und Details unter „Meine Fahrten“.');

  -- Neue Fahrt mit zusätzlichen Plätzen: wie jede neue Fahrt den Eltern an diesen Haltestellen zeigen
  if p_ride_id is null and r.seats > v_need then
    for w in select x from public._watchers(u.id, r.from_stop, r.to_stop) x where x <> q.user_id loop
      perform public._notify(w, 'new_ride', 'Neue Fahrt: ' || (r.seats - v_need) || case when r.seats - v_need = 1 then ' Platz frei' else ' Plätze frei' end,
        public._ride_label(r) || E'\n' || 'Fahrer: ' || u.name, './#/');
    end loop;
  end if;
  return jsonb_build_object('ok', true, 'ride_id', v_ride);
end $$;

create or replace function public.report_absent(p_child_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  c public.children;
  v_rides bigint[]; v_requests int; x record; v_first text; w uuid;
begin
  select * into c from public.children where id = p_child_id;
  if c.id is null or not public._is_parent(u.id, c.id) then raise exception 'Du kannst nur deine eigenen Kinder austragen.'; end if;
  v_first := public._first_name(c.name);

  perform set_config('elterntaxi.absent', '1', true);
  with del as (
    delete from public.bookings b using public.rides r
    where r.id = b.ride_id and b.child_id = c.id and b.picked_up_at is null and b.arrived_at is null
      and public._is_upcoming_today(r)
    returning b.ride_id)
  select coalesce(array_agg(ride_id), '{}') into v_rides from del;
  perform set_config('elterntaxi.absent', '', true);

  -- Gesuche für heute: Kind herausnehmen; bleibt niemand übrig, wird das Gesuch zurückgezogen
  update public.ride_requests q set
    status = case when cardinality(q.child_ids) = 1 and not q.self then 'withdrawn' else q.status end,
    child_ids = case when cardinality(q.child_ids) = 1 and not q.self then q.child_ids else array_remove(q.child_ids, c.id) end
  where c.id = any (q.child_ids) and q.depart_at > now()
    and (q.depart_at at time zone 'Europe/Berlin')::date = (now() at time zone 'Europe/Berlin')::date
    and (q.status = 'open' or (q.status = 'matched' and q.ride_id = any (v_rides)));
  get diagnostics v_requests = row_count;

  if cardinality(v_rides) = 0 and v_requests = 0 then
    raise exception '% ist heute in keiner kommenden Fahrt eingebucht.', v_first;
  end if;

  -- eine Nachricht pro Fahrer, auch bei Hin- und Rückfahrt
  for x in
    select r.driver_id, string_agg(public._ride_label(r), E'\n' order by r.depart_at) labels, count(*) n
    from public.rides r where r.id = any (v_rides) group by r.driver_id
  loop
    perform public._notify(x.driver_id, 'absent', c.name || ' fährt heute nicht mit',
      x.labels || E'\n' || u.name || ' hat ' || v_first || ' für heute ausgetragen. '
      || case when x.n = 1 then 'Der Platz ist wieder frei.' else 'Die Plätze sind wieder frei.' end);
  end loop;
  -- die anderen Eltern des Kindes wissen lassen, dass es heute nicht mitfährt
  for w in select public._booking_users(null, null, c.id) loop
    if w <> u.id then
      perform public._notify(w, 'absent', v_first || ' ist für heute ausgetragen', u.name || ' hat ' || v_first || ' aus allen heutigen Fahrten ausgetragen.');
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'rides', cardinality(v_rides),
    'drivers', coalesce((select jsonb_agg(distinct public._first_name(p.name)) from public.rides r
      join public.profiles p on p.id = r.driver_id where r.id = any (v_rides)), '[]'::jsonb));
end $$;

create or replace function public.cancel_booking(p_booking_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); v_by uuid; v_driver uuid; v_child bigint;
begin
  select b.booked_by, r.driver_id, b.child_id into v_by, v_driver, v_child
  from public.bookings b join public.rides r on r.id = b.ride_id where b.id = p_booking_id;
  if v_by is null then raise exception 'Buchung nicht gefunden.'; end if;
  if v_by <> u.id and v_driver <> u.id and not public._is_parent(u.id, v_child) then raise exception 'Keine Berechtigung.'; end if;
  delete from public.bookings where id = p_booking_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.thank_driver(p_ride_id bigint, p_message text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); r public.rides; v_msg text := public._clean(p_message, 200);
begin
  select * into r from public.rides where id = p_ride_id;
  if r.id is null or not exists (select 1 from public.bookings b where b.ride_id = r.id and u.id in (select public._booking_users(r.id, b.booked_by, b.child_id))) then
    raise exception 'Danke sagen geht nur bei Fahrten, bei denen du eingebucht warst.';
  end if;
  if r.status <> 'open' then raise exception 'Diese Fahrt wurde abgesagt.'; end if;
  if now() < r.depart_at - interval '15 minutes' then raise exception 'Danke sagen geht ab der Abfahrt.'; end if;
  if now() > r.depart_at + interval '7 days' then raise exception 'Die Fahrt ist schon zu lange her.'; end if;
  if exists (select 1 from public.ride_thanks where ride_id = r.id and from_user = u.id) then
    raise exception 'Du hast für diese Fahrt schon Danke gesagt.';
  end if;
  insert into public.ride_thanks (ride_id, from_user, driver_id, message) values (r.id, u.id, r.driver_id, v_msg);
  perform public._notify(r.driver_id, 'thanks', public._first_name(u.name) || ' sagt Danke!',
    public._ride_label(r) || E'\n' || coalesce('„' || v_msg || '“', 'Danke fürs Mitnehmen.'));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.list_rides() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  perform public._materialize_series();
  return coalesce((
    select jsonb_agg(j || jsonb_build_object('i_booked',
             exists (select 1 from public.bookings b where b.ride_id = (j ->> 'id')::bigint and (b.booked_by = u.id or public._is_parent(u.id, b.child_id))))
           order by j ->> 'depart_at')
    from (
      select public._ride_json(r, u.id) j
      from public.rides r join public.profiles d on d.id = r.driver_id
      where r.status = 'open' and r.depart_at > now() and r.started_at is null and d.status = 'active'
    ) x
    where (j ->> 'free')::int > 0), '[]'::jsonb);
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
                   'parent_name', p.name, 'parent_phone', p.phone, 'needs_seat', coalesce(c.needs_seat, false),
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

create or replace function public._watchers(p_driver uuid, p_from text, p_to text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p
  where p.status = 'active' and p.notify_new_rides and p.id <> p_driver
    and coalesce(p.watch_stops, array(select c.home_stop from public.children c
          where public._is_parent(p.id, c.id) and c.status = 'active' and c.home_stop is not null)) && array[p_from, p_to]
$$;

create or replace function public.ride_live_status(p_ride_id bigint, p_step text, p_delay int default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  r public.rides; old public.rides;
  v_name text := public._first_name(u.name);
  v_kind text; v_title text; v_text text; v_eta text; v_from text;
  w uuid; n int := 0;
begin
  select * into old from public.rides where id = p_ride_id for update;
  if old.id is null or old.driver_id <> u.id then raise exception 'Fahrt nicht gefunden.'; end if;
  if old.status <> 'open' then raise exception 'Die Fahrt ist abgesagt.'; end if;
  if now() < old.depart_at - interval '2 hours' or now() > old.depart_at + interval '12 hours' then
    raise exception 'Das geht erst kurz vor der Abfahrt.';
  end if;

  if p_step = 'departed' then
    update public.rides set started_at = coalesce(started_at, now()) where id = old.id returning * into r;
  elsif p_step = 'undo' then
    update public.rides set started_at = null where id = old.id returning * into r;
  elsif p_step = 'delay' then
    if p_delay is null or p_delay < 0 or p_delay > 120 then raise exception 'Bitte 0 bis 120 Minuten angeben.'; end if;
    update public.rides set delay_min = p_delay where id = old.id returning * into r;
  else
    raise exception 'Unbekannte Aktion.';
  end if;
  -- doppelt getippt: nichts Neues, keine zweite Nachricht
  if r.started_at is not distinct from old.started_at and r.delay_min = old.delay_min then
    return jsonb_build_object('ok', true, 'informed', 0);
  end if;

  v_eta := to_char(public._expected_at(r) at time zone 'Europe/Berlin', 'HH24:MI');
  v_from := (select name from public.stops where id = r.from_stop);
  if p_step = 'departed' then
    v_kind := 'departed'; v_title := v_name || ' ist losgefahren';
    v_text := case when r.delay_min > 0 then 'Etwa ' || r.delay_min || ' Minuten später als geplant, gegen ' || v_eta || ' Uhr'
                   else 'Geplante Abfahrt um ' || v_eta || ' Uhr' end || ' an der Haltestelle ' || v_from || '.';
  elsif p_step = 'undo' then
    v_kind := 'delay'; v_title := v_name || ' ist doch noch nicht losgefahren';
    v_text := 'Du bekommst eine neue Nachricht, sobald es losgeht.';
  elsif r.delay_min = 0 then
    v_kind := 'delay'; v_title := v_name || ' kommt doch pünktlich';
    v_text := 'Abfahrt wie geplant um ' || v_eta || ' Uhr an der Haltestelle ' || v_from || '.';
  else
    v_kind := 'delay'; v_title := v_name || ' kommt etwa ' || r.delay_min || ' Minuten später';
    v_text := 'Voraussichtlich gegen ' || v_eta || ' Uhr an der Haltestelle ' || v_from || '.';
  end if;
  for w in select distinct x from public.bookings b cross join lateral public._booking_users(b.ride_id, b.booked_by, b.child_id) x
           where b.ride_id = r.id and b.picked_up_at is null and b.arrived_at is null loop
    perform public._notify(w, v_kind, v_title, public._ride_label(r) || E'\n' || v_text);
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'informed', n);
end $$;

create or replace function public._on_rides_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record; r public.rides;
begin
  for x in
    select bu.id booked_by, count(distinct nr.id) n, (array_agg(nr.id order by nr.depart_at))[1] first_id, min(nr.cancel_reason) reason
    from new_rows nr join old_rows o on o.id = nr.id
    join public.bookings b on b.ride_id = nr.id
    cross join lateral public._booking_users(b.ride_id, b.booked_by, b.child_id) bu(id)
    where o.status = 'open' and nr.status = 'cancelled' and nr.depart_at + make_interval(mins => nr.delay_min) > now()
    group by bu.id
  loop
    select * into r from public.rides where id = x.first_id;
    perform public._notify(x.booked_by, 'cancelled',
      case when x.n = 1 then 'Fahrt abgesagt' else x.n || ' Fahrten abgesagt' end,
      case when x.n = 1 then '' else 'Ab ' end || public._ride_label(r) || E'\n'
      || coalesce('Grund: ' || x.reason || E'\n', '')
      || (select name from public.profiles where id = r.driver_id) || ' kann nicht fahren. Bitte such eine andere Fahrt.');
  end loop;
  return null;
end $$;

create or replace function public._on_checkin() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.rides; v_who text; w uuid;
begin
  if new.child_id is null then return null; end if;
  select * into r from public.rides where id = new.ride_id;
  select public._first_name(name) into v_who from public.children where id = new.child_id;
  if old.picked_up_at is null and new.picked_up_at is not null and new.arrived_at is null then
    for w in select public._booking_users(new.ride_id, new.booked_by, new.child_id) loop
      perform public._notify(w, 'picked_up', v_who || ' ist eingestiegen',
      'Um ' || to_char(new.picked_up_at at time zone 'Europe/Berlin', 'HH24:MI') || ' bei '
      || (select name from public.profiles where id = r.driver_id) || E'.\n' || public._ride_label(r));
    end loop;
  elsif old.arrived_at is null and new.arrived_at is not null then
    for w in select public._booking_users(new.ride_id, new.booked_by, new.child_id) loop
      perform public._notify(w, 'arrived', v_who || ' ist angekommen',
      'Um ' || to_char(new.arrived_at at time zone 'Europe/Berlin', 'HH24:MI') || ' an der Haltestelle '
      || (select name from public.stops where id = r.to_stop) || '.');
    end loop;
  end if;
  return null;
end $$;

create or replace function public._on_bookings_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record; v_me uuid := auth.uid(); v_name text; w uuid;
begin
  if v_me is null then return null; end if;
  -- report_absent verschickt eine eigene, zusammengefasste Nachricht
  if current_setting('elterntaxi.absent', true) = '1' then return null; end if;
  select name into v_name from public.profiles where id = v_me;
  for x in
    select r, ob.booked_by, string_agg(coalesce(c.name, p.name), ', ' order by ob.id) who,
           array_agg(ob.child_id) filter (where ob.child_id is not null) kids
    from old_rows ob join public.rides r on r.id = ob.ride_id
    join public.profiles p on p.id = ob.booked_by left join public.children c on c.id = ob.child_id
    where r.status = 'open' and public._expected_at(r) > now()
    group by r.*, r.id, ob.booked_by, p.name
  loop
    if v_me = (x.r).driver_id then
      for w in select public._booking_users((x.r).id, x.booked_by, null)
               union select public._booking_users((x.r).id, null, k) from unnest(x.kids) k loop
        perform public._notify(w, 'removed', 'Nicht mehr eingebucht: ' || x.who,
          public._ride_label(x.r) || E'\n' || 'Der Fahrer hat die Buchung entfernt. Bitte such dir eine andere Fahrt.', './#/');
      end loop;
    else
      perform public._notify((x.r).driver_id, 'unbooked', 'Buchung storniert: ' || x.who,
        public._ride_label(x.r) || E'\n' || v_name || ' hat storniert. Der Platz ist wieder frei.');
      -- auch das andere Elternteil soll wissen, dass das Kind nicht mitfährt
      for w in select public._booking_users((x.r).id, x.booked_by, null)
               union select public._booking_users((x.r).id, null, k) from unnest(x.kids) k loop
        if w <> v_me then
          perform public._notify(w, 'unbooked', 'Buchung storniert: ' || x.who, public._ride_label(x.r) || E'\n' || v_name || ' hat storniert.');
        end if;
      end loop;
    end if;
  end loop;
  return null;
end $$;

create or replace function public.delete_my_account() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := auth.uid(); u public.profiles; x record;
begin
  select * into u from public.profiles where id = v_id;
  if v_id is null or u.id is null then raise exception 'Bitte anmelden.' using errcode = '28000'; end if;
  perform public._require_second_step(v_id);
  if u.role = 'admin' and u.status = 'active'
     and (select count(*) from public.profiles where role = 'admin' and status = 'active' and id <> v_id) < 2 then
    raise exception 'Für das Vier-Augen-Prinzip braucht es mindestens zwei weitere Admins. Bitte zuerst einen neuen Admin freigeben lassen.';
  end if;
  -- Kinder mit einem weiteren freigegebenen Elternteil bleiben samt Buchungen bei diesem Konto
  for x in
    select distinct on (l.child_id) l.id, l.child_id, l.user_id, public._first_name(c.name) first_name
    from public.child_parents l join public.children c on c.id = l.child_id
    join public.profiles p on p.id = l.user_id and p.status = 'active'
    where c.parent_id = v_id and l.status = 'active' order by l.child_id, l.id
  loop
    update public.children set parent_id = x.user_id where id = x.child_id;
    update public.bookings set booked_by = x.user_id where child_id = x.child_id and booked_by = v_id;
    delete from public.child_parents where id = x.id;
    perform public._notify(x.user_id, 'co_parent', x.first_name || ' läuft jetzt über dein Konto',
      u.name || ' hat das eigene Konto gelöscht. Buchungen und Angaben zu ' || x.first_name || ' bleiben bestehen.', './#/profil');
  end loop;
  -- Umgekehrt: Buchungen für ein Kind, das bei einem anderen Konto angelegt ist, bleiben dort
  update public.bookings b set booked_by = c.parent_id from public.children c
  where c.id = b.child_id and b.booked_by = v_id and c.parent_id <> v_id;
  update public.ride_series set active = false where driver_id = v_id and active;
  update public.rides set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Das Elterntaxi hat sein Konto gelöscht.'
  where driver_id = v_id and status = 'open' and depart_at > now();
  delete from public.bookings b using public.rides r
  where r.id = b.ride_id and b.booked_by = v_id and r.driver_id <> v_id;
  delete from auth.users where id = v_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.calendar_feed(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_user uuid; v_since timestamptz := now() - interval '30 days';
begin
  select f.user_id into v_user from public.calendar_feeds f join public.profiles p on p.id = f.user_id
  where f.token = p_token and p.status = 'active';
  if v_user is null then return null; end if;
  perform public._materialize_series();
  return coalesce((select jsonb_agg(e order by e ->> 'depart_at', e ->> 'id') from (
    select jsonb_build_object('id', r.id, 'role', 'driver', 'depart_at', r.depart_at, 'status', r.status, 'delay_min', r.delay_min,
             'from', f.name, 'to', t.name, 'lat', f.lat, 'lon', f.lon, 'seats', r.seats,
             'names', coalesce((select jsonb_agg(public._first_name(coalesce(c.name, p.name)) order by b.id)
                       from public.bookings b join public.profiles p on p.id = b.booked_by
                       left join public.children c on c.id = b.child_id where b.ride_id = r.id), '[]'::jsonb)) e
    from public.rides r join public.stops f on f.id = r.from_stop join public.stops t on t.id = r.to_stop
    where r.driver_id = v_user and r.depart_at > v_since
    union all
    select jsonb_build_object('id', r.id, 'role', 'passenger', 'depart_at', r.depart_at, 'status', r.status, 'delay_min', r.delay_min,
             'from', f.name, 'to', t.name, 'lat', f.lat, 'lon', f.lon, 'driver', public._first_name(d.name),
             'names', jsonb_agg(public._first_name(c.name) order by b.id) filter (where c.id is not null),
             'self', bool_or(b.child_id is null))
    from public.bookings b join public.rides r on r.id = b.ride_id join public.profiles d on d.id = r.driver_id
    join public.stops f on f.id = r.from_stop join public.stops t on t.id = r.to_stop
    left join public.children c on c.id = b.child_id
    where (b.booked_by = v_user or (r.driver_id <> v_user and public._is_parent(v_user, b.child_id))) and r.depart_at > v_since
    group by r.id, f.name, t.name, f.lat, f.lon, d.name) x), '[]'::jsonb);
end $$;

-- ---------- Admin: Verknüpfungen freigeben ----------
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
      from (select to_jsonb(ch) || jsonb_build_object('parent_name', p.name, 'approvals', public._approvals_for('child', ch.id::text)) x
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

create or replace function public.admin_decide(p_type text, p_id text, p_decision text, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public._me_admin();
  v_status text; v_subject uuid; v_other uuid; v_new text := 'pending'; n int;
begin
  if p_decision not in ('approve', 'reject') then raise exception 'Unbekannte Aktion.'; end if;
  if p_type = 'user' then
    select status, id into v_status, v_subject from public.profiles where id = p_id::uuid for update;
  elsif p_type = 'child' then
    select status, parent_id into v_status, v_subject from public.children where id = p_id::bigint for update;
  elsif p_type = 'link' then
    select l.status, l.user_id, c.parent_id into v_status, v_subject, v_other
    from public.child_parents l join public.children c on c.id = l.child_id where l.id = p_id::bigint for update of l;
  else
    raise exception 'Unbekannter Typ.';
  end if;
  if v_status is null then raise exception 'Eintrag nicht gefunden.'; end if;
  if v_status <> 'pending' then raise exception 'Dieser Eintrag ist nicht mehr offen.'; end if;
  if me.id in (v_subject, v_other) then
    raise exception 'Du kannst keine Einträge freigeben, die dich selbst oder deine Kinder betreffen.';
  end if;
  if exists (select 1 from public.approvals where entity_type = p_type and entity_id = p_id and admin_id = me.id) then
    raise exception 'Du hast hier bereits entschieden. Die zweite Freigabe muss ein anderer Admin geben.';
  end if;
  insert into public.approvals (entity_type, entity_id, admin_id, decision, comment)
  values (p_type, p_id, me.id, p_decision, public._clean(p_comment, 300));
  if p_decision = 'reject' then
    v_new := 'rejected';
  else
    select count(distinct admin_id) into n from public.approvals
    where entity_type = p_type and entity_id = p_id and decision = 'approve';
    if n >= 2 then v_new := 'active'; end if;
  end if;
  if v_new <> 'pending' then
    if p_type = 'user' then update public.profiles set status = v_new where id = p_id::uuid;
    elsif p_type = 'link' then update public.child_parents set status = v_new where id = p_id::bigint;
    else update public.children set status = v_new where id = p_id::bigint; end if;
  end if;
  return jsonb_build_object('ok', true, 'status', v_new);
end $$;

-- ---------- Ausführungsrechte ----------
revoke execute on function public._is_parent(uuid, bigint), public._booking_users(bigint, uuid, bigint), public._invite(text),
  public._on_link_approved(), public.create_child_invite(bigint), public.child_invite_info(text), public.accept_child_invite(text),
  public.remove_child_parent(bigint)
from public, anon, authenticated;
grant execute on function public.create_child_invite(bigint), public.child_invite_info(text), public.accept_child_invite(text),
  public.remove_child_parent(bigint) to authenticated;
