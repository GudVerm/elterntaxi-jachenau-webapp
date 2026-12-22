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
  if (/invalid totp|invalid mfa|invalid code|code.*invalid/i.test(m)) return 'Der Code stimmt nicht. Bitte den aktuellen Code aus der App eingeben.';
  if (/challenge.*expired/i.test(m)) return 'Das hat zu lange gedauert. Bitte den aktuellen Code eingeben.';
  if (/mfa.*disabled/i.test(m)) return 'Die Zwei-Faktor-Anmeldung ist auf dem Server noch nicht eingeschaltet.';
  if (/reauthenticat|aal2/i.test(m)) return 'Bitte melde dich einmal ab und wieder an und versuche es dann noch einmal.';
  if (/failed to fetch|network/i.test(m)) return 'Keine Verbindung. Bitte Internet prüfen.';
  return m || 'Unbekannter Fehler.';
}

// Passwort prüfen, ohne die laufende Anmeldung zu ersetzen (die neue hätte den Zwei-Faktor-Code noch nicht)
async function passwordOk(email, password) {
  const tmp = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'elterntaxi-pruefung' } });
  const { error } = await tmp.auth.signInWithPassword({ email, password: String(password || '') });
  if (error) {
    if (/invalid login credentials/i.test(error.message)) return false;
    throw new Error(authError(error));
  }
  await tmp.auth.signOut({ scope: 'local' });
  return true;
}

async function verifiedFactors() {
  const { data, error } = await sb.auth.mfa.listFactors();
  if (error) throw new Error(authError(error));
  return data;
}

async function enterCode(factorId, code) {
  const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: String(code || '').replace(/\D/g, '') });
  if (error) throw new Error(authError(error));
}

async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args || {});
  if (error) throw new Error(error.message && !/^(JWT|permission denied)/i.test(error.message) ? error.message : 'Bitte anmelden.');
  return data;
}

const calendarUrl = ({ token }) => (token ? `${CFG.supabaseUrl}/functions/v1/calendar?token=${token}` : null);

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
    if (me.code_needed) return { code_needed: true };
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
    if (!(await passwordOk(user.email, b.old_password))) throw new Error('Das bisherige Passwort stimmt nicht.');
    if (String(b.new_password || '').length < 8) throw new Error('Das Passwort muss mindestens 8 Zeichen haben.');
    const { error } = await sb.auth.updateUser({ password: b.new_password });
    if (error) throw new Error(authError(error));
    await sb.auth.signOut({ scope: 'others' });
    return { ok: true };
  }],
  // Zwei-Faktor-Anmeldung (Supabase Auth, Code aus einer Authenticator-App)
  ['POST', /^\/login\/code$/, async (b) => {
    const { totp } = await verifiedFactors();
    if (!totp.length) throw new Error('Bitte melde dich neu an.');
    // Bei mehreren Geräten passt der Code nur zu einem davon
    let err;
    for (const f of totp) {
      try { await enterCode(f.id, b.code); return { ok: true }; } catch (e) { err = e; }
    }
    throw err;
  }],
  ['GET', /^\/2fa$/, async () => (await verifiedFactors()).totp.map((f) => ({ id: f.id, name: f.friendly_name, created_at: f.created_at }))],
  ['POST', /^\/2fa\/start$/, async () => {
    // Abgebrochene Versuche wegräumen, sonst sammeln sie sich an
    for (const f of (await verifiedFactors()).all) if (f.status !== 'verified') await sb.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', issuer: 'Elterntaxi Jachenau',
      friendlyName: `Eingerichtet am ${new Date().toLocaleString('de-DE')}` });
    if (error) throw new Error(authError(error));
    return { id: data.id, uri: data.totp.uri, secret: data.totp.secret };
  }],
  ['POST', /^\/2fa\/confirm$/, (b) => enterCode(b.id, b.code)],
  ['DELETE', /^\/2fa\/([\w-]+)$/, async (b, [id]) => {
    const { error } = await sb.auth.mfa.unenroll({ factorId: id });
    if (error) throw new Error(authError(error));
    await sb.auth.refreshSession();
  }],
  ['GET', /^\/admin\/2fa$/, () => rpc('admin_two_factor')],
  ['POST', /^\/admin\/2fa\/([\w-]+)\/reset$/, (b, [id]) => rpc('admin_reset_two_factor', { p_user: id })],
  // Kalender-Abo
  ['GET', /^\/calendar$/, async () => calendarUrl(await rpc('calendar_link'))],
  ['POST', /^\/calendar$/, async () => calendarUrl(await rpc('calendar_on'))],
  ['DELETE', /^\/calendar$/, () => rpc('calendar_off')],
  // Zweites Elternteil
  ['POST', /^\/children\/(\d+)\/invite$/, (b, [id]) => rpc('create_child_invite', { p_child_id: Number(id) })],
  ['POST', /^\/child-invite\/info$/, (b) => rpc('child_invite_info', { p_token: b.code })],
  ['POST', /^\/child-invite\/accept$/, (b) => rpc('accept_child_invite', { p_token: b.code })],
  ['DELETE', /^\/child-links\/(\d+)$/, (b, [id]) => rpc('remove_child_parent', { p_link_id: Number(id) })],
  ['POST', /^\/me\/privacy$/, (b) => rpc('accept_privacy', { p_version: b.version })],
  ['POST', /^\/me\/delete$/, async (b) => {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) throw new Error('Bitte anmelden.');
    if (!(await passwordOk(user.email, b.password))) throw new Error('Das Passwort stimmt nicht.');
    await rpc('delete_my_account');
    await sb.auth.signOut({ scope: 'local' });
    return { ok: true };
  }],
  ['POST', /^\/children$/, (b) => rpc('add_child', { p_name: b.name, p_school_class: b.school_class || null, p_home_stop: b.home_stop || null })],
  ['POST', /^\/children\/(\d+)\/info$/, (b, [id]) => rpc('update_child_info', { p_child_id: Number(id), p_needs_seat: !!b.needs_seat,
    p_notes: b.notes || null, p_emergency_name: b.emergency_name || null, p_emergency_phone: b.emergency_phone || null })],
  // Abholung: Codewort und erlaubte Fahrer, Fahrzeug, Kindersitz
  ['GET', /^\/drivers$/, () => rpc('list_drivers')],
  ['POST', /^\/children\/(\d+)\/pickup$/, (b, [id]) => rpc('update_child_pickup', { p_child_id: Number(id), p_codeword: b.codeword || null,
    p_driver_rule: b.driver_rule, p_driver_ids: b.driver_ids || [] })],
  ['POST', /^\/vehicle$/, (b) => rpc('update_vehicle', { p_model: b.model || null, p_color: b.color || null, p_plate: b.plate || null })],
  ['POST', /^\/bookings\/(\d+)\/seat$/, (b, [id]) => rpc('confirm_seat', { p_booking_id: Number(id), p_ok: !!b.ok })],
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
    p_seats: Number(b.seats), p_note: b.note || null, p_travel_min: b.travel_min ? Number(b.travel_min) : null })],
  ['POST', /^\/series$/, (b) => rpc('create_series', { p_from_stop: b.from_stop, p_to_stop: b.to_stop, p_depart_time: b.depart_time,
    p_weekdays: b.weekdays, p_seats: Number(b.seats), p_note: b.note || null, p_skip_holidays: !!b.skip_holidays,
    p_starts_on: b.starts_on || null, p_ends_on: b.ends_on || null, p_travel_min: b.travel_min ? Number(b.travel_min) : null })],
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
  ['POST', /^\/admin\/(user|child|link)\/([\w-]+)\/(approve|reject)$/, (b, [type, id, decision]) =>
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
