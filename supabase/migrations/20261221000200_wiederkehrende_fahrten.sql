-- Wiederkehrende Fahrten (z. B. Mo–Fr 7:15 zur Schule) und Ferienkalender Bayern.
-- Aus einer Serie werden die einzelnen Fahrten für die nächsten 14 Tage automatisch angelegt,
-- damit man sie wie jede andere Fahrt buchen kann. In Schulferien und an Feiertagen entfallen sie.

-- ---------- Ferien und Feiertage ----------
create table public.holidays (
  id          bigint generated always as identity primary key,
  name        text not null,
  start_date  date not null,
  end_date    date not null,
  created_by  uuid references public.profiles (id) on delete set null,
  check (end_date >= start_date)
);
create index on public.holidays (end_date);

-- Schulferien und unterrichtsfreie Feiertage in Bayern (Quelle: km.bayern.de, ohne Gewähr).
-- Admins können im Admin-Bereich weitere Tage ergänzen oder löschen.
insert into public.holidays (name, start_date, end_date) values
  ('Weihnachtsferien',        '2026-12-24', '2027-01-08'),
  ('Frühjahrsferien',         '2027-02-08', '2027-02-12'),
  ('Osterferien',             '2027-03-22', '2027-04-02'),
  ('Tag der Arbeit',          '2027-05-01', '2027-05-01'),
  ('Christi Himmelfahrt',     '2027-05-06', '2027-05-06'),
  ('Pfingstmontag',           '2027-05-17', '2027-05-17'),
  ('Pfingstferien',           '2027-05-18', '2027-05-28'),
  ('Sommerferien',            '2027-08-02', '2027-09-13'),
  ('Tag der Deutschen Einheit','2027-10-03', '2027-10-03'),
  ('Herbstferien',            '2027-11-01', '2027-11-05'),
  ('Buß- und Bettag',         '2027-11-17', '2027-11-17'),
  ('Weihnachtsferien',        '2027-12-24', '2028-01-07'),
  ('Frühjahrsferien',         '2028-02-28', '2028-03-03'),
  ('Osterferien',             '2028-04-10', '2028-04-21'),
  ('Tag der Arbeit',          '2028-05-01', '2028-05-01'),
  ('Christi Himmelfahrt',     '2028-05-25', '2028-05-25'),
  ('Pfingstmontag',           '2028-06-05', '2028-06-05'),
  ('Pfingstferien',           '2028-06-06', '2028-06-16'),
  ('Sommerferien',            '2028-07-31', '2028-09-11'),
  ('Tag der Deutschen Einheit','2028-10-03', '2028-10-03'),
  ('Allerheiligen',           '2028-11-01', '2028-11-01'),
  ('Buß- und Bettag',         '2028-11-22', '2028-11-22'),
  ('Weihnachten',             '2028-12-25', '2028-12-26');

create function public._holiday(p_day date) returns text
language sql stable set search_path = '' as $$
  select name from public.holidays where p_day between start_date and end_date order by start_date limit 1
$$;

-- ---------- Serien ----------
create table public.ride_series (
  id             bigint generated always as identity primary key,
  driver_id      uuid not null references public.profiles (id) on delete cascade,
  from_stop      text not null references public.stops (id),
  to_stop        text not null references public.stops (id),
  depart_time    time not null,                -- Ortszeit (Europe/Berlin)
  weekdays       int[] not null check (cardinality(weekdays) > 0 and weekdays <@ array[1,2,3,4,5,6,7]),  -- 1 = Montag
  seats          int not null check (seats between 1 and 8),
  note           text,
  skip_holidays  boolean not null default true,
  starts_on      date not null,
  ends_on        date,
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  check (ends_on is null or ends_on >= starts_on)
);
create index on public.ride_series (driver_id);

alter table public.rides add column series_id bigint references public.ride_series (id) on delete set null;
-- pro Serie und Termin nur eine Fahrt; abgesagte Termine bleiben stehen und werden nicht neu angelegt
create unique index rides_series_unique on public.rides (series_id, depart_at);

alter table public.holidays    enable row level security;
alter table public.ride_series enable row level security;
revoke all on public.holidays, public.ride_series from anon, authenticated;

-- Legt fehlende Fahrten der aktiven Serien für die nächsten 14 Tage an.
-- Wird beim Laden der Fahrtenlisten aufgerufen, so braucht es keinen Zeitplan-Dienst.
create function public._materialize_series(p_series_id bigint default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Europe/Berlin')::date;
  n int;
begin
  insert into public.rides (driver_id, from_stop, to_stop, depart_at, seats, note, series_id)
  select s.driver_id, s.from_stop, s.to_stop, (d::date + s.depart_time) at time zone 'Europe/Berlin', s.seats, s.note, s.id
  from public.ride_series s
  join public.profiles p on p.id = s.driver_id and p.status = 'active'
  cross join lateral generate_series(greatest(s.starts_on, v_today), least(coalesce(s.ends_on, v_today + 14), v_today + 14),
                                     interval '1 day') d
  where s.active and (p_series_id is null or s.id = p_series_id)
    and extract(isodow from d)::int = any (s.weekdays)
    and (not s.skip_holidays or public._holiday(d::date) is null)
    and (d::date + s.depart_time) at time zone 'Europe/Berlin' > now()
  on conflict (series_id, depart_at) do nothing;
  get diagnostics n = row_count;

  -- Nachträglich eingetragene Ferientage: noch leere Serienfahrten an diesen Tagen entfernen
  delete from public.rides r using public.ride_series s
  where r.series_id = s.id and s.skip_holidays and r.status = 'open' and r.depart_at > now()
    and public._holiday((r.depart_at at time zone 'Europe/Berlin')::date) is not null
    and not exists (select 1 from public.bookings b where b.ride_id = r.id);
  return n;
end $$;

create function public._series_json(s public.ride_series) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(s) || jsonb_build_object('upcoming', coalesce((
    select jsonb_agg(jsonb_build_object('id', r.id, 'depart_at', r.depart_at, 'status', r.status,
             'booked', (select count(*) from public.bookings b where b.ride_id = r.id)) order by r.depart_at)
    from public.rides r where r.series_id = s.id and r.depart_at > now()), '[]'::jsonb))
$$;

create function public.create_series(p_from_stop text, p_to_stop text, p_depart_time time, p_weekdays int[], p_seats int,
  p_note text default null, p_skip_holidays boolean default true, p_starts_on date default null, p_ends_on date default null)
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
  insert into public.ride_series (driver_id, from_stop, to_stop, depart_time, weekdays, seats, note, skip_holidays, starts_on, ends_on)
  values (u.id, v_from, v_to, date_trunc('minute', p_depart_time)::time, v_days, p_seats, public._clean(p_note, 300),
          coalesce(p_skip_holidays, true), v_start, p_ends_on)
  returning id into v_id;
  n := public._materialize_series(v_id);
  return jsonb_build_object('ok', true, 'id', v_id, 'rides_created', n);
end $$;

create function public.my_series() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  perform public._materialize_series();
  return coalesce((select jsonb_agg(public._series_json(s) order by s.depart_time, s.id)
    from public.ride_series s where s.driver_id = u.id and s.active
      and (s.ends_on is null or s.ends_on >= (now() at time zone 'Europe/Berlin')::date)), '[]'::jsonb);
end $$;

-- Serie beenden: alle kommenden Termine werden abgesagt
create function public.end_series(p_series_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); s public.ride_series; n int;
begin
  select * into s from public.ride_series where id = p_series_id for update;
  if s.id is null or not s.active then raise exception 'Regelmäßige Fahrt nicht gefunden.'; end if;
  if s.driver_id <> u.id and u.role <> 'admin' then raise exception 'Nur der Fahrer kann die Fahrt beenden.'; end if;
  update public.ride_series set active = false where id = s.id;
  update public.rides set status = 'cancelled' where series_id = s.id and status = 'open' and depart_at > now();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'cancelled', n);
end $$;

-- Übersicht und "Meine Fahrten" legen vorher fehlende Serienfahrten an (daher nicht mehr "stable")
create or replace function public.list_rides() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare u public.profiles := public._me_active();
begin
  perform public._materialize_series();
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

create or replace function public.my_rides() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); v_since timestamptz := now() - interval '12 hours';
begin
  perform public._materialize_series();
  return jsonb_build_object(
    'driving', coalesce((
      select jsonb_agg(public._ride_json(r, u.id) || jsonb_build_object('passengers', coalesce((
          select jsonb_agg(jsonb_build_object('id', b.id, 'child_id', b.child_id, 'child_name', c.name,
                   'parent_name', p.name, 'parent_phone', p.phone, 'needs_seat', coalesce(c.needs_seat, false),
                   'notes', c.notes, 'emergency_name', c.emergency_name, 'emergency_phone', c.emergency_phone) order by b.id)
          from public.bookings b join public.profiles p on p.id = b.booked_by
          left join public.children c on c.id = b.child_id
          where b.ride_id = r.id), '[]'::jsonb)) order by r.depart_at)
      from public.rides r where r.driver_id = u.id and r.depart_at > v_since
        -- leere Serientermine nicht einzeln auflisten, die stehen unter "Regelmäßige Fahrten"
        and (r.series_id is null or r.depart_at < now() + interval '24 hours'
             or exists (select 1 from public.bookings b where b.ride_id = r.id))), '[]'::jsonb),
    'booked', coalesce((
      select jsonb_agg(jsonb_build_object('booking_id', b.id, 'child_id', b.child_id, 'child_name', c.name,
               'ride_id', r.id, 'from_stop', r.from_stop, 'to_stop', r.to_stop, 'depart_at', r.depart_at,
               'status', r.status, 'note', r.note, 'driver_name', d.name, 'driver_phone', d.phone) order by r.depart_at, b.id)
      from public.bookings b join public.rides r on r.id = b.ride_id join public.profiles d on d.id = r.driver_id
      left join public.children c on c.id = b.child_id
      where b.booked_by = u.id and r.depart_at > v_since), '[]'::jsonb));
end $$;

-- ---------- Ferienkalender ----------
create function public.holidays() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'start_date', start_date, 'end_date', end_date)
    order by start_date) from public.holidays where end_date >= (now() at time zone 'Europe/Berlin')::date), '[]'::jsonb);
end $$;

create function public.admin_add_holiday(p_name text, p_start date, p_end date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me public.profiles := public._me_admin(); v_id bigint;
begin
  if public._clean(p_name, 80) is null then raise exception 'Bitte einen Namen angeben (z. B. Herbstferien).'; end if;
  if p_start is null then raise exception 'Bitte ein Datum angeben.'; end if;
  if coalesce(p_end, p_start) < p_start then raise exception 'Das Enddatum liegt vor dem Startdatum.'; end if;
  insert into public.holidays (name, start_date, end_date, created_by)
  values (public._clean(p_name, 80), p_start, coalesce(p_end, p_start), me.id) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create function public.admin_delete_holiday(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me public.profiles := public._me_admin();
begin
  delete from public.holidays where id = p_id;
  if not found then raise exception 'Eintrag nicht gefunden.'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Ausführungsrechte ----------
revoke execute on function public._holiday(date), public._materialize_series(bigint), public._series_json(public.ride_series),
  public.create_series(text, text, time, int[], int, text, boolean, date, date), public.my_series(), public.end_series(bigint),
  public.holidays(), public.admin_add_holiday(text, date, date), public.admin_delete_holiday(bigint)
from public, anon, authenticated;
grant execute on function public.create_series(text, text, time, int[], int, text, boolean, date, date), public.my_series(),
  public.end_series(bigint), public.holidays(), public.admin_add_holiday(text, date, date), public.admin_delete_holiday(bigint)
to authenticated;
