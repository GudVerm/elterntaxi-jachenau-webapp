-- Für die Testrunde: Live-Status am Morgen, Kind mit einem Tipp für heute austragen, Feedback an die Admins.
-- Nur neue Spalten, Tabellen und Funktionen; bestehende Funktionen werden per "create or replace" erweitert.

-- ---------- Live-Status ----------
alter table public.rides
  add column started_at timestamptz,                      -- "Bin losgefahren"
  add column delay_min  int not null default 0 check (delay_min between 0 and 120);

-- Abfahrt einschließlich gemeldeter Verspätung
create function public._expected_at(r public.rides) returns timestamptz
language sql stable set search_path = '' as $$
  select r.depart_at + make_interval(mins => r.delay_min)
$$;

-- Fahrt ist heute (Ortszeit) und noch nicht vorbei bzw. abgesagt
create function public._is_upcoming_today(r public.rides) returns boolean
language sql stable set search_path = '' as $$
  select r.status = 'open' and public._expected_at(r) > now()
    and (r.depart_at at time zone 'Europe/Berlin')::date = (now() at time zone 'Europe/Berlin')::date
$$;

-- Der Fahrer meldet: 'departed' (losgefahren), 'undo' (doch noch nicht), 'delay' (p_delay Minuten später, 0 = pünktlich).
-- Alle Familien, deren Kind noch nicht eingestiegen ist, bekommen eine Nachricht.
create function public.ride_live_status(p_ride_id bigint, p_step text, p_delay int default null) returns jsonb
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
  for w in select distinct booked_by from public.bookings
           where ride_id = r.id and picked_up_at is null and arrived_at is null loop
    perform public._notify(w, v_kind, v_title, public._ride_label(r) || E'\n' || v_text);
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'informed', n);
end $$;

-- Ist der Fahrer schon unterwegs, kann niemand mehr dazubuchen (nur der Fahrer selbst nimmt noch jemanden über ein Gesuch mit)
create function public._check_ride_not_started() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.rides where id = new.ride_id and started_at is not null and driver_id is distinct from auth.uid()) then
    raise exception 'Der Fahrer ist schon losgefahren. Bitte ruf kurz an oder such eine andere Fahrt.';
  end if;
  return new;
end $$;
create trigger bookings_not_started before insert on public.bookings
  for each row execute function public._check_ride_not_started();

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
      where r.status = 'open' and r.depart_at > now() and r.started_at is null and d.status = 'active'
    ) x
    where (j ->> 'free')::int > 0), '[]'::jsonb);
end $$;

-- ---------- Kind für heute austragen ----------
-- Entfernt das Kind aus allen heutigen Fahrten, die noch bevorstehen, und aus heutigen Gesuchen.
-- Der Grund (z. B. krank) wird bewusst weder gespeichert noch weitergegeben: Das wäre eine Gesundheitsangabe.
create function public.report_absent(p_child_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.profiles := public._me_active();
  c public.children;
  v_rides bigint[]; v_requests int; x record; v_first text;
begin
  select * into c from public.children where id = p_child_id;
  if c.id is null or c.parent_id <> u.id then raise exception 'Du kannst nur deine eigenen Kinder austragen.'; end if;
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
  where q.user_id = u.id and c.id = any (q.child_ids) and q.depart_at > now()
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
  return jsonb_build_object('ok', true, 'rides', cardinality(v_rides),
    'drivers', coalesce((select jsonb_agg(distinct public._first_name(p.name)) from public.rides r
      join public.profiles p on p.id = r.driver_id where r.id = any (v_rides)), '[]'::jsonb));
end $$;

create or replace function public._on_bookings_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record; v_me uuid := auth.uid();
begin
  if v_me is null then return null; end if;
  -- report_absent verschickt eine eigene, zusammengefasste Nachricht
  if current_setting('elterntaxi.absent', true) = '1' then return null; end if;
  for x in
    select r, ob.booked_by, p.name parent_name, string_agg(coalesce(c.name, p.name), ', ' order by ob.id) who
    from old_rows ob join public.rides r on r.id = ob.ride_id
    join public.profiles p on p.id = ob.booked_by left join public.children c on c.id = ob.child_id
    where r.status = 'open' and public._expected_at(r) > now()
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

-- Absage auch dann melden, wenn die geplante Zeit schon vorbei ist, der Fahrer sich aber verspätet hat
create or replace function public._on_rides_cancel() returns trigger
language plpgsql security definer set search_path = '' as $$
declare x record; r public.rides;
begin
  for x in
    select b.booked_by, count(distinct nr.id) n, (array_agg(nr.id order by nr.depart_at))[1] first_id, min(nr.cancel_reason) reason
    from new_rows nr join old_rows o on o.id = nr.id
    join public.bookings b on b.ride_id = nr.id
    where o.status = 'open' and nr.status = 'cancelled' and nr.depart_at + make_interval(mins => nr.delay_min) > now()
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

-- ---------- Meine Fahrten: Live-Status und "heute austragen" ----------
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

-- ---------- Feedback ----------
create table public.feedback (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  kind       text not null check (kind in ('problem', 'idee', 'lob')),
  message    text not null,
  page       text,                       -- Seite der App, von der aus geschrieben wurde
  created_at timestamptz not null default now(),
  done_at    timestamptz,
  done_by    uuid references public.profiles (id) on delete set null
);
create index on public.feedback (user_id, created_at);
alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;

create function public.send_feedback(p_kind text, p_message text, p_page text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u public.profiles := public._me(); v_msg text := public._clean(p_message, 2000); w uuid;
begin
  if p_kind is null or p_kind not in ('problem', 'idee', 'lob') then raise exception 'Bitte auswählen, worum es geht.'; end if;
  if v_msg is null then raise exception 'Bitte schreib kurz, worum es geht.'; end if;
  if (select count(*) from public.feedback where user_id = u.id and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Danke für die vielen Rückmeldungen! Morgen geht es weiter.';
  end if;
  insert into public.feedback (user_id, kind, message, page) values (u.id, p_kind, v_msg, public._clean(p_page, 50));
  for w in select id from public.profiles where role = 'admin' and status = 'active' and id <> u.id loop
    perform public._notify(w, 'feedback', 'Feedback von ' || u.name,
      case p_kind when 'problem' then 'Problem' when 'idee' then 'Idee' else 'Lob' end || ': '
      || left(v_msg, 300) || case when length(v_msg) > 300 then ' …' else '' end, './#/admin?tab=feedback');
  end loop;
  return jsonb_build_object('ok', true);
end $$;

create function public.admin_feedback() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me public.profiles := public._me_admin();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind, 'message', f.message, 'page', f.page,
      'created_at', f.created_at, 'user_name', p.name, 'user_phone', p.phone, 'done_at', f.done_at, 'done_by_name', d.name)
      order by f.done_at is not null, f.created_at desc)
    from public.feedback f join public.profiles p on p.id = f.user_id left join public.profiles d on d.id = f.done_by), '[]'::jsonb);
end $$;

create function public.admin_feedback_done(p_id bigint, p_done boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me public.profiles := public._me_admin();
begin
  update public.feedback set done_at = case when p_done then now() end, done_by = case when p_done then me.id end where id = p_id;
  if not found then raise exception 'Eintrag nicht gefunden.'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------- Ausführungsrechte ----------
revoke execute on function public._expected_at(public.rides), public._is_upcoming_today(public.rides), public._check_ride_not_started(),
  public.ride_live_status(bigint, text, int), public.report_absent(bigint), public.send_feedback(text, text, text),
  public.admin_feedback(), public.admin_feedback_done(bigint, boolean)
from public, anon, authenticated;
grant execute on function public.ride_live_status(bigint, text, int), public.report_absent(bigint),
  public.send_feedback(text, text, text), public.admin_feedback(), public.admin_feedback_done(bigint, boolean)
to authenticated;
