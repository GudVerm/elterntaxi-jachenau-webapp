'use strict';

// ---------- Grundlagen ----------
const $app = document.getElementById('app');
const state = { user: null, children: [], stops: [], stopById: {} };

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stopName = (id) => (state.stopById[id] ? state.stopById[id].name : id || '–');
const fmtTime = (iso) => new Date(iso).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const telLink = (p) => `<a href="tel:${esc(String(p).replace(/[^0-9+]/g, ''))}">${esc(p)}</a>`;
const STATUS = { pending: 'wartet auf Freigabe', active: 'freigegeben', rejected: 'abgelehnt', disabled: 'deaktiviert', open: 'offen', cancelled: 'abgesagt' };
const badge = (s) => `<span class="badge ${esc(s)}">${esc(STATUS[s] || s)}</span>`;

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'elterntaxi' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}

function formData(form) {
  const o = {};
  new FormData(form).forEach((v, k) => { o[k] = v; });
  return o;
}

function stopOptions(selected, { blank = true } = {}) {
  return (blank ? '<option value="">– bitte wählen –</option>' : '') +
    state.stops.map((s) => `<option value="${esc(s.id)}"${s.id === selected ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
}

function bindForm(form, handler) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('.error');
    if (err) err.textContent = '';
    const btn = form.querySelector('button[type=submit]');
    if (btn) btn.disabled = true;
    try { await handler(formData(form), form); } catch (ex) { if (err) err.textContent = ex.message; else toast(ex.message); }
    finally { if (btn) btn.disabled = false; }
  });
}

async function refreshMe() {
  const me = await api('/me');
  state.user = me.user;
  state.children = me.children || [];
}

// ---------- Navigation ----------
function renderNav() {
  const nav = document.getElementById('nav');
  const u = state.user;
  const route = location.hash.split('?')[0] || '#/';
  const links = !u
    ? [['#/', 'Anmelden'], ['#/registrieren', 'Registrieren'], ['#/route', 'Route & Karte']]
    : [['#/', 'Fahrten'], ...(u.status === 'active' && u.is_driver ? [['#/anbieten', 'Fahrt anbieten']] : []),
      ['#/meine', 'Meine Fahrten'], ['#/route', 'Route & Karte'], ['#/profil', 'Profil & Kinder'],
      ...(u.role === 'admin' && u.status === 'active' ? [['#/admin', 'Admin']] : [])];
  nav.innerHTML = links.map(([h, t]) => `<a href="${h}"${h === route ? ' class="active"' : ''}>${t}</a>`).join('') +
    (u ? '<button id="logout" type="button">Abmelden</button>' : '');
  const lo = document.getElementById('logout');
  if (lo) lo.addEventListener('click', async () => { await api('/logout', { method: 'POST' }); state.user = null; location.hash = '#/'; render(); });
}

const routes = {
  '#/': () => (state.user ? viewRides() : viewLogin()),
  '#/registrieren': () => viewRegister(),
  '#/anbieten': () => viewOffer(),
  '#/meine': () => viewMine(),
  '#/route': () => viewRoute(),
  '#/profil': () => viewProfile(),
  '#/admin': () => viewAdmin(),
};

async function render() {
  if (state.user) { try { await refreshMe(); } catch (e) { /* ignore */ } }
  renderNav();
  const route = location.hash.split('?')[0] || '#/';
  const view = routes[route] || routes['#/'];
  const needsLogin = !['#/', '#/registrieren', '#/route'].includes(route);
  if (needsLogin && !state.user) { location.hash = '#/'; return; }
  try { await view(); } catch (e) { $app.innerHTML = `<div class="card error">${esc(e.message)}</div>`; }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);

function pendingNotice() {
  if (state.user && state.user.status === 'pending') {
    return `<div class="notice"><strong>Dein Konto wartet auf Freigabe.</strong> Nach dem Vier-Augen-Prinzip müssen zwei Admins
      deine Angaben prüfen und bestätigen. Danach kannst du Fahrten anbieten und dich einbuchen.</div>`;
  }
  return '';
}

// ---------- Anmelden / Registrieren ----------
function viewLogin() {
  $app.innerHTML = `
    <h1>Willkommen beim Elterntaxi Jachenau</h1>
    <p class="muted">Eltern aus der Jachenau bieten kurzfristig freie Plätze im Auto an – andere Eltern buchen ihre Kinder einfach ein.</p>
    <div class="grid two">
      <form class="card" id="login">
        <h2>Anmelden</h2>
        <label>E-Mail<input name="email" type="email" autocomplete="username" required></label>
        <label>Passwort<input name="password" type="password" autocomplete="current-password" required></label>
        <p class="error"></p>
        <button class="btn" type="submit">Anmelden</button>
      </form>
      <div class="card">
        <h2>Neu hier?</h2>
        <p>Registriere dich einmalig mit deinem echten Namen, deiner E-Mail-Adresse und Telefonnummer.
          Zwei Admins prüfen deine Angaben, bevor du loslegen kannst.</p>
        <a class="btn secondary" href="#/registrieren">Jetzt registrieren</a>
      </div>
    </div>`;
  bindForm(document.getElementById('login'), async (d) => {
    await api('/login', { method: 'POST', body: d });
    await refreshMe();
    render();
  });
}

function childInputs(i) {
  return `<div class="card"><div class="grid two">
    <label>Name des Kindes<input name="child_name_${i}" placeholder="Vorname Nachname"></label>
    <label>Klasse / Schule (optional)<input name="child_class_${i}" placeholder="z. B. 3b GS Lenggries"></label>
  </div>
  <label>Einstiegshaltestelle (optional)<select name="child_stop_${i}">${stopOptions('')}</select></label></div>`;
}

function viewRegister() {
  let count = 1;
  $app.innerHTML = `
    <h1>Registrieren</h1>
    <form class="card" id="reg">
      <p class="muted small">Bitte nur echte Angaben – sie werden von zwei Admins geprüft (Vier-Augen-Prinzip).</p>
      <div class="grid two">
        <label>Vor- und Nachname<input name="name" autocomplete="name" required></label>
        <label>Telefonnummer<input name="phone" type="tel" autocomplete="tel" placeholder="+49 …" required></label>
        <label>E-Mail<input name="email" type="email" autocomplete="email" required></label>
        <label>Passwort (mind. 8 Zeichen)<input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
      </div>
      <label class="check"><input type="checkbox" name="is_driver" checked> Ich möchte auch selbst als Elterntaxi Fahrten anbieten.</label>
      <h2>Meine Kinder</h2>
      <div class="children-inputs" id="kids">${childInputs(0)}</div>
      <button class="btn secondary small" type="button" id="addkid">+ weiteres Kind</button>
      <label class="check" style="margin-top:1rem"><input type="checkbox" name="privacy" required>
        Ich bin einverstanden, dass Name, E-Mail und Telefonnummer gespeichert und freigegebenen Eltern
        bei gemeinsamen Fahrten angezeigt werden.</label>
      <p class="error"></p>
      <button class="btn" type="submit">Registrieren</button>
    </form>`;
  document.getElementById('addkid').addEventListener('click', () => {
    document.getElementById('kids').insertAdjacentHTML('beforeend', childInputs(count++));
  });
  bindForm(document.getElementById('reg'), async (d) => {
    const children = [];
    for (let i = 0; i < count; i++) {
      if (d[`child_name_${i}`]) children.push({ name: d[`child_name_${i}`], school_class: d[`child_class_${i}`], home_stop: d[`child_stop_${i}`] });
    }
    await api('/register', { method: 'POST', body: { name: d.name, email: d.email, phone: d.phone, password: d.password,
      is_driver: !!d.is_driver, privacy: !!d.privacy, children } });
    await refreshMe();
    toast('Registrierung gespeichert. Sie wird jetzt von zwei Admins geprüft.');
    location.hash = '#/profil';
  });
}

// ---------- Fahrtenübersicht ----------
async function viewRides() {
  if (state.user.status !== 'active') {
    $app.innerHTML = `<h1>Fahrten</h1>${pendingNotice()}<p><a href="#/route">Route & Haltestellen ansehen</a></p>`;
    return;
  }
  const rides = await api('/rides');
  const kids = state.children.filter((c) => c.status === 'active');
  $app.innerHTML = `
    <div class="row spread"><h1>Freie Plätze</h1>
      ${state.user.is_driver ? '<a class="btn" href="#/anbieten">+ Fahrt anbieten</a>' : ''}</div>
    <p class="muted small">Angezeigt werden nur Fahrten mit freien Plätzen. Ist ein Auto voll, verschwindet es aus der Übersicht.</p>
    ${rides.length ? '' : '<div class="card muted">Gerade sind keine Fahrten mit freien Plätzen eingestellt.</div>'}
    <div id="rides">${rides.map((r) => rideCard(r, kids)).join('')}</div>`;
  $app.querySelectorAll('form.book').forEach((f) => bindForm(f, async (d, form) => {
    const child_ids = Object.keys(d).filter((k) => k.startsWith('c_')).map((k) => Number(k.slice(2)));
    const res = await api(`/rides/${form.dataset.id}/book`, { method: 'POST', body: { child_ids, self: !!d.self } });
    toast(res.free_after > 0 ? `Eingebucht! Noch ${res.free_after} Platz/Plätze frei.` : 'Eingebucht! Das Auto ist jetzt voll.');
    viewRides();
  }));
}

function rideCard(r, kids) {
  const own = r.own
    ? '<p class="muted small">Das ist deine Fahrt – Mitfahrer siehst du unter „Meine Fahrten“.</p>'
    : `<form class="book" data-id="${r.id}">
        <div class="row">${kids.map((c) => `<label class="check"><input type="checkbox" name="c_${c.id}"> ${esc(c.name)}</label>`).join('')}
          <label class="check"><input type="checkbox" name="self"> ich selbst</label></div>
        ${kids.length ? '' : '<p class="muted small">Noch kein freigegebenes Kind – unter „Profil & Kinder“ anlegen.</p>'}
        <p class="error"></p>
        <button class="btn small" type="submit">Einbuchen</button>
        ${r.i_booked ? '<span class="muted small">Du hast hier schon Plätze gebucht.</span>' : ''}
      </form>`;
  return `<div class="card">
    <div class="ride-head">
      <div><div class="ride-route">${esc(stopName(r.from_stop))} → ${esc(stopName(r.to_stop))}</div>
        <div class="ride-time">🕒 ${esc(fmtTime(r.depart_at))}</div>
        <div class="muted small">Fahrer/in: ${esc(r.driver_name)}${r.note ? ` · ${esc(r.note)}` : ''}</div></div>
      <div><span class="seats">${r.free} von ${r.seats} frei</span></div>
    </div>${own}</div>`;
}

// ---------- Fahrt anbieten ----------
function localInputValue(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function viewOffer() {
  if (state.user.status !== 'active' || !state.user.is_driver) {
    $app.innerHTML = `<h1>Fahrt anbieten</h1>${pendingNotice() || '<div class="card">Dein Konto ist nicht als Elterntaxi freigegeben.</div>'}`;
    return;
  }
  const soon = new Date(Date.now() + 30 * 60e3);
  $app.innerHTML = `
    <h1>Fahrt anbieten</h1>
    <form class="card" id="offer">
      <div class="grid two">
        <label>Von<select name="from_stop" required>${stopOptions('jachenau-post')}</select></label>
        <label>Nach<select name="to_stop" required>${stopOptions('lenggries-schule')}</select></label>
        <label>Abfahrt<input type="datetime-local" name="depart_at" value="${localInputValue(soon)}" required></label>
        <label>Freie Plätze<input type="number" name="seats" min="1" max="8" value="3" required></label>
      </div>
      <label>Hinweis (optional)<input name="note" maxlength="300" placeholder="z. B. Kindersitz vorhanden, Treffpunkt am Wartehäuschen"></label>
      <button class="btn secondary small" type="button" id="swap">⇄ Richtung tauschen</button>
      <p class="error"></p>
      <button class="btn" type="submit">Fahrt einstellen</button>
    </form>`;
  const f = document.getElementById('offer');
  document.getElementById('swap').addEventListener('click', () => {
    const a = f.from_stop.value; f.from_stop.value = f.to_stop.value; f.to_stop.value = a;
  });
  bindForm(f, async (d) => {
    await api('/rides', { method: 'POST', body: { ...d, seats: Number(d.seats), depart_at: new Date(d.depart_at).toISOString() } });
    toast('Fahrt eingestellt.');
    location.hash = '#/meine';
  });
}

// ---------- Meine Fahrten ----------
async function viewMine() {
  if (state.user.status !== 'active') { $app.innerHTML = `<h1>Meine Fahrten</h1>${pendingNotice()}`; return; }
  const my = await api('/my');
  $app.innerHTML = `
    <h1>Meine Fahrten</h1>
    <h2>Ich fahre</h2>
    ${my.driving.length ? my.driving.map((r) => `<div class="card">
      <div class="ride-head"><div><div class="ride-route">${esc(stopName(r.from_stop))} → ${esc(stopName(r.to_stop))}</div>
        <div>🕒 ${esc(fmtTime(r.depart_at))} ${r.status === 'cancelled' ? badge('cancelled') : ''}</div></div>
        <div><span class="seats">${r.booked}/${r.seats} belegt</span></div></div>
      ${r.passengers.length ? `<table><tr><th>Mitfahrer</th><th>Elternteil</th><th>Telefon</th><th></th></tr>
        ${r.passengers.map((p) => `<tr><td>${esc(p.child_name || p.parent_name)}</td><td>${esc(p.parent_name)}</td><td>${telLink(p.parent_phone)}</td>
          <td>${r.status === 'open' ? `<button class="btn danger small" data-unbook="${p.id}">entfernen</button>` : ''}</td></tr>`).join('')}</table>`
        : '<p class="muted small">Noch niemand eingebucht.</p>'}
      ${r.status === 'open' ? `<p><button class="btn danger small" data-cancel="${r.id}">Fahrt absagen</button></p>` : ''}
    </div>`).join('') : '<p class="muted">Keine anstehenden Fahrten.</p>'}
    <h2>Ich bin eingebucht</h2>
    ${my.booked.length ? my.booked.map((b) => `<div class="card">
      <div class="ride-route">${esc(stopName(b.from_stop))} → ${esc(stopName(b.to_stop))} ${b.status === 'cancelled' ? badge('cancelled') : ''}</div>
      <div>🕒 ${esc(fmtTime(b.depart_at))} · Mitfahrer: <strong>${esc(b.child_name || 'ich selbst')}</strong></div>
      <div class="small">Fahrer/in: ${esc(b.driver_name)}, ${telLink(b.driver_phone)}${b.note ? ` · ${esc(b.note)}` : ''}</div>
      ${b.status === 'open' ? `<p><button class="btn danger small" data-unbook="${b.booking_id}">Buchung stornieren</button></p>` : ''}
    </div>`).join('') : '<p class="muted">Keine Buchungen.</p>'}`;
  $app.querySelectorAll('[data-unbook]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Buchung wirklich stornieren?')) return;
    try { await api(`/bookings/${b.dataset.unbook}`, { method: 'DELETE' }); toast('Buchung storniert.'); viewMine(); } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Fahrt wirklich absagen? Bitte informiere die eingebuchten Eltern telefonisch.')) return;
    try { await api(`/rides/${b.dataset.cancel}/cancel`, { method: 'POST' }); toast('Fahrt abgesagt.'); viewMine(); } catch (e) { toast(e.message); }
  }));
}

// ---------- Route & Karte ----------
let map;
function viewRoute() {
  $app.innerHTML = `
    <h1>Route & Haltestellen</h1>
    <p class="muted">Buslinie 395 Lenggries – Jachenau – Niedernach/Einsiedl. Grün markiert: Haltestellen im Gemeindegebiet Jachenau.</p>
    <div id="map"></div>
    <h2>Alle Haltestellen (${state.stops.length})</h2>
    <ol class="stops">${state.stops.map((s) => `<li><a href="#" data-stop="${esc(s.id)}">${esc(s.name)}</a>${s.jachenau ? ' <span class="badge active">Jachenau</span>' : ''}</li>`).join('')}</ol>
    <p class="muted small">Kartendaten © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende.
      Haltestellenreihenfolge nach MVV-Fahrplan Linie 395.</p>`;
  if (map) { map.remove(); map = null; }
  map = L.map('map', { scrollWheelZoom: false });
  // OpenStreetMap-Kacheln: Der Server verlangt einen Referer, sonst kommt "Access blocked".
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap-Mitwirkende', referrerPolicy: 'strict-origin-when-cross-origin',
  }).addTo(map);
  const pts = state.stops.map((s) => [s.lat, s.lon]);
  L.polyline(pts, { color: '#1f6f4a', weight: 4, opacity: .7 }).addTo(map);
  const markers = {};
  state.stops.forEach((s) => {
    markers[s.id] = L.circleMarker([s.lat, s.lon], { radius: 7, color: '#fff', weight: 2, fillOpacity: 1,
      fillColor: s.jachenau ? '#1f6f4a' : '#5d6b64' }).addTo(map).bindPopup(`<strong>${esc(s.name)}</strong>`);
  });
  map.fitBounds(L.latLngBounds(pts), { padding: [20, 20] });
  $app.querySelectorAll('[data-stop]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const s = state.stopById[a.dataset.stop];
    map.setView([s.lat, s.lon], 15);
    markers[s.id].openPopup();
    document.getElementById('map').scrollIntoView({ behavior: 'smooth' });
  }));
}

// ---------- Profil & Kinder ----------
function viewProfile() {
  const u = state.user;
  $app.innerHTML = `
    <h1>Profil & Kinder</h1>${pendingNotice()}
    <div class="card">
      <div><strong>${esc(u.name)}</strong> ${badge(u.status)} ${u.role === 'admin' ? '<span class="badge">Admin</span>' : ''}
        ${u.is_driver ? '<span class="badge">Elterntaxi</span>' : ''}</div>
      <div class="small">${esc(u.email)} · ${esc(u.phone)}</div>
    </div>
    <h2>Meine Kinder</h2>
    ${state.children.length ? `<div class="card"><table><tr><th>Name</th><th>Klasse</th><th>Haltestelle</th><th>Status</th></tr>
      ${state.children.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.school_class || '–')}</td><td>${esc(stopName(c.home_stop))}</td><td>${badge(c.status)}</td></tr>`).join('')}
      </table></div>` : '<p class="muted">Noch keine Kinder hinterlegt.</p>'}
    <form class="card" id="kid">
      <h2 style="margin-top:0">Kind hinzufügen</h2>
      <p class="muted small">Neue Kinder werden von zwei Admins geprüft, bevor sie eingebucht werden können.</p>
      <div class="grid two">
        <label>Name<input name="name" required></label>
        <label>Klasse / Schule (optional)<input name="school_class"></label>
      </div>
      <label>Einstiegshaltestelle (optional)<select name="home_stop">${stopOptions('')}</select></label>
      <p class="error"></p>
      <button class="btn" type="submit">Kind hinzufügen</button>
    </form>
    <form class="card" id="pw">
      <h2 style="margin-top:0">Passwort ändern</h2>
      <div class="grid two">
        <label>Bisheriges Passwort<input type="password" name="old_password" autocomplete="current-password" required></label>
        <label>Neues Passwort<input type="password" name="new_password" minlength="8" autocomplete="new-password" required></label>
      </div>
      <p class="error"></p>
      <button class="btn secondary" type="submit">Passwort ändern</button>
    </form>`;
  bindForm(document.getElementById('kid'), async (d) => {
    await api('/children', { method: 'POST', body: d });
    await refreshMe();
    toast('Kind gespeichert – wartet auf Freigabe.');
    viewProfile();
  });
  bindForm(document.getElementById('pw'), async (d, f) => {
    await api('/me/password', { method: 'POST', body: d });
    f.reset();
    toast('Passwort geändert.');
  });
}

// ---------- Admin ----------
let adminTab = 'offen';
async function viewAdmin() {
  if (state.user.role !== 'admin') { location.hash = '#/'; return; }
  const o = await api('/admin/overview');
  const pendU = o.users.filter((u) => u.status === 'pending');
  const pendC = o.children.filter((c) => c.status === 'pending');
  const parents = o.users.filter((u) => u.status !== 'rejected' && u.status !== 'disabled');

  const approvals = (list) => `<div class="approval-list">Freigaben ${list.filter((a) => a.decision === 'approve').length}/${o.required}:
    ${list.length ? list.map((a) => `${a.decision === 'approve' ? '✔' : '✖'} ${esc(a.admin_name)}${a.comment ? ` („${esc(a.comment)}“)` : ''}`).join(', ') : 'noch keine'}</div>`;
  const actions = (type, e) => (e.can_decide
    ? `<div class="row"><button class="btn small" data-act="approve" data-type="${type}" data-id="${e.id}">Freigeben</button>
       <button class="btn danger small" data-act="reject" data-type="${type}" data-id="${e.id}">Ablehnen</button></div>`
    : e.status === 'pending' ? '<p class="muted small">Wartet auf die Freigabe eines anderen Admins.</p>' : '');
  const userCard = (u) => `<div class="card"><div class="row spread"><div><strong>${esc(u.name)}</strong> ${badge(u.status)}
      ${u.role === 'admin' ? '<span class="badge">Admin</span>' : ''} ${u.is_driver ? '<span class="badge">Elterntaxi</span>' : ''}</div>
      ${u.status === 'active' && u.id !== o.me ? `<button class="btn danger small" data-act="disable" data-type="user" data-id="${u.id}">Deaktivieren</button>` : ''}</div>
    <div class="small">${esc(u.email)} · ${telLink(u.phone)}</div>
    <div class="small muted">${u.self_registered ? 'Selbst registriert' : `Angelegt von ${esc(u.created_by_name)}`} am ${esc(new Date(u.created_at + 'Z').toLocaleDateString('de-DE'))}</div>
    ${approvals(u.approvals)}${actions('user', u)}</div>`;
  const childCard = (c) => `<div class="card"><div class="row spread"><div><strong>${esc(c.name)}</strong> ${badge(c.status)}</div>
      ${c.status === 'active' ? `<button class="btn danger small" data-act="disable" data-type="child" data-id="${c.id}">Deaktivieren</button>` : ''}</div>
    <div class="small">Elternteil: ${esc(c.parent_name)}${c.school_class ? ` · ${esc(c.school_class)}` : ''}${c.home_stop ? ` · ${esc(stopName(c.home_stop))}` : ''}</div>
    ${approvals(c.approvals)}${actions('child', c)}</div>`;

  const tabs = {
    offen: () => `<p class="muted small">Vier-Augen-Prinzip: Jeder Eintrag braucht die Freigabe von ${o.required} verschiedenen Admins.
        Wer einen Eintrag anlegt, gibt automatisch die erste Freigabe. Eigene Einträge (oder die eigener Kinder) kann man nicht freigeben.</p>
      <h2>Eltern (${pendU.length})</h2>${pendU.map(userCard).join('') || '<p class="muted">Nichts offen.</p>'}
      <h2>Kinder (${pendC.length})</h2>${pendC.map(childCard).join('') || '<p class="muted">Nichts offen.</p>'}`,
    eltern: () => `<form class="card" id="newuser"><h2 style="margin-top:0">Elternteil / Elterntaxi anlegen</h2>
        <div class="grid two">
          <label>Vor- und Nachname<input name="name" required></label>
          <label>Telefonnummer<input name="phone" type="tel" required></label>
          <label>E-Mail<input name="email" type="email" required></label>
          <label>Startpasswort (mind. 8 Zeichen)<input name="password" minlength="8" required></label>
          <label>Rolle<select name="role"><option value="parent">Elternteil</option><option value="admin">Admin</option></select></label>
        </div>
        <label class="check"><input type="checkbox" name="is_driver" checked> Darf als Elterntaxi Fahrten anbieten</label>
        <p class="error"></p><button class="btn" type="submit">Anlegen (1. Freigabe)</button></form>
      ${o.users.map(userCard).join('')}`,
    kinder: () => `<form class="card" id="newchild"><h2 style="margin-top:0">Kind anlegen</h2>
        <div class="grid two">
          <label>Name<input name="name" required></label>
          <label>Elternteil<select name="parent_id" required><option value="">– bitte wählen –</option>
            ${parents.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.email)})</option>`).join('')}</select></label>
          <label>Klasse / Schule<input name="school_class"></label>
          <label>Einstiegshaltestelle<select name="home_stop">${stopOptions('')}</select></label>
        </div>
        <p class="error"></p><button class="btn" type="submit">Anlegen (1. Freigabe)</button></form>
      ${o.children.map(childCard).join('')}`,
  };

  $app.innerHTML = `<h1>Admin-Bereich</h1>
    <div class="tabs">${[['offen', `Offene Freigaben (${pendU.length + pendC.length})`], ['eltern', 'Eltern'], ['kinder', 'Kinder']]
      .map(([k, t]) => `<button data-tab="${k}" class="${k === adminTab ? 'active' : ''}">${t}</button>`).join('')}</div>
    <div id="tab">${tabs[adminTab]()}</div>`;

  $app.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { adminTab = b.dataset.tab; viewAdmin(); }));
  $app.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
    const { act, type, id } = b.dataset;
    let comment = '';
    if (act === 'reject') { comment = prompt('Grund der Ablehnung (optional):'); if (comment === null) return; }
    if (act === 'disable' && !confirm('Wirklich deaktivieren?')) return;
    try {
      const r = await api(`/admin/${type}/${id}/${act}`, { method: 'POST', body: { comment } });
      toast(act === 'disable' ? 'Deaktiviert.' : r.status === 'active' ? 'Zweite Freigabe erteilt – jetzt aktiv.'
        : r.status === 'rejected' ? 'Abgelehnt.' : 'Erste Freigabe erteilt. Ein weiterer Admin muss bestätigen.');
      viewAdmin();
    } catch (e) { toast(e.message); }
  }));
  const nu = document.getElementById('newuser');
  if (nu) bindForm(nu, async (d) => {
    await api('/admin/users', { method: 'POST', body: { ...d, is_driver: !!d.is_driver } });
    toast('Angelegt. Ein zweiter Admin muss noch freigeben.');
    viewAdmin();
  });
  const nc = document.getElementById('newchild');
  if (nc) bindForm(nc, async (d) => {
    await api('/admin/children', { method: 'POST', body: { ...d, parent_id: Number(d.parent_id) } });
    toast('Angelegt. Ein zweiter Admin muss noch freigeben.');
    viewAdmin();
  });
}

// ---------- Start ----------
(async function init() {
  try {
    state.stops = await api('/stops');
    state.stops.forEach((s) => { state.stopById[s.id] = s; });
    await refreshMe();
  } catch (e) { /* offline o. Ä. */ }
  render();
}());
