process.env.DB_FILE = ':memory:';
const test = require('node:test');
const assert = require('node:assert');
const app = require('../src/server');
const { db, hashPassword } = require('../src/db');

let base;
const server = app.listen(0);
test.before(() => { base = `http://127.0.0.1:${server.address().port}`; });
test.after(() => server.close());

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'elterntaxi', ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, body: await res.json() };
  };
}

function seedAdmin(name, email) {
  db.prepare(`INSERT INTO users (name, email, phone, pw_hash, role, status) VALUES (?, ?, '+49 170 0000000', ?, 'admin', 'active')`)
    .run(name, email, hashPassword('geheim123'));
}

test('Gesamtablauf: Registrierung, Vier-Augen-Freigabe, Fahrt, Buchung, volles Auto verschwindet', async () => {
  seedAdmin('Anna Admin', 'anna@test.de');
  seedAdmin('Bernd Admin', 'bernd@test.de');
  const a1 = client(); const a2 = client(); const driver = client(); const parent = client();
  assert.equal((await a1('POST', '/api/login', { email: 'anna@test.de', password: 'geheim123' })).status, 200);
  assert.equal((await a2('POST', '/api/login', { email: 'bernd@test.de', password: 'geheim123' })).status, 200);

  // Registrierung mit Pflichtangaben
  let r = await driver('POST', '/api/register', { name: 'Max', email: 'max@test.de', phone: '0170 1', password: 'abcdefgh', privacy: true });
  assert.equal(r.status, 400, 'Nachname fehlt');
  r = await driver('POST', '/api/register', { name: 'Max Fahrer', email: 'max@test.de', phone: '+49 170 1111111', password: 'abcdefgh', is_driver: true, privacy: true });
  assert.equal(r.status, 201);
  r = await parent('POST', '/api/register', { name: 'Paula Mutter', email: 'paula@test.de', phone: '+49 170 2222222', password: 'abcdefgh', privacy: true,
    children: [{ name: 'Lena Mutter', school_class: '3b', home_stop: 'laich' }, { name: 'Tom Mutter' }] });
  assert.equal(r.status, 201);

  // Vor Freigabe: keine Fahrten
  assert.equal((await driver('GET', '/api/rides')).status, 403);

  // Vier-Augen: ein Admin reicht nicht, doppelt geht nicht
  const ov = (await a1('GET', '/api/admin/overview')).body;
  const maxId = ov.users.find((u) => u.email === 'max@test.de').id;
  const paulaId = ov.users.find((u) => u.email === 'paula@test.de').id;
  r = await a1('POST', `/api/admin/user/${maxId}/approve`, {});
  assert.equal(r.body.status, 'pending');
  assert.equal((await a1('POST', `/api/admin/user/${maxId}/approve`, {})).status, 409);
  assert.equal((await driver('GET', '/api/rides')).status, 403);
  r = await a2('POST', `/api/admin/user/${maxId}/approve`, {});
  assert.equal(r.body.status, 'active');
  await a1('POST', `/api/admin/user/${paulaId}/approve`, {});
  await a2('POST', `/api/admin/user/${paulaId}/approve`, {});

  // Admin darf sich nicht selbst freigeben
  r = await a1('POST', '/api/admin/users', { name: 'Clara Admin', email: 'clara@test.de', phone: '+49 170 3333333', password: 'abcdefgh', role: 'admin' });
  assert.equal(r.status, 200);
  assert.equal((await a1('POST', `/api/admin/user/${r.body.id}/approve`, {})).status, 409, 'Anleger hat schon 1. Freigabe');

  // Kinder: Lena freigeben, Tom nicht
  const kids = (await a1('GET', '/api/admin/overview')).body.children;
  const lena = kids.find((c) => c.name === 'Lena Mutter'); const tom = kids.find((c) => c.name === 'Tom Mutter');
  await a1('POST', `/api/admin/child/${lena.id}/approve`, {});
  await a2('POST', `/api/admin/child/${lena.id}/approve`, {});

  // Fahrt anbieten mit 1 Platz
  const depart = new Date(Date.now() + 3600e3).toISOString();
  r = await driver('POST', '/api/rides', { from_stop: 'jachenau-post', to_stop: 'lenggries-schule', depart_at: depart, seats: 1 });
  assert.equal(r.status, 200);
  const rideId = r.body.id;
  r = await driver('POST', '/api/rides', { from_stop: 'x', to_stop: 'lenggries-schule', depart_at: depart, seats: 1 });
  assert.equal(r.status, 400);
  r = await driver('POST', '/api/rides', { from_stop: 'laich', to_stop: 'laich', depart_at: depart, seats: 1 });
  assert.equal(r.status, 400);

  let list = (await parent('GET', '/api/rides')).body;
  assert.equal(list.length, 1);
  assert.equal(list[0].free, 1);

  // nicht freigegebenes Kind kann nicht gebucht werden
  assert.equal((await parent('POST', `/api/rides/${rideId}/book`, { child_ids: [tom.id] })).status, 403);
  // zu viele Plätze
  assert.equal((await parent('POST', `/api/rides/${rideId}/book`, { child_ids: [lena.id], self: true })).status, 409);
  // Fahrer kann sich nicht selbst buchen
  assert.equal((await driver('POST', `/api/rides/${rideId}/book`, { self: true })).status, 400);
  r = await parent('POST', `/api/rides/${rideId}/book`, { child_ids: [lena.id] });
  assert.equal(r.status, 200);
  assert.equal(r.body.free_after, 0);

  // Auto voll -> verschwindet aus der Übersicht
  list = (await parent('GET', '/api/rides')).body;
  assert.equal(list.length, 0);

  // Fahrer sieht Mitfahrer mit Telefonnummer, Mitfahrer sieht Fahrer-Telefon
  const mine = (await driver('GET', '/api/my')).body;
  assert.equal(mine.driving[0].passengers[0].child_name, 'Lena Mutter');
  assert.equal(mine.driving[0].passengers[0].parent_phone, '+49 170 2222222');
  const pb = (await parent('GET', '/api/my')).body;
  assert.equal(pb.booked[0].driver_phone, '+49 170 1111111');

  // Stornieren -> Fahrt erscheint wieder
  assert.equal((await parent('DELETE', `/api/bookings/${pb.booked[0].booking_id}`)).status, 200);
  assert.equal((await parent('GET', '/api/rides')).body.length, 1);

  // Fahrt absagen -> verschwindet
  await driver('POST', `/api/rides/${rideId}/cancel`);
  assert.equal((await parent('GET', '/api/rides')).body.length, 0);

  // Ablehnung durch einen Admin reicht
  r = await a2('POST', `/api/admin/child/${tom.id}/reject`, { comment: 'unklar' });
  assert.equal(r.body.status, 'rejected');

  // CSRF-Header fehlt
  const raw = await fetch(`${base}/api/logout`, { method: 'POST' });
  assert.equal(raw.status, 403);
});
