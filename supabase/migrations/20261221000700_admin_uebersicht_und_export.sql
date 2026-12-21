-- Admin-Übersicht (Kennzahlen, Fahrten pro Woche) und Fahrten-Export.
-- Nur zwei neue, lesende Funktionen für Admins. Beide geben bewusst keine Namen oder Kontaktdaten zurück.

-- "Fahrt" = nicht abgesagt und mindestens ein Platz gebucht (wie in stats()). Wochen: Montag bis Sonntag, Ortszeit.
create function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me public.profiles := public._me_admin();
  v_week date := date_trunc('week', now() at time zone 'Europe/Berlin')::date;
  v_since timestamptz := now() - interval '30 days';
begin
  return jsonb_build_object(
    'users_active', (select count(*) from public.profiles where status = 'active'),
    'drivers_active', (select count(*) from public.profiles where status = 'active' and is_driver),
    'children_active', (select count(*) from public.children where status = 'active'),
    -- hat in den letzten 30 Tagen eine Fahrt angeboten oder gebucht (auch kommende Fahrten)
    'users_recent', (select count(*) from public.profiles p where p.status = 'active' and (
        exists (select 1 from public.rides r where r.driver_id = p.id and r.status = 'open' and r.depart_at >= v_since)
        or exists (select 1 from public.bookings b join public.rides r on r.id = b.ride_id
                   where b.booked_by = p.id and r.status = 'open' and r.depart_at >= v_since))),
    -- die letzten 12 Wochen einschließlich der laufenden
    'weeks', (
      select jsonb_agg(jsonb_build_object('week', w.d::date, 'rides', x.rides, 'seats', x.seats, 'empty', x.empty,
               'cancelled', x.cancelled) order by w.d)
      from generate_series(v_week - 77, v_week, interval '7 days') w(d)
      cross join lateral (
        select count(*) filter (where r.status = 'open' and b.n > 0) rides,
               coalesce(sum(b.n) filter (where r.status = 'open'), 0) seats,
               count(*) filter (where r.status = 'open' and b.n = 0) empty,
               count(*) filter (where r.status = 'cancelled') cancelled
        from public.rides r
        cross join lateral (select count(*) n from public.bookings where ride_id = r.id) b
        where r.depart_at >= w.d::date::timestamp at time zone 'Europe/Berlin'
          and r.depart_at < (w.d::date + 7)::timestamp at time zone 'Europe/Berlin') x));
end $$;

-- Fahrten eines Zeitraums für die CSV-Datei. Datensparsam: keine Namen, Kontaktdaten, Hinweise oder Absagegründe.
create function public.admin_export_rides(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me public.profiles := public._me_admin();
begin
  if p_from is null or p_to is null then raise exception 'Bitte Von- und Bis-Datum angeben.'; end if;
  if p_to < p_from then raise exception 'Das Bis-Datum liegt vor dem Von-Datum.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'date', to_char(l.t, 'DD.MM.YYYY'), 'weekday', extract(isodow from l.t)::int, 'time', to_char(l.t, 'HH24:MI'),
        'from', f.name, 'to', z.name, 'regular', r.series_id is not null, 'seats', r.seats,
        -- bei abgesagten Fahrten ist niemand mitgefahren
        'children', case when r.status = 'open' then b.children else 0 end,
        'adults', case when r.status = 'open' then b.adults else 0 end,
        'status', case when r.status = 'cancelled' then 'abgesagt' when r.depart_at > now() then 'geplant'
                       when b.children + b.adults = 0 then 'ohne Mitfahrer' else 'gefahren' end)
      order by r.depart_at, r.id)
    from public.rides r
    join public.stops f on f.id = r.from_stop
    join public.stops z on z.id = r.to_stop
    cross join lateral (select r.depart_at at time zone 'Europe/Berlin' t) l
    cross join lateral (select count(*) filter (where child_id is not null) children,
                               count(*) filter (where child_id is null) adults
                        from public.bookings where ride_id = r.id) b
    where l.t::date between p_from and p_to), '[]'::jsonb);
end $$;

-- ---------- Ausführungsrechte ----------
revoke execute on function public.admin_stats(), public.admin_export_rides(date, date) from public, anon, authenticated;
grant execute on function public.admin_stats(), public.admin_export_rides(date, date) to authenticated;
