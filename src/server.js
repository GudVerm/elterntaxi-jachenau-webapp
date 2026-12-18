const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { db, hashPassword, verifyPassword, tx } = require('./db');
const { STOPS, STOP_IDS } = require('./stops');

const PORT = Number(process.env.PORT || 3000);
const SECURE_COOKIES = process.env.SECURE_COOKIES === '1';
const SESSION_DAYS = 30;
const MAX_DAYS_AHEAD = Number(process.env.MAX_DAYS_AHEAD || 14); // "kurzfristig"
const REQUIRED_APPROVALS = 2; // Vier-Augen-Prinzip

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '50kb' }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('X-Frame-Options', 'DENY');
  // OSM-Kachelserver verlangen einen Referer (Tile Usage Policy), daher nicht 'same-origin'
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// ---------- Helfer ----------
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, msg) => { throw new HttpError(status, msg); };
const wrap = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res);
    if (out !== undefined) res.json(out);
  } catch (e) { next(e); }
};

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^\+?[0-9 ()/-]{6,25}$/;

function validatePerson({ name, email, phone }) {
  if (!name || name.split(/\s+/).length < 2) fail(400, 'Bitte vollständigen Vor- und Nachnamen angeben.');
  if (!EMAIL_RE.test(email)) fail(400, 'Bitte eine gültige E-Mail-Adresse angeben.');
  if (!PHONE_RE.test(phone)) fail(400, 'Bitte eine gültige Telefonnummer angeben.');
}
function validatePassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8) fail(400, 'Das Passwort muss mindestens 8 Zeichen haben.');
}
function validateStop(id, label) {
  if (id && !STOP_IDS.has(id)) fail(400, `Unbekannte Haltestelle (${label}).`);
}

function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role,
    is_driver: !!u.is_driver, status: u.status, created_at: u.created_at };
}

// ---------- Sitzung / Auth ----------
app.use('/api', (req, res, next) => {
  // einfacher CSRF-Schutz: alle schreibenden API-Aufrufe brauchen diesen Header
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'elterntaxi') {
    return res.status(403).json({ error: 'Ungültige Anfrage.' });
  }
  const token = parseCookies(req.headers.cookie).sid;
  if (token) {
    const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > datetime('now')`).get(token);
    if (row && row.status !== 'disabled' && row.status !== 'rejected') { req.user = row; req.sid = token; }
  }
  next();
});

const requireLogin = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Bitte anmelden.' }));
const requireActive = (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Bitte anmelden.' });
  if (req.user.status !== 'active') return res.status(403).json({ error: 'Dein Konto wartet noch auf die Freigabe durch zwei Admins.' });
  next();
};
const requireAdmin = (req, res, next) => {
  if (!req.user || req.user.status !== 'active' || req.user.role !== 'admin') return res.status(403).json({ error: 'Nur für Admins.' });
  next();
};

function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, datetime('now', ?))`)
    .run(token, userId, `+${SESSION_DAYS} days`);
  res.cookie('sid', token, { httpOnly: true, sameSite: 'lax', secure: SECURE_COOKIES,
    maxAge: SESSION_DAYS * 864e5, path: '/' });
}

// sehr einfacher Schutz gegen Passwort-Raten
const loginAttempts = new Map();
function checkRate(key) {
  const now = Date.now();
  const a = (loginAttempts.get(key) || []).filter((t) => now - t < 15 * 60e3);
  if (a.length >= 10) fail(429, 'Zu viele Anmeldeversuche. Bitte in 15 Minuten erneut versuchen.');
  a.push(now);
  loginAttempts.set(key, a);
}

function insertChild({ parentId, name, schoolClass, homeStop, createdBy }) {
  if (!name) fail(400, 'Bitte den Namen des Kindes angeben.');
  validateStop(homeStop, 'Kind');
  return db.prepare(`INSERT INTO children (parent_id, name, school_class, home_stop, created_by)
    VALUES (?, ?, ?, ?, ?)`).run(parentId, name, schoolClass || null, homeStop || null, createdBy).lastInsertRowid;
}

app.post('/api/register', wrap((req, res) => {
  const name = str(req.body.name, 100), email = str(req.body.email, 200).toLowerCase(), phone = str(req.body.phone, 30);
  validatePerson({ name, email, phone });
  validatePassword(req.body.password);
  if (!req.body.privacy) fail(400, 'Bitte der Datenschutzerklärung zustimmen.');
  const children = Array.isArray(req.body.children) ? req.body.children.slice(0, 10) : [];
  const id = tx(() => {
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) fail(409, 'Diese E-Mail-Adresse ist bereits registriert.');
    const uid = Number(db.prepare(`INSERT INTO users (name, email, phone, pw_hash, is_driver) VALUES (?, ?, ?, ?, ?)`)
      .run(name, email, phone, hashPassword(req.body.password), req.body.is_driver ? 1 : 0).lastInsertRowid);
    for (const c of children) {
      const cname = str(c && c.name, 100);
      if (cname) insertChild({ parentId: uid, name: cname, schoolClass: str(c.school_class, 30), homeStop: str(c.home_stop, 50), createdBy: uid });
    }
    return uid;
  });
  createSession(res, id);
  res.status(201).json({ ok: true });
}));

app.post('/api/login', wrap((req, res) => {
  const email = str(req.body.email, 200).toLowerCase();
  checkRate(`${req.ip}|${email}`);
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!u || !verifyPassword(String(req.body.password || ''), u.pw_hash)) fail(401, 'E-Mail oder Passwort ist falsch.');
  if (u.status === 'disabled') fail(403, 'Dieses Konto wurde deaktiviert.');
  if (u.status === 'rejected') fail(403, 'Die Registrierung wurde abgelehnt. Bitte wende dich an die Admins.');
  createSession(res, u.id);
  return { ok: true };
}));

app.post('/api/logout', wrap((req, res) => {
  if (req.sid) db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sid);
  res.clearCookie('sid', { path: '/' });
  return { ok: true };
}));

app.get('/api/me', wrap((req) => {
  if (!req.user) return { user: null };
  const children = db.prepare('SELECT id, name, school_class, home_stop, status FROM children WHERE parent_id = ? ORDER BY name').all(req.user.id);
  return { user: publicUser(req.user), children };
}));

app.post('/api/me/password', requireLogin, wrap((req) => {
  if (!verifyPassword(String(req.body.old_password || ''), req.user.pw_hash)) fail(400, 'Das bisherige Passwort stimmt nicht.');
  validatePassword(req.body.new_password);
  db.prepare('UPDATE users SET pw_hash = ? WHERE id = ?').run(hashPassword(req.body.new_password), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(req.user.id, req.sid);
  return { ok: true };
}));

app.post('/api/children', requireLogin, wrap((req) => {
  const id = insertChild({ parentId: req.user.id, name: str(req.body.name, 100), schoolClass: str(req.body.school_class, 30),
    homeStop: str(req.body.home_stop, 50), createdBy: req.user.id });
  return { ok: true, id: Number(id) };
}));

app.get('/api/stops', (req, res) => res.json(STOPS));

// ---------- Fahrten ----------
const RIDE_SELECT = `
  SELECT r.*, u.name AS driver_name,
    (SELECT COUNT(*) FROM bookings b WHERE b.ride_id = r.id) AS booked
  FROM rides r JOIN users u ON u.id = r.driver_id`;

function withStops(r) {
  return { ...r, free: r.seats - r.booked };
}

// Übersicht: nur offene, zukünftige Fahrten mit freien Plätzen
app.get('/api/rides', requireActive, wrap((req) => {
  const rows = db.prepare(`${RIDE_SELECT}
    WHERE r.status = 'open' AND r.depart_at > ? AND u.status = 'active'
    ORDER BY r.depart_at`).all(new Date().toISOString());
  const mine = new Set(db.prepare('SELECT ride_id FROM bookings WHERE booked_by = ?').all(req.user.id).map((b) => b.ride_id));
  return rows.map(withStops).filter((r) => r.free > 0)
    .map((r) => ({ ...r, own: r.driver_id === req.user.id, i_booked: mine.has(r.id) }));
}));

// Statistik für die Startseite. "Organisiert" = nicht abgesagt und mindestens ein Platz gebucht.
// Zahlen sind öffentlich, Vornamen der fleißigsten Fahrer nur für freigegebene Nutzer.
app.get('/api/stats', wrap((req) => {
  const organized = `FROM rides r WHERE r.status = 'open' AND EXISTS (SELECT 1 FROM bookings b WHERE b.ride_id = r.id)`;
  const rides = db.prepare(`SELECT COUNT(*) AS n ${organized}`).get().n;
  const seats = db.prepare(`SELECT COUNT(*) AS n FROM bookings b JOIN rides r ON r.id = b.ride_id WHERE r.status = 'open'`).get().n;
  const stats = { rides: Number(rides), seats: Number(seats) };
  if (req.user && req.user.status === 'active') {
    const top = db.prepare(`SELECT u.name, COUNT(*) AS rides ${organized.replace('FROM rides r', 'FROM rides r JOIN users u ON u.id = r.driver_id')}
      AND u.status = 'active' GROUP BY u.id ORDER BY rides DESC, MIN(r.depart_at) LIMIT 3`).all();
    const first = (n) => String(n).trim().split(/\s+/)[0];
    const counts = {};
    for (const t of top) counts[first(t.name)] = (counts[first(t.name)] || 0) + 1;
    // Gleiche Vornamen unterscheidbar machen: "Anna B."
    stats.top_drivers = top.map((t) => {
      const parts = String(t.name).trim().split(/\s+/);
      const label = counts[parts[0]] > 1 && parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
      return { first_name: label, rides: Number(t.rides) };
    });
  }
  return stats;
}));

app.post('/api/rides', requireActive, wrap((req) => {
  if (!req.user.is_driver) fail(403, 'Nur freigegebene Elterntaxis können Fahrten anbieten.');
  const from = str(req.body.from_stop, 50), to = str(req.body.to_stop, 50);
  validateStop(from, 'Start'); validateStop(to, 'Ziel');
  if (!from || !to || from === to) fail(400, 'Bitte unterschiedliche Start- und Zielhaltestellen wählen.');
  const when = new Date(req.body.depart_at);
  if (Number.isNaN(when.getTime())) fail(400, 'Bitte eine gültige Abfahrtszeit angeben.');
  if (when.getTime() < Date.now() - 60e3) fail(400, 'Die Abfahrtszeit liegt in der Vergangenheit.');
  if (when.getTime() > Date.now() + MAX_DAYS_AHEAD * 864e5) fail(400, `Fahrten können höchstens ${MAX_DAYS_AHEAD} Tage im Voraus eingestellt werden.`);
  const seats = Number(req.body.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > 8) fail(400, 'Bitte 1 bis 8 freie Plätze angeben.');
  const id = db.prepare(`INSERT INTO rides (driver_id, from_stop, to_stop, depart_at, seats, note) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(req.user.id, from, to, when.toISOString(), seats, str(req.body.note, 300) || null).lastInsertRowid;
  return { ok: true, id: Number(id) };
}));

app.post('/api/rides/:id/cancel', requireActive, wrap((req) => {
  const r = db.prepare('SELECT * FROM rides WHERE id = ?').get(Number(req.params.id));
  if (!r) fail(404, 'Fahrt nicht gefunden.');
  if (r.driver_id !== req.user.id && req.user.role !== 'admin') fail(403, 'Nur der Fahrer kann die Fahrt absagen.');
  db.prepare(`UPDATE rides SET status = 'cancelled' WHERE id = ?`).run(r.id);
  return { ok: true };
}));

app.post('/api/rides/:id/book', requireActive, wrap((req) => {
  const rideId = Number(req.params.id);
  const childIds = [...new Set((Array.isArray(req.body.child_ids) ? req.body.child_ids : []).map(Number))];
  const self = !!req.body.self;
  if (!childIds.length && !self) fail(400, 'Bitte mindestens ein Kind (oder dich selbst) auswählen.');
  return tx(() => {
    const r = db.prepare(`${RIDE_SELECT} WHERE r.id = ?`).get(rideId);
    if (!r || r.status !== 'open') fail(404, 'Diese Fahrt gibt es nicht mehr.');
    if (r.depart_at <= new Date().toISOString()) fail(400, 'Diese Fahrt ist bereits abgefahren.');
    if (r.driver_id === req.user.id) fail(400, 'Du kannst dich nicht in deine eigene Fahrt einbuchen.');
    for (const cid of childIds) {
      const c = db.prepare('SELECT * FROM children WHERE id = ?').get(cid);
      if (!c || c.parent_id !== req.user.id) fail(403, 'Du kannst nur deine eigenen Kinder einbuchen.');
      if (c.status !== 'active') fail(403, `${c.name} ist noch nicht von zwei Admins freigegeben.`);
      if (db.prepare('SELECT 1 FROM bookings WHERE ride_id = ? AND child_id = ?').get(rideId, cid)) fail(409, `${c.name} ist bereits eingebucht.`);
    }
    if (self && db.prepare('SELECT 1 FROM bookings WHERE ride_id = ? AND booked_by = ? AND child_id IS NULL').get(rideId, req.user.id)) {
      fail(409, 'Du bist bereits eingebucht.');
    }
    const needed = childIds.length + (self ? 1 : 0);
    const free = r.seats - r.booked;
    if (needed > free) fail(409, free > 0 ? `Nur noch ${free} Platz/Plätze frei.` : 'Leider ist kein Platz mehr frei.');
    const ins = db.prepare('INSERT INTO bookings (ride_id, booked_by, child_id) VALUES (?, ?, ?)');
    for (const cid of childIds) ins.run(rideId, req.user.id, cid);
    if (self) ins.run(rideId, req.user.id, null);
    return { ok: true, free_after: free - needed };
  });
}));

app.delete('/api/bookings/:id', requireActive, wrap((req) => {
  const b = db.prepare('SELECT b.*, r.driver_id FROM bookings b JOIN rides r ON r.id = b.ride_id WHERE b.id = ?').get(Number(req.params.id));
  if (!b) fail(404, 'Buchung nicht gefunden.');
  if (b.booked_by !== req.user.id && b.driver_id !== req.user.id) fail(403, 'Keine Berechtigung.');
  db.prepare('DELETE FROM bookings WHERE id = ?').run(b.id);
  return { ok: true };
}));

// Meine Fahrten (als Fahrer) und meine Buchungen (als Mitfahrer), inkl. Kontaktdaten
app.get('/api/my', requireActive, wrap((req) => {
  const since = new Date(Date.now() - 12 * 3600e3).toISOString();
  const passengers = db.prepare(`
    SELECT b.id, b.child_id, c.name AS child_name, u.name AS parent_name, u.phone AS parent_phone
    FROM bookings b JOIN users u ON u.id = b.booked_by LEFT JOIN children c ON c.id = b.child_id
    WHERE b.ride_id = ? ORDER BY b.id`);
  const driving = db.prepare(`${RIDE_SELECT} WHERE r.driver_id = ? AND r.depart_at > ? ORDER BY r.depart_at`)
    .all(req.user.id, since).map((r) => ({ ...withStops(r), passengers: passengers.all(r.id) }));
  const booked = db.prepare(`
    SELECT b.id AS booking_id, b.child_id, c.name AS child_name, r.id AS ride_id, r.from_stop, r.to_stop, r.depart_at,
      r.status, r.note, u.name AS driver_name, u.phone AS driver_phone
    FROM bookings b JOIN rides r ON r.id = b.ride_id JOIN users u ON u.id = r.driver_id
    LEFT JOIN children c ON c.id = b.child_id
    WHERE b.booked_by = ? AND r.depart_at > ? ORDER BY r.depart_at`).all(req.user.id, since);
  return { driving, booked };
}));

// ---------- Admin: Vier-Augen-Prinzip ----------
const ENTITY = {
  user: { table: 'users', subjectOf: (row) => [row.id] },
  child: { table: 'children', subjectOf: (row) => [row.parent_id] },
};

function getEntity(type, id) {
  const def = ENTITY[type];
  if (!def) fail(404, 'Unbekannter Typ.');
  const row = db.prepare(`SELECT * FROM ${def.table} WHERE id = ?`).get(id);
  if (!row) fail(404, 'Eintrag nicht gefunden.');
  return { def, row };
}

function decide(type, id, admin, decision, comment) {
  return tx(() => {
    const { def, row } = getEntity(type, id);
    if (row.status !== 'pending') fail(409, 'Dieser Eintrag ist nicht mehr offen.');
    if (def.subjectOf(row).includes(admin.id)) fail(403, 'Du kannst keine Einträge freigeben, die dich selbst oder deine Kinder betreffen.');
    if (db.prepare('SELECT 1 FROM approvals WHERE entity_type = ? AND entity_id = ? AND admin_id = ?').get(type, id, admin.id)) {
      fail(409, 'Du hast hier bereits entschieden. Die zweite Freigabe muss ein anderer Admin geben.');
    }
    db.prepare('INSERT INTO approvals (entity_type, entity_id, admin_id, decision, comment) VALUES (?, ?, ?, ?, ?)')
      .run(type, id, admin.id, decision, comment || null);
    let status = 'pending';
    if (decision === 'reject') status = 'rejected';
    else {
      const n = db.prepare(`SELECT COUNT(DISTINCT admin_id) n FROM approvals WHERE entity_type = ? AND entity_id = ? AND decision = 'approve'`).get(type, id).n;
      if (n >= REQUIRED_APPROVALS) status = 'active';
    }
    if (status !== 'pending') db.prepare(`UPDATE ${def.table} SET status = ? WHERE id = ?`).run(status, id);
    return { ok: true, status };
  });
}

function approvalsFor(type, id) {
  return db.prepare(`SELECT a.decision, a.comment, a.created_at, u.name AS admin_name, a.admin_id
    FROM approvals a JOIN users u ON u.id = a.admin_id WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.id`).all(type, id);
}

app.get('/api/admin/overview', requireAdmin, wrap((req) => {
  const users = db.prepare(`SELECT u.*, c.name AS created_by_name FROM users u LEFT JOIN users c ON c.id = u.created_by ORDER BY u.status = 'pending' DESC, u.name`).all()
    .map((u) => ({ ...publicUser(u), created_by_name: u.created_by_name, self_registered: u.created_by === null || u.created_by === u.id,
      approvals: approvalsFor('user', u.id) }));
  const children = db.prepare(`SELECT ch.*, p.name AS parent_name FROM children ch JOIN users p ON p.id = ch.parent_id ORDER BY ch.status = 'pending' DESC, ch.name`).all()
    .map((c) => ({ ...c, approvals: approvalsFor('child', c.id) }));
  const mark = (list, type) => list.map((e) => {
    const subject = type === 'user' ? e.id : e.parent_id;
    const already = e.approvals.some((a) => a.admin_id === req.user.id);
    return { ...e, can_decide: e.status === 'pending' && subject !== req.user.id && !already };
  });
  return { me: req.user.id, required: REQUIRED_APPROVALS, users: mark(users, 'user'), children: mark(children, 'child') };
}));

// Admin legt Elternteil / Elterntaxi an -> Erstfreigabe durch den anlegenden Admin, zweite Freigabe durch anderen Admin
app.post('/api/admin/users', requireAdmin, wrap((req) => {
  const name = str(req.body.name, 100), email = str(req.body.email, 200).toLowerCase(), phone = str(req.body.phone, 30);
  validatePerson({ name, email, phone });
  validatePassword(req.body.password);
  const role = req.body.role === 'admin' ? 'admin' : 'parent';
  return tx(() => {
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) fail(409, 'Diese E-Mail-Adresse ist bereits registriert.');
    const id = Number(db.prepare(`INSERT INTO users (name, email, phone, pw_hash, role, is_driver, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(name, email, phone, hashPassword(req.body.password), role, req.body.is_driver ? 1 : 0, req.user.id).lastInsertRowid);
    db.prepare(`INSERT INTO approvals (entity_type, entity_id, admin_id, decision, comment) VALUES ('user', ?, ?, 'approve', 'angelegt')`).run(id, req.user.id);
    return { ok: true, id };
  });
}));

app.post('/api/admin/children', requireAdmin, wrap((req) => {
  const parentId = Number(req.body.parent_id);
  const parent = db.prepare('SELECT * FROM users WHERE id = ?').get(parentId);
  if (!parent) fail(400, 'Bitte ein Elternteil auswählen.');
  return tx(() => {
    const id = Number(insertChild({ parentId, name: str(req.body.name, 100), schoolClass: str(req.body.school_class, 30),
      homeStop: str(req.body.home_stop, 50), createdBy: req.user.id }));
    if (parentId !== req.user.id) {
      db.prepare(`INSERT INTO approvals (entity_type, entity_id, admin_id, decision, comment) VALUES ('child', ?, ?, 'approve', 'angelegt')`).run(id, req.user.id);
    }
    return { ok: true, id };
  });
}));

// Deaktivieren ist eine Schutzmaßnahme und braucht daher nur einen Admin
app.post('/api/admin/:type/:id/disable', requireAdmin, wrap((req) => {
  const { def, row } = getEntity(req.params.type, Number(req.params.id));
  if (req.params.type === 'user' && row.id === req.user.id) fail(400, 'Du kannst dich nicht selbst deaktivieren.');
  db.prepare(`UPDATE ${def.table} SET status = 'disabled' WHERE id = ?`).run(row.id);
  if (req.params.type === 'user') db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id);
  return { ok: true };
}));

app.post('/api/admin/:type/:id/:decision', requireAdmin, wrap((req) => {
  if (!['approve', 'reject'].includes(req.params.decision)) fail(404, 'Unbekannte Aktion.');
  return decide(req.params.type, Number(req.params.id), req.user, req.params.decision, str(req.body.comment, 300));
}));

// ---------- Statische Dateien ----------
app.use('/vendor/leaflet', express.static(path.join(path.dirname(require.resolve('leaflet/package.json')), 'dist')));
app.use('/vendor/figtree', express.static(path.dirname(require.resolve('@fontsource-variable/figtree/package.json'))));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Ungültige Daten.' });
  console.error(err);
  res.status(500).json({ error: 'Interner Fehler.' });
});

// regelmäßig abgelaufene Sitzungen entfernen
setInterval(() => db.prepare(`DELETE FROM sessions WHERE expires_at < datetime('now')`).run(), 3600e3).unref();

if (require.main === module) {
  app.listen(PORT, () => console.log(`Elterntaxi Jachenau läuft auf http://localhost:${PORT}`));
}

module.exports = app;
