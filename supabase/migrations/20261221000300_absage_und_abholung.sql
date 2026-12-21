-- Absage mit Grund (die Gebuchten sehen ihn) und Abholbestätigung: Der Fahrer hakt pro Kind ab,
-- wann es eingestiegen und wann es angekommen ist.

alter table public.rides
  add column cancel_reason text,
  add column cancelled_at  timestamptz;

alter table public.bookings
  add column picked_up_at timestamptz,
  add column arrived_at   timestamptz;

drop function public.cancel_ride(bigint);
create function public.cancel_ride(p_ride_id bigint, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); r public.rides; n int;
begin
  select * into r from public.rides where id = p_ride_id for update;
  if r.id is null then raise exception 'Fahrt nicht gefunden.'; end if;
  if r.driver_id <> u.id and u.role <> 'admin' then raise exception 'Nur der Fahrer kann die Fahrt absagen.'; end if;
  if r.status = 'cancelled' then raise exception 'Die Fahrt ist bereits abgesagt.'; end if;
  update public.rides set status = 'cancelled', cancelled_at = now(), cancel_reason = public._clean(p_reason, 300) where id = r.id;
  select count(*) into n from public.bookings where ride_id = r.id;
  return jsonb_build_object('ok', true, 'informed', n);
end $$;

create or replace function public.end_series(p_series_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); s public.ride_series; n int;
begin
  select * into s from public.ride_series where id = p_series_id for update;
  if s.id is null or not s.active then raise exception 'Regelmäßige Fahrt nicht gefunden.'; end if;
  if s.driver_id <> u.id and u.role <> 'admin' then raise exception 'Nur der Fahrer kann die Fahrt beenden.'; end if;
  update public.ride_series set active = false where id = s.id;
  update public.rides set status = 'cancelled', cancelled_at = now(), cancel_reason = 'Die regelmäßige Fahrt wurde beendet.'
  where series_id = s.id and status = 'open' and depart_at > now();
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'cancelled', n);
end $$;

-- Abholbestätigung durch den Fahrer: 'picked_up' (eingestiegen), 'arrived' (angekommen), 'undo' (zurücknehmen)
create function public.ride_checkin(p_booking_id bigint, p_step text) returns jsonb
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
    'driving', coalesce((
      select jsonb_agg(public._ride_json(r, u.id) || jsonb_build_object(
          'checkin_open', r.status = 'open' and now() between r.depart_at - interval '2 hours' and r.depart_at + interval '12 hours',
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
               'status', r.status, 'cancel_reason', r.cancel_reason, 'series_id', r.series_id, 'note', r.note,
               'driver_name', d.name, 'driver_phone', d.phone,
               'picked_up_at', b.picked_up_at, 'arrived_at', b.arrived_at) order by r.depart_at, b.id)
      from public.bookings b join public.rides r on r.id = b.ride_id join public.profiles d on d.id = r.driver_id
      left join public.children c on c.id = b.child_id
      where b.booked_by = u.id and r.depart_at > v_since), '[]'::jsonb));
end $$;

revoke execute on function public.cancel_ride(bigint, text), public.ride_checkin(bigint, text) from public, anon, authenticated;
grant execute on function public.cancel_ride(bigint, text), public.ride_checkin(bigint, text) to authenticated;
