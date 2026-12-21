// Testet die Supabase-Datenbanklogik (supabase/migrations) gegen ein lokales PostgreSQL.
//   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm test
// Ohne TEST_DATABASE_URL wird der Test übersprungen.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const URL = process.env.TEST_DATABASE_URL;
const root = path.join(__dirname, '..', 'supabase');

test('Datenbanklogik: Registrierung, Vier-Augen, Fahrten, Buchungen, Statistik', { skip: !URL && 'TEST_DATABASE_URL fehlt' }, async () => {
  const { Client } = require('pg');
  const admin = new Client({ connectionString: URL });
  await admin.connect();
  const dbName = `elterntaxi_test_${process.pid}`;
  await admin.query(`CREATE DATABASE ${dbName}`);
  const u = new globalThis.URL(URL); u.pathname = `/${dbName}`;
  const pg = new Client({ connectionString: u.toString() });
  await pg.connect();
  try {
    await pg.query(fs.readFileSync(path.join(root, 'tests', 'supabase-stub.sql'), 'utf8'));
    for (const f of fs.readdirSync(path.join(root, 'migrations')).sort()) {
      await pg.query(fs.readFileSync(path.join(root, 'migrations', f), 'utf8'));
    }

    // Aufruf einer RPC-Funktion als angemeldeter Nutzer (wie über supabase.rpc)
    // Nutzer in codeEntered haben den Code der Zwei-Faktor-Anmeldung eingegeben (Token mit aal2)
    const codeEntered = new Set();
    const addFactor = (id) => pg.query(`INSERT INTO auth.mfa_factors (user_id, status) VALUES ($1, 'verified')`, [id]);
    async function rpc(uid, fn, args = {}) {
      const names = Object.keys(args);
      const sql = `SELECT public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) AS r`;
      await pg.query('BEGIN');
      try {
        await pg.query(`SET LOCAL ROLE ${uid ? 'authenticated' : 'anon'}`);
        await pg.query(`SELECT set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)`,
          [uid || '', JSON.stringify({ sub: uid, aal: codeEntered.has(uid) ? 'aal2' : 'aal1' })]);
        const { rows } = await pg.query(sql, names.map((n) => args[n]));
        await pg.query('COMMIT');
        return rows[0].r;
      } catch (e) {
        await pg.query('ROLLBACK');
        throw e;
      }
    }
    const as = (uid) => (fn, args) => rpc(uid, fn, args);
    const rejects = (p, re) => assert.rejects(p, re);
    // Registrierung, wie sie Supabase Auth beim signUp ausführt
    async function signUp(email, meta) {
      const { rows } = await pg.query('INSERT INTO auth.users (email, raw_user_meta_data) VALUES ($1, $2) RETURNING id', [email, meta]);
      return rows[0].id;
    }
    async function seedAdmin(name, email) {
      const id = await signUp(email, { name, phone: '+49 170 0000000' });
      await pg.query(`UPDATE public.profiles SET role = 'admin', status = 'active' WHERE id = $1`, [id]);
      await addFactor(id); codeEntered.add(id);
      return id;
    }

    // Direktzugriff auf Tabellen ist gesperrt, Haltestellen sind lesbar
    await pg.query('BEGIN'); await pg.query('SET LOCAL ROLE authenticated');
    await assert.rejects(pg.query('SELECT * FROM public.profiles'), /permission denied/);
    await pg.query('ROLLBACK');
    await pg.query('BEGIN'); await pg.query('SET LOCAL ROLE anon');
    assert.ok((await pg.query('SELECT * FROM public.stops')).rows.length >= 20);
    await pg.query('ROLLBACK');

    const a1 = as(await seedAdmin('Anna Admin', 'anna@test.de'));
    const a2 = as(await seedAdmin('Bernd Admin', 'bernd@test.de'));

    // Registrierung mit Pflichtangaben
    await rejects(signUp('max@test.de', { name: 'Max', phone: '0170 1' }), /Vor- und Nachnamen/);
    const maxId = await signUp('Max@Test.de', { name: 'Max Fahrer', phone: '+49 170 1111111', is_driver: true });
    const paulaId = await signUp('paula@test.de', { name: 'Paula Mutter', phone: '+49 170 2222222',
      children: [{ name: 'Lena Mutter', school_class: '3b', home_stop: 'laich' }, { name: 'Tom Mutter' }] });
    const driver = as(maxId); const parent = as(paulaId); const guest = as(null);

    const me = await driver('me');
    assert.equal(me.user.email, 'max@test.de');
    assert.equal(me.user.status, 'pending');
    assert.equal((await parent('me')).children.length, 2);
    assert.deepEqual(await guest('me'), { user: null });

    // Vor Freigabe: keine Fahrten; Gäste dürfen gar nichts
    await rejects(driver('list_rides'), /Freigabe/);
    await rejects(guest('list_rides'), /permission denied/);

    // Vier-Augen: ein Admin reicht nicht, doppelt geht nicht
    let r = await a1('admin_decide', { p_type: 'user', p_id: maxId, p_decision: 'approve' });
    assert.equal(r.status, 'pending');
    await rejects(a1('admin_decide', { p_type: 'user', p_id: maxId, p_decision: 'approve' }), /bereits entschieden/);
    await rejects(driver('list_rides'), /Freigabe/);
    await rejects(driver('admin_overview'), /Nur für Admins/);
    r = await a2('admin_decide', { p_type: 'user', p_id: maxId, p_decision: 'approve' });
    assert.equal(r.status, 'active');
    await a1('admin_decide', { p_type: 'user', p_id: paulaId, p_decision: 'approve' });
    await a2('admin_decide', { p_type: 'user', p_id: paulaId, p_decision: 'approve' });

    // Admin-angelegter Nutzer (Edge Function): Anleger hat schon die 1. Freigabe
    const claraId = await signUp('clara@test.de', { name: 'Clara Admin', phone: '+49 170 3333333' });
    await pg.query('SELECT public.admin_register_created_user($1, $2, $3)', [(await a1('me')).user.id, claraId, 'admin']);
    await rejects(a1('admin_decide', { p_type: 'user', p_id: claraId, p_decision: 'approve' }), /bereits entschieden/);
    const ov = await a1('admin_overview');
    const clara = ov.users.find((x) => x.email === 'clara@test.de');
    assert.equal(clara.role, 'admin');
    assert.equal(clara.self_registered, false);
    assert.equal(clara.created_by_name, 'Anna Admin');
    assert.equal(clara.can_decide, false);
    assert.equal(ov.users.find((x) => x.email === 'clara@test.de').approvals.length, 1);

    // Kinder: Lena freigeben, Tom nicht
    const lena = ov.children.find((c) => c.name === 'Lena Mutter'); const tom = ov.children.find((c) => c.name === 'Tom Mutter');
    await a1('admin_decide', { p_type: 'child', p_id: String(lena.id), p_decision: 'approve' });
    await a2('admin_decide', { p_type: 'child', p_id: String(lena.id), p_decision: 'approve' });

    // Fahrt anbieten mit 1 Platz
    const depart = new Date(Date.now() + 3600e3).toISOString();
    r = await driver('create_ride', { p_from_stop: 'jachenau-post', p_to_stop: 'lenggries-schule', p_depart_at: depart, p_seats: 1 });
    const rideId = r.id;
    await rejects(driver('create_ride', { p_from_stop: 'x', p_to_stop: 'lenggries-schule', p_depart_at: depart, p_seats: 1 }), /Unbekannte Haltestelle/);
    await rejects(driver('create_ride', { p_from_stop: 'laich', p_to_stop: 'laich', p_depart_at: depart, p_seats: 1 }), /unterschiedliche/);
    await rejects(driver('create_ride', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_at: new Date(Date.now() + 20 * 864e5).toISOString(), p_seats: 1 }), /14 Tage/);

    let list = await parent('list_rides');
    assert.equal(list.length, 1);
    assert.equal(list[0].free, 1);
    assert.equal(list[0].driver_name, 'Max Fahrer');
    assert.equal(list[0].own, false);

    // nicht freigegebenes Kind kann nicht gebucht werden
    await rejects(parent('book_ride', { p_ride_id: rideId, p_child_ids: [tom.id] }), /noch nicht von zwei Admins/);
    // zu viele Plätze
    await rejects(parent('book_ride', { p_ride_id: rideId, p_child_ids: [lena.id], p_self: true }), /Nur noch 1/);
    // Fahrer kann sich nicht selbst buchen
    await rejects(driver('book_ride', { p_ride_id: rideId, p_self: true }), /eigene Fahrt/);
    // fremdes Kind
    await rejects(a1('book_ride', { p_ride_id: rideId, p_child_ids: [lena.id] }), /eigenen Kinder/);
    r = await parent('book_ride', { p_ride_id: rideId, p_child_ids: [lena.id] });
    assert.equal(r.free_after, 0);

    // Auto voll -> verschwindet aus der Übersicht
    assert.equal((await parent('list_rides')).length, 0);

    // Fahrer sieht Mitfahrer mit Telefonnummer, Mitfahrer sieht Fahrer-Telefon
    await rejects(a1('update_child_info', { p_child_id: lena.id, p_notes: 'x' }), /nicht gefunden/);
    await rejects(parent('update_child_info', { p_child_id: lena.id, p_emergency_phone: 'abc' }), /Notfallkontakt/);
    await parent('update_child_info', { p_child_id: lena.id, p_needs_seat: true, p_notes: 'Erdnussallergie',
      p_emergency_name: 'Oma Maria', p_emergency_phone: '+49 8043 123' });
    const lenaMe = (await parent('me')).children.find((c) => c.id === lena.id);
    assert.equal(lenaMe.notes, 'Erdnussallergie');
    assert.equal(lenaMe.needs_seat, true);
    const mine = await driver('my_rides');
    assert.equal(mine.driving[0].passengers[0].needs_seat, true);
    assert.equal(mine.driving[0].passengers[0].emergency_phone, '+49 8043 123');
    // andere freigegebene Nutzer sehen die Hinweise nicht
    assert.ok(!JSON.stringify(await a1('list_rides')).includes('Erdnuss'));
    assert.equal(mine.driving[0].passengers[0].child_name, 'Lena Mutter');
    assert.equal(mine.driving[0].passengers[0].parent_phone, '+49 170 2222222');
    const pb = await parent('my_rides');
    assert.equal(pb.booked[0].driver_phone, '+49 170 1111111');

    // Abholbestätigung: nur der Fahrer, Eltern sehen den Stand
    const bk = pb.booked[0].booking_id;
    await rejects(parent('ride_checkin', { p_booking_id: bk, p_step: 'picked_up' }), /Nur der Fahrer/);
    // Lena braucht einen Kindersitz: erst bestätigen, dann einsteigen
    assert.deepEqual([mine.driving[0].passengers[0].seat_ok, pb.booked[0].needs_seat], [null, true]);
    await rejects(driver('ride_checkin', { p_booking_id: bk, p_step: 'picked_up' }), /Kindersitz/);
    await rejects(parent('confirm_seat', { p_booking_id: bk, p_ok: true }), /nicht gefunden/);
    await driver('confirm_seat', { p_booking_id: bk, p_ok: false });
    assert.equal((await parent('my_notifications'))[0].title, 'Kein Kindersitz für Lena');
    await driver('confirm_seat', { p_booking_id: bk, p_ok: true });
    assert.equal((await parent('my_rides')).booked[0].seat_ok, true);
    await driver('ride_checkin', { p_booking_id: bk, p_step: 'picked_up' });
    let st = (await parent('my_rides')).booked[0];
    assert.ok(st.picked_up_at && !st.arrived_at);
    await driver('ride_checkin', { p_booking_id: bk, p_step: 'arrived' });
    assert.ok((await driver('my_rides')).driving[0].passengers[0].arrived_at);
    await driver('ride_checkin', { p_booking_id: bk, p_step: 'undo' });
    st = (await parent('my_rides')).booked[0];
    assert.ok(st.picked_up_at && !st.arrived_at);

    // Statistik: öffentlich nur Zahlen, Freigegebene sehen Vornamen
    const sGuest = await guest('stats');
    assert.deepEqual(sGuest, { rides: 1, seats: 1 });
    const sUser = await parent('stats');
    assert.deepEqual(sUser.top_drivers, [{ first_name: 'Max', rides: 1 }]);

    // Stornieren -> Fahrt erscheint wieder; Fremde dürfen nicht stornieren
    await rejects(a1('cancel_booking', { p_booking_id: pb.booked[0].booking_id }), /Keine Berechtigung/);
    await parent('cancel_booking', { p_booking_id: pb.booked[0].booking_id });
    assert.equal((await parent('list_rides')).length, 1);

    // Fahrt absagen -> verschwindet
    await rejects(parent('cancel_ride', { p_ride_id: rideId }), /Nur der Fahrer/);
    await parent('book_ride', { p_ride_id: rideId, p_child_ids: [lena.id] });
    r = await driver('cancel_ride', { p_ride_id: rideId, p_reason: 'Auto in der Werkstatt' });
    assert.equal(r.informed, 1);
    assert.equal((await parent('list_rides')).length, 0);
    const cancelled = (await parent('my_rides')).booked.find((b) => b.ride_id === rideId);
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.cancel_reason, 'Auto in der Werkstatt');
    await rejects(driver('cancel_ride', { p_ride_id: rideId }), /bereits abgesagt/);

    // Wiederkehrende Fahrten: alle Wochentage 12:00, mit und ohne Ferien
    const all7 = [1, 2, 3, 4, 5, 6, 7];
    await rejects(driver('create_series', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_time: '12:00', p_weekdays: [], p_seats: 2 }), /Wochentag/);
    await rejects(parent('create_series', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_time: '12:00', p_weekdays: all7, p_seats: 2 }), /Elterntaxis/);
    const sA = await driver('create_series', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_time: '12:00',
      p_weekdays: all7, p_seats: 2, p_skip_holidays: false });
    assert.ok(sA.rides_created >= 14 && sA.rides_created <= 15, `rides_created=${sA.rides_created}`);
    await a1('admin_add_holiday', { p_name: 'Testferien', p_start: new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10) });
    await rejects(driver('admin_add_holiday', { p_name: 'x', p_start: '2030-01-01' }), /Nur für Admins/);
    const { rows: [{ n: holidayDays }] } = await pg.query(`SELECT count(*)::int n FROM public.rides r
      WHERE r.series_id = $1 AND public._holiday((r.depart_at AT TIME ZONE 'Europe/Berlin')::date) IS NOT NULL`, [sA.id]);
    assert.ok(holidayDays >= 1);
    const sB = await driver('create_series', { p_from_stop: 'orth', p_to_stop: 'laich', p_depart_time: '13:00', p_weekdays: all7, p_seats: 2 });
    assert.equal(sB.rides_created, sA.rides_created - holidayDays);
    // erneutes Laden legt nichts doppelt an
    await parent('list_rides'); await driver('my_rides');
    const series = await driver('my_series');
    assert.equal(series.length, 2);
    assert.equal(series.find((x) => x.id === sA.id).upcoming.length, sA.rides_created);
    assert.ok((await parent('list_rides')).some((x) => x.series_id === sB.id));
    // einzelnen Termin absagen, dann Serie beenden
    const first = series.find((x) => x.id === sB.id).upcoming[0];
    await driver('cancel_ride', { p_ride_id: first.id });
    await parent('list_rides');
    assert.equal((await driver('my_series')).find((x) => x.id === sB.id).upcoming[0].status, 'cancelled');
    await rejects(parent('end_series', { p_series_id: sA.id }), /Nur der Fahrer/);
    r = await driver('end_series', { p_series_id: sA.id });
    assert.equal(r.cancelled, sA.rides_created);
    await driver('end_series', { p_series_id: sB.id });
    assert.equal((await driver('my_series')).length, 0);
    assert.ok(!(await parent('list_rides')).some((x) => x.series_id));
    assert.ok((await parent('holidays')).some((h) => h.name === 'Testferien'));

    // Benachrichtigungen
    const kinds = async (who) => (await who('my_notifications')).map((n) => n.kind);
    const dk = await kinds(driver);
    assert.ok(dk.includes('approved') && dk.includes('booking') && dk.includes('unbooked'), dk.join());
    const pn = await parent('my_notifications');
    const pk = pn.map((n) => n.kind);
    for (const k of ['approved', 'picked_up', 'arrived', 'cancelled', 'new_series']) assert.ok(pk.includes(k), `${k} fehlt: ${pk}`);
    assert.match(pn.find((n) => n.kind === 'cancelled' && n.body.includes('Werkstatt')).body, /Grund: Auto in der Werkstatt/);
    assert.match(pn.find((n) => n.kind === 'picked_up').title, /^Lena ist eingestiegen$/);
    assert.ok(!pk.includes('new_ride'), 'Fahrt Jachenau Post → Schule betrifft Lena (Laich) nicht');
    // Sammelnachricht beim Beenden einer Serie mit mehreren gebuchten Terminen
    const sC = await driver('create_series', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_time: '14:00', p_weekdays: all7, p_seats: 3, p_skip_holidays: false });
    const up = (await driver('my_series')).find((x) => x.id === sC.id).upcoming;
    await parent('book_ride', { p_ride_id: up[0].id, p_child_ids: [lena.id] });
    await parent('book_ride', { p_ride_id: up[1].id, p_child_ids: [lena.id] });
    await driver('end_series', { p_series_id: sC.id });
    assert.ok((await parent('my_notifications')).some((n) => n.title === '2 Fahrten abgesagt'));
    // eigene Haltestellen beobachten
    await parent('update_notify_settings', { p_email: true, p_new_rides: true, p_watch_stops: ['jachenau-post', 'gibtsnicht'] });
    assert.deepEqual((await parent('me')).notify.watch_stops, ['jachenau-post']);
    await driver('create_ride', { p_from_stop: 'jachenau-post', p_to_stop: 'lenggries-schule', p_depart_at: depart, p_seats: 2 });
    assert.equal((await parent('my_notifications'))[0].kind, 'new_ride');
    assert.ok((await parent('me')).notify.unread > 0);
    await parent('mark_notifications_read');
    assert.equal((await parent('me')).notify.unread, 0);
    // Push-Anmeldung und Abholen durch die Edge Function (nur mit Service-Rolle)
    await rejects(parent('save_push_subscription', { p_endpoint: 'http://x', p_p256dh: 'a', p_auth: 'b' }), /Ungültige/);
    await parent('save_push_subscription', { p_endpoint: 'https://push.example/abc', p_p256dh: 'BKey', p_auth: 'auth' });
    assert.equal((await parent('me')).notify.push_devices, 1);
    await rejects(parent('_claim_notifications'), /permission denied/);
    await pg.query(`INSERT INTO private.settings VALUES ('notify_url', 'https://example.invalid/functions/v1/send-notifications')`);
    await pg.query('BEGIN'); await pg.query('SET LOCAL ROLE service_role');
    const claimed = (await pg.query('SELECT public._claim_notifications() r')).rows[0].r;
    const again = (await pg.query('SELECT public._claim_notifications() r')).rows[0].r;
    await pg.query('COMMIT');
    const forParent = claimed.filter((n) => n.subscriptions.length);
    assert.ok(forParent.length > 0);
    assert.equal(forParent[0].email, 'paula@test.de');
    assert.equal(forParent[0].subscriptions[0].keys.auth, 'auth');
    assert.deepEqual(again, []);
    await parent('delete_push_subscription', { p_endpoint: 'https://push.example/abc' });
    assert.equal((await parent('me')).notify.push_devices, 0);

    // Ablehnung durch einen Admin reicht
    r = await a2('admin_decide', { p_type: 'child', p_id: String(tom.id), p_decision: 'reject', p_comment: 'unklar' });
    assert.equal(r.status, 'rejected');

    // Datenschutz: Einwilligung aus der Registrierung, sonst nachträglich
    const evaId = await signUp('eva@test.de', { name: 'Eva Neu', phone: '+49 170 4444444', privacy: true, privacy_version: '2026-12-21' });
    const eva = as(evaId);
    assert.equal((await eva('me')).privacy.version, '2026-12-21');
    assert.ok((await eva('me')).privacy.accepted_at);
    assert.equal((await driver('me')).privacy.accepted_at, null);
    await driver('accept_privacy', { p_version: '2026-12-21' });
    assert.ok((await driver('me')).privacy.accepted_at);

    // Mitfahrgesuche: Paula sucht für Lena, Max nimmt sie mit
    const want = new Date(Date.now() + 5 * 3600e3).toISOString();
    await rejects(parent('create_request', { p_from_stop: 'laich', p_to_stop: 'lenggries-schule', p_depart_at: want }), /mindestens ein Kind/);
    await rejects(parent('create_request', { p_from_stop: 'laich', p_to_stop: 'lenggries-schule', p_depart_at: want, p_child_ids: [tom.id] }), /noch nicht von zwei Admins/);
    await rejects(driver('create_request', { p_from_stop: 'laich', p_to_stop: 'lenggries-schule', p_depart_at: want, p_child_ids: [lena.id] }), /eigenen Kinder/);
    await driver('update_notify_settings', { p_email: false, p_new_rides: true, p_watch_stops: ['laich'] });
    const req = await parent('create_request', { p_from_stop: 'laich', p_to_stop: 'lenggries-schule', p_depart_at: want,
      p_child_ids: [lena.id], p_note: 'bis 7:30 an der Schule' });
    assert.equal((await driver('my_notifications'))[0].kind, 'new_request');
    let rq = await driver('list_requests');
    assert.equal(rq.others.length, 1);
    assert.equal(rq.others[0].seats, 1);
    assert.equal(rq.others[0].requester_name, 'Paula Mutter');
    assert.equal((await parent('list_requests')).others.length, 0, 'Paula ist kein Elterntaxi und sieht keine fremden Gesuche');
    assert.equal((await parent('list_requests')).mine[0].status, 'open');
    await rejects(parent('offer_for_request', { p_request_id: req.id }), /Elterntaxis/);
    await rejects(driver('offer_for_request', { p_request_id: req.id, p_seats: 9 }), /1 bis 8/);
    // passende eigene Fahrt wird vorgeschlagen und genutzt
    const fit = await driver('create_ride', { p_from_stop: 'laich', p_to_stop: 'lenggries-schule',
      p_depart_at: new Date(Date.now() + 5.5 * 3600e3).toISOString(), p_seats: 3 });
    rq = await driver('list_requests');
    assert.deepEqual(rq.others[0].my_rides.map((x) => x.id), [fit.id]);
    const off = await driver('offer_for_request', { p_request_id: req.id, p_ride_id: fit.id });
    assert.equal(off.ride_id, fit.id);
    await rejects(driver('offer_for_request', { p_request_id: req.id }), /nicht mehr offen/);
    const myReq = (await parent('list_requests')).mine[0];
    assert.equal(myReq.status, 'matched');
    assert.equal(myReq.driver_name, 'Max Fahrer');
    assert.ok((await parent('my_rides')).booked.some((b) => b.ride_id === fit.id && b.child_id === lena.id));
    assert.match((await parent('my_notifications'))[0].title, /^Max Fahrer nimmt Lena mit$/);
    assert.ok(!(await driver('my_notifications')).some((n) => n.kind === 'booking' && n.body.includes('Laich → Lenggries')), 'keine Nachricht über eigene Buchung');
    // neue Fahrt für ein Gesuch, dann zurückziehen
    const req2 = await parent('create_request', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_at: want, p_child_ids: [lena.id] });
    const off2 = await driver('offer_for_request', { p_request_id: req2.id, p_seats: 1 });
    assert.ok(!(await parent('list_rides')).some((x) => x.id === off2.ride_id), 'Auto ist mit Lena voll');
    const req3 = await parent('create_request', { p_from_stop: 'orth', p_to_stop: 'laich', p_depart_at: want, p_child_ids: [lena.id] });
    await rejects(driver('withdraw_request', { p_request_id: req3.id }), /nicht gefunden/);
    await parent('withdraw_request', { p_request_id: req3.id });
    assert.equal((await driver('list_requests')).others.length, 0);

    // Rückfahrt mit einem Klick: Strecke getauscht, Eltern der Hinfahrt bekommen Bescheid und sehen sie bei der Buchung
    const hin = await driver('create_ride', { p_from_stop: 'jachenau-post', p_to_stop: 'lenggries-schule',
      p_depart_at: new Date(Date.now() + 26 * 3600e3).toISOString(), p_seats: 3 });
    await parent('book_ride', { p_ride_id: hin.id, p_child_ids: [lena.id] });
    await rejects(parent('create_return_ride', { p_ride_id: hin.id, p_depart_at: new Date(Date.now() + 32 * 3600e3).toISOString() }), /nicht gefunden/);
    await rejects(driver('create_return_ride', { p_ride_id: hin.id, p_depart_at: new Date(Date.now() + 25 * 3600e3).toISOString() }), /nach der Hinfahrt/);
    const back = await driver('create_return_ride', { p_ride_id: hin.id, p_depart_at: new Date(Date.now() + 32 * 3600e3).toISOString() });
    await rejects(driver('create_return_ride', { p_ride_id: hin.id, p_depart_at: new Date(Date.now() + 33 * 3600e3).toISOString() }), /schon eine Rückfahrt/);
    const backRide = (await parent('list_rides')).find((x) => x.id === back.id);
    assert.deepEqual([backRide.from_stop, backRide.to_stop, backRide.seats, backRide.return_of], ['lenggries-schule', 'jachenau-post', 3, hin.id]);
    const pNotes = await parent('my_notifications');
    assert.equal(pNotes[0].kind, 'return_ride');
    assert.ok(!pNotes.some((n) => n.kind === 'new_ride' && n.body.includes('Lenggries, Schule → Jachenau')), 'keine doppelte Nachricht');
    let hinB = (await parent('my_rides')).booked.find((b) => b.ride_id === hin.id);
    assert.deepEqual([hinB.return_ride.id, hinB.return_ride.free, hinB.return_ride.booked], [back.id, 3, false]);
    await parent('book_ride', { p_ride_id: back.id, p_child_ids: [lena.id] });
    hinB = (await parent('my_rides')).booked.find((b) => b.ride_id === hin.id);
    assert.equal(hinB.return_ride.booked, true);
    assert.equal((await driver('my_rides')).driving.find((x) => x.id === hin.id).return_ride.id, back.id);

    // Danke sagen: erst ab Abfahrt, nur wer mitgefahren ist, nur einmal
    await rejects(parent('thank_driver', { p_ride_id: hin.id }), /ab der Abfahrt/);
    await pg.query(`UPDATE public.rides SET depart_at = now() - interval '1 hour' WHERE id = $1`, [hin.id]);
    await rejects(a1('thank_driver', { p_ride_id: hin.id }), /eingebucht/);
    assert.equal((await parent('my_rides')).booked.find((b) => b.ride_id === hin.id).can_thank, true);
    await parent('thank_driver', { p_ride_id: hin.id, p_message: 'Lena war begeistert!' });
    await rejects(parent('thank_driver', { p_ride_id: hin.id }), /schon Danke/);
    const dn = (await driver('my_notifications'))[0];
    assert.deepEqual([dn.kind, dn.title], ['thanks', 'Paula sagt Danke!']);
    assert.match(dn.body, /Lena war begeistert/);
    const dMine = await driver('my_rides');
    assert.equal(dMine.thanks_total, 1);
    assert.deepEqual(dMine.driving.find((x) => x.id === hin.id).thanks, [{ name: 'Paula', message: 'Lena war begeistert!' }]);
    assert.equal((await parent('my_rides')).booked.find((b) => b.ride_id === hin.id).thanked, true);

    // Admin-Übersicht: nur für Admins, Fahrten zählen ab einer Buchung, Woche nach Ortszeit
    await rejects(parent('admin_stats'), /Nur für Admins/);
    const s0 = await a1('admin_stats');
    assert.equal(s0.weeks.length, 12);
    const { rows: [{ mon }] } = await pg.query(`SELECT date_trunc('week', now() AT TIME ZONE 'Europe/Berlin')::date::text AS mon`);
    assert.equal(s0.weeks[11].week, mon);
    assert.ok(s0.users_recent >= 2 && s0.users_recent <= s0.users_active);
    // Vor 5 Wochen: Montag 0:30 Ortszeit gehört schon zur Woche, Sonntag 23:30 davor noch nicht
    const addRide = async (offset, status = 'open') => (await pg.query(`INSERT INTO public.rides (driver_id, from_stop, to_stop, depart_at, seats, status, note)
      VALUES ($1, 'jachenau-post', 'lenggries-schule', ($2::date - 35 + $3::interval) AT TIME ZONE 'Europe/Berlin', 3, $4, 'GEHEIM') RETURNING id`,
    [maxId, mon, offset, status])).rows[0].id;
    const old = [await addRide('30 minutes'), await addRide('-30 minutes'), await addRide('1 day'), await addRide('2 days', 'cancelled')];
    for (const id of [old[0], old[1], old[3]]) {
      await pg.query('INSERT INTO public.bookings (ride_id, booked_by, child_id) VALUES ($1, $2, $3), ($1, $2, NULL)', [id, paulaId, lena.id]);
    }
    const wk = (await a1('admin_stats')).weeks;
    assert.deepEqual(wk[6], { week: wk[6].week, rides: 1, seats: 2, empty: 1, cancelled: 1 });
    assert.deepEqual([wk[5].rides, wk[5].seats], [1, 2]);

    // Export: nur für Admins, Zeitraum inklusive, keine Namen oder Freitexte
    const { rows: [span] } = await pg.query('SELECT ($1::date - 36)::text AS a, ($1::date - 33)::text AS b', [mon]);
    await rejects(parent('admin_export_rides', { p_from: span.a, p_to: span.b }), /Nur für Admins/);
    await rejects(a1('admin_export_rides', { p_from: span.b, p_to: span.a }), /liegt vor/);
    await rejects(a1('admin_export_rides', { p_from: null, p_to: span.a }), /angeben/);
    const exp = await a1('admin_export_rides', { p_from: span.a, p_to: span.b });
    assert.deepEqual(exp.map((e) => [e.time, e.weekday, e.children, e.adults, e.status]),
      [['23:30', 7, 1, 1, 'gefahren'], ['00:30', 1, 1, 1, 'gefahren'], ['00:00', 2, 0, 0, 'ohne Mitfahrer'], ['00:00', 3, 0, 0, 'abgesagt']]);
    assert.deepEqual(Object.keys(exp[0]).sort(), ['adults', 'children', 'date', 'from', 'regular', 'seats', 'status', 'time', 'to', 'weekday']);
    assert.ok(!/GEHEIM|Paula|Lena|Max/.test(JSON.stringify(exp)));
    await pg.query('DELETE FROM public.rides WHERE id = ANY($1)', [old]);

    // Live-Status: nur der Fahrer, nur kurz vor der Abfahrt, Eltern bekommen Bescheid, doppelt tippen meldet nichts
    const live = await driver('create_ride', { p_from_stop: 'petern', p_to_stop: 'lenggries-schule',
      p_depart_at: new Date(Date.now() + 26 * 3600e3).toISOString(), p_seats: 3 });
    const liveBack = await driver('create_ride', { p_from_stop: 'lenggries-schule', p_to_stop: 'petern',
      p_depart_at: new Date(Date.now() + 27 * 3600e3).toISOString(), p_seats: 3 });
    for (const x of [live, liveBack]) await parent('book_ride', { p_ride_id: x.id, p_child_ids: [lena.id] });
    await rejects(driver('ride_live_status', { p_ride_id: live.id, p_step: 'departed' }), /kurz vor der Abfahrt/);
    // Je nach Uhrzeit liegen frühere Testbuchungen noch heute: weit genug weg schieben
    await pg.query(`UPDATE public.rides SET depart_at = depart_at + interval '3 days' WHERE depart_at BETWEEN now() AND now() + interval '24 hours' AND series_id IS NULL`);
    await rejects(parent('report_absent', { p_child_id: lena.id }), /heute in keiner/);
    // beide Fahrten auf "gleich, noch heute" legen
    await pg.query(`UPDATE public.rides SET depart_at = now() + interval '30 seconds' WHERE id = $1`, [live.id]);
    await pg.query(`UPDATE public.rides SET depart_at = now() + interval '40 seconds' WHERE id = $1`, [liveBack.id]);
    await rejects(parent('ride_live_status', { p_ride_id: live.id, p_step: 'departed' }), /nicht gefunden/);
    await rejects(driver('ride_live_status', { p_ride_id: live.id, p_step: 'delay', p_delay: 500 }), /120/);
    assert.equal((await driver('ride_live_status', { p_ride_id: live.id, p_step: 'delay', p_delay: 10 })).informed, 1);
    assert.equal((await driver('ride_live_status', { p_ride_id: live.id, p_step: 'delay', p_delay: 10 })).informed, 0);
    let ln = (await parent('my_notifications'))[0];
    assert.deepEqual([ln.kind, ln.title], ['delay', 'Max kommt etwa 10 Minuten später']);
    assert.ok((await a1('list_rides')).some((x) => x.id === live.id && x.delay_min === 10));
    await driver('ride_live_status', { p_ride_id: live.id, p_step: 'departed' });
    ln = (await parent('my_notifications'))[0];
    assert.deepEqual([ln.kind, ln.title], ['departed', 'Max ist losgefahren']);
    assert.match(ln.body, /10 Minuten später als geplant/);
    // unterwegs: nicht mehr buchbar
    assert.ok(!(await a1('list_rides')).some((x) => x.id === live.id));
    await rejects(a1('book_ride', { p_ride_id: live.id, p_self: true }), /schon losgefahren/);
    let liveB = (await parent('my_rides')).booked.find((b) => b.ride_id === live.id);
    assert.ok(liveB.started_at && liveB.delay_min === 10 && liveB.absent_open === true);
    await driver('ride_live_status', { p_ride_id: live.id, p_step: 'undo' });
    assert.match((await parent('my_notifications'))[0].title, /doch noch nicht losgefahren/);
    // schon eingestiegen: keine Nachricht mehr und nicht mehr austragbar
    await driver('confirm_seat', { p_booking_id: liveB.booking_id, p_ok: true });
    await driver('ride_checkin', { p_booking_id: liveB.booking_id, p_step: 'picked_up' });
    assert.equal((await driver('ride_live_status', { p_ride_id: live.id, p_step: 'departed' })).informed, 0);
    await driver('ride_live_status', { p_ride_id: live.id, p_step: 'undo' });
    await driver('ride_checkin', { p_booking_id: liveB.booking_id, p_step: 'undo' });

    // Für heute austragen: geplante Zeit vorbei, aber Fahrer verspätet -> geht noch. Eine Nachricht für beide Fahrten.
    await pg.query(`UPDATE public.rides SET depart_at = now() - interval '1 second' WHERE id = $1`, [live.id]);
    const absReq = (await pg.query(`INSERT INTO public.ride_requests (user_id, from_stop, to_stop, depart_at, child_ids)
      VALUES ($1, 'orth', 'laich', now() + interval '30 seconds', $2) RETURNING id`, [paulaId, [lena.id]])).rows[0].id;
    await rejects(a1('report_absent', { p_child_id: lena.id }), /eigenen Kinder/);
    const before = (await driver('my_notifications')).filter((n) => n.kind === 'unbooked').length;
    const abs = await parent('report_absent', { p_child_id: lena.id });
    assert.deepEqual([abs.rides, abs.drivers], [2, ['Max']]);
    const an = await driver('my_notifications');
    assert.deepEqual([an[0].kind, an[0].title], ['absent', 'Lena Mutter fährt heute nicht mit']);
    assert.equal(an.filter((n) => n.kind === 'absent').length, 1);
    assert.equal(an.filter((n) => n.kind === 'unbooked').length, before, 'keine zweite Storno-Nachricht');
    assert.ok(!/krank/i.test(JSON.stringify(an)), 'kein Hinweis auf Krankheit');
    assert.ok(!(await parent('my_rides')).booked.some((b) => [live.id, liveBack.id].includes(b.ride_id)));
    assert.equal((await pg.query('SELECT status FROM public.ride_requests WHERE id = $1', [absReq])).rows[0].status, 'withdrawn');
    assert.ok((await parent('my_rides')).booked.length > 0, 'andere Buchungen bleiben');
    // normales Storno meldet weiterhin
    await parent('book_ride', { p_ride_id: liveBack.id, p_child_ids: [lena.id] });
    await parent('cancel_booking', { p_booking_id: (await parent('my_rides')).booked.find((b) => b.ride_id === liveBack.id).booking_id });
    assert.equal((await driver('my_notifications'))[0].kind, 'unbooked');
    // Absage nach der geplanten Zeit, aber vor der verspäteten: Eltern erfahren es
    await driver('ride_live_status', { p_ride_id: liveBack.id, p_step: 'delay', p_delay: 20 });
    await parent('book_ride', { p_ride_id: liveBack.id, p_child_ids: [lena.id] });
    await pg.query(`UPDATE public.rides SET depart_at = now() - interval '5 minutes' WHERE id = $1`, [liveBack.id]);
    await driver('cancel_ride', { p_ride_id: liveBack.id, p_reason: 'Panne' });
    assert.match((await parent('my_notifications'))[0].body, /Panne/);

    // Feedback: Admins sehen es und haken es ab
    await rejects(parent('send_feedback', { p_kind: 'problem', p_message: '  ' }), /kurz/);
    await rejects(parent('send_feedback', { p_kind: 'x', p_message: 'Hallo' }), /auswählen/);
    await rejects(guest('send_feedback', { p_kind: 'lob', p_message: 'Hallo' }), /permission denied/);
    await parent('send_feedback', { p_kind: 'idee', p_message: 'Bitte größere Schrift', p_page: '#/meine' });
    assert.deepEqual([(await a1('my_notifications'))[0].title, (await a2('my_notifications'))[0].kind], ['Feedback von Paula Mutter', 'feedback']);
    await rejects(parent('admin_feedback'), /Nur für Admins/);
    const fb = await a1('admin_feedback');
    assert.deepEqual([fb.length, fb[0].message, fb[0].user_name, fb[0].done_at], [1, 'Bitte größere Schrift', 'Paula Mutter', null]);
    await rejects(parent('admin_feedback_done', { p_id: fb[0].id }), /Nur für Admins/);
    await a1('admin_feedback_done', { p_id: fb[0].id });
    assert.equal((await a2('admin_feedback'))[0].done_by_name, 'Anna Admin');

    // Zwei-Faktor-Anmeldung: Admin-Rechte nur mit eingerichtetem zweiten Faktor UND eingegebenem Code
    const annaId = (await a1('me')).user.id; const berndId = (await a2('me')).user.id;
    assert.equal((await a1('me')).two_factor, true);
    codeEntered.delete(annaId);
    assert.deepEqual(await a1('me'), { user: null, code_needed: true });
    await rejects(a1('list_rides'), /Authenticator-App/);
    await rejects(a1('admin_overview'), /Authenticator-App/);
    await rejects(a1('delete_my_account'), /Authenticator-App/);
    assert.equal((await a1('stats')).top_drivers, undefined);
    codeEntered.add(annaId);
    await rejects(a1('admin_reset_two_factor', { p_user: annaId }), /eigene/);
    await rejects(parent('admin_reset_two_factor', { p_user: annaId }), /Nur für Admins/);
    await rejects(a1('admin_reset_two_factor', { p_user: paulaId }), /keine Zwei-Faktor/);
    await pg.query('INSERT INTO auth.sessions (user_id) VALUES ($1), ($2)', [annaId, berndId]);
    assert.deepEqual((await a1('admin_two_factor')).sort(), [annaId, berndId].sort());
    assert.equal((await a1('admin_check')).id, annaId);
    await a1('admin_reset_two_factor', { p_user: berndId });
    assert.deepEqual((await pg.query('SELECT user_id FROM auth.sessions')).rows, [{ user_id: annaId }]);
    // Zurückgesetzter Admin: App geht, Admin-Rechte erst wieder nach dem Einrichten (auch mit altem aal2-Token)
    assert.equal((await a2('my_notifications'))[0].kind, 'security');
    const foreign = (await driver('create_ride', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_at: depart, p_seats: 2 })).id;
    for (const withCode of [true, false]) {
      if (!withCode) codeEntered.delete(berndId);
      assert.equal((await a2('me')).user.role, 'admin');
      await a2('list_rides');
      await rejects(a2('admin_overview'), /braucht die Zwei-Faktor/);
      await rejects(a2('admin_check'), /braucht die Zwei-Faktor/);
      await rejects(a2('cancel_ride', { p_ride_id: foreign }), /Nur der Fahrer/);
    }
    await addFactor(berndId); codeEntered.add(berndId);
    await a2('cancel_ride', { p_ride_id: foreign });

    // Kalender-Abo: geheime Adresse, nur eigene Fahrten, keine Telefonnummern oder Hinweise
    assert.deepEqual(await parent('calendar_link'), { token: null });
    const tok = (await parent('calendar_on')).token;
    assert.match(tok, /^[0-9a-f]{64}$/);
    assert.equal((await parent('calendar_link')).token, tok);
    const feed = async (t) => (await pg.query('SELECT public.calendar_feed($1) r', [t])).rows[0].r;
    await rejects(parent('calendar_feed', { p_token: tok }), /permission denied/);
    const kid = await pg.query(`SELECT id FROM public.children WHERE parent_id = $1 AND status = 'active' LIMIT 1`, [paulaId]);
    const calRide = (await driver('create_ride', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_at: new Date(Date.now() + 30 * 3600e3).toISOString(), p_seats: 2 })).id;
    await parent('book_ride', { p_ride_id: calRide, p_child_ids: [kid.rows[0].id], p_self: true });
    const pe = (await feed(tok)).find((e) => e.id === calRide);
    assert.deepEqual([pe.role, pe.from, pe.driver, pe.names, pe.self], ['passenger', 'Laich', 'Max', ['Lena'], true]);
    const de = (await feed((await driver('calendar_on')).token)).find((e) => e.id === calRide);
    assert.deepEqual([de.role, de.names, de.seats], ['driver', ['Lena', 'Paula'], 2]);
    assert.ok(!/170|8043|Erdnuss|Mutter/.test(JSON.stringify([pe, de])));
    const tok2 = (await parent('calendar_on')).token;
    assert.equal(await feed(tok), null, 'alte Adresse gilt nicht mehr');
    assert.ok(await feed(tok2));
    await parent('calendar_off');
    assert.equal(await feed(tok2), null);
    assert.equal(await feed(null), null);

    // Zweites Elternteil: einladen, annehmen, zwei Admins geben frei
    const benId = await signUp('ben@test.de', { name: 'Ben Vater', phone: '+49 170 4444444' });
    const ben = as(benId); const kidId = Number(kid.rows[0].id);
    await a1('admin_decide', { p_type: 'user', p_id: benId, p_decision: 'approve' });
    await a2('admin_decide', { p_type: 'user', p_id: benId, p_decision: 'approve' });
    await rejects(ben('create_child_invite', { p_child_id: kidId }), /nur das Elternteil/);
    const oldInv = (await parent('create_child_invite', { p_child_id: kidId })).token;
    const inv = (await parent('create_child_invite', { p_child_id: kidId })).token;
    await rejects(ben('child_invite_info', { p_token: oldInv }), /gilt nicht mehr/);
    await rejects(guest('child_invite_info', { p_token: inv }), /permission denied/);
    assert.deepEqual(await ben('child_invite_info', { p_token: inv }), { child: 'Lena', invited_by: 'Paula Mutter', own: false });
    await rejects(parent('accept_child_invite', { p_token: inv }), /eigener Link/);
    await ben('accept_child_invite', { p_token: inv });
    await rejects(a1('accept_child_invite', { p_token: inv }), /gilt nicht mehr/);
    assert.match((await parent('my_notifications'))[0].title, /Ben Vater hat deine Einladung/);
    // Vor der Freigabe: nur der Vorname, keine Rechte
    let bm = await ben('me');
    assert.deepEqual([bm.children, bm.waiting_children], [[], ['Lena']]);
    const calBooking = (await parent('my_rides')).booked.find((b) => b.ride_id === calRide && b.child_id === kidId).booking_id;
    await rejects(ben('cancel_booking', { p_booking_id: calBooking }), /Berechtigung/);
    const link = (await a1('admin_overview')).links.find((l) => l.user_id === benId);
    assert.deepEqual([link.child_name, link.parent_name, link.can_decide], ['Lena Mutter', 'Paula Mutter', true]);
    assert.equal((await a1('admin_decide', { p_type: 'link', p_id: String(link.id), p_decision: 'approve' })).status, 'pending');
    await rejects(a1('admin_decide', { p_type: 'link', p_id: String(link.id), p_decision: 'approve' }), /bereits entschieden/);
    assert.equal((await ben('me')).children.length, 0);
    assert.equal((await a2('admin_decide', { p_type: 'link', p_id: String(link.id), p_decision: 'approve' })).status, 'active');
    bm = await ben('me');
    assert.deepEqual([bm.children[0].name, bm.children[0].own, bm.children[0].parents.map((x) => x.name)], ['Lena Mutter', false, ['Paula Mutter', 'Ben Vater']]);
    // Beide sehen die Buchung, Selbst-Buchungen des anderen nicht; auch im Kalender
    const bb = (await ben('my_rides')).booked.filter((b) => b.ride_id === calRide);
    assert.deepEqual(bb.map((b) => [b.child_name, b.booked_by_name]), [['Lena Mutter', 'Paula Mutter']]);
    const benFeed = (await feed((await ben('calendar_on')).token)).find((e) => e.id === calRide);
    assert.deepEqual([benFeed.names, benFeed.self], [['Lena'], false]);
    // Verspätung, Einsteigen: beide bekommen genau eine Nachricht
    const count = async (who, k) => (await who('my_notifications')).filter((n) => n.kind === k).length;
    await pg.query(`UPDATE public.rides SET depart_at = now() + interval '20 minutes' WHERE id = $1`, [calRide]);
    let b0 = [await count(parent, 'delay'), await count(ben, 'delay'), await count(parent, 'picked_up'), await count(ben, 'picked_up')];
    await driver('ride_live_status', { p_ride_id: calRide, p_step: 'delay', p_delay: 5 });
    await driver('confirm_seat', { p_booking_id: calBooking, p_ok: true });
    await driver('ride_checkin', { p_booking_id: calBooking, p_step: 'picked_up' });
    assert.deepEqual([await count(parent, 'delay'), await count(ben, 'delay'), await count(parent, 'picked_up'), await count(ben, 'picked_up')], b0.map((n) => n + 1));
    await driver('ride_checkin', { p_booking_id: calBooking, p_step: 'undo' });
    // Das andere Elternteil storniert: Fahrer und Paula erfahren es, danach bucht Ben neu; doppelt geht nicht
    await ben('cancel_booking', { p_booking_id: calBooking });
    assert.match((await driver('my_notifications'))[0].body, /Ben Vater hat storniert/);
    assert.equal((await parent('my_notifications'))[0].kind, 'unbooked');
    await ben('book_ride', { p_ride_id: calRide, p_child_ids: [kidId] });
    await rejects(parent('book_ride', { p_ride_id: calRide, p_child_ids: [kidId] }), /bereits eingebucht/);
    await rejects(ben('book_ride', { p_ride_id: calRide, p_child_ids: [tom.id] }), /eigenen Kinder/);
    // Fahrer entfernt / sagt ab: beide
    b0 = [await count(parent, 'removed'), await count(ben, 'removed')];
    await driver('cancel_booking', { p_booking_id: (await ben('my_rides')).booked.find((b) => b.ride_id === calRide).booking_id });
    assert.deepEqual([await count(parent, 'removed'), await count(ben, 'removed')], b0.map((n) => n + 1));
    // Verknüpfung lösen: Buchung geht an Paula, Ben sieht nichts mehr
    await ben('book_ride', { p_ride_id: calRide, p_child_ids: [kidId] });
    await rejects(driver('remove_child_parent', { p_link_id: link.id }), /nicht gefunden/);
    await parent('remove_child_parent', { p_link_id: link.id });
    assert.equal((await ben('me')).children.length, 0);
    assert.ok(!(await ben('my_rides')).booked.some((b) => b.ride_id === calRide));
    assert.ok((await parent('my_rides')).booked.some((b) => b.ride_id === calRide && b.child_id === kidId && !b.booked_by_name));
    // Löscht das Hauptkonto, bleibt das Kind samt Buchung beim anderen Elternteil
    const evi = as(await signUp('evi@test.de', { name: 'Evi Mama', phone: '+49 170 5555555', children: [{ name: 'Rosa Mama' }] }));
    const rosa = (await evi('me')).children[0].id;
    await pg.query(`UPDATE public.profiles SET status = 'active' WHERE email = 'evi@test.de'`);
    await pg.query(`UPDATE public.children SET status = 'active' WHERE id = $1`, [rosa]);
    await ben('accept_child_invite', { p_token: (await evi('create_child_invite', { p_child_id: rosa })).token });
    await pg.query(`UPDATE public.child_parents SET status = 'active' WHERE child_id = $1`, [rosa]);
    const rosaRide = (await driver('create_ride', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_at: new Date(Date.now() + 26 * 3600e3).toISOString(), p_seats: 2 })).id;
    await evi('book_ride', { p_ride_id: rosaRide, p_child_ids: [rosa], p_self: true });
    await evi('delete_my_account');
    assert.deepEqual((await ben('me')).children.map((c) => [c.name, c.own]), [['Rosa Mama', true]]);
    assert.deepEqual((await ben('my_rides')).booked.filter((b) => b.ride_id === rosaRide).map((b) => b.child_name), ['Rosa Mama']);

    // Mehr Sicherheit: Fahrzeug, Codewort, erlaubte Fahrer, Ankunftswarnung
    const inH = (h) => new Date(Date.now() + h * 3600e3).toISOString();
    await rejects(driver('update_vehicle', { p_model: 'VW Touran' }), /Kennzeichen/);
    await rejects(driver('update_vehicle', { p_model: 'VW', p_plate: '<b>' }), /gültiges Kennzeichen/);
    await driver('update_vehicle', { p_model: 'VW Touran', p_color: 'blau', p_plate: 'töl-ab 123' });
    assert.deepEqual((await driver('me')).vehicle, { model: 'VW Touran', color: 'blau', plate: 'TÖL-AB 123' });
    // Zweites Elterntaxi
    const uweId = await signUp('uwe@test.de', { name: 'Uwe Zweit', phone: '+49 170 6666666', is_driver: true });
    await pg.query(`UPDATE public.profiles SET status = 'active' WHERE id = $1`, [uweId]);
    const uwe = as(uweId);
    assert.deepEqual((await parent('list_drivers')).map((d) => d.name).filter((n) => /Max|Uwe/.test(n)), ['Max Fahrer', 'Uwe Zweit']);

    const uweRide = (await uwe('create_ride', { p_from_stop: 'laich', p_to_stop: 'lenggries-schule', p_depart_at: inH(40), p_seats: 3 })).id;
    const uweRide2 = (await uwe('create_ride', { p_from_stop: 'laich', p_to_stop: 'lenggries-schule', p_depart_at: inH(41), p_seats: 3 })).id;
    await parent('book_ride', { p_ride_id: uweRide, p_child_ids: [kidId] });
    assert.match((await uwe('my_notifications'))[0].body, /Lena braucht einen Kindersitz/);
    const pick = (o) => ({ p_child_id: kidId, p_codeword: 'Murmeltier', p_driver_rule: 'list', p_driver_ids: [maxId], ...o });
    await rejects(ben('update_child_pickup', pick()), /nicht gefunden/);
    await rejects(parent('update_child_pickup', pick({ p_driver_ids: [benId] })), /mindestens einen Fahrer/);
    // schon gebucht bleibt, wird aber zurückgemeldet; der gebuchte Fahrer erfährt vom neuen Codewort, ohne dass es in der Nachricht steht
    const conf = (await parent('update_child_pickup', pick())).conflicts;
    assert.deepEqual(conf.map((x) => x.driver_name), ['Uwe Zweit']);
    assert.match((await uwe('my_notifications'))[0].title, /Codewort für Lena geändert/);
    assert.ok(!JSON.stringify(await uwe('my_notifications')).includes('Murmeltier'));
    const uweP = (await uwe('my_rides')).driving.find((x) => x.id === uweRide).passengers[0];
    assert.equal(uweP.codeword, 'Murmeltier');
    await parent('cancel_booking', { p_booking_id: uweP.id });
    assert.ok(!JSON.stringify(await uwe('my_rides')).includes('Murmeltier'), 'ohne Buchung kein Codewort');
    // Buchen und Gesuche halten sich an die Liste
    assert.deepEqual((await parent('list_rides')).find((x) => x.id === uweRide2).blocked_children, [kidId]);
    await rejects(parent('book_ride', { p_ride_id: uweRide2, p_child_ids: [kidId] }), /ausgewählten Fahrern/);
    await uwe('update_notify_settings', { p_email: false, p_new_rides: true, p_watch_stops: ['laich'] });
    const uweN = (await uwe('my_notifications')).length;
    const secReq = (await parent('create_request', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_at: inH(50), p_child_ids: [kidId] })).id;
    assert.equal((await uwe('my_notifications')).length, uweN, 'nicht erlaubter Fahrer bekommt keine Nachricht');
    assert.ok(!(await uwe('list_requests')).others.some((x) => x.id === secReq));
    await rejects(uwe('offer_for_request', { p_request_id: secReq }), /ausgewählten Fahrern/);
    assert.equal((await driver('list_requests')).others.find((x) => x.id === secReq).child_seats, 1);
    await parent('withdraw_request', { p_request_id: secReq });
    // Fremde sehen weder Codewort noch Kennzeichen, auch Admins nicht
    // (Ben ist bei Max eingebucht und sieht dessen Auto zu Recht)
    assert.ok(!JSON.stringify([await ben('my_rides'), await ben('me')]).includes('Murmeltier'));
    for (const who of [a1, uwe]) assert.ok(!/Murmeltier|TÖL-AB/.test(JSON.stringify([await who('list_rides'), await who('my_rides'), await who('list_requests'), await who('me')])));
    assert.ok(!/Murmeltier|TÖL-AB/.test(JSON.stringify(await a1('admin_overview'))));

    // Fahrzeit: geschätzt oder angegeben; Serie und Rückfahrt übernehmen sie
    const est = (await parent('list_rides')).find((x) => x.id === uweRide2).travel_min;
    assert.ok(est >= 20 && est <= 40, `geschätzt ${est}`);
    await rejects(driver('create_ride', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_at: inH(30), p_seats: 2, p_travel_min: 0 }), /Fahrzeit/);
    const secRide = (await driver('create_ride', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_at: inH(30), p_seats: 2, p_travel_min: 17 })).id;
    const secBack = (await driver('create_return_ride', { p_ride_id: secRide, p_depart_at: inH(34) })).id;
    const secSeries = (await driver('create_series', { p_from_stop: 'laich', p_to_stop: 'orth', p_depart_time: '15:30', p_weekdays: all7, p_seats: 2, p_skip_holidays: false, p_travel_min: 22 })).id;
    const tm = await pg.query('SELECT id, series_id, travel_min FROM public.rides WHERE id = $1 OR series_id = $2', [secBack, secSeries]);
    assert.ok(tm.rows.length > 10 && tm.rows.every((x) => x.travel_min === (x.series_id ? 22 : 17)));
    await driver('end_series', { p_series_id: secSeries });

    // Ankunftswarnung: erst 15 Minuten nach der geplanten Ankunft samt Verspätung, genau einmal
    await parent('book_ride', { p_ride_id: secRide, p_child_ids: [kidId], p_self: true });
    let secB = (await parent('my_rides')).booked.find((b) => b.ride_id === secRide && b.child_id === kidId);
    assert.deepEqual([secB.vehicle.plate, secB.travel_min, secB.arrival_missing, secB.codeword], ['TÖL-AB 123', 17, false, 'Murmeltier']);
    const check = async () => (await pg.query('SELECT public._check_arrivals() n')).rows[0].n;
    await rejects(parent('_check_arrivals'), /permission denied/);
    const since = (min) => pg.query('UPDATE public.rides SET depart_at = now() - make_interval(mins => $2), delay_min = 10 WHERE id = $1', [secRide, min]);
    await check(); // ältere Testfahrten zuerst abarbeiten
    await since(41); assert.equal(await check(), 0);
    await since(43); assert.equal(await check(), 1);
    assert.equal(await check(), 0, 'nur einmal');
    let sn = (await parent('my_notifications'))[0];
    assert.deepEqual([sn.kind, sn.title], ['no_arrival', 'Noch keine Ankunftsmeldung für Lena']);
    assert.match(sn.body, /Einsteigen ist nicht abgehakt/);
    assert.equal((await driver('my_notifications'))[0].title, 'Ist Lena angekommen?');
    assert.equal((await parent('my_rides')).booked.find((b) => b.booking_id === secB.booking_id).arrival_missing, true);
    await driver('ride_checkin', { p_booking_id: secB.booking_id, p_step: 'arrived' });
    assert.equal((await parent('my_notifications'))[0].kind, 'arrived');
    assert.equal((await parent('my_rides')).booked.find((b) => b.booking_id === secB.booking_id).arrival_missing, false);
    assert.equal((await driver('my_rides')).driving.find((x) => x.id === secRide).passengers[0].codeword, null, 'nach der Ankunft nicht mehr sichtbar');
    // angekommen oder abgesagt: keine Warnung
    await pg.query('UPDATE public.bookings SET arrival_alert_at = NULL WHERE id = $1', [secB.booking_id]);
    assert.equal(await check(), 0);
    await driver('ride_checkin', { p_booking_id: secB.booking_id, p_step: 'undo' });
    await pg.query(`UPDATE public.rides SET status = 'cancelled' WHERE id = $1`, [secRide]);
    assert.equal(await check(), 0);
    // Kindersitz nachträglich nötig -> Fahrer der kommenden Fahrten
    await parent('update_child_info', { p_child_id: kidId, p_needs_seat: false });
    await parent('book_ride', { p_ride_id: secBack, p_child_ids: [kidId] });
    await parent('update_child_info', { p_child_id: kidId, p_needs_seat: true });
    assert.equal((await driver('my_notifications'))[0].title, 'Lena braucht einen Kindersitz');
    await parent('update_child_pickup', pick({ p_driver_rule: 'all', p_codeword: '' }));
    assert.deepEqual((await parent('me')).children.filter((c) => c.id === kidId).map((c) => [c.driver_rule, c.driver_ids, c.codeword]), [['all', [], null]]);

    // Konto löschen: Fahrten werden abgesagt, Gebuchte informiert, alles weg
    await rejects(a1('delete_my_account'), /zwei weitere Admins/);
    await driver('delete_my_account');
    assert.deepEqual(await driver('me'), { user: null });
    assert.ok((await parent('my_notifications')).some((n) => n.kind === 'cancelled' && n.body.includes('Konto gelöscht')));
    assert.ok(!(await parent('my_rides')).booked.some((b) => b.ride_id === fit.id));
    const { rows: [{ n: leftovers }] } = await pg.query(`SELECT (SELECT count(*) FROM public.rides WHERE driver_id = $1)
      + (SELECT count(*) FROM auth.users WHERE id = $1) AS n`, [maxId]);
    assert.equal(Number(leftovers), 0);
    await eva('delete_my_account');

    // Admin legt Kind an -> braucht zweiten Admin
    r = await a1('admin_create_child', { p_parent_id: paulaId, p_name: 'Ida Mutter' });
    await rejects(a1('admin_decide', { p_type: 'child', p_id: String(r.id), p_decision: 'approve' }), /bereits entschieden/);
    assert.equal((await a2('admin_decide', { p_type: 'child', p_id: String(r.id), p_decision: 'approve' })).status, 'active');

    // Deaktivieren sperrt den Zugang sofort
    await a1('admin_disable', { p_type: 'user', p_id: paulaId });
    await rejects(parent('list_rides'), /Bitte anmelden/);
    await rejects(a1('admin_disable', { p_type: 'user', p_id: (await a1('me')).user.id }), /selbst/);

    // Hilfsfunktionen (_…) dürfen über die API nicht aufrufbar sein
    const { rows: open } = await pg.query(`SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND (has_function_privilege('anon', p.oid, 'execute')
        OR (p.proname LIKE '\\_%' AND has_function_privilege('authenticated', p.oid, 'execute')))
        AND p.proname NOT IN ('me', 'stats', 'push_public_key')`);
    assert.deepEqual(open.map((r) => r.proname), []);
  } finally {
    await pg.end();
    await admin.query(`DROP DATABASE ${dbName}`);
    await admin.end();
  }
});
