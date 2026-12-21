-- Datenschutz: Einwilligung bei der Registrierung festhalten und Konto selbst löschen.
-- Mitfahrgesuche: Eltern stellen "Suche Platz" ein, Elterntaxis sehen das und nehmen die Kinder mit.

-- ---------- Einwilligung in die Datenschutzerklärung ----------
alter table public.profiles
  add column privacy_accepted_at timestamptz,
  add column privacy_version     text;

-- Bei der Registrierung kommt die Einwilligung über die Anmeldedaten mit (Häkchen im Formular)
create function public.handle_new_user_privacy() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((new.raw_user_meta_data ->> 'privacy')::boolean, false) then
    update public.profiles set privacy_accepted_at = now(),
      privacy_version = public._clean(new.raw_user_meta_data ->> 'privacy_version', 20)
    where id = new.id;
  end if;
  return new;
end $$;
-- läuft nach on_auth_user_created (Trigger feuern alphabetisch), das Profil existiert also schon
create trigger on_auth_user_privacy after insert on auth.users
  for each row execute function public.handle_new_user_privacy();

-- Wer von einem Admin angelegt wurde oder sich vorher registriert hat, stimmt beim nächsten Öffnen zu
create function public.accept_privacy(p_version text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  update public.profiles set privacy_accepted_at = now(), privacy_version = public._clean(p_version, 20) where id = u.id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles;
begin
  select * into u from public.profiles where id = auth.uid();
  if u.id is null then return jsonb_build_object('user', null); end if;
  return jsonb_build_object('user', public._public_user(u),
    'children', coalesce((select jsonb_agg(public._child_json(c) order by c.name) from public.children c where c.parent_id = u.id), '[]'::jsonb),
    'privacy', jsonb_build_object('accepted_at', u.privacy_accepted_at, 'version', u.privacy_version),
    'notify', jsonb_build_object('email', u.notify_email, 'new_rides', u.notify_new_rides, 'watch_stops', u.watch_stops,
      'unread', (select count(*) from public.notifications n where n.user_id = u.id and n.read_at is null),
      'push_devices', (select count(*) from public.push_subscriptions s where s.user_id = u.id)));
end $$;

-- ---------- Konto löschen ----------
-- Löscht den Login und damit (per Fremdschlüssel) Profil, Kinder, Fahrten, Buchungen, Gesuche und Benachrichtigungen.
-- Vorher werden kommende Fahrten abgesagt und eigene Buchungen storniert, damit die anderen Eltern Bescheid bekommen.
create function public.delete_my_account() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := auth.uid(); u public.profiles;
begin
  select * into u from public.profiles where id = v_id;
  if v_id is null or u.id is null then raise exception 'Bitte anmelden.' using errcode = '28000'; end if;
  if u.role = 'admin' and u.status = 'active'
     and (select count(*) from public.profiles where role = 'admin' and status = 'active' and id <> v_id) < 2 then
    raise exception 'Für das Vier-Augen-Prinzip braucht es mindestens zwei weitere Admins. Bitte zuerst einen neuen Admin freigeben lassen.';
  end if;
  update public.ride_series set active = false where driver_id = v_id and active;
  update public.rides set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Das Elterntaxi hat sein Konto gelöscht.'
  where driver_id = v_id and status = 'open' and depart_at > now();
  delete from public.bookings b using public.rides r
  where r.id = b.ride_id and b.booked_by = v_id and r.driver_id <> v_id;
  delete from auth.users where id = v_id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Mitfahrgesuche ----------
create table public.ride_requests (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  from_stop   text not null references public.stops (id),
  to_stop     text not null references public.stops (id),
  depart_at   timestamptz not null,       -- gewünschte Abfahrt
  child_ids   bigint[] not null default '{}',
  self        boolean not null default false,
  note        text,
  status      text not null default 'open' check (status in ('open', 'matched', 'withdrawn')),
  ride_id     bigint references public.rides (id) on delete set null,
  matched_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  check (cardinality(child_ids) > 0 or self)
);
create index on public.ride_requests (depart_at) where status = 'open';
create index on public.ride_requests (user_id);
alter table public.ride_requests enable row level security;
revoke all on public.ride_requests from anon, authenticated;

-- Fahrten, die für ein Gesuch angelegt wurden (keine allgemeine "Neue Fahrt"-Nachricht)
alter table public.rides add column request_id bigint references public.ride_requests (id) on delete set null;

create function public._request_seats(q public.ride_requests) returns int
language sql immutable set search_path = '' as $$
  select cardinality(q.child_ids) + case when q.self then 1 else 0 end
$$;

create function public._request_label(q public.ride_requests) returns text
language sql stable security definer set search_path = '' as $$
  select (array['Mo','Di','Mi','Do','Fr','Sa','So'])[extract(isodow from q.depart_at at time zone 'Europe/Berlin')::int] || ' '
    || to_char(q.depart_at at time zone 'Europe/Berlin', 'DD.MM., HH24:MI') || ' · '
    || (select name from public.stops where id = q.from_stop) || ' → ' || (select name from public.stops where id = q.to_stop)
$$;

create function public.create_request(p_from_stop text, p_to_stop text, p_depart_at timestamptz,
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
    if c.id is null or c.parent_id <> u.id then raise exception 'Du kannst nur für deine eigenen Kinder suchen.'; end if;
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

create function public.withdraw_request(p_request_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  update public.ride_requests set status = 'withdrawn' where id = p_request_id and user_id = u.id and status = 'open';
  if not found then raise exception 'Gesuch nicht gefunden oder schon erledigt.'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- Gesuche anderer (nur für Elterntaxis) und eigene Gesuche
create function public.list_requests() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  return jsonb_build_object(
    'others', case when not u.is_driver then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'from_stop', q.from_stop, 'to_stop', q.to_stop, 'depart_at', q.depart_at,
               'seats', public._request_seats(q), 'children', cardinality(q.child_ids), 'self', q.self, 'note', q.note,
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
      where q.status = 'open' and q.depart_at > now() and q.user_id <> u.id and p.status = 'active'), '[]'::jsonb) end,
    'mine', coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'from_stop', q.from_stop, 'to_stop', q.to_stop, 'depart_at', q.depart_at,
               'seats', public._request_seats(q), 'self', q.self, 'note', q.note, 'status', q.status,
               'child_names', (select coalesce(jsonb_agg(c.name order by c.name), '[]'::jsonb) from public.children c where c.id = any (q.child_ids)),
               'ride_id', q.ride_id, 'ride_status', r.status, 'ride_depart_at', r.depart_at, 'driver_name', d.name)
             order by q.depart_at)
      from public.ride_requests q left join public.rides r on r.id = q.ride_id left join public.profiles d on d.id = r.driver_id
      where q.user_id = u.id and q.status <> 'withdrawn' and q.depart_at > now() - interval '12 hours'), '[]'::jsonb));
end $$;

-- Elterntaxi nimmt die Kinder eines Gesuchs mit: entweder in einer eigenen bestehenden Fahrt (p_ride_id)
-- oder in einer neuen Fahrt (Zeit und Plätze wählbar). Die Kinder werden direkt eingebucht.
create function public.offer_for_request(p_request_id bigint, p_ride_id bigint default null, p_seats int default null,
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
    if exists (select 1 from public.bookings where ride_id = r.id and booked_by = q.user_id
               and (child_id = any (q.child_ids) or (child_id is null and q.self))) then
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

-- Für ein Gesuch angelegte Fahrten melden sich selbst (siehe offer_for_request)
create or replace function public._on_rides_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.rides; w uuid;
begin
  for r in select * from new_rows where series_id is null and request_id is null and status = 'open' loop
    for w in select public._watchers(r.driver_id, r.from_stop, r.to_stop) loop
      perform public._notify(w, 'new_ride', 'Neue Fahrt: ' || r.seats || case when r.seats = 1 then ' Platz frei' else ' Plätze frei' end,
        public._ride_label(r) || E'\n' || 'Fahrer: ' || (select name from public.profiles where id = r.driver_id), './#/');
    end loop;
  end loop;
  return null;
end $$;

-- Bucht der Fahrer selbst (Gesuch angenommen), braucht er keine Nachricht über die eigene Buchung
create or replace function public._on_bookings_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record;
begin
  for x in
    select r, p.name parent_name,
           string_agg(coalesce(c.name, p.name), ', ' order by nb.id) who, count(*) n,
           r.seats - (select count(*) from public.bookings b where b.ride_id = r.id) free
    from new_rows nb join public.rides r on r.id = nb.ride_id
    join public.profiles p on p.id = nb.booked_by left join public.children c on c.id = nb.child_id
    where r.driver_id is distinct from auth.uid()
    group by r.*, r.id, r.seats, p.id, p.name
  loop
    perform public._notify((x.r).driver_id, 'booking', 'Neue Buchung: ' || x.who,
      public._ride_label(x.r) || E'\n' || case when x.free > 0 then 'Noch ' || x.free || ' frei.' else 'Dein Auto ist jetzt voll.' end
      || ' Gebucht von ' || x.parent_name || '.');
  end loop;
  return null;
end $$;

-- ---------- Ausführungsrechte ----------
revoke execute on function public.handle_new_user_privacy(), public.accept_privacy(text), public.delete_my_account(),
  public._request_seats(public.ride_requests), public._request_label(public.ride_requests),
  public.create_request(text, text, timestamptz, bigint[], boolean, text), public.withdraw_request(bigint),
  public.list_requests(), public.offer_for_request(bigint, bigint, int, timestamptz)
from public, anon, authenticated;
grant execute on function public.accept_privacy(text), public.delete_my_account(),
  public.create_request(text, text, timestamptz, bigint[], boolean, text), public.withdraw_request(bigint),
  public.list_requests(), public.offer_for_request(bigint, bigint, int, timestamptz)
to authenticated;
