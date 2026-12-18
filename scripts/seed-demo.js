// Legt Demo-Daten zum Ausprobieren an. NICHT im Live-Betrieb verwenden!
//
//   npm run seed-demo
//
// Alle Demo-Konten haben das Passwort: test1234
// Bereits vorhandene Demo-Konten (E-Mail endet auf @demo.de) werden vorher gelöscht und neu angelegt.
const { db, hashPassword, tx } = require('../src/db');

const PW = hashPassword('test1234');
const now = Date.now();
const inHours = (h) => new Date(now + h * 3600e3).toISOString();

tx(() => {
  // alte Demo-Daten entfernen
  const old = db.prepare(`SELECT id FROM users WHERE email LIKE '%@demo.de'`).all().map((r) => r.id);
  for (const id of old) {
    db.prepare('DELETE FROM bookings WHERE booked_by = ? OR ride_id IN (SELECT id FROM rides WHERE driver_id = ?)').run(id, id);
    db.prepare('DELETE FROM rides WHERE driver_id = ?').run(id);
    db.prepare(`DELETE FROM approvals WHERE admin_id = ? OR (entity_type = 'user' AND entity_id = ?)
      OR (entity_type = 'child' AND entity_id IN (SELECT id FROM children WHERE parent_id = ?))`).run(id, id, id);
    db.prepare('DELETE FROM children WHERE parent_id = ?').run(id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  }
  for (const id of old) db.prepare('UPDATE users SET created_by = NULL WHERE created_by = ?').run(id);
  for (const id of old) db.prepare('UPDATE children SET created_by = NULL WHERE created_by = ?').run(id);
  for (const id of old) db.prepare('DELETE FROM users WHERE id = ?').run(id);

  const user = (name, email, phone, role, status, isDriver) => Number(db.prepare(
    `INSERT INTO users (name, email, phone, pw_hash, role, is_driver, status) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(name, email, phone, PW, role, isDriver ? 1 : 0, status).lastInsertRowid);
  const child = (parentId, name, cls, stop, status) => Number(db.prepare(
    `INSERT INTO children (parent_id, name, school_class, home_stop, status, created_by) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(parentId, name, cls, stop, status, parentId).lastInsertRowid);
  const approve = (type, id, adminId) => db.prepare(
    `INSERT INTO approvals (entity_type, entity_id, admin_id, decision) VALUES (?, ?, ?, 'approve')`).run(type, id, adminId);

  // Admins
  const anna = user('Anna Admin', 'anna@demo.de', '+49 170 1000001', 'admin', 'active', true);
  const bernd = user('Bernd Admin', 'bernd@demo.de', '+49 170 1000002', 'admin', 'active', true);
  const clara = user('Clara Admin', 'clara@demo.de', '+49 170 1000003', 'admin', 'active', false);

  // Freigegebene Eltern (Elterntaxis)
  const max = user('Max Huber', 'max@demo.de', '+49 170 2000001', 'parent', 'active', true);
  const paula = user('Paula Gerg', 'paula@demo.de', '+49 170 2000002', 'parent', 'active', true);
  const sepp = user('Sepp Rieger', 'sepp@demo.de', '+49 170 2000003', 'parent', 'active', true);
  const lisa = user('Lisa Bauer', 'lisa@demo.de', '+49 170 2000004', 'parent', 'active', false);
  for (const id of [max, paula, sepp, lisa]) { approve('user', id, anna); approve('user', id, bernd); }

  // Wartet auf Freigabe
  const neu1 = user('Franz Neumeier', 'franz@demo.de', '+49 170 3000001', 'parent', 'pending', true);
  const neu2 = user('Vroni Kolb', 'vroni@demo.de', '+49 170 3000002', 'parent', 'pending', false);
  approve('user', neu2, anna); // hat schon 1 von 2 Freigaben

  // Kinder
  const kids = [
    [max, 'Leni Huber', '2a GS Lenggries', 'jachenau-post', 'active'],
    [max, 'Jonas Huber', '4b GS Lenggries', 'jachenau-post', 'active'],
    [paula, 'Mia Gerg', '3a GS Lenggries', 'laich', 'active'],
    [sepp, 'Toni Rieger', '5c Realschule', 'hoefen', 'active'],
    [sepp, 'Vroni Rieger', '1a GS Lenggries', 'hoefen', 'active'],
    [lisa, 'Emil Bauer', '2b GS Lenggries', 'petern', 'active'],
    [lisa, 'Ida Bauer', 'Kindergarten', 'petern', 'pending'],
    [neu1, 'Korbinian Neumeier', '3b GS Lenggries', 'wieden', 'pending'],
  ];
  const kidId = {};
  for (const [p, n, c, s, st] of kids) {
    kidId[n] = child(p, n, c, s, st);
    if (st === 'active') { approve('child', kidId[n], anna); approve('child', kidId[n], clara); }
  }
  approve('child', kidId['Ida Bauer'], bernd); // 1 von 2

  // Fahrten (relativ zu jetzt)
  const ride = (driver, from, to, h, seats, note) => Number(db.prepare(
    `INSERT INTO rides (driver_id, from_stop, to_stop, depart_at, seats, note) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(driver, from, to, inHours(h), seats, note).lastInsertRowid);
  const book = (rideId, by, childName) => db.prepare('INSERT INTO bookings (ride_id, booked_by, child_id) VALUES (?, ?, ?)')
    .run(rideId, by, childName ? kidId[childName] : null);

  const r1 = ride(max, 'jachenau-post', 'lenggries-schule', 14, 3, 'Kindersitz vorhanden');
  book(r1, paula, 'Mia Gerg');
  ride(sepp, 'hoefen', 'lenggries-bahnhof', 15, 2, null);
  const r3 = ride(paula, 'lenggries-schule', 'laich', 20, 2, 'Abholung nach der 6. Stunde');
  book(r3, sepp, 'Toni Rieger'); book(r3, sepp, 'Vroni Rieger'); // voll -> nicht in der Übersicht
  ride(anna, 'jachenau-muehle', 'lenggries-schule', 38, 4, 'Treffpunkt am Wartehäuschen');
  const r5 = ride(max, 'lenggries-schule', 'jachenau-post', 44, 2, null);
  book(r5, lisa, 'Emil Bauer');

  // Vergangene Fahrten für die Statistik auf der Startseite
  const past = [[max, 2], [max, 1], [paula, 2], [max, 1], [sepp, 1], [paula, 1], [max, 2], [anna, 1]];
  past.forEach(([driver, n], i) => {
    const rid = ride(driver, 'jachenau-post', 'lenggries-schule', -24 * (i + 1) - 17, 3, null);
    const pax = [[paula, 'Mia Gerg'], [lisa, 'Emil Bauer'], [sepp, 'Toni Rieger']].filter(([p]) => p !== driver);
    pax.slice(0, n).forEach(([p, kid]) => book(rid, p, kid));
  });
});

console.log(`Demo-Daten angelegt. Passwort für alle Konten: test1234

Admins:          anna@demo.de, bernd@demo.de, clara@demo.de
Eltern (aktiv):  max@demo.de, paula@demo.de, sepp@demo.de, lisa@demo.de (lisa fährt nicht selbst)
Wartend:         franz@demo.de (0/2 Freigaben), vroni@demo.de (1/2)
Fahrten:         5 Stück in den nächsten 2 Tagen, eine davon voll (taucht nicht in der Übersicht auf),
                 dazu 8 vergangene Fahrten für die Statistik`);
