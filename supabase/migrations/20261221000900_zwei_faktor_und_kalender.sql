-- Zwei-Faktor-Anmeldung (Code aus einer Authenticator-App über Supabase Auth) und Kalender-Abo fürs Handy.

-- ---------- Zwei-Faktor-Anmeldung ----------
-- Supabase Auth prüft den Code und vermerkt das im Anmelde-Token (aal = 'aal2'). Durchgesetzt wird es hier:
--   * Wer die Zwei-Faktor-Anmeldung eingerichtet hat, kommt ohne Code an keine Daten.
--   * Admin-Rechte gibt es nur mit eingerichteter Zwei-Faktor-Anmeldung und eingegebenem Code.
create function public._has_2fa(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.mfa_factors where user_id = p_user and status = 'verified')
$$;

create function public._code_entered() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
$$;

create function public._second_step_ok(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public._code_entered() or not public._has_2fa(p_user)
$$;

create function public._require_second_step(p_user uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public._second_step_ok(p_user) then
    raise exception 'Bitte zuerst den Code aus deiner Authenticator-App eingeben.' using errcode = '28000';
  end if;
end $$;

create or replace function public._me() returns public.profiles
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles;
begin
  select * into u from public.profiles where id = auth.uid();
  if u.id is null or u.status in ('disabled', 'rejected') then
    raise exception 'Bitte anmelden.' using errcode = '28000';
  end if;
  perform public._require_second_step(u.id);
  -- Admins ohne Zwei-Faktor-Anmeldung haben nur die Rechte normaler Eltern (z. B. keine fremden Fahrten absagen)
  if u.role = 'admin' and not (public._has_2fa(u.id) and public._code_entered()) then u.role := 'parent'; end if;
  return u;
end $$;

create or replace function public._me_admin() returns public.profiles
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  if u.status = 'active' and u.role = 'admin' then return u; end if;
  if u.status = 'active' and exists (select 1 from public.profiles where id = u.id and role = 'admin') then
    raise exception 'Der Admin-Bereich braucht die Zwei-Faktor-Anmeldung. Bitte richte sie zuerst im Profil ein.' using errcode = '42501';
  end if;
  raise exception 'Nur für Admins.' using errcode = '42501';
end $$;

create or replace function public.me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles;
begin
  select * into u from public.profiles where id = auth.uid();
  if u.id is null then return jsonb_build_object('user', null); end if;
  -- Passwort stimmt, aber der Code aus der Authenticator-App fehlt noch: keine Daten herausgeben
  if not public._second_step_ok(u.id) then return jsonb_build_object('user', null, 'code_needed', true); end if;
  return jsonb_build_object('user', public._public_user(u),
    'children', coalesce((select jsonb_agg(public._child_json(c) order by c.name) from public.children c where c.parent_id = u.id), '[]'::jsonb),
    'two_factor', public._has_2fa(u.id),
    'privacy', jsonb_build_object('accepted_at', u.privacy_accepted_at, 'version', u.privacy_version),
    'notify', jsonb_build_object('email', u.notify_email, 'new_rides', u.notify_new_rides, 'watch_stops', u.watch_stops,
      'unread', (select count(*) from public.notifications n where n.user_id = u.id and n.read_at is null),
      'push_devices', (select count(*) from public.push_subscriptions s where s.user_id = u.id)));
end $$;

create or replace function public.delete_my_account() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid := auth.uid(); u public.profiles;
begin
  select * into u from public.profiles where id = v_id;
  if v_id is null or u.id is null then raise exception 'Bitte anmelden.' using errcode = '28000'; end if;
  perform public._require_second_step(v_id);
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

create or replace function public.stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
  v_active boolean := exists (select 1 from public.profiles where id = auth.uid() and status = 'active') and public._second_step_ok(auth.uid());
  top jsonb;
begin
  v := jsonb_build_object(
    'rides', (select count(*) from public.rides r where r.status = 'open'
                and exists (select 1 from public.bookings b where b.ride_id = r.id)),
    'seats', (select count(*) from public.bookings b join public.rides r on r.id = b.ride_id where r.status = 'open'));
  if v_active then
    with t as (
      select p.name, count(*) rides, min(r.depart_at) first_ride,
             split_part(btrim(p.name), ' ', 1) first_name,
             regexp_replace(btrim(p.name), '^.*\s', '') last_name
      from public.rides r join public.profiles p on p.id = r.driver_id
      where r.status = 'open' and p.status = 'active'
        and exists (select 1 from public.bookings b where b.ride_id = r.id)
      group by p.id, p.name
      order by rides desc, first_ride
      limit 3)
    -- Gleiche Vornamen unterscheidbar machen: "Anna B."
    select coalesce(jsonb_agg(jsonb_build_object(
             'first_name', case when same > 1 and first_name <> last_name
                                then first_name || ' ' || left(last_name, 1) || '.' else first_name end,
             'rides', rides) order by rides desc, first_ride), '[]'::jsonb)
      into top from (select t.*, count(*) over (partition by first_name) same from t) t2;
    v := v || jsonb_build_object('top_drivers', top);
  end if;
  return v;
end $$;

-- Für die Edge Function admin-create-user: gleiche Prüfung wie im Admin-Bereich
create function public.admin_check() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me public.profiles := public._me_admin();
begin
  return jsonb_build_object('id', me.id);
end $$;

-- Wer hat die Zwei-Faktor-Anmeldung eingerichtet? (Anzeige im Admin-Bereich)
create function public.admin_two_factor() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me public.profiles := public._me_admin();
begin
  return coalesce((select jsonb_agg(p.id) from public.profiles p where public._has_2fa(p.id)), '[]'::jsonb);
end $$;

-- Handy verloren: Ein anderer Admin setzt die Zwei-Faktor-Anmeldung zurück. Alle Geräte werden abgemeldet,
-- die Person und die anderen Admins bekommen eine Nachricht. Das Passwort bleibt nötig.
create function public.admin_reset_two_factor(p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me public.profiles := public._me_admin(); v_name text; w uuid;
begin
  if p_user = me.id then raise exception 'Deine eigene Zwei-Faktor-Anmeldung änderst du im Profil.'; end if;
  select name into v_name from public.profiles where id = p_user;
  if v_name is null then raise exception 'Eintrag nicht gefunden.'; end if;
  delete from auth.mfa_factors where user_id = p_user;
  if not found then raise exception 'Hier ist keine Zwei-Faktor-Anmeldung eingerichtet.'; end if;
  delete from auth.sessions where user_id = p_user;
  perform public._notify(p_user, 'security', 'Zwei-Faktor-Anmeldung zurückgesetzt',
    me.name || ' hat sie zurückgesetzt. Du kannst dich mit deinem Passwort anmelden und sie im Profil neu einrichten. '
    || 'Warst du das nicht? Dann ändere dein Passwort und sag den Admins Bescheid.', './#/profil');
  for w in select id from public.profiles where role = 'admin' and status = 'active' and id not in (me.id, p_user) loop
    perform public._notify(w, 'security', 'Zwei-Faktor-Anmeldung zurückgesetzt', me.name || ' hat sie für ' || v_name || ' zurückgesetzt.', './#/admin?tab=eltern');
  end loop;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Kalender-Abo ----------
-- Kalender-Apps können sich nicht anmelden. Deshalb hat jeder Nutzer auf Wunsch eine geheime Adresse,
-- die nur die eigenen Fahrten liefert (ohne Telefonnummern und Hinweise). Sie lässt sich jederzeit abschalten.
create table public.calendar_feeds (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  token       text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_at  timestamptz not null default now()
);
alter table public.calendar_feeds enable row level security;
revoke all on public.calendar_feeds from anon, authenticated;

create function public.calendar_link() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  return jsonb_build_object('token', (select token from public.calendar_feeds where user_id = u.id));
end $$;

-- Einschalten bzw. neue Adresse vergeben (die alte gilt dann nicht mehr)
create function public.calendar_on() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); v text;
begin
  delete from public.calendar_feeds where user_id = u.id;
  insert into public.calendar_feeds (user_id) values (u.id) returning token into v;
  return jsonb_build_object('token', v);
end $$;

create function public.calendar_off() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  delete from public.calendar_feeds where user_id = u.id;
  return jsonb_build_object('ok', true);
end $$;

-- Liest die Edge Function "calendar". NULL = Adresse unbekannt oder Konto nicht (mehr) freigegeben.
create function public.calendar_feed(p_token text) returns jsonb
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
    where b.booked_by = v_user and r.depart_at > v_since
    group by r.id, f.name, t.name, f.lat, f.lon, d.name) x), '[]'::jsonb);
end $$;

-- ---------- Ausführungsrechte ----------
revoke execute on function public._has_2fa(uuid), public._code_entered(), public._second_step_ok(uuid), public._require_second_step(uuid),
  public.admin_check(), public.admin_two_factor(), public.admin_reset_two_factor(uuid),
  public.calendar_link(), public.calendar_on(), public.calendar_off(), public.calendar_feed(text)
from public, anon, authenticated;
grant execute on function public.admin_check(), public.admin_two_factor(), public.admin_reset_two_factor(uuid),
  public.calendar_link(), public.calendar_on(), public.calendar_off() to authenticated;
grant execute on function public.calendar_feed(text) to service_role;
