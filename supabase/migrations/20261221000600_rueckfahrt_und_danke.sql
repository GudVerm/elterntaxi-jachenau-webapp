-- Rückfahrt mit einem Klick und "Danke sagen" an den Fahrer.
-- Nur neue Spalten, Tabellen und Funktionen; bestehende Funktionen werden per "create or replace" erweitert.

-- ---------- Rückfahrt ----------
-- Eine Rückfahrt merkt sich ihre Hinfahrt. So sehen die Eltern der Hinfahrt die Rückfahrt direkt bei ihrer Buchung.
alter table public.rides add column return_of bigint references public.rides (id) on delete set null;
create index on public.rides (return_of) where return_of is not null;

-- Rückfahrt zu einer eigenen Fahrt anlegen: Start und Ziel werden getauscht, Plätze übernommen (änderbar).
-- Die Eltern, die auf der Hinfahrt eingebucht sind, bekommen eine Nachricht; alle anderen wie bei jeder neuen Fahrt.
create function public.create_return_ride(p_ride_id bigint, p_depart_at timestamptz, p_seats int default null, p_note text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  h public.rides;
  r public.rides;
  v_seats int;
  x record;
  w uuid;
begin
  select * into h from public.rides where id = p_ride_id;
  if h.id is null or h.driver_id <> u.id then raise exception 'Fahrt nicht gefunden.'; end if;
  if not u.is_driver then raise exception 'Nur freigegebene Elterntaxis können Fahrten anbieten.'; end if;
  if h.status <> 'open' then raise exception 'Diese Fahrt ist abgesagt.'; end if;
  if exists (select 1 from public.rides where return_of = h.id and status = 'open') then
    raise exception 'Für diese Fahrt gibt es schon eine Rückfahrt.';
  end if;
  if p_depart_at is null then raise exception 'Bitte eine gültige Abfahrtszeit angeben.'; end if;
  if p_depart_at <= h.depart_at then raise exception 'Die Rückfahrt muss nach der Hinfahrt sein.'; end if;
  if p_depart_at < now() - interval '1 minute' then raise exception 'Die Abfahrtszeit liegt in der Vergangenheit.'; end if;
  if p_depart_at > now() + interval '14 days' then raise exception 'Fahrten können höchstens 14 Tage im Voraus eingestellt werden.'; end if;
  v_seats := coalesce(p_seats, h.seats);
  if v_seats < 1 or v_seats > 8 then raise exception 'Bitte 1 bis 8 freie Plätze angeben.'; end if;

  insert into public.rides (driver_id, from_stop, to_stop, depart_at, seats, note, return_of)
  values (u.id, h.to_stop, h.from_stop, p_depart_at, v_seats, coalesce(public._clean(p_note, 300), h.note), h.id)
  returning * into r;

  -- Eltern der Hinfahrt: "Rückfahrt gibt es auch"
  for x in
    select b.booked_by, string_agg(coalesce(c.name, 'dich'), ', ' order by b.id) who
    from public.bookings b left join public.children c on c.id = b.child_id
    where b.ride_id = h.id group by b.booked_by
  loop
    perform public._notify(x.booked_by, 'return_ride', 'Rückfahrt um ' || to_char(r.depart_at at time zone 'Europe/Berlin', 'HH24:MI'),
      public._ride_label(r) || E'\n' || public._first_name(u.name) || ' fährt auch zurück. Mit einem Tipp in der App einbuchen: ' || x.who || '.');
  end loop;
  -- Alle anderen, die diese Haltestellen beobachten
  for w in select public._watchers(r.driver_id, r.from_stop, r.to_stop) loop
    if not exists (select 1 from public.bookings b where b.ride_id = h.id and b.booked_by = w) then
      perform public._notify(w, 'new_ride', 'Neue Fahrt: ' || r.seats || case when r.seats = 1 then ' Platz frei' else ' Plätze frei' end,
        public._ride_label(r) || E'\n' || 'Fahrer: ' || u.name, './#/');
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

-- Rückfahrten melden sich selbst (siehe oben), Gesuchsfahrten auch (offer_for_request)
create or replace function public._on_rides_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.rides; w uuid;
begin
  for r in select * from new_rows where series_id is null and request_id is null and return_of is null and status = 'open' loop
    for w in select public._watchers(r.driver_id, r.from_stop, r.to_stop) loop
      perform public._notify(w, 'new_ride', 'Neue Fahrt: ' || r.seats || case when r.seats = 1 then ' Platz frei' else ' Plätze frei' end,
        public._ride_label(r) || E'\n' || 'Fahrer: ' || (select name from public.profiles where id = r.driver_id), './#/');
    end loop;
  end loop;
  return null;
end $$;

-- ---------- Danke sagen ----------
-- Bewusst keine Sterne oder öffentlichen Noten: Wer mitgefahren ist, kann dem Fahrer einmal pro Fahrt "Danke" sagen,
-- auf Wunsch mit ein paar Worten. Das sieht nur der Fahrer.
create table public.ride_thanks (
  id         bigint generated always as identity primary key,
  ride_id    bigint not null references public.rides (id) on delete cascade,
  from_user  uuid not null references public.profiles (id) on delete cascade,
  driver_id  uuid not null references public.profiles (id) on delete cascade,
  message    text,
  created_at timestamptz not null default now(),
  unique (ride_id, from_user)
);
create index on public.ride_thanks (driver_id);
alter table public.ride_thanks enable row level security;
revoke all on public.ride_thanks from anon, authenticated;

create function public.thank_driver(p_ride_id bigint, p_message text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me_active(); r public.rides; v_msg text := public._clean(p_message, 200);
begin
  select * into r from public.rides where id = p_ride_id;
  if r.id is null or not exists (select 1 from public.bookings where ride_id = r.id and booked_by = u.id) then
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

-- ---------- Meine Fahrten: Rückfahrt und Dankeschöns ----------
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
               'driver_name', d.name, 'driver_phone', d.phone,
               'picked_up_at', b.picked_up_at, 'arrived_at', b.arrived_at,
               'can_thank', r.status = 'open' and now() >= r.depart_at - interval '15 minutes',
               'thanked', exists (select 1 from public.ride_thanks t where t.ride_id = r.id and t.from_user = u.id),
               -- Rückfahrt desselben Fahrers: noch freie Plätze und ob dieses Kind schon drin ist
               'return_ride', (select jsonb_build_object('id', rr.id, 'depart_at', rr.depart_at,
                                 'free', rr.seats - (select count(*) from public.bookings x where x.ride_id = rr.id),
                                 'booked', exists (select 1 from public.bookings x where x.ride_id = rr.id and x.booked_by = u.id
                                                     and x.child_id is not distinct from b.child_id))
                               from public.rides rr where rr.return_of = r.id and rr.status = 'open' and rr.depart_at > now()
                               order by rr.id desc limit 1)) order by r.depart_at, b.id)
      from public.bookings b join public.rides r on r.id = b.ride_id join public.profiles d on d.id = r.driver_id
      left join public.children c on c.id = b.child_id
      where b.booked_by = u.id and r.depart_at > v_since), '[]'::jsonb));
end $$;

-- ---------- Ausführungsrechte ----------
revoke execute on function public.create_return_ride(bigint, timestamptz, int, text), public.thank_driver(bigint, text)
from public, anon, authenticated;
grant execute on function public.create_return_ride(bigint, timestamptz, int, text), public.thank_driver(bigint, text)
to authenticated;
