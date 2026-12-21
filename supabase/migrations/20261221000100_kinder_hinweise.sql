-- Notfallkontakte und Hinweise pro Kind (z. B. Kindersitz nötig, Allergie).
-- Sichtbar nur für die Eltern selbst und für Fahrer, bei denen das Kind eingebucht ist.

alter table public.children
  add column needs_seat      boolean not null default false,  -- Kindersitz / Sitzerhöhung nötig
  add column notes           text,                            -- Hinweise für Fahrer
  add column emergency_name  text,
  add column emergency_phone text;

create function public._child_json(c public.children) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'name', c.name, 'school_class', c.school_class, 'home_stop', c.home_stop,
    'status', c.status, 'needs_seat', c.needs_seat, 'notes', c.notes,
    'emergency_name', c.emergency_name, 'emergency_phone', c.emergency_phone)
$$;

create or replace function public.me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles;
begin
  select * into u from public.profiles where id = auth.uid();
  if u.id is null then return jsonb_build_object('user', null); end if;
  return jsonb_build_object('user', public._public_user(u), 'children', coalesce((
    select jsonb_agg(public._child_json(c) order by c.name) from public.children c where c.parent_id = u.id), '[]'::jsonb));
end $$;

-- Eltern pflegen Hinweise und Notfallkontakt ihres Kindes selbst. Name und Klasse bleiben unverändert,
-- weil sie von zwei Admins geprüft wurden.
create function public.update_child_info(p_child_id bigint, p_needs_seat boolean default false, p_notes text default null,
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
  where id = p_child_id and parent_id = u.id and status in ('pending', 'active');
  if not found then raise exception 'Kind nicht gefunden.'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- Fahrer sehen bei ihren Mitfahrern zusätzlich Hinweise und Notfallkontakt
create or replace function public.my_rides() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); v_since timestamptz := now() - interval '12 hours';
begin
  return jsonb_build_object(
    'driving', coalesce((
      select jsonb_agg(public._ride_json(r, u.id) || jsonb_build_object('passengers', coalesce((
          select jsonb_agg(jsonb_build_object('id', b.id, 'child_id', b.child_id, 'child_name', c.name,
                   'parent_name', p.name, 'parent_phone', p.phone, 'needs_seat', coalesce(c.needs_seat, false),
                   'notes', c.notes, 'emergency_name', c.emergency_name, 'emergency_phone', c.emergency_phone) order by b.id)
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

revoke execute on function public._child_json(public.children),
  public.update_child_info(bigint, boolean, text, text, text) from public, anon, authenticated;
grant execute on function public.update_child_info(bigint, boolean, text, text, text) to authenticated;
