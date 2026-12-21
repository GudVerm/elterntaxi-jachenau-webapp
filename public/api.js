'use strict';
// Verbindung zur Datenbank (Supabase). Bildet die frühere Server-Schnittstelle (/api/...) auf
// Supabase-Login und die Datenbankfunktionen in supabase/migrations ab, damit die Oberfläche
// unverändert bleiben kann.
const CFG = window.ELTERNTAXI_CONFIG || {};
const sb = CFG.supabaseUrl && CFG.supabaseKey
  ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  })
  : null;

// Fehlermeldungen von Supabase Auth auf Deutsch
function authError(e) {
  const m = String((e && e.message) || e || '');
  if (/invalid login credentials/i.test(m)) return 'E-Mail oder Passwort ist falsch.';
  if (/email not confirmed/i.test(m)) return 'Bitte bestätige zuerst deine E-Mail-Adresse (Link in der Bestätigungsmail).';
  if (/already registered|already exists/i.test(m)) return 'Diese E-Mail-Adresse ist bereits registriert.';
  if (/password should be at least/i.test(m)) return 'Das Passwort muss mindestens 8 Zeichen haben.';
  if (/rate limit|too many/i.test(m)) return 'Zu viele Versuche. Bitte in ein paar Minuten erneut versuchen.';
  if (/database error saving new user/i.test(m)) return 'Bitte Name (Vor- und Nachname), E-Mail und Telefonnummer prüfen.';
  if (/failed to fetch|network/i.test(m)) return 'Keine Verbindung. Bitte Internet prüfen.';
  return m || 'Unbekannter Fehler.';
}

async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args || {});
  if (error) throw new Error(error.message && !/^(JWT|permission denied)/i.test(error.message) ? error.message : 'Bitte anmelden.');
  return data;
}

const ROUTES = [
  ['GET', /^\/stops$/, async () => {
    const { data, error } = await sb.from('stops').select('id, name, lat, lon, jachenau').order('sort');
    if (error) throw new Error(authError(error));
    return data;
  }],
  ['GET', /^\/me$/, () => rpc('me')],
  ['GET', /^\/stats$/, () => rpc('stats')],
  ['POST', /^\/login$/, async (b) => {
    const { error } = await sb.auth.signInWithPassword({ email: String(b.email || '').trim(), password: String(b.password || '') });
    if (error) throw new Error(authError(error));
    const me = await rpc('me');
    const st = me.user && me.user.status;
    if (st === 'disabled' || st === 'rejected') {
      await sb.auth.signOut();
      throw new Error(st === 'disabled' ? 'Dieses Konto wurde deaktiviert.' : 'Die Registrierung wurde abgelehnt. Bitte wende dich an die Admins.');
    }
    return { ok: true };
  }],
  ['POST', /^\/logout$/, async () => { await sb.auth.signOut(); return { ok: true }; }],
  ['POST', /^\/register$/, async (b) => {
    if (!b.privacy) throw new Error('Bitte der Datenschutzerklärung zustimmen.');
    const name = String(b.name || '').trim();
    if (name.split(/\s+/).length < 2) throw new Error('Bitte vollständigen Vor- und Nachnamen angeben.');
    if (!/^\+?[0-9 ()/-]{6,25}$/.test(String(b.phone || '').trim())) throw new Error('Bitte eine gültige Telefonnummer angeben.');
    if (String(b.password || '').length < 8) throw new Error('Das Passwort muss mindestens 8 Zeichen haben.');
    const { data, error } = await sb.auth.signUp({
      email: String(b.email || '').trim(),
      password: b.password,
      options: {
        emailRedirectTo: location.origin + location.pathname,
        data: { name, phone: String(b.phone).trim(), is_driver: !!b.is_driver, children: b.children || [],
          privacy: true, privacy_version: b.privacy_version || null },
      },
    });
    if (error) throw new Error(authError(error));
    // Bei eingeschalteter E-Mail-Bestätigung gibt es erst nach dem Klick auf den Link eine Sitzung
    return { ok: true, confirm_email: !data.session };
  }],
  ['POST', /^\/me\/password$/, async (b) => {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) throw new Error('Bitte anmelden.');
    const check = await sb.auth.signInWithPassword({ email: user.email, password: String(b.old_password || '') });
    if (check.error) throw new Error('Das bisherige Passwort stimmt nicht.');
    if (String(b.new_password || '').length < 8) throw new Error('Das Passwort muss mindestens 8 Zeichen haben.');
    const { error } = await sb.auth.updateUser({ password: b.new_password });
    if (error) throw new Error(authError(error));
    await sb.auth.signOut({ scope: 'others' });
    return { ok: true };
  }],
  ['POST', /^\/me\/privacy$/, (b) => rpc('accept_privacy', { p_version: b.version })],
  ['POST', /^\/me\/delete$/, async (b) => {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) throw new Error('Bitte anmelden.');
    const check = await sb.auth.signInWithPassword({ email: user.email, password: String(b.password || '') });
    if (check.error) throw new Error('Das Passwort stimmt nicht.');
    await rpc('delete_my_account');
    await sb.auth.signOut({ scope: 'local' });
    return { ok: true };
  }],
  ['POST', /^\/children$/, (b) => rpc('add_child', { p_name: b.name, p_school_class: b.school_class || null, p_home_stop: b.home_stop || null })],
  ['POST', /^\/children\/(\d+)\/info$/, (b, [id]) => rpc('update_child_info', { p_child_id: Number(id), p_needs_seat: !!b.needs_seat,
    p_notes: b.notes || null, p_emergency_name: b.emergency_name || null, p_emergency_phone: b.emergency_phone || null })],
  ['GET', /^\/notifications$/, () => rpc('my_notifications')],
  ['POST', /^\/notifications\/read$/, () => rpc('mark_notifications_read')],
  ['POST', /^\/notify-settings$/, (b) => rpc('update_notify_settings', { p_email: !!b.email, p_new_rides: !!b.new_rides,
    p_watch_stops: b.watch_stops || null })],
  ['GET', /^\/push\/key$/, () => rpc('push_public_key')],
  ['POST', /^\/push$/, (b) => rpc('save_push_subscription', { p_endpoint: b.endpoint, p_p256dh: b.p256dh, p_auth: b.auth,
    p_user_agent: b.user_agent || null })],
  ['POST', /^\/push\/delete$/, (b) => rpc('delete_push_subscription', { p_endpoint: b.endpoint })],
  ['GET', /^\/rides$/, () => rpc('list_rides')],
  ['POST', /^\/rides$/, (b) => rpc('create_ride', { p_from_stop: b.from_stop, p_to_stop: b.to_stop, p_depart_at: b.depart_at,
    p_seats: Number(b.seats), p_note: b.note || null })],
  ['POST', /^\/series$/, (b) => rpc('create_series', { p_from_stop: b.from_stop, p_to_stop: b.to_stop, p_depart_time: b.depart_time,
    p_weekdays: b.weekdays, p_seats: Number(b.seats), p_note: b.note || null, p_skip_holidays: !!b.skip_holidays,
    p_starts_on: b.starts_on || null, p_ends_on: b.ends_on || null })],
  ['GET', /^\/series$/, () => rpc('my_series')],
  ['POST', /^\/series\/(\d+)\/end$/, (b, [id]) => rpc('end_series', { p_series_id: Number(id) })],
  ['GET', /^\/holidays$/, () => rpc('holidays')],
  ['POST', /^\/admin\/holidays$/, (b) => rpc('admin_add_holiday', { p_name: b.name, p_start: b.start_date, p_end: b.end_date || null })],
  ['DELETE', /^\/admin\/holidays\/(\d+)$/, (b, [id]) => rpc('admin_delete_holiday', { p_id: Number(id) })],
  ['POST', /^\/rides\/(\d+)\/return$/, (b, [id]) => rpc('create_return_ride', { p_ride_id: Number(id), p_depart_at: b.depart_at,
    p_seats: b.seats ? Number(b.seats) : null })],
  ['POST', /^\/rides\/(\d+)\/thanks$/, (b, [id]) => rpc('thank_driver', { p_ride_id: Number(id), p_message: b.message || null })],
  ['POST', /^\/rides\/(\d+)\/cancel$/, (b, [id]) => rpc('cancel_ride', { p_ride_id: Number(id), p_reason: b.reason || null })],
  ['POST', /^\/bookings\/(\d+)\/checkin$/, (b, [id]) => rpc('ride_checkin', { p_booking_id: Number(id), p_step: b.step })],
  ['POST', /^\/rides\/(\d+)\/book$/, (b, [id]) => rpc('book_ride', { p_ride_id: Number(id),
    p_child_ids: (b.child_ids || []).map(Number), p_self: !!b.self })],
  ['DELETE', /^\/bookings\/(\d+)$/, (b, [id]) => rpc('cancel_booking', { p_booking_id: Number(id) })],
  ['POST', /^\/rides\/(\d+)\/live$/, (b, [id]) => rpc('ride_live_status', { p_ride_id: Number(id), p_step: b.step,
    p_delay: b.delay === undefined ? null : Number(b.delay) })],
  ['POST', /^\/children\/(\d+)\/absent$/, (b, [id]) => rpc('report_absent', { p_child_id: Number(id) })],
  ['POST', /^\/feedback$/, (b) => rpc('send_feedback', { p_kind: b.kind || null, p_message: b.message || null, p_page: b.page || null })],
  ['GET', /^\/admin\/feedback$/, () => rpc('admin_feedback')],
  ['POST', /^\/admin\/feedback\/(\d+)\/done$/, (b, [id]) => rpc('admin_feedback_done', { p_id: Number(id), p_done: !!b.done })],
  ['GET', /^\/my$/, () => rpc('my_rides')],
  ['GET', /^\/requests$/, () => rpc('list_requests')],
  ['POST', /^\/requests$/, (b) => rpc('create_request', { p_from_stop: b.from_stop, p_to_stop: b.to_stop, p_depart_at: b.depart_at,
    p_child_ids: (b.child_ids || []).map(Number), p_self: !!b.self, p_note: b.note || null })],
  ['POST', /^\/requests\/(\d+)\/withdraw$/, (b, [id]) => rpc('withdraw_request', { p_request_id: Number(id) })],
  ['POST', /^\/requests\/(\d+)\/offer$/, (b, [id]) => rpc('offer_for_request', { p_request_id: Number(id),
    p_ride_id: b.ride_id ? Number(b.ride_id) : null, p_seats: b.seats ? Number(b.seats) : null, p_depart_at: b.depart_at || null })],
  ['GET', /^\/admin\/overview$/, () => rpc('admin_overview')],
  ['GET', /^\/admin\/stats$/, () => rpc('admin_stats')],
  ['POST', /^\/admin\/export$/, (b) => rpc('admin_export_rides', { p_from: b.from || null, p_to: b.to || null })],
  ['POST', /^\/admin\/users$/, async (b) => {
    const { data, error } = await sb.functions.invoke('admin-create-user', { body: b });
    if (error) {
      let msg = 'Anlegen fehlgeschlagen.';
      try { msg = (await error.context.json()).error || msg; } catch (e) { /* keine JSON-Antwort */ }
      throw new Error(msg);
    }
    return data;
  }],
  ['POST', /^\/admin\/children$/, (b) => rpc('admin_create_child', { p_parent_id: b.parent_id, p_name: b.name,
    p_school_class: b.school_class || null, p_home_stop: b.home_stop || null })],
  ['POST', /^\/admin\/(user|child)\/([\w-]+)\/disable$/, (b, [type, id]) => rpc('admin_disable', { p_type: type, p_id: id })],
  ['POST', /^\/admin\/(user|child)\/([\w-]+)\/(approve|reject)$/, (b, [type, id, decision]) =>
    rpc('admin_decide', { p_type: type, p_id: id, p_decision: decision, p_comment: b.comment || null })],
];

// eslint-disable-next-line no-unused-vars
async function api(path, opts = {}) {
  if (!sb) throw new Error('Die App ist noch nicht mit der Datenbank verbunden (public/config.js).');
  const method = opts.method || 'GET';
  for (const [m, re, fn] of ROUTES) {
    const hit = m === method && path.match(re);
    if (hit) return fn(opts.body || {}, hit.slice(1));
  }
  throw new Error(`Unbekannte Aktion: ${method} ${path}`);
}
