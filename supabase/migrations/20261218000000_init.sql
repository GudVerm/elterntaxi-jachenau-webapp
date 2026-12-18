-- Elterntaxi Jachenau: Datenbank, Zugriffsregeln und Geschäftslogik für Supabase.
-- Alle Tabellen sind per Row Level Security gesperrt. Die App greift nur über die
-- Funktionen unten zu (security definer), die Anmeldung, Freigabe-Status und Rechte prüfen.

-- ---------- Tabellen ----------
create table public.stops (
  id        text primary key,
  name      text not null,
  lat       double precision not null,
  lon       double precision not null,
  jachenau  boolean not null default false,  -- liegt im Gemeindegebiet Jachenau
  sort      int not null
);

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  name        text not null,
  email       text not null,
  phone       text not null,
  role        text not null default 'parent' check (role in ('parent', 'admin')),
  is_driver   boolean not null default true,
  status      text not null default 'pending' check (status in ('pending', 'active', 'rejected', 'disabled')),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);

create table public.children (
  id            bigint generated always as identity primary key,
  parent_id     uuid not null references public.profiles (id) on delete cascade,
  name          text not null,
  school_class  text,
  home_stop     text references public.stops (id),
  status        text not null default 'pending' check (status in ('pending', 'active', 'rejected', 'disabled')),
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now()
);
create index on public.children (parent_id);

-- Vier-Augen-Prinzip: jede Freigabe/Ablehnung eines Admins wird protokolliert
create table public.approvals (
  id           bigint generated always as identity primary key,
  entity_type  text not null check (entity_type in ('user', 'child')),
  entity_id    text not null,
  admin_id     uuid not null references public.profiles (id) on delete cascade,
  decision     text not null check (decision in ('approve', 'reject')),
  comment      text,
  created_at   timestamptz not null default now(),
  unique (entity_type, entity_id, admin_id)
);

create table public.rides (
  id          bigint generated always as identity primary key,
  driver_id   uuid not null references public.profiles (id) on delete cascade,
  from_stop   text not null references public.stops (id),
  to_stop     text not null references public.stops (id),
  depart_at   timestamptz not null,
  seats       int not null check (seats between 1 and 8),
  note        text,
  status      text not null default 'open' check (status in ('open', 'cancelled')),
  created_at  timestamptz not null default now()
);
create index on public.rides (depart_at);

-- Eine Buchung = ein Sitzplatz. child_id NULL = die buchende Person fährt selbst mit.
create table public.bookings (
  id          bigint generated always as identity primary key,
  ride_id     bigint not null references public.rides (id) on delete cascade,
  booked_by   uuid not null references public.profiles (id) on delete cascade,
  child_id    bigint references public.children (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create unique index bookings_child_unique on public.bookings (ride_id, child_id) where child_id is not null;
create unique index bookings_self_unique on public.bookings (ride_id, booked_by) where child_id is null;
create index on public.bookings (booked_by);

-- ---------- Zugriff: alles gesperrt, außer Haltestellen lesen ----------
alter table public.stops     enable row level security;
alter table public.profiles  enable row level security;
alter table public.children  enable row level security;
alter table public.approvals enable row level security;
alter table public.rides     enable row level security;
alter table public.bookings  enable row level security;
revoke all on public.profiles, public.children, public.approvals, public.rides, public.bookings from anon, authenticated;
revoke all on public.stops from anon, authenticated;
grant select on public.stops to anon, authenticated;
create policy "Haltestellen sind öffentlich" on public.stops for select to anon, authenticated using (true);

insert into public.stops (id, name, lat, lon, jachenau, sort) values
  ('lenggries-schule', 'Lenggries, Schule', 47.6819971, 11.581974, false, 1),
  ('lenggries-bahnhof', 'Lenggries, Bahnhof', 47.680286, 11.5740603, false, 2),
  ('hirschbachbruecke', 'Hirschbachbrücke', 47.6731755, 11.5814644, false, 3),
  ('alpenrose', 'Lenggries, Alpenrose/Wegscheider Str.', 47.6818479, 11.5704371, false, 4),
  ('brauneckbahn', 'Lenggries, Brauneckbahn', 47.6762969, 11.5544942, false, 5),
  ('abzw-kotalm', 'Wegscheid, Abzw. Kotalm', 47.6643162, 11.5754901, false, 6),
  ('wegscheid-mitte', 'Wegscheid, Mitte', 47.6632129, 11.5773813, false, 7),
  ('pfaffensteffl', 'Pfaffensteffl', 47.6610271, 11.5791677, false, 8),
  ('bretonenbruecke', 'Bretonenbrücke', 47.6575923, 11.5807003, false, 9),
  ('langeneck', 'Langeneck', 47.6505664, 11.5817909, false, 10),
  ('leger', 'Leger', 47.6397903, 11.5765936, false, 11),
  ('letten', 'Letten', 47.6296477, 11.529005, false, 12),
  ('tannern', 'Tannern', 47.6278373, 11.5165858, true, 13),
  ('orth', 'Orth', 47.6184886, 11.5033078, true, 14),
  ('petern', 'Petern', 47.6154543, 11.4993558, true, 15),
  ('hinterbichl', 'Hinterbichl', 47.6103486, 11.4881182, true, 16),
  ('hoefen', 'Höfen', 47.6076803, 11.4839356, true, 17),
  ('baecker', 'Bäcker', 47.6041684, 11.4671068, true, 18),
  ('wieden', 'Wieden', 47.6029445, 11.4513604, true, 19),
  ('laich', 'Laich', 47.6045352, 11.4408813, true, 20),
  ('jachenau-post', 'Jachenau, Post', 47.6058154, 11.434223, true, 21),
  ('jachenau-muehle', 'Jachenau, Mühle', 47.5991739, 11.4241671, true, 22),
  ('niedernach', 'Niedernach', 47.5864504, 11.3949086, true, 23),
  ('einsiedl', 'Einsiedl', 47.5710232, 11.3047868, true, 24)
;

-- ---------- Hilfsfunktionen ----------
create function public._clean(v text, max int) returns text
language sql immutable set search_path = '' as $$
  select nullif(left(btrim(coalesce(v, '')), max), '')
$$;

create function public._validate_person(p_name text, p_email text, p_phone text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_name is null or array_length(regexp_split_to_array(btrim(p_name), '\s+'), 1) < 2 then
    raise exception 'Bitte vollständigen Vor- und Nachnamen angeben.';
  end if;
  if p_email is null or p_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then
    raise exception 'Bitte eine gültige E-Mail-Adresse angeben.';
  end if;
  if p_phone is null or p_phone !~ '^\+?[0-9 ()/-]{6,25}$' then
    raise exception 'Bitte eine gültige Telefonnummer angeben.';
  end if;
end $$;

create function public._validate_stop(p_stop text, p_label text) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_stop is not null and not exists (select 1 from public.stops where id = p_stop) then
    raise exception 'Unbekannte Haltestelle (%).', p_label;
  end if;
end $$;

-- angemeldeter, nicht gesperrter Nutzer
create function public._me() returns public.profiles
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles;
begin
  select * into u from public.profiles where id = auth.uid();
  if u.id is null or u.status in ('disabled', 'rejected') then
    raise exception 'Bitte anmelden.' using errcode = '28000';
  end if;
  return u;
end $$;

create function public._me_active() returns public.profiles
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  if u.status <> 'active' then
    raise exception 'Dein Konto wartet noch auf die Freigabe durch zwei Admins.' using errcode = '42501';
  end if;
  return u;
end $$;

create function public._me_admin() returns public.profiles
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  if u.status <> 'active' or u.role <> 'admin' then
    raise exception 'Nur für Admins.' using errcode = '42501';
  end if;
  return u;
end $$;

create function public._public_user(u public.profiles) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email, 'phone', u.phone, 'role', u.role,
    'is_driver', u.is_driver, 'status', u.status, 'created_at', u.created_at)
$$;

create function public._insert_child(p_parent uuid, p_name text, p_class text, p_stop text, p_created_by uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  if p_name is null then raise exception 'Bitte den Namen des Kindes angeben.'; end if;
  perform public._validate_stop(p_stop, 'Kind');
  insert into public.children (parent_id, name, school_class, home_stop, created_by)
  values (p_parent, p_name, p_class, p_stop, p_created_by) returning id into v_id;
  return v_id;
end $$;

-- ---------- Registrierung: Profil + Kinder aus den Anmeldedaten ----------
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  m jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_name text := public._clean(m ->> 'name', 100);
  v_phone text := public._clean(m ->> 'phone', 30);
  c jsonb;
begin
  perform public._validate_person(v_name, lower(new.email), v_phone);
  insert into public.profiles (id, name, email, phone, is_driver)
  values (new.id, v_name, lower(new.email), v_phone, coalesce((m ->> 'is_driver')::boolean, false));
  if jsonb_typeof(m -> 'children') = 'array' then
    for c in select value from jsonb_array_elements(m -> 'children') limit 10 loop
      if public._clean(c ->> 'name', 100) is not null then
        perform public._insert_child(new.id, public._clean(c ->> 'name', 100), public._clean(c ->> 'school_class', 30),
          public._clean(c ->> 'home_stop', 50), new.id);
      end if;
    end loop;
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- E-Mail-Änderungen im Profil nachziehen
create function public.handle_user_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = lower(new.email) where id = new.id;
  return new;
end $$;

create trigger on_auth_user_email after update of email on auth.users
  for each row execute function public.handle_user_email();

-- ---------- Konto ----------
create function public.me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles;
begin
  select * into u from public.profiles where id = auth.uid();
  if u.id is null then return jsonb_build_object('user', null); end if;
  return jsonb_build_object('user', public._public_user(u), 'children', coalesce((
    select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'school_class', school_class, 'home_stop', home_stop, 'status', status) order by name)
    from public.children where parent_id = u.id), '[]'::jsonb));
end $$;

create function public.add_child(p_name text, p_school_class text default null, p_home_stop text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  return jsonb_build_object('ok', true, 'id', public._insert_child(u.id, public._clean(p_name, 100),
    public._clean(p_school_class, 30), public._clean(p_home_stop, 50), u.id));
end $$;

-- ---------- Fahrten ----------
create function public._ride_json(r public.rides, p_me uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(r) || jsonb_build_object(
    'driver_name', (select name from public.profiles where id = r.driver_id),
    'booked', b.n, 'free', r.seats - b.n, 'own', r.driver_id = p_me)
  from (select count(*)::int n from public.bookings where ride_id = r.id) b
$$;

-- Übersicht: nur offene, zukünftige Fahrten mit freien Plätzen
create function public.list_rides() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  return coalesce((
    select jsonb_agg(j || jsonb_build_object('i_booked',
             exists (select 1 from public.bookings b where b.ride_id = (j ->> 'id')::bigint and b.booked_by = u.id))
           order by j ->> 'depart_at')
    from (
      select public._ride_json(r, u.id) j
      from public.rides r join public.profiles d on d.id = r.driver_id
      where r.status = 'open' and r.depart_at > now() and d.status = 'active'
    ) x
    where (j ->> 'free')::int > 0), '[]'::jsonb);
end $$;

create function public.create_ride(p_from_stop text, p_to_stop text, p_depart_at timestamptz, p_seats int, p_note text default null)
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
  insert into public.rides (driver_id, from_stop, to_stop, depart_at, seats, note)
  values (u.id, v_from, v_to, p_depart_at, p_seats, public._clean(p_note, 300)) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create function public.cancel_ride(p_ride_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); r public.rides;
begin
  select * into r from public.rides where id = p_ride_id;
  if r.id is null then raise exception 'Fahrt nicht gefunden.'; end if;
  if r.driver_id <> u.id and u.role <> 'admin' then raise exception 'Nur der Fahrer kann die Fahrt absagen.'; end if;
  update public.rides set status = 'cancelled' where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

create function public.book_ride(p_ride_id bigint, p_child_ids bigint[] default '{}', p_self boolean default false) returns jsonb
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
    if c.id is null or c.parent_id <> u.id then raise exception 'Du kannst nur deine eigenen Kinder einbuchen.'; end if;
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

create function public.cancel_booking(p_booking_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); v_by uuid; v_driver uuid;
begin
  select b.booked_by, r.driver_id into v_by, v_driver
  from public.bookings b join public.rides r on r.id = b.ride_id where b.id = p_booking_id;
  if v_by is null then raise exception 'Buchung nicht gefunden.'; end if;
  if v_by <> u.id and v_driver <> u.id then raise exception 'Keine Berechtigung.'; end if;
  delete from public.bookings where id = p_booking_id;
  return jsonb_build_object('ok', true);
end $$;

-- Meine Fahrten (als Fahrer) und meine Buchungen (als Mitfahrer), inkl. Kontaktdaten
create function public.my_rides() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); v_since timestamptz := now() - interval '12 hours';
begin
  return jsonb_build_object(
    'driving', coalesce((
      select jsonb_agg(public._ride_json(r, u.id) || jsonb_build_object('passengers', coalesce((
          select jsonb_agg(jsonb_build_object('id', b.id, 'child_id', b.child_id, 'child_name', c.name,
                   'parent_name', p.name, 'parent_phone', p.phone) order by b.id)
          from public.bookings b join public.profiles p on p.id = b.booked_by
          left join public.children c on c.id = b.child_id
          where b.ride_id = r.id), '[]'::jsonb)) order by r.depart_at)
      from public.rides r where r.driver_id = u.id and r.depart_at > v_since), '[]'::jsonb),
    'booked', coalesce((
      select jsonb_agg(jsonb_build_object('booking_id', b.id, 'child_id', b.child_id, 'child_name', c.name,
               'ride_id', r.id, 'from_stop', r.from_stop, 'to_stop', r.to_stop, 'depart_at', r.depart_at,
               'status', r.status, 'note', r.note, 'driver_name', d.name, 'driver_phone', d.phone) order by r.depart_at, b.id)
      from public.bookings b join public.rides r on r.id = b.ride_id join public.profiles d on d.id = r.driver_id
      left join public.children c on c.id = b.child_id
      where b.booked_by = u.id and r.depart_at > v_since), '[]'::jsonb));
end $$;

-- Statistik für die Startseite. "Organisiert" = nicht abgesagt und mindestens ein Platz gebucht.
-- Zahlen sind öffentlich, Vornamen der fleißigsten Fahrer nur für freigegebene Nutzer.
create function public.stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v jsonb;
  v_active boolean := exists (select 1 from public.profiles where id = auth.uid() and status = 'active');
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

-- ---------- Admin: Vier-Augen-Prinzip ----------
create function public._approvals_for(p_type text, p_id text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('decision', a.decision, 'comment', a.comment, 'created_at', a.created_at,
           'admin_name', u.name, 'admin_id', a.admin_id) order by a.id), '[]'::jsonb)
  from public.approvals a join public.profiles u on u.id = a.admin_id
  where a.entity_type = p_type and a.entity_id = p_id
$$;

create function public.admin_overview() returns jsonb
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
            from public.children ch join public.profiles p on p.id = ch.parent_id) s), '[]'::jsonb));
end $$;

-- Admin legt Kind an -> Erstfreigabe durch den anlegenden Admin, zweite Freigabe durch anderen Admin
create function public.admin_create_child(p_parent_id uuid, p_name text, p_school_class text default null, p_home_stop text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me public.profiles := public._me_admin(); v_id bigint;
begin
  if not exists (select 1 from public.profiles where id = p_parent_id) then raise exception 'Bitte ein Elternteil auswählen.'; end if;
  v_id := public._insert_child(p_parent_id, public._clean(p_name, 100), public._clean(p_school_class, 30), public._clean(p_home_stop, 50), me.id);
  if p_parent_id <> me.id then
    insert into public.approvals (entity_type, entity_id, admin_id, decision, comment) values ('child', v_id::text, me.id, 'approve', 'angelegt');
  end if;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- Deaktivieren ist eine Schutzmaßnahme und braucht daher nur einen Admin
create function public.admin_disable(p_type text, p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me public.profiles := public._me_admin();
begin
  if p_type = 'user' then
    if p_id::uuid = me.id then raise exception 'Du kannst dich nicht selbst deaktivieren.'; end if;
    update public.profiles set status = 'disabled' where id = p_id::uuid;
  elsif p_type = 'child' then
    update public.children set status = 'disabled' where id = p_id::bigint;
  else
    raise exception 'Unbekannter Typ.';
  end if;
  if not found then raise exception 'Eintrag nicht gefunden.'; end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.admin_decide(p_type text, p_id text, p_decision text, p_comment text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me public.profiles := public._me_admin();
  v_status text; v_subject uuid; v_new text := 'pending'; n int;
begin
  if p_decision not in ('approve', 'reject') then raise exception 'Unbekannte Aktion.'; end if;
  if p_type = 'user' then
    select status, id into v_status, v_subject from public.profiles where id = p_id::uuid for update;
  elsif p_type = 'child' then
    select status, parent_id into v_status, v_subject from public.children where id = p_id::bigint for update;
  else
    raise exception 'Unbekannter Typ.';
  end if;
  if v_status is null then raise exception 'Eintrag nicht gefunden.'; end if;
  if v_status <> 'pending' then raise exception 'Dieser Eintrag ist nicht mehr offen.'; end if;
  if v_subject = me.id then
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
    else update public.children set status = v_new where id = p_id::bigint; end if;
  end if;
  return jsonb_build_object('ok', true, 'status', v_new);
end $$;

-- Wird von der Edge Function admin-create-user (mit Service-Rolle) nach dem Anlegen des Logins aufgerufen
create function public.admin_register_created_user(p_admin uuid, p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set created_by = p_admin, role = case when p_role = 'admin' then 'admin' else 'parent' end
  where id = p_user;
  insert into public.approvals (entity_type, entity_id, admin_id, decision, comment)
  values ('user', p_user::text, p_admin, 'approve', 'angelegt');
end $$;

-- ---------- Ausführungsrechte ----------
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.me(), public.stats() to anon, authenticated;
grant execute on function
  public.add_child(text, text, text),
  public.list_rides(), public.create_ride(text, text, timestamptz, int, text), public.cancel_ride(bigint),
  public.book_ride(bigint, bigint[], boolean), public.cancel_booking(bigint), public.my_rides(),
  public.admin_overview(), public.admin_create_child(uuid, text, text, text), public.admin_disable(text, text),
  public.admin_decide(text, text, text, text)
to authenticated;
grant execute on function public.admin_register_created_user(uuid, uuid, text) to service_role;
