-- Benachrichtigungen: in der App (Glocke), als Push aufs Handy und auf Wunsch per E-Mail.
-- Die Datenbank legt bei jedem Ereignis eine Zeile in "notifications" an (Trigger unten).
-- Danach stößt sie die Edge Function "send-notifications" an, die Push und E-Mail verschickt.

-- ---------- Interne Einstellungen (nicht über die API erreichbar) ----------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create table private.settings (key text primary key, value text not null);
-- Werte werden beim Einrichten per SQL gesetzt (siehe README): notify_url, notify_secret,
-- vapid_public_key, vapid_private_jwk, vapid_subject

do $$ begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net nicht verfügbar – Push/E-Mail werden nicht automatisch angestoßen.';
end $$;

-- ---------- Tabellen ----------
alter table public.profiles
  add column notify_email     boolean not null default false,
  add column notify_new_rides boolean not null default true,
  add column watch_stops      text[];   -- NULL = Einstiegshaltestellen der eigenen Kinder

create table public.notifications (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text not null,
  url         text,
  created_at  timestamptz not null default now(),
  read_at     timestamptz,
  sent_at     timestamptz     -- an Push/E-Mail übergeben
);
create index on public.notifications (user_id, created_at desc);
create index notifications_unsent on public.notifications (id) where sent_at is null;

create table public.push_subscriptions (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);

alter table public.notifications      enable row level security;
alter table public.push_subscriptions enable row level security;
revoke all on public.notifications, public.push_subscriptions from anon, authenticated;

-- ---------- Texte ----------
create function public._ride_label(r public.rides) returns text
language sql stable security definer set search_path = '' as $$
  select (array['Mo','Di','Mi','Do','Fr','Sa','So'])[extract(isodow from r.depart_at at time zone 'Europe/Berlin')::int] || ' '
    || to_char(r.depart_at at time zone 'Europe/Berlin', 'DD.MM., HH24:MI') || ' · '
    || (select name from public.stops where id = r.from_stop) || ' → ' || (select name from public.stops where id = r.to_stop)
$$;

create function public._first_name(p_name text) returns text
language sql immutable set search_path = '' as $$ select split_part(btrim(p_name), ' ', 1) $$;

create function public._notify(p_user uuid, p_kind text, p_title text, p_body text, p_url text default './#/meine') returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (user_id, kind, title, body, url)
  select p.id, p_kind, left(p_title, 120), left(p_body, 500), p_url
  from public.profiles p where p.id = p_user and p.status = 'active'
$$;

-- Nach neuen Benachrichtigungen die Edge Function anstoßen (läuft erst nach dem Commit)
create function public._kick_notifier() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  if to_regnamespace('net') is null then return null; end if;
  select value into v_url from private.settings where key = 'notify_url';
  select value into v_secret from private.settings where key = 'notify_secret';
  if v_url is null then return null; end if;
  execute 'select net.http_post(url := $1, body := $2, headers := $3)'
    using v_url, '{}'::jsonb, jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', coalesce(v_secret, ''));
  return null;
exception when others then
  raise warning 'Benachrichtigung konnte nicht angestoßen werden: %', sqlerrm;
  return null;
end $$;

create trigger notifications_kick after insert on public.notifications
  for each statement execute function public._kick_notifier();

-- ---------- Ereignisse ----------
-- Neue Buchung -> Fahrer
create function public._on_bookings_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record;
begin
  for x in
    select r, p.name parent_name,
           string_agg(coalesce(c.name, p.name), ', ' order by nb.id) who, count(*) n,
           r.seats - (select count(*) from public.bookings b where b.ride_id = r.id) free
    from new_rows nb join public.rides r on r.id = nb.ride_id
    join public.profiles p on p.id = nb.booked_by left join public.children c on c.id = nb.child_id
    group by r.*, r.id, r.seats, p.id, p.name
  loop
    perform public._notify((x.r).driver_id, 'booking', 'Neue Buchung: ' || x.who,
      public._ride_label(x.r) || E'\n' || case when x.free > 0 then 'Noch ' || x.free || ' frei.' else 'Dein Auto ist jetzt voll.' end
      || ' Gebucht von ' || x.parent_name || '.');
  end loop;
  return null;
end $$;
create trigger bookings_notify_insert after insert on public.bookings
  referencing new table as new_rows for each statement execute function public._on_bookings_insert();

-- Storniert -> Fahrer; vom Fahrer entfernt -> Eltern
create function public._on_bookings_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record; v_me uuid := auth.uid();
begin
  if v_me is null then return null; end if;
  for x in
    select r, ob.booked_by, p.name parent_name, string_agg(coalesce(c.name, p.name), ', ' order by ob.id) who
    from old_rows ob join public.rides r on r.id = ob.ride_id
    join public.profiles p on p.id = ob.booked_by left join public.children c on c.id = ob.child_id
    where r.status = 'open' and r.depart_at > now()
    group by r.*, r.id, ob.booked_by, p.name
  loop
    if v_me = x.booked_by then
      perform public._notify((x.r).driver_id, 'unbooked', 'Buchung storniert: ' || x.who,
        public._ride_label(x.r) || E'\n' || x.parent_name || ' hat storniert. Der Platz ist wieder frei.');
    elsif v_me = (x.r).driver_id then
      perform public._notify(x.booked_by, 'removed', 'Nicht mehr eingebucht: ' || x.who,
        public._ride_label(x.r) || E'\n' || 'Der Fahrer hat die Buchung entfernt. Bitte such dir eine andere Fahrt.', './#/');
    end if;
  end loop;
  return null;
end $$;
create trigger bookings_notify_delete after delete on public.bookings
  referencing old table as old_rows for each statement execute function public._on_bookings_delete();

-- Fahrt(en) abgesagt -> alle Gebuchten (bei mehreren Terminen eine Sammelnachricht)
create function public._on_rides_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record; r public.rides;
begin
  for x in
    select b.booked_by, count(distinct nr.id) n, (array_agg(nr.id order by nr.depart_at))[1] first_id, min(nr.cancel_reason) reason
    from new_rows nr join old_rows o on o.id = nr.id
    join public.bookings b on b.ride_id = nr.id
    where o.status = 'open' and nr.status = 'cancelled' and nr.depart_at > now()
    group by b.booked_by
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
create trigger rides_notify_cancel after update on public.rides
  referencing old table as old_rows new table as new_rows for each statement execute function public._on_rides_cancel();

-- Wer bekommt Hinweise auf neue Fahrten? Aktive Nutzer, die zuschauen, deren Haltestellen betroffen sind
create function public._watchers(p_driver uuid, p_from text, p_to text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p
  where p.status = 'active' and p.notify_new_rides and p.id <> p_driver
    and coalesce(p.watch_stops, array(select c.home_stop from public.children c
          where c.parent_id = p.id and c.status = 'active' and c.home_stop is not null)) && array[p_from, p_to]
$$;

-- Neue einzelne Fahrt -> Eltern an diesen Haltestellen
create function public._on_rides_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.rides; w uuid;
begin
  for r in select * from new_rows where series_id is null and status = 'open' loop
    for w in select public._watchers(r.driver_id, r.from_stop, r.to_stop) loop
      perform public._notify(w, 'new_ride', 'Neue Fahrt: ' || r.seats || case when r.seats = 1 then ' Platz frei' else ' Plätze frei' end,
        public._ride_label(r) || E'\n' || 'Fahrer: ' || (select name from public.profiles where id = r.driver_id), './#/');
    end loop;
  end loop;
  return null;
end $$;
create trigger rides_notify_insert after insert on public.rides
  referencing new table as new_rows for each statement execute function public._on_rides_insert();

-- Neue regelmäßige Fahrt -> Eltern an diesen Haltestellen (einmal, nicht für jeden Termin)
create function public._on_series_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w uuid; v_days text;
begin
  select case when new.weekdays = array[1,2,3,4,5] then 'Mo–Fr' when cardinality(new.weekdays) = 7 then 'täglich'
    else array_to_string(array(select (array['Mo','Di','Mi','Do','Fr','Sa','So'])[d] from unnest(new.weekdays) d), ', ') end
    into v_days;
  for w in select public._watchers(new.driver_id, new.from_stop, new.to_stop) loop
    perform public._notify(w, 'new_series', 'Neue regelmäßige Fahrt',
      v_days || ', ' || to_char(new.depart_time, 'HH24:MI') || ' · ' || (select name from public.stops where id = new.from_stop)
      || ' → ' || (select name from public.stops where id = new.to_stop) || E'\n'
      || 'Fahrer: ' || (select name from public.profiles where id = new.driver_id) || ', ' || new.seats || ' Plätze', './#/');
  end loop;
  return null;
end $$;
create trigger series_notify_insert after insert on public.ride_series
  for each row execute function public._on_series_insert();

-- Abholbestätigung -> Eltern
create function public._on_checkin() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.rides; v_who text;
begin
  if new.child_id is null then return null; end if;
  select * into r from public.rides where id = new.ride_id;
  select public._first_name(name) into v_who from public.children where id = new.child_id;
  if old.picked_up_at is null and new.picked_up_at is not null and new.arrived_at is null then
    perform public._notify(new.booked_by, 'picked_up', v_who || ' ist eingestiegen',
      'Um ' || to_char(new.picked_up_at at time zone 'Europe/Berlin', 'HH24:MI') || ' bei '
      || (select name from public.profiles where id = r.driver_id) || E'.\n' || public._ride_label(r));
  elsif old.arrived_at is null and new.arrived_at is not null then
    perform public._notify(new.booked_by, 'arrived', v_who || ' ist angekommen',
      'Um ' || to_char(new.arrived_at at time zone 'Europe/Berlin', 'HH24:MI') || ' an der Haltestelle '
      || (select name from public.stops where id = r.to_stop) || '.');
  end if;
  return null;
end $$;
create trigger bookings_notify_checkin after update of picked_up_at, arrived_at on public.bookings
  for each row execute function public._on_checkin();

-- Freigabe durch zwei Admins -> Eltern
create function public._on_approved() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'profiles' then
    perform public._notify(new.id, 'approved', 'Dein Konto ist freigegeben',
      'Zwei Admins haben deine Angaben geprüft. Du kannst jetzt Fahrten buchen' || case when new.is_driver then ' und anbieten.' else '.' end, './#/');
  else
    perform public._notify(new.parent_id, 'approved', public._first_name(new.name) || ' ist freigegeben',
      'Du kannst ' || public._first_name(new.name) || ' jetzt in Fahrten einbuchen.', './#/');
  end if;
  return null;
end $$;
create trigger profiles_notify_approved after update of status on public.profiles
  for each row when (old.status = 'pending' and new.status = 'active') execute function public._on_approved();
create trigger children_notify_approved after update of status on public.children
  for each row when (old.status = 'pending' and new.status = 'active') execute function public._on_approved();

-- ---------- Für die App ----------
create or replace function public.me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles;
begin
  select * into u from public.profiles where id = auth.uid();
  if u.id is null then return jsonb_build_object('user', null); end if;
  return jsonb_build_object('user', public._public_user(u),
    'children', coalesce((select jsonb_agg(public._child_json(c) order by c.name) from public.children c where c.parent_id = u.id), '[]'::jsonb),
    'notify', jsonb_build_object('email', u.notify_email, 'new_rides', u.notify_new_rides, 'watch_stops', u.watch_stops,
      'unread', (select count(*) from public.notifications n where n.user_id = u.id and n.read_at is null),
      'push_devices', (select count(*) from public.push_subscriptions s where s.user_id = u.id)));
end $$;

create function public.my_notifications() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'title', title, 'body', body, 'url', url,
      'created_at', created_at, 'read', read_at is not null) order by created_at desc)
    from (select * from public.notifications where user_id = u.id order by created_at desc limit 50) n), '[]'::jsonb);
end $$;

create function public.mark_notifications_read() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  update public.notifications set read_at = now() where user_id = u.id and read_at is null;
  return jsonb_build_object('ok', true);
end $$;

create function public.update_notify_settings(p_email boolean, p_new_rides boolean, p_watch_stops text[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me();
  v_stops text[] := array(select distinct s from unnest(p_watch_stops) s where s in (select id from public.stops));
begin
  update public.profiles set notify_email = coalesce(p_email, false), notify_new_rides = coalesce(p_new_rides, true),
    watch_stops = case when p_watch_stops is null then null else v_stops end
  where id = u.id;
  return jsonb_build_object('ok', true);
end $$;

create function public.push_public_key() returns text
language sql stable security definer set search_path = '' as $$
  select value from private.settings where key = 'vapid_public_key'
$$;

create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 or coalesce(p_p256dh, '') = '' or coalesce(p_auth, '') = '' then
    raise exception 'Ungültige Push-Anmeldung.';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (u.id, p_endpoint, left(p_p256dh, 200), left(p_auth, 100), public._clean(p_user_agent, 200))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    user_agent = excluded.user_agent, created_at = now();
  return jsonb_build_object('ok', true);
end $$;

create function public.delete_push_subscription(p_endpoint text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = u.id;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Für die Edge Function (nur mit geheimem Schlüssel) ----------
create function public._notifier_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from private.settings
$$;

-- Holt alle noch nicht verschickten Benachrichtigungen samt Empfängerdaten und markiert sie als verschickt
create function public._claim_notifications() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  delete from public.notifications where created_at < now() - interval '60 days';
  with c as (
    update public.notifications n set sent_at = now()
    where n.id in (select id from public.notifications where sent_at is null order by id limit 200 for update skip locked)
    returning n.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'title', c.title, 'body', c.body, 'url', c.url,
      'email', case when p.notify_email then p.email end, 'name', p.name,
      'subscriptions', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'keys',
          jsonb_build_object('p256dh', s.p256dh, 'auth', s.auth))) from public.push_subscriptions s where s.user_id = c.user_id), '[]'::jsonb))
    order by c.id), '[]'::jsonb) into v
  from c join public.profiles p on p.id = c.user_id;
  return v;
end $$;

create function public._drop_push_subscription(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint
$$;

-- ---------- Ausführungsrechte ----------
revoke execute on function public._ride_label(public.rides), public._first_name(text), public._notify(uuid, text, text, text, text),
  public._kick_notifier(), public._on_bookings_insert(), public._on_bookings_delete(), public._on_rides_cancel(),
  public._watchers(uuid, text, text), public._on_rides_insert(), public._on_series_insert(), public._on_checkin(), public._on_approved(),
  public.my_notifications(), public.mark_notifications_read(), public.update_notify_settings(boolean, boolean, text[]),
  public.push_public_key(), public.save_push_subscription(text, text, text, text), public.delete_push_subscription(text),
  public._notifier_config(), public._claim_notifications(), public._drop_push_subscription(text)
from public, anon, authenticated;
grant execute on function public.my_notifications(), public.mark_notifications_read(),
  public.update_notify_settings(boolean, boolean, text[]), public.push_public_key(),
  public.save_push_subscription(text, text, text, text), public.delete_push_subscription(text)
to authenticated;
grant execute on function public._notifier_config(), public._claim_notifications(), public._drop_push_subscription(text) to service_role;
