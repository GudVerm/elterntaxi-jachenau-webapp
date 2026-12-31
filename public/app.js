'use strict';

// ---------- Grundlagen ----------
const $app = document.getElementById('app');
const state = { user: null, children: [], notify: {}, stops: [], stopById: {} };

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stopName = (id) => (state.stopById[id] ? state.stopById[id].name : id || '–');
const telLink = (p) => `<a href="tel:${esc(String(p).replace(/[^0-9+]/g, ''))}">${esc(p)}</a>`;
const STATUS = { pending: 'wartet auf Freigabe', active: 'freigegeben', rejected: 'abgelehnt', disabled: 'deaktiviert', open: 'offen', cancelled: 'abgesagt' };
const badge = (s) => `<span class="badge ${esc(s)}">${esc(STATUS[s] || s)}</span>`;
const fmtClock = (iso) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
function fmtDay(iso) {
  const d = new Date(iso);
  const today = new Date(); const tomorrow = new Date(Date.now() + 864e5);
  const date = d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
  const wd = d.toLocaleDateString('de-DE', { weekday: 'long' });
  if (dayKey(d) === dayKey(today)) return { title: 'Heute', sub: `${wd}, ${date}` };
  if (dayKey(d) === dayKey(tomorrow)) return { title: 'Morgen', sub: `${wd}, ${date}` };
  return { title: wd, sub: date };
}
const shortDay = (iso) => new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
const initials = (n) => String(n || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const avatar = (n) => `<span class="avatar" aria-hidden="true">${esc(initials(n))}</span>`;
const telHref = (p) => `tel:${esc(String(p).replace(/[^0-9+]/g, ''))}`;

// Symbole (Linien-Icons nach Lucide, ISC-Lizenz)
const ICONS = {
  car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
  plus: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8M12 8v8"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-4"/>',
  map: '<path d="M14.1 4.2a2 2 0 0 0-1.8 0L8.6 6.1a2 2 0 0 1-1.8 0L3.4 4.4A1 1 0 0 0 2 5.3v12.8a1 1 0 0 0 .6.9l4.2 2.1a2 2 0 0 0 1.8 0l3.7-1.9a2 2 0 0 1 1.8 0l4.2 2.1a1 1 0 0 0 1.4-.9V7.6a1 1 0 0 0-.6-.9z"/><path d="M15 5.8v15M9 3.2v15"/>',
  user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.7 9a1 1 0 0 1-.7 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.5 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="m10 17 5-5-5-5M15 12H3"/>',
  userPlus: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  swap: '<path d="m7 15 5 5 5-5M7 9l5-5 5 5"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  steering: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="2"/><path d="M14 12h8M2 12h8M12 14v8"/>',
  note: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4M21 2l-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
  baby: '<path d="M9 12h.01M15 12h.01M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/>',
  alert: '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4M12 17h.01"/>',
  repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  qr: '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1"/>',
  heart: '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/>',
  back: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  snow: '<path d="M2 12h20M12 2v20m-8-8 2-2-2-2m16 4-2-2 2-2M10 4l2 2 2-2m-4 16 2-2 2 2"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9Z"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  share: '<path d="M12 15V2M8 6l4-4 4 4"/><path d="M7 10H5v11h14V10h-2"/>',
  dots: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
  arrow: '<path d="M12 3v17m-7-7 7 7 7-7"/>',
  edit: '<path d="M12 20h9"/><path d="M16.4 3.6a2 2 0 1 1 3 3L7 19l-4 1 1-4Z"/>',
};
const icon = (n, cls = 'icon') => `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
const emptyState = (ic, title, text = '', action = '') => `<div class="empty">${icon(ic)}<strong>${title}</strong>${text ? `<p>${text}</p>` : ''}${action ? `<p>${action}</p>` : ''}</div>`;

// api() kommt aus api.js (Supabase)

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
  state.notify = me.notify || {};
  state.privacy = me.privacy || null;
  state.twoFactor = !!me.two_factor;
  state.vehicle = me.vehicle || {};
  state.waitingChildren = me.waiting_children || [];
  state.codeNeeded = !!me.code_needed; // Passwort stimmt, Code aus der Authenticator-App fehlt noch
}

// ---------- Navigation ----------
function renderNav() {
  const nav = document.getElementById('nav');
  const tabbar = document.getElementById('tabbar');
  const u = state.user;
  let route = location.hash.split('?')[0] || '#/';
  if (route === '#/kalender') route = '#/meine'; // gehört zu „Meine Fahrten“
  // [Ziel, langer Text, kurzer Text (Handy), Symbol, Hervorhebung]
  const primary = !u
    ? [['#/', 'Anmelden', 'Anmelden', 'login'], ['#/registrieren', 'Registrieren', 'Registrieren', 'userPlus'], ['#/route', 'Route & Karte', 'Karte', 'map']]
    : [['#/', 'Fahrten', 'Fahrten', 'car'],
      ...(u.status === 'active' && u.is_driver ? [['#/anbieten', 'Fahrt anbieten', 'Anbieten', 'plus', 'cta']] : []),
      ...(u.status === 'active' && !u.is_driver ? [['#/suchen', 'Platz suchen', 'Suchen', 'search', 'cta']] : []),
      ['#/meine', 'Meine Fahrten', 'Meine', 'calendar'], ['#/route', 'Route & Karte', 'Karte', 'map'], ['#/profil', 'Profil & Kinder', 'Profil', 'user']];
  nav.innerHTML = primary.map(([h, t, , ic]) => `<a class="primary${h === route ? ' active' : ''}" href="${h}"${h === route ? ' aria-current="page"' : ''}>${icon(ic)}${t}</a>`).join('') +
    (u ? `<a class="extra bell${route === '#/hinweise' ? ' active' : ''}" href="#/hinweise" title="Benachrichtigungen" aria-label="Benachrichtigungen${state.notify.unread ? ` (${state.notify.unread} neu)` : ''}">${icon('bell')}${state.notify.unread ? `<span class="dot">${state.notify.unread > 9 ? '9+' : state.notify.unread}</span>` : ''}<span class="label">Hinweise</span></a>` : '') +
    (u && u.role === 'admin' && u.status === 'active'
      ? `<a class="extra${route === '#/admin' ? ' active' : ''}" href="#/admin" title="Admin-Bereich" aria-label="Admin-Bereich">${icon('shield')}<span class="label">Admin</span></a>` : '') +
    (u ? `<button class="extra" id="logout" type="button" title="Abmelden" aria-label="Abmelden">${icon('logout')}<span class="label">Abmelden</span></button>` : '');
  tabbar.innerHTML = primary.map(([h, , s, ic, cls]) => `<a href="${h}" class="${[h === route ? 'active' : '', cls || ''].join(' ').trim()}"${h === route ? ' aria-current="page"' : ''}>${icon(ic)}<span>${s}</span></a>`).join('');
  document.body.classList.toggle('has-tabbar', primary.length > 0);
  // Feedback-Knopf unter jeder Seite (nur angemeldet); merkt sich, von welcher Seite man kommt
  document.getElementById('feedback-bar').hidden = !u || route === '#/feedback';
  document.getElementById('feedback-link').href = `#/feedback?von=${encodeURIComponent(route)}`;
  const lo = document.getElementById('logout');
  if (lo) lo.addEventListener('click', async () => { await api('/logout', { method: 'POST' }); state.user = null; location.hash = '#/'; render(); });
}

const routes = {
  '#/': () => (state.user ? viewRides() : viewLogin()),
  '#/registrieren': () => viewRegister(),
  '#/anbieten': () => viewOffer(),
  '#/meine': () => viewMine(),
  '#/kalender': () => viewCalendar(),
  '#/kind': () => viewChildInvite(),
  '#/route': () => viewRoute(),
  '#/profil': () => viewProfile(),
  '#/admin': () => {
    const tab = new URLSearchParams(location.hash.split('?')[1] || '').get('tab');
    if (ADMIN_TABS.includes(tab)) adminTab = tab;
    return viewAdmin();
  },
  '#/feedback': () => viewFeedback(),
  '#/hinweise': () => viewNotifications(),
  '#/suchen': () => viewSearch(),
  '#/einladen': () => viewInvite(),
  '#/datenschutz': () => viewPrivacy(),
  '#/impressum': () => viewImpressum(),
};
const PUBLIC_ROUTES = ['#/', '#/registrieren', '#/route', '#/einladen', '#/kind', '#/datenschutz', '#/impressum'];

async function render() {
  if (state.user) { try { await refreshMe(); } catch (e) { /* ignore */ } }
  renderNav();
  const route = location.hash.split('?')[0] || '#/';
  const view = routes[route] || routes['#/'];
  const legalPage = ['#/datenschutz', '#/impressum'].includes(route);
  if (state.codeNeeded && !legalPage) { viewCode(); hideNudge(); return; }
  const needsLogin = !PUBLIC_ROUTES.includes(route);
  if (needsLogin && !state.user) { location.hash = '#/'; return; }
  // Einladung zu einem Kind, die vor dem Anmelden geöffnet wurde
  if (state.user && !needsConsent() && route === '#/' && savedInvite()) { location.hash = `#/kind?code=${savedInvite()}`; return; }
  try { await (needsConsent() && !legalPage ? viewConsent() : view()); } catch (e) { $app.innerHTML = `<div class="card error">${esc(e.message)}</div>`; }
  window.scrollTo(0, 0);
  // Beim Annehmen einer Einladung nicht mit dem Installationshinweis dazwischenkommen
  if (route === '#/kind') hideNudge(); else updateNudge();
}
window.addEventListener('hashchange', render);
// Beim Zurückkehren in die App neue Hinweise zeigen
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState !== 'visible' || !state.user) return;
  try {
    await refreshMe();
    if (!state.user) { render(); return; }
    renderNav();
    // Live-Status auffrischen, aber nicht, während gerade ein Formular offen ist
    if (location.hash.split('?')[0] === '#/meine' && !needsConsent() && !$app.querySelector('details[open]')) await viewMine();
  } catch (e) { /* offline */ }
});

function pendingNotice() {
  if (state.user && state.user.status === 'pending') {
    return `<div class="notice" role="status">${icon('info')}<div><strong>Dein Konto wartet auf Freigabe.</strong>
      <p>Nach dem Vier-Augen-Prinzip prüfen zwei Admins deine Angaben. Danach kannst du Fahrten anbieten und dich einbuchen.</p></div></div>`;
  }
  return '';
}

const pageHead = (title, sub = '', action = '') => `<div class="page-head"><div><h1>${title}</h1>${sub ? `<p class="muted">${sub}</p>` : ''}</div>${action}</div>`;

// ---------- Anmelden / Registrieren ----------
// Zweiter Schritt nach dem Passwort
const codeInput = () => `<label>Code aus der Authenticator-App
  <input class="code-input" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" maxlength="7" placeholder="123 456" required></label>`;
function viewCode() {
  $app.innerHTML = `${pageHead('Noch ein Schritt', 'Dein Konto ist mit der Zwei-Faktor-Anmeldung geschützt.')}
    <form class="card" id="code" style="max-width:460px">
      ${codeInput()}
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn" type="submit">Weiter</button>
        <button class="btn ghost" type="button" id="code-cancel">Abbrechen</button></div>
      <p class="small muted">Handy verloren oder App gelöscht? Ein Admin kann die Zwei-Faktor-Anmeldung für dich zurücksetzen.</p>
    </form>`;
  const f = document.getElementById('code');
  bindForm(f, async (d) => {
    await api('/login/code', { method: 'POST', body: d });
    await refreshMe();
    render();
  });
  f.code.focus();
  document.getElementById('code-cancel').addEventListener('click', async () => {
    await api('/logout', { method: 'POST' });
    state.codeNeeded = false; state.user = null; location.hash = '#/'; render();
  });
}

const MOUNTAINS = `<svg class="mountains" viewBox="0 0 1200 90" preserveAspectRatio="none" aria-hidden="true">
  <path d="M0 90V58l120-34 90 28 130-46 110 40 80-18 140 44 120-52 110 36 100-22 120 40 80-14v50z" fill="#4f9874"/>
  <path d="M0 90V70l160-26 120 22 150-40 140 36 110-16 150 30 140-38 120 30 110-12v34z" fill="#f5f6f2"/></svg>`;

function viewLogin() {
  $app.innerHTML = `
    <section class="hero">
      <div class="sun" aria-hidden="true"></div>
      <h1>Gemeinsam zur Schule – <em>einfach mitfahren.</em></h1>
      <p>Eltern aus der Jachenau bieten kurzfristig freie Plätze im Auto an. Andere Eltern buchen ihre Kinder mit einem Tipp ein.</p>
      ${MOUNTAINS}
    </section>
    <div class="grid login-grid">
      <form class="card" id="login">
        <h2>Anmelden</h2>
        <label>E-Mail<input name="email" type="email" autocomplete="username" inputmode="email" required></label>
        <label>Passwort<input name="password" type="password" autocomplete="current-password" required></label>
        <p class="error" role="alert"></p>
        <div class="form-actions"><button class="btn block" type="submit">Anmelden</button></div>
      </form>
      <div class="card">
        <h2>So funktioniert’s</h2>
        <ol class="steps">
          <li><strong>Einmal registrieren</strong><span>Mit echtem Namen, E-Mail und Telefonnummer. Zwei Admins prüfen die Angaben.</span></li>
          <li><strong>Fahrt einstellen</strong><span>Wer fährt, trägt Strecke, Uhrzeit und freie Plätze ein.</span></li>
          <li><strong>Platz buchen</strong><span>Ist das Auto voll, verschwindet es automatisch aus der Übersicht.</span></li>
        </ol>
        <a class="btn secondary block" href="#/registrieren">${icon('userPlus')}Jetzt registrieren</a>
      </div>
    </div>`;
  bindForm(document.getElementById('login'), async (d) => {
    await api('/login', { method: 'POST', body: d });
    await refreshMe();
    render();
  });
}

function childInputs(i) {
  return `<fieldset class="card"><legend class="sr-only">Kind ${i + 1}</legend><div class="grid two">
    <label>Name des Kindes<input name="child_name_${i}" placeholder="Vorname Nachname" autocomplete="off"></label>
    <label>Klasse / Schule <span class="hint">optional</span><input name="child_class_${i}" placeholder="z. B. 3b GS Lenggries"></label>
  </div>
  <label>Einstiegshaltestelle <span class="hint">optional</span><select name="child_stop_${i}">${stopOptions('')}</select></label></fieldset>`;
}

function viewRegister() {
  let count = 1;
  $app.innerHTML = `
    ${pageHead('Registrieren', 'Einmalig – danach prüfen zwei Admins deine Angaben (Vier-Augen-Prinzip).')}
    ${savedInvite() ? `<div class="notice">${icon('baby')}<div><strong>Du wurdest zu einem Kind eingeladen.</strong>
      <p>Trag dieses Kind hier nicht noch einmal ein. Es wird nach der Anmeldung mit deinem Konto verknüpft.</p></div></div>` : ''}
    <form id="reg">
      <div class="card">
        <h2>Über dich</h2>
        <div class="grid two">
          <label>Vor- und Nachname<input name="name" autocomplete="name" required></label>
          <label>Telefonnummer<input name="phone" type="tel" autocomplete="tel" placeholder="+49 …" required></label>
          <label>E-Mail<input name="email" type="email" autocomplete="email" inputmode="email" required></label>
          <label>Passwort <span class="hint">mindestens 8 Zeichen</span><input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
        </div>
        <label class="check"><input type="checkbox" name="is_driver" checked> <span>Ich möchte auch selbst als Elterntaxi Fahrten anbieten.</span></label>
      </div>
      <div class="card">
        <h2>Meine Kinder</h2>
        <div class="children-inputs" id="kids">${childInputs(0)}</div>
        <button class="btn ghost small" type="button" id="addkid">${icon('plus')}Weiteres Kind</button>
      </div>
      <div class="card">
        <label class="check" style="margin-top:0"><input type="checkbox" name="privacy" required>
          <span>Ich habe die <a href="#/datenschutz" target="_blank" rel="noopener">Datenschutzerklärung</a> gelesen und willige ein,
          dass meine Angaben und die meiner Kinder wie dort beschrieben gespeichert und freigegebenen Eltern bei gemeinsamen Fahrten
          angezeigt werden.</span></label>
        <p class="error" role="alert"></p>
        <div class="form-actions"><button class="btn" type="submit">Registrieren</button>
          <a class="btn ghost" href="#/">Ich habe schon ein Konto</a></div>
      </div>
    </form>`;
  document.getElementById('addkid').addEventListener('click', () => {
    document.getElementById('kids').insertAdjacentHTML('beforeend', childInputs(count++));
    document.querySelector(`[name=child_name_${count - 1}]`).focus();
  });
  bindForm(document.getElementById('reg'), async (d) => {
    const children = [];
    for (let i = 0; i < count; i++) {
      if (d[`child_name_${i}`]) children.push({ name: d[`child_name_${i}`], school_class: d[`child_class_${i}`], home_stop: d[`child_stop_${i}`] });
    }
    const res = await api('/register', { method: 'POST', body: { name: d.name, email: d.email, phone: d.phone, password: d.password,
      is_driver: !!d.is_driver, privacy: !!d.privacy, privacy_version: PRIVACY_VERSION, children } });
    if (res.confirm_email) {
      $app.innerHTML = `${pageHead('Fast geschafft', '')}<div class="card"><p>Wir haben dir eine E-Mail an <strong>${esc(d.email)}</strong>
        geschickt. Bitte klicke auf den Link darin. Danach prüfen zwei Admins deine Angaben.</p></div>`;
      return;
    }
    await refreshMe();
    toast('Registrierung gespeichert. Sie wird jetzt von zwei Admins geprüft.');
    location.hash = '#/profil';
  });
}

// ---------- Fahrtenübersicht ----------
function seatDots(free, total) {
  return `<span class="seat-dots" aria-hidden="true">${Array.from({ length: total }, (_, i) => `<i${i < total - free ? ' class="taken"' : ''}></i>`).join('')}</span>`;
}

function rideBody(r, seatsHtml, extraMeta = '') {
  return `<div class="ride-body">
    <div class="ride-clock"><time datetime="${esc(r.depart_at)}">${esc(fmtClock(r.depart_at))}</time></div>
    <div>
      <ol class="leg" aria-label="Strecke"><li>${esc(stopName(r.from_stop))}</li><li>${esc(stopName(r.to_stop))}</li></ol>
      <div class="ride-meta">
        ${r.driver_name ? `<span>${icon('steering')}${esc(r.driver_name)}</span>` : ''}
        ${r.note ? `<span>${icon('note')}${esc(r.note)}</span>` : ''}${extraMeta}
      </div>
    </div>
    ${seatsHtml}
  </div>`;
}

function groupByDay(list, fn) {
  let last = '';
  return list.map((r) => {
    const d = fmtDay(r.depart_at);
    const head = d.title + d.sub !== last ? `<h2 class="day">${esc(d.title)} <span>${esc(d.sub)}</span></h2>` : '';
    last = d.title + d.sub;
    return head + fn(r);
  }).join('');
}

async function viewRides() {
  if (state.user.status !== 'active') {
    $app.innerHTML = `${pageHead('Fahrten')}${pendingNotice()}<p><a href="#/route">Route & Haltestellen ansehen</a></p>`;
    return;
  }
  const [rides, reqs] = await Promise.all([api('/rides'), api('/requests')]);
  const kids = state.children.filter((c) => c.status === 'active');
  const searchBtn = `<a class="btn secondary" href="#/suchen">${icon('search')}Platz suchen</a>`;
  $app.innerHTML = `
    <div data-scene class="scene-slot"></div>
    ${pageHead('Freie Plätze', 'Nur Autos mit freien Plätzen – ist eins voll, verschwindet es aus der Liste.',
      `<div class="row">${searchBtn}${state.user.is_driver ? `<a class="btn" href="#/anbieten">${icon('plus')}Fahrt anbieten</a>` : ''}</div>`)}
    ${inviteTeaser()}
    <div data-weather></div>
    ${rides.length ? groupByDay(rides, (r) => rideCard(r, kids))
      : emptyState('car', 'Gerade keine freien Plätze', 'Sobald jemand eine Fahrt einstellt, erscheint sie hier. Oder sag Bescheid, wann ihr wohin müsst:',
        `${searchBtn}${state.user.is_driver ? ` <a class="btn" href="#/anbieten">${icon('plus')}Selbst eine Fahrt anbieten</a>` : ''}`)}
    ${rides.length ? `<p class="search-hint">${icon('search')}Nichts Passendes dabei? <a href="#/suchen">Platz suchen</a> – die Elterntaxis bekommen Bescheid.</p>` : ''}
    ${reqs.others.length ? `<h2 class="section-label requests-head">${icon('search')}Gesucht – kannst du mitnehmen?
      <span class="count">${reqs.others.length}</span></h2>${groupByDay(reqs.others, requestCard)}` : ''}`;
  bindRequestCards(viewRides);
  showScene();
  showWeather();
  $app.querySelectorAll('form.book').forEach((f) => {
    const btn = f.querySelector('button[type=submit]');
    const update = () => {
      const n = f.querySelectorAll('input[type=checkbox]:checked').length;
      btn.disabled = n === 0;
      btn.textContent = n > 1 ? `${n} Plätze buchen` : 'Platz buchen';
    };
    f.addEventListener('change', update); update();
    bindForm(f, async (d, form) => {
      const child_ids = Object.keys(d).filter((k) => k.startsWith('c_')).map((k) => Number(k.slice(2)));
      const res = await api(`/rides/${form.dataset.id}/book`, { method: 'POST', body: { child_ids, self: !!d.self } });
      toast(res.free_after > 0 ? `Eingebucht! Noch ${res.free_after} ${res.free_after === 1 ? 'Platz' : 'Plätze'} frei.` : 'Eingebucht! Das Auto ist jetzt voll.');
      viewRides();
    });
  });
}

function rideCard(r, kids) {
  const seats = `<div class="seats">${seatDots(r.free, r.seats)}<strong>${r.free} ${r.free === 1 ? 'Platz' : 'Plätze'} frei</strong><small>von ${r.seats}</small></div>`;
  const blocked = kids.filter((c) => (r.blocked_children || []).includes(c.id));
  const seatKids = kids.filter((c) => c.needs_seat && !blocked.includes(c));
  const foot = r.own
    ? '<p class="small muted"><span class="badge own">Deine Fahrt</span> Mitfahrer siehst du unter „Meine Fahrten“.</p>'
    : `<form class="book" data-id="${r.id}">
        <fieldset><legend class="small muted">Wer fährt mit?</legend>
          <div class="chips">${kids.filter((c) => !blocked.includes(c)).map((c) => `<label class="chip"><input type="checkbox" name="c_${c.id}"><span>${esc(c.name)}</span></label>`).join('')}
            <label class="chip"><input type="checkbox" name="self"><span>ich selbst</span></label></div></fieldset>
        ${kids.length ? '' : '<p class="small muted">Noch kein freigegebenes Kind – unter <a href="#/profil">Profil</a> anlegen.</p>'}
        ${blocked.length ? `<p class="small muted">${icon('shield')}${esc(blocked.map((c) => c.name.split(' ')[0]).join(' und '))} ${blocked.length === 1 ? 'darf' : 'dürfen'} laut
          <a href="#/profil">Profil</a> nur bei ausgewählten Fahrern mitfahren.</p>` : ''}
        ${seatKids.length ? `<p class="small muted">${icon('baby')}${esc(seatKids.map((c) => c.name.split(' ')[0]).join(' und '))} ${seatKids.length === 1 ? 'braucht' : 'brauchen'}
          einen Kindersitz. Der Fahrer wird gefragt, ob er einen hat.</p>` : ''}
        <p class="error" role="alert"></p>
        <div class="actions"><button class="btn" type="submit">Platz buchen</button>
          ${r.i_booked ? '<span class="badge active">Du hast hier schon gebucht</span>' : ''}</div>
      </form>`;
  return `<article class="card ride">${rideBody(r, seats, seriesMeta(r) + delayMeta(r))}<div class="ride-foot">${foot}</div></article>`;
}

// ---------- Fahrt anbieten ----------
function localInputValue(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

const WEEKDAYS = [[1, 'Mo'], [2, 'Di'], [3, 'Mi'], [4, 'Do'], [5, 'Fr'], [6, 'Sa'], [7, 'So']];
const weekdayText = (days) => {
  const d = [...days].sort();
  if (d.join() === '1,2,3,4,5') return 'Mo–Fr';
  if (d.length === 7) return 'täglich';
  return d.map((n) => WEEKDAYS[n - 1][1]).join(', ');
};
const dateInputValue = (d) => localInputValue(d).slice(0, 10);
let offerMode = 'once';

function viewOffer() {
  if (state.user.status !== 'active' || !state.user.is_driver) {
    $app.innerHTML = `${pageHead('Fahrt anbieten')}${pendingNotice() || '<div class="card">Dein Konto ist nicht als Elterntaxi freigegeben.</div>'}`;
    return;
  }
  const soon = new Date(Date.now() + 30 * 60e3);
  const series = offerMode === 'series';
  $app.innerHTML = `
    ${pageHead('Fahrt anbieten', 'In einer Minute eingestellt – andere Eltern sehen sie sofort.')}
    ${vehicleHint()}
    <form class="card" id="offer" style="max-width:640px">
      <div class="tabs" role="tablist" aria-label="Art der Fahrt">
        <button type="button" role="tab" data-mode="once" aria-selected="${!series}" class="${series ? '' : 'active'}">Einmalig</button>
        <button type="button" role="tab" data-mode="series" aria-selected="${series}" class="${series ? 'active' : ''}">Regelmäßig</button>
      </div>
      <h2>Strecke</h2>
      <div class="route-pick">
        <div class="fields">
          <label>Von<select name="from_stop" required>${stopOptions('jachenau-post')}</select></label>
          <label>Nach<select name="to_stop" required>${stopOptions('lenggries-schule')}</select></label>
        </div>
        <button class="icon-btn" type="button" id="swap" title="Richtung tauschen" aria-label="Richtung tauschen">${icon('swap')}</button>
      </div>
      <h2>Wann & wie viele?</h2>
      ${series ? `
      <fieldset><legend class="small muted">An welchen Tagen?</legend>
        <div class="chips weekdays">${WEEKDAYS.map(([n, t]) => `<label class="chip"><input type="checkbox" name="wd_${n}"${n <= 5 ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>
      </fieldset>
      <div class="grid two">
        <label>Abfahrt um<input type="time" name="depart_time" value="07:15" required></label>
        ${seatStepper()}
        <label>Ab<input type="date" name="starts_on" value="${dateInputValue(new Date())}" required></label>
        <label>Bis <span class="hint">optional</span><input type="date" name="ends_on"></label>
      </div>
      <label class="check"><input type="checkbox" name="skip_holidays" checked> <span>In den Schulferien und an Feiertagen (Bayern) nicht fahren</span></label>
      <p class="muted small">Die einzelnen Fahrten erscheinen jeweils 14 Tage im Voraus in der Übersicht. Einzelne Tage kannst du unter „Meine Fahrten“ absagen.</p>`
    : `<div class="grid two">
        <label>Abfahrt<input type="datetime-local" name="depart_at" value="${localInputValue(soon)}" required></label>
        ${seatStepper()}
      </div>`}
      <label>Fahrzeit in Minuten <span class="hint">optional, sonst geschätzt</span><input type="number" name="travel_min" min="1" max="240" inputmode="numeric" placeholder="z. B. 25">
        <span class="hint">Kommt 15 Minuten nach der geplanten Ankunft keine Meldung, bekommen die Eltern eine Warnung.</span></label>
      <label>Hinweis <span class="hint">optional</span><input name="note" maxlength="300" placeholder="z. B. Kindersitz vorhanden, Treffpunkt am Wartehäuschen"></label>
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn" type="submit">${series ? 'Regelmäßige Fahrt einstellen' : 'Fahrt einstellen'}</button></div>
    </form>`;
  const f = document.getElementById('offer');
  f.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { offerMode = b.dataset.mode; viewOffer(); }));
  document.getElementById('swap').addEventListener('click', () => {
    const a = f.from_stop.value; f.from_stop.value = f.to_stop.value; f.to_stop.value = a;
  });
  f.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
    f.seats.value = Math.min(8, Math.max(1, Number(f.seats.value || 0) + Number(b.dataset.step)));
  }));
  bindForm(f, async (d) => {
    if (series) {
      const weekdays = WEEKDAYS.map(([n]) => n).filter((n) => d[`wd_${n}`]);
      const res = await api('/series', { method: 'POST', body: { from_stop: d.from_stop, to_stop: d.to_stop, depart_time: d.depart_time,
        weekdays, seats: Number(d.seats), note: d.note, skip_holidays: !!d.skip_holidays, starts_on: d.starts_on, ends_on: d.ends_on, travel_min: d.travel_min } });
      toast(`Regelmäßige Fahrt eingestellt – ${res.rides_created} ${res.rides_created === 1 ? 'Termin ist' : 'Termine sind'} schon buchbar.`);
    } else {
      await api('/rides', { method: 'POST', body: { ...d, seats: Number(d.seats), depart_at: new Date(d.depart_at).toISOString() } });
      toast('Fahrt eingestellt.');
    }
    location.hash = '#/meine';
  });
}

function seatStepper() {
  return `<label>Freie Plätze
    <div class="stepper"><button class="icon-btn" type="button" data-step="-1" aria-label="Ein Platz weniger">−</button>
      <input type="number" name="seats" min="1" max="8" value="3" inputmode="numeric" required>
      <button class="icon-btn" type="button" data-step="1" aria-label="Ein Platz mehr">+</button></div></label>`;
}

// Hinweise und Notfallkontakt eines Kindes (nur für Eltern und den jeweiligen Fahrer)
function childInfo(c) {
  const parts = [];
  if (c.needs_seat) parts.push(`<span class="badge pending">${icon('alert')}Kindersitz nötig</span>`);
  if (c.notes) parts.push(`<span class="child-note">${icon('note')}${esc(c.notes)}</span>`);
  if (c.emergency_phone) {
    parts.push(`<span class="child-note">${icon('phone')}Notfall: ${esc(c.emergency_name || 'Kontakt')} · <a href="${telHref(c.emergency_phone)}">${esc(c.emergency_phone)}</a></span>`);
  }
  return parts.length ? `<div class="child-info">${parts.join('')}</div>` : '';
}

// Abholbestätigung: Fahrer hakt ab, Eltern sehen den Stand
function checkinState(b) {
  if (b.arrived_at) return `<span class="checkin done">${icon('check')}Angekommen um ${esc(fmtClock(b.arrived_at))}</span>`;
  if (b.picked_up_at) return `<span class="checkin on">${icon('car')}Eingestiegen um ${esc(fmtClock(b.picked_up_at))}</span>`;
  return '';
}
function checkinButtons(p) {
  const step = p.arrived_at ? 'done' : p.picked_up_at ? 'on' : 'none';
  return `<div class="checkin-btns" role="group" aria-label="Abholbestätigung">
    <button type="button" class="btn small ${step === 'none' ? '' : 'ghost'}" data-checkin="${step === 'none' ? 'picked_up' : 'undo'}" data-id="${p.id}"
      ${step === 'done' ? 'disabled' : ''} title="${step === 'none' ? 'Als eingestiegen markieren' : 'Zurücknehmen'}">${icon(step === 'none' ? 'car' : 'check')}Eingestiegen</button>
    <button type="button" class="btn small ${step === 'done' ? 'ghost' : 'secondary'}" data-checkin="${step === 'done' ? 'undo' : 'arrived'}" data-id="${p.id}">
      ${icon('check')}Angekommen</button>
  </div>`;
}

// Geplante Ankunft: Abfahrt, gemeldete Verspätung und Fahrzeit
const arrivalMeta = (r) => (r.travel_min && r.status === 'open'
  ? `<span>${icon('clock')}Ankunft ca. ${esc(fmtClock(new Date(expectedAt(r).getTime() + r.travel_min * 60e3)))}</span>` : '');

// Kindersitz: Der Fahrer bestätigt, die Eltern sehen die Antwort
function seatQuestion(p) {
  if (!p.needs_seat || p.picked_up_at || p.arrived_at) return '';
  const name = esc(p.child_name.split(' ')[0]);
  if (p.seat_ok) return `<div class="seat-check ok"><span>${icon('check')}Kindersitz für ${name} ist da</span>
    <button type="button" class="link-btn small" data-seat="0" data-id="${p.id}">Doch nicht</button></div>`;
  return `<div class="seat-check"><span>${icon('alert')}${p.seat_ok === false ? `Du hast gemeldet: kein Sitz für ${name}. Die Eltern wissen Bescheid.` : `${name} braucht einen Kindersitz. Hast du einen im Auto?`}</span>
    <div class="actions"><button type="button" class="btn small" data-seat="1" data-id="${p.id}">${icon('check')}${p.seat_ok === false ? 'Sitz ist jetzt da' : 'Ja, ist da'}</button>
    ${p.seat_ok === false ? '' : `<button type="button" class="btn ghost small" data-seat="0" data-id="${p.id}">Nein, keiner da</button>`}</div></div>`;
}
const codewordTag = (p) => (p.codeword ? `<div class="codeword">${icon('key')}Codewort: <strong>${esc(p.codeword)}</strong></div>` : '');

// Für Eltern: Auto, Kindersitz, Codewort und fehlende Ankunftsmeldung
const plate = (v) => `<span class="plate">${esc(v.plate)}</span>`;
function pickupInfo(b) {
  if (b.status !== 'open') return '';
  const v = b.vehicle || {};
  const name = esc((b.child_name || '').split(' ')[0]);
  const seat = !b.needs_seat || b.arrived_at ? '' : b.seat_ok ? `<span class="seat-state ok">${icon('check')}Kindersitz ist da</span>`
    : b.seat_ok === false ? `<span class="seat-state no">${icon('alert')}Kein Kindersitz im Auto. Bitte gib einen mit oder such eine andere Fahrt.</span>`
      : `<span class="seat-state">${icon('clock')}Kindersitz noch nicht bestätigt</span>`;
  return `${b.arrival_missing ? `<div class="notice cancel-note" role="alert">${icon('alert')}<div><strong>Noch keine Ankunftsmeldung für ${name}</strong>
      <p>Vielleicht wurde nur das Abhaken vergessen. Ruf am besten kurz an: <a href="${telHref(b.driver_phone)}">${esc(b.driver_name)}, ${esc(b.driver_phone)}</a></p></div></div>` : ''}
    <div class="pickup-info"><span>${icon('car')}${v.plate ? `${esc([v.model, v.color].filter(Boolean).join(', '))} ${plate(v)}` : 'Auto noch nicht angegeben, frag am besten kurz nach'}</span>
      ${seat}${b.codeword ? `<span>${icon('key')}Codewort: <strong>${esc(b.codeword)}</strong></span>` : ''}</div>`;
}
const vehicleHint = () => (state.vehicle.plate ? '' : `<div class="notice" style="max-width:640px">${icon('car')}<div><strong>Welches Auto fährst du?</strong>
  <p>Trag Marke, Farbe und Kennzeichen im <a href="#/profil">Profil</a> ein. Nur gebuchte Eltern sehen das, damit die Kinder ins richtige Auto steigen.</p></div></div>`);

// Live-Status: Fahrer meldet Verspätung und Losfahren, Eltern sehen beides
const expectedAt = (r) => new Date(new Date(r.depart_at).getTime() + (r.delay_min || 0) * 60e3);
const delayMeta = (r) => (r.delay_min && r.status === 'open'
  ? `<span class="badge pending">${icon('clock')}etwa ${r.delay_min} Min. später</span>` : '');
const DELAYS = [5, 10, 15, 20, 30];

function liveControls(r) {
  if (!r.checkin_open || !r.passengers.some((p) => !p.picked_up_at && !p.arrived_at)) return '';
  const started = !!r.started_at;
  return `<div class="live" role="group" aria-label="Live-Status">
    <p class="small muted">${started ? `Losgefahren um ${esc(fmtClock(r.started_at))}. Die Eltern wissen Bescheid.` : 'Sag den Eltern mit einem Tipp Bescheid:'}</p>
    <div class="actions">${started
    ? `<button type="button" class="btn ghost small" data-live="undo" data-id="${r.id}">Doch noch nicht losgefahren</button>`
    : `<button type="button" class="btn" data-live="departed" data-id="${r.id}">${icon('car')}Bin losgefahren</button>`}</div>
    <div class="delay-row"><span class="small">${icon('clock')}Verspätung:</span>
      ${DELAYS.map((m) => `<button type="button" class="delay${r.delay_min === m ? ' active' : ''}" aria-pressed="${r.delay_min === m}" data-live="delay" data-min="${m}" data-id="${r.id}">${m} Min.</button>`).join('')}
      ${r.delay_min ? `<button type="button" class="delay" data-live="delay" data-min="0" data-id="${r.id}">Doch pünktlich</button>` : ''}</div>
  </div>`;
}

// Für Eltern: Stand der Fahrt, solange das Kind noch nicht eingestiegen ist
function liveNotice(b) {
  if (b.status !== 'open' || b.picked_up_at || b.arrived_at || (!b.started_at && !b.delay_min)) return '';
  if (Date.now() > expectedAt(b).getTime() + 2 * 3600e3) return '';
  const name = esc(b.driver_name.split(' ')[0]);
  const eta = esc(fmtClock(expectedAt(b)));
  const late = b.delay_min ? `Etwa ${b.delay_min} Minuten später als geplant, Abfahrt gegen ${eta} Uhr.` : `Geplante Abfahrt um ${eta} Uhr.`;
  return `<div class="notice live-note${b.delay_min ? '' : ' ok'}" role="status">${icon(b.started_at ? 'car' : 'clock')}<div>
    <strong>${b.started_at ? `${name} ist um ${esc(fmtClock(b.started_at))} losgefahren` : `${name} verspätet sich`}</strong><p>${late}</p></div></div>`;
}

// Kind krank: mit einem Tipp aus allen heutigen Fahrten austragen
function absentBox(booked) {
  const kids = [...new Map(booked.filter((b) => b.absent_open).map((b) => [b.child_id, b.child_name])).entries()];
  if (!kids.length) return '';
  return `<div class="card absent"><div><strong>${kids.length === 1 ? 'Kind krank' : 'Ein Kind krank'}?</strong>
      <p class="small muted">Für heute austragen. Der Fahrer bekommt Bescheid, aber keinen Grund genannt.</p></div>
    <div class="actions">${kids.map(([id, name]) => `<button type="button" class="btn secondary small" data-absent="${id}" data-name="${esc(name.split(' ')[0])}">
      ${icon('x')}${esc(name.split(' ')[0])} heute austragen</button>`).join('')}</div></div>`;
}

const seriesMeta = (r) => (r.series_id ? `<span class="badge">${icon('repeat')}regelmäßig</span>` : '');

function seriesCard(x) {
  const until = x.ends_on ? ` · bis ${new Date(x.ends_on).toLocaleDateString('de-DE')}` : '';
  const dates = x.upcoming.map((r) => {
    const label = shortDay(r.depart_at);
    const info = r.status === 'cancelled' ? 'fällt aus' : r.booked ? `${r.booked} gebucht` : 'frei';
    return r.status === 'open'
      ? `<button type="button" class="date-chip${r.booked ? ' booked' : ''}" data-skip="${r.id}" data-label="${esc(label)}" title="Diesen Termin absagen">
          <strong>${esc(label)}</strong><small>${esc(info)}</small></button>`
      : `<span class="date-chip off"><strong>${esc(label)}</strong><small>${esc(info)}</small></span>`;
  }).join('');
  return `<article class="card ride">
    ${rideBody({ ...x, depart_at: `2000-01-01T${x.depart_time}`, driver_name: '' },
      `<div class="seats"><strong>${x.seats} Plätze</strong><small>pro Fahrt</small></div>`,
      `<span>${icon('repeat')}${esc(weekdayText(x.weekdays))}${esc(until)}</span>${x.skip_holidays ? `<span>${icon('sun')}nicht in den Ferien</span>` : ''}`)}
    <div class="ride-foot">
      <p class="small muted">Nächste Termine – antippen, um einen Tag abzusagen:</p>
      <div class="date-chips">${dates || '<span class="small muted">In den nächsten 14 Tagen keine Termine (Ferien?).</span>'}</div>
      <div class="form-actions"><button class="btn danger small" data-endseries="${x.id}">${icon('ban')}Regelmäßige Fahrt beenden</button></div>
    </div></article>`;
}

// ---------- Meine Fahrten ----------
async function viewMine() {
  if (state.user.status !== 'active') { $app.innerHTML = `${pageHead('Meine Fahrten')}${pendingNotice()}`; return; }
  const [my, series, reqs] = await Promise.all([api('/my'), state.user.is_driver ? api('/series') : [], api('/requests')]);
  const dayMeta = (iso) => `<span>${icon('calendar')}${esc(shortDay(iso))}</span>`;
  const thankedRides = new Set();
  const today = new Date().toDateString();
  $app.innerHTML = `
    ${pageHead('Meine Fahrten', my.thanks_total ? `<span class="thanks-total">${icon('heart')}${my.thanks_total === 1 ? 'Ein Dankeschön' : `${my.thanks_total} Dankeschöns`} für deine Fahrten – schön, dass du fährst!</span>` : '',
      `<a class="btn secondary" href="#/suchen">${icon('search')}Platz suchen</a>`)}
    ${mineTabs('list')}
    ${[...my.driving, ...my.booked].some((r) => r.status === 'open' && new Date(r.depart_at).toDateString() === today) ? '<div data-weather></div>' : ''}
    ${absentBox(my.booked)}
    ${reqs.mine.length ? `<h2 class="section-label">${icon('search')}Meine Gesuche</h2>${reqs.mine.map(myRequestCard).join('')}` : ''}
    ${series.length ? `<h2 class="section-label">${icon('repeat')}Regelmäßige Fahrten</h2>${series.map(seriesCard).join('')}` : ''}
    <h2 class="section-label">${icon('steering')}Ich fahre</h2>
    ${my.driving.some((r) => r.status === 'open' && r.passengers.length) ? vehicleHint() : ''}
    ${my.driving.length ? my.driving.map((r) => `<article class="card ride">
      ${rideBody({ ...r, driver_name: '' }, `<div class="seats">${seatDots(r.seats - r.booked, r.seats)}<strong>${r.seats - r.booked} frei</strong><small>${r.booked} von ${r.seats} belegt</small></div>`,
        dayMeta(r.depart_at) + arrivalMeta(r) + seriesMeta(r) + delayMeta(r) + (r.return_of ? `<span class="badge">${icon('back')}Rückfahrt</span>` : '') + (r.status === 'cancelled' ? badge('cancelled') : ''))}
      <div class="ride-foot">
        ${r.thanks.length ? `<ul class="thanks">${r.thanks.map((t) => `<li>${icon('heart')}<span><strong>${esc(t.name)}</strong> sagt Danke${t.message ? `: „${esc(t.message)}“` : '!'}</span></li>`).join('')}</ul>` : ''}
        ${liveControls(r)}
        ${r.passengers.length ? `<ul class="people pax">${r.passengers.map((p) => `<li>${avatar(p.child_name || p.parent_name)}
          <div class="who"><strong>${esc(p.child_name || p.parent_name)}</strong><span>${p.child_name ? `Elternteil: ${esc(p.parent_name)}` : 'fährt selbst mit'} · <span class="nowrap">${esc(p.parent_phone)}</span></span>${p.child_id ? childInfo(p) + codewordTag(p) : ''}
            ${checkinState(p)}</div>
          <div class="acts"><a class="icon-btn" href="${telHref(p.parent_phone)}" aria-label="${esc(p.parent_name)} anrufen">${icon('phone')}</a>
          ${r.status === 'open' ? `<button class="icon-btn danger" data-unbook="${p.id}" aria-label="${esc(p.child_name || p.parent_name)} entfernen" title="Entfernen">${icon('x')}</button>` : ''}</div>
          ${r.status === 'open' ? seatQuestion(p) : ''}${r.checkin_open ? checkinButtons(p) : ''}</li>`).join('')}</ul>`
          : '<p class="small muted">Noch niemand eingebucht.</p>'}
        ${r.status === 'open' ? returnRideBox(r) : ''}
        ${r.status === 'open' ? `<div class="form-actions"><button class="btn danger small" data-cancel="${r.id}" data-booked="${r.booked}">${icon('ban')}Fahrt absagen</button></div>` : ''}
      </div></article>`).join('')
      : emptyState('steering', 'Keine anstehenden Fahrten', '', state.user.is_driver ? `<a class="btn secondary" href="#/anbieten">${icon('plus')}Fahrt anbieten</a>` : '')}
    <h2 class="section-label">${icon('calendar')}Ich bin eingebucht</h2>
    ${my.booked.length ? my.booked.map((b) => `<article class="card ride">
      ${rideBody(b, '', dayMeta(b.depart_at) + arrivalMeta(b) + seriesMeta(b) + (b.status === 'cancelled' ? badge('cancelled') : ''))}
      ${b.status === 'cancelled' ? `<div class="notice cancel-note">${icon('ban')}<div><strong>Diese Fahrt wurde abgesagt.</strong>
        <p>${b.cancel_reason ? `Grund: „${esc(b.cancel_reason)}“` : 'Bitte kläre mit dem Fahrer, wie dein Kind jetzt hinkommt.'}</p></div></div>` : ''}
      ${liveNotice(b)}
      <div class="ride-foot"><ul class="people"><li>${avatar(b.child_name || state.user.name)}
        <div class="who"><strong>${esc(b.child_name || 'ich selbst')}</strong><span>Fahrer/in: ${esc(b.driver_name)} · <span class="nowrap">${esc(b.driver_phone)}</span></span>
          ${b.booked_by_name ? `<span>Gebucht von ${esc(b.booked_by_name)}</span>` : ''}${checkinState(b)}</div>
        <div class="acts"><a class="icon-btn" href="${telHref(b.driver_phone)}" aria-label="${esc(b.driver_name)} anrufen">${icon('phone')}</a>
        ${b.status === 'open' && !b.picked_up_at && expectedAt(b) > new Date() ? `<button class="icon-btn danger" data-unbook="${b.booking_id}" aria-label="Buchung stornieren" title="Buchung stornieren">${icon('x')}</button>` : ''}</div></li></ul>
        ${pickupInfo(b)}
        ${bookedExtras(b, thankedRides, my.booked)}</div>
    </article>`).join('') : emptyState('calendar', 'Keine Buchungen', 'Freie Plätze findest du unter „Fahrten“.', `<a class="btn secondary" href="#/">${icon('car')}Fahrten ansehen</a>`)}`;
  $app.querySelectorAll('[data-unbook]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Buchung wirklich stornieren?')) return;
    try { await api(`/bookings/${b.dataset.unbook}`, { method: 'DELETE' }); toast('Buchung storniert.'); viewMine(); } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-withdraw]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Gesuch zurückziehen?')) return;
    try { await api(`/requests/${b.dataset.withdraw}/withdraw`, { method: 'POST' }); toast('Gesuch zurückgezogen.'); viewMine(); } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-skip]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`Fahrt am ${b.dataset.label} absagen?`)) return;
    try { await api(`/rides/${b.dataset.skip}/cancel`, { method: 'POST', body: {} }); toast('Termin abgesagt.'); viewMine(); } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-endseries]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Regelmäßige Fahrt beenden? Alle kommenden Termine werden abgesagt.')) return;
    try { await api(`/series/${b.dataset.endseries}/end`, { method: 'POST' }); toast('Regelmäßige Fahrt beendet.'); viewMine(); } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', async () => {
    const n = Number(b.dataset.booked);
    const reason = prompt(n
      ? `Fahrt absagen? ${n === 1 ? 'Die eingebuchte Familie wird' : `Die ${n} eingebuchten Familien werden`} informiert.\n\nGrund (optional):`
      : 'Fahrt absagen?\n\nGrund (optional):', '');
    if (reason === null) return;
    try { await api(`/rides/${b.dataset.cancel}/cancel`, { method: 'POST', body: { reason } }); toast('Fahrt abgesagt.'); viewMine(); } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-live]').forEach((b) => b.addEventListener('click', async () => {
    const { live: step, id, min } = b.dataset;
    b.disabled = true;
    try {
      const res = await api(`/rides/${id}/live`, { method: 'POST', body: step === 'delay' ? { step, delay: min } : { step } });
      toast(res.informed ? `${plural(res.informed, 'Familie bekommt', 'Familien bekommen')} eine Nachricht.` : 'Gespeichert.');
      viewMine();
    } catch (e) { toast(e.message); b.disabled = false; }
  }));
  $app.querySelectorAll('[data-absent]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`${b.dataset.name} aus allen heutigen Fahrten austragen? Der Platz wird frei.`)) return;
    b.disabled = true;
    try {
      const res = await api(`/children/${b.dataset.absent}/absent`, { method: 'POST' });
      toast(`${b.dataset.name} ist für heute ausgetragen.${res.drivers.length ? ` ${res.drivers.join(' und ')} ${res.drivers.length === 1 ? 'bekommt' : 'bekommen'} Bescheid.` : ''}`);
      viewMine();
    } catch (e) { toast(e.message); b.disabled = false; }
  }));
  $app.querySelectorAll('[data-seat]').forEach((b) => b.addEventListener('click', async () => {
    const ok = b.dataset.seat === '1';
    b.disabled = true;
    try {
      await api(`/bookings/${b.dataset.id}/seat`, { method: 'POST', body: { ok } });
      toast(ok ? 'Danke, die Eltern sehen das bei ihrer Buchung.' : 'Die Eltern bekommen Bescheid.');
      viewMine();
    } catch (e) { toast(e.message); b.disabled = false; }
  }));
  $app.querySelectorAll('[data-checkin]').forEach((b) => b.addEventListener('click', async () => {
    try { await api(`/bookings/${b.dataset.id}/checkin`, { method: 'POST', body: { step: b.dataset.checkin } }); viewMine(); } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('form.return-form').forEach((f) => bindForm(f, async (d) => {
    await api(`/rides/${f.dataset.id}/return`, { method: 'POST', body: { depart_at: new Date(d.depart_at).toISOString(), seats: Number(d.seats) } });
    toast(f.dataset.booked > 0 ? 'Rückfahrt eingestellt. Die Eltern der Hinfahrt bekommen Bescheid.' : 'Rückfahrt eingestellt.');
    viewMine();
  }));
  $app.querySelectorAll('[data-bookreturn]').forEach((b) => b.addEventListener('click', async () => {
    const child = b.dataset.child;
    try {
      await api(`/rides/${b.dataset.bookreturn}/book`, { method: 'POST', body: child ? { child_ids: [Number(child)] } : { self: true } });
      toast('Für die Rückfahrt eingebucht.'); viewMine();
    } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-thank]').forEach((b) => b.addEventListener('click', async () => {
    const message = prompt(`Danke an ${b.dataset.driver} sagen.\n\nMagst du noch ein paar Worte dazuschreiben? (optional)`, '');
    if (message === null) return;
    try { await api(`/rides/${b.dataset.thank}/thanks`, { method: 'POST', body: { message } }); toast('Danke ist angekommen!'); viewMine(); } catch (e) { toast(e.message); }
  }));
  showWeather();
}

// Rückfahrt: Strecke andersrum, gleiche Plätze. Vorschlag: vormittags hin -> 13 Uhr zurück, sonst 3 Stunden später.
function suggestReturn(iso) {
  const d = new Date(iso);
  const t = new Date(d);
  if (d.getHours() < 10) t.setHours(13, 0, 0, 0); else t.setTime(d.getTime() + 3 * 3600e3);
  t.setMinutes(Math.ceil(t.getMinutes() / 5) * 5, 0, 0);
  const min = Date.now() + 15 * 60e3;
  return t.getTime() < min ? new Date(Math.ceil(min / 300e3) * 300e3) : t;
}

function returnRideBox(r) {
  if (r.return_ride) {
    return `<p class="small return-info">${icon('back')}Rückfahrt ist eingestellt: ${esc(shortDay(r.return_ride.depart_at))}, ${esc(fmtClock(r.return_ride.depart_at))} Uhr</p>`;
  }
  if (r.return_of) return '';
  return `<details class="offer return"><summary>${icon('back')}Rückfahrt anbieten</summary>
    <form class="return-form" data-id="${r.id}" data-booked="${r.booked}">
      <p class="small muted">${esc(stopName(r.to_stop))} → ${esc(stopName(r.from_stop))}${r.booked ? ' · Die Eltern der Hinfahrt bekommen Bescheid und können ihre Kinder mit einem Tipp einbuchen.' : ''}</p>
      <div class="grid two">
        <label>Abfahrt<input type="datetime-local" name="depart_at" value="${localInputValue(suggestReturn(r.depart_at))}" required></label>
        <label>Freie Plätze<input type="number" name="seats" min="1" max="8" value="${r.seats}" inputmode="numeric" required></label>
      </div>
      <p class="error" role="alert"></p>
      <div class="actions"><button class="btn small" type="submit">${icon('back')}Rückfahrt einstellen</button></div>
    </form></details>`;
}

// Ist dasselbe Kind am selben Tag schon für die Gegenrichtung eingebucht?
const hasWayBack = (b, all) => all.some((x) => x.child_id === b.child_id && x.from_stop === b.to_stop && x.to_stop === b.from_stop
  && new Date(x.depart_at).toDateString() === new Date(b.depart_at).toDateString() && x.depart_at > b.depart_at);

// Unter einer Buchung: Rückfahrt mitbuchen, Rückfahrt suchen, Danke sagen
function bookedExtras(b, thankedRides, all) {
  if (b.status !== 'open') return '';
  const parts = [];
  const rr = b.return_ride;
  const who = b.child_name || 'dich';
  if (rr && !rr.booked && rr.free > 0) {
    parts.push(`<button type="button" class="btn small" data-bookreturn="${rr.id}" data-child="${b.child_id || ''}">
      ${icon('back')}${esc(b.child_name || 'Mich')} auch zurück: ${esc(fmtClock(rr.depart_at))} Uhr</button>`);
  } else if (rr && rr.booked) {
    parts.push(`<span class="badge active">${icon('check')}Rückfahrt um ${esc(fmtClock(rr.depart_at))} gebucht</span>`);
  } else if (!rr && !b.can_thank && !b.return_of && !hasWayBack(b, all)) {
    parts.push(`<a class="btn ghost small" href="#/suchen?from=${encodeURIComponent(b.to_stop)}&to=${encodeURIComponent(b.from_stop)}&child=${b.child_id || ''}&at=${encodeURIComponent(suggestReturn(b.depart_at).toISOString())}">
      ${icon('search')}Rückfahrt für ${esc(who)} suchen</a>`);
  }
  if (b.can_thank && !thankedRides.has(b.ride_id)) {
    thankedRides.add(b.ride_id);
    parts.push(b.thanked
      ? `<span class="badge active">${icon('heart')}Danke gesagt</span>`
      : `<button type="button" class="btn secondary small" data-thank="${b.ride_id}" data-driver="${esc(b.driver_name.split(' ')[0])}">${icon('heart')}Danke sagen</button>`);
  }
  return parts.length ? `<div class="actions booked-extras">${parts.join('')}</div>` : '';
}

// ---------- Wetter & Glätte (Open-Meteo, ohne Anmeldung, nur die Koordinaten der Jachenau werden gesendet) ----------
const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=47.606&longitude=11.434'
  + '&current=temperature_2m,weather_code,is_day&hourly=temperature_2m,precipitation,snowfall,weather_code&past_days=1&forecast_days=2&timezone=Europe%2FBerlin';

let weatherLoading = null; // Wetterbild und Glättehinweis teilen sich eine Abfrage
function loadWeather() {
  try {
    const c = JSON.parse(sessionStorage.getItem('weather') || 'null');
    if (c && c.data.current && Date.now() - c.at < 30 * 60e3) return Promise.resolve(c.data);
  } catch (e) { /* kein Zwischenspeicher */ }
  weatherLoading = weatherLoading || fetchWeather().finally(() => { weatherLoading = null; });
  return weatherLoading;
}

async function fetchWeather() {
  const res = await fetch(WEATHER_URL);
  if (!res.ok) throw new Error('Wetter nicht erreichbar');
  const data = await res.json();
  try { sessionStorage.setItem('weather', JSON.stringify({ at: Date.now(), data })); } catch (e) { /* voll */ }
  return data;
}

// Bewertet den Morgen (6–9 Uhr): vor 10 Uhr heute, danach den nächsten Morgen
function morningCheck(data, now = new Date()) {
  const h = data.hourly;
  const day = new Date(now);
  if (now.getHours() >= 10) day.setDate(day.getDate() + 1);
  const p = (n) => String(n).padStart(2, '0');
  const ymd = `${day.getFullYear()}-${p(day.getMonth() + 1)}-${p(day.getDate())}`;
  const idx = (hour) => h.time.indexOf(`${ymd}T${p(hour)}:00`);
  const from = idx(6); const to = idx(9);
  if (from < 0 || to < 0) return null;
  const win = []; for (let i = from; i <= to; i++) win.push(i);
  const before = []; for (let i = Math.max(0, from - 12); i < from; i++) before.push(i);
  const sum = (arr, key) => arr.reduce((a, i) => a + (h[key][i] || 0), 0);
  const tMin = Math.min(...win.map((i) => h.temperature_2m[i]));
  const tMax = Math.max(...win.map((i) => h.temperature_2m[i]));
  const codes = win.map((i) => h.weather_code[i]);
  const wetBefore = sum(before, 'precipitation');
  const wetNow = sum(win, 'precipitation');
  const snow = sum(win, 'snowfall');
  const label = now.getHours() >= 10 ? 'Morgen früh' : 'Heute früh';
  const temp = tMin === tMax ? `${Math.round(tMin)} °C` : `${Math.round(tMin)} bis ${Math.round(tMax)} °C`;
  const r = { label, temp, level: 'ok', icon: 'sun', title: '', text: '' };
  if (codes.some((c) => [56, 57, 66, 67].includes(c))) {
    Object.assign(r, { level: 'danger', icon: 'alert', title: 'Achtung, Glatteis durch gefrierenden Regen',
      text: 'Die Straßen können spiegelglatt sein. Bitte deutlich mehr Zeit einplanen oder die Fahrt absagen.' });
  } else if (snow >= 0.2 || codes.some((c) => (c >= 71 && c <= 77) || c === 85 || c === 86)) {
    Object.assign(r, { level: 'danger', icon: 'snow', title: `Schneefall (etwa ${Math.max(1, Math.round(snow))} cm)`,
      text: 'Winterreifen, Scheiben frei, 10–15 Minuten mehr einplanen.' });
  } else if (tMin <= 1 && (wetBefore + wetNow) >= 0.2) {
    Object.assign(r, { level: 'danger', icon: 'alert', title: 'Glättegefahr',
      text: 'Nasse Straßen und Frost: Vor allem im Wald, auf Brücken und in schattigen Kurven kann es glatt sein.' });
  } else if (tMin <= 3) {
    Object.assign(r, { level: 'caution', icon: 'alert', title: 'Mögliche Glätte',
      text: 'Um den Gefrierpunkt: Reif oder überfrorene Stellen sind möglich. Etwas mehr Zeit einplanen.' });
  } else if (codes.some((c) => c === 45 || c === 48)) {
    Object.assign(r, { level: 'caution', icon: 'cloud', title: 'Nebel', text: 'Mit Licht fahren und Abstand halten.' });
  } else {
    Object.assign(r, { title: wetNow >= 0.5 ? 'Regen, aber keine Glätte' : 'Keine Glätte erwartet',
      icon: wetNow >= 0.5 ? 'cloud' : 'sun', text: 'Gute Fahrt!' });
  }
  return r;
}

// Wetterbild oben auf „Fahrten“ (gezeichnet in wetterbild.js); ohne Wetterdaten verschwindet der Platzhalter
async function showScene() {
  const box = $app.querySelector('[data-scene]');
  if (!box) return;
  try {
    const html = weatherScene((await loadWeather()).current);
    if (box.sceneHtml !== html) { box.innerHTML = html; box.sceneHtml = html; } // unverändert: nicht neu anfahren
  } catch (e) { if (!box.innerHTML) box.remove(); }
}
// App nach längerer Pause wieder geöffnet: Das Bild soll zum Wetter von jetzt passen
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') showScene(); });

async function showWeather() {
  const box = $app.querySelector('[data-weather]');
  if (!box) return;
  let w;
  try { w = morningCheck(await loadWeather()); } catch (e) { return; }
  if (!w || !box.isConnected) return;
  box.innerHTML = `<div class="weather ${w.level}" role="${w.level === 'danger' ? 'alert' : 'status'}">${icon(w.icon)}
    <div><strong>${esc(w.label)}: ${esc(w.title)}</strong>
      ${w.level === 'ok' ? '' : `<p>${esc(w.text)}</p>`}
      <small>Jachenau, 6–9 Uhr: ${esc(w.temp)} · Wetterdaten: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a></small></div></div>`;
}

// ---------- Route & Karte ----------
let map;
function viewRoute() {
  if (!state.stops.length) {
    $app.innerHTML = `${pageHead('Route & Haltestellen', '')}${emptyState('map', 'Haltestellen konnten nicht geladen werden.',
      esc(state.loadError || 'Bitte Internetverbindung prüfen und die Seite neu laden.'))}`;
    return;
  }
  $app.innerHTML = `
    ${pageHead('Route & Haltestellen', 'Buslinie 395 Lenggries – Jachenau – Niedernach/Einsiedl')}
    <div id="map" role="region" aria-label="Karte der Haltestellen"></div>
    <div class="legend"><span><i style="background:#1b5a40"></i>Gemeinde Jachenau</span><span><i style="background:#8a968f"></i>übrige Haltestellen</span></div>
    <h2>Alle Haltestellen <span class="muted">(${state.stops.length})</span></h2>
    <div class="card"><ol class="line-list">${state.stops.map((s, i) => `<li class="${s.jachenau ? 'j' : ''}"><a href="#" data-stop="${esc(s.id)}">
      <span><span class="num">${i + 1}</span>${esc(s.name)}</span>${s.jachenau ? '<span class="badge active">Jachenau</span>' : ''}</a></li>`).join('')}</ol></div>
    <p class="muted small">Kartendaten © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>-Mitwirkende.
      Haltestellenreihenfolge nach MVV-Fahrplan Linie 395.</p>`;
  if (map) { map.remove(); map = null; }
  map = L.map('map', { scrollWheelZoom: false });
  // OpenStreetMap-Kacheln: Der Server verlangt einen Referer, sonst kommt "Access blocked".
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap-Mitwirkende', referrerPolicy: 'strict-origin-when-cross-origin',
  }).addTo(map);
  const pts = state.stops.map((s) => [s.lat, s.lon]);
  L.polyline(pts, { color: '#ffffff', weight: 9, opacity: .9 }).addTo(map);
  L.polyline(pts, { color: '#1b5a40', weight: 5, opacity: .9 }).addTo(map);
  const markers = {};
  state.stops.forEach((s) => {
    markers[s.id] = L.circleMarker([s.lat, s.lon], { radius: s.jachenau ? 7 : 6, color: '#fff', weight: 2.5, fillOpacity: 1,
      fillColor: s.jachenau ? '#1b5a40' : '#8a968f' }).addTo(map).bindPopup(`<strong>${esc(s.name)}</strong>${s.jachenau ? '<br>Gemeinde Jachenau' : ''}`);
  });
  map.fitBounds(L.latLngBounds(pts), { padding: [24, 24] });
  $app.querySelectorAll('[data-stop]').forEach((a) => a.addEventListener('click', (e) => {
    e.preventDefault();
    const s = state.stopById[a.dataset.stop];
    map.setView([s.lat, s.lon], 15);
    markers[s.id].openPopup();
    document.getElementById('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }));
}

// ---------- Profil & Kinder ----------
function viewProfile() {
  const u = state.user;
  $app.innerHTML = `
    ${pageHead('Profil & Kinder')}${pendingNotice()}
    <div class="card profile-head">${avatar(u.name)}
      <div><div class="entity-head"><strong>${esc(u.name)}</strong>${badge(u.status)}${u.role === 'admin' ? '<span class="badge">Admin</span>' : ''}
        ${u.is_driver ? '<span class="badge">Elterntaxi</span>' : ''}</div>
      <div class="contact">${esc(u.email)} · ${esc(u.phone)}</div></div>
    </div>
    ${u.status === 'active' ? inviteTeaser() : ''}
    ${u.is_driver ? vehicleCard() : ''}
    <h2 class="section-label">${icon('baby')}Meine Kinder</h2>
    ${state.children.length ? `<div class="card"><ul class="people">
      ${state.children.map((c) => `<li class="kid">${avatar(c.name)}<div class="who"><strong>${esc(c.name)}</strong>
        <span>${[c.school_class, c.home_stop ? `Einstieg: ${stopName(c.home_stop)}` : ''].filter(Boolean).map(esc).join(' · ') || 'keine weiteren Angaben'}</span>
        ${childInfo(c)}${pickupSummary(c)}${otherParents(c)}</div>${badge(c.status)}
        ${c.own && c.status !== 'rejected' && c.status !== 'disabled' && state.user.status === 'active' ? `<details class="kid-edit"><summary>${icon('userPlus')}Zweites Elternteil einladen</summary>
          <p class="muted small">Schick den Link dem anderen Elternteil. Nach dem Annehmen prüfen zwei Admins die Verknüpfung. Danach könnt ihr
            ${esc(c.name.split(' ')[0])} beide buchen und austragen, bekommt beide die Nachrichten und seht beide Hinweise und Notfallkontakt.</p>
          <div class="form-actions"><button class="btn small" type="button" data-invitechild="${c.id}" data-name="${esc(c.name.split(' ')[0])}">Link erstellen</button></div>
          <div data-invitebox></div></details>` : ''}
        ${['pending', 'active'].includes(c.status) && u.status === 'active' ? pickupForm(c) : ''}
        ${['pending', 'active'].includes(c.status) ? `<details class="kid-edit"><summary>${icon('edit')}Hinweise & Notfallkontakt</summary>
          <form data-kid="${c.id}">
            <p class="muted small">Sieht nur der Fahrer, bei dem ${esc(c.name.split(' ')[0])} eingebucht ist.</p>
            <label class="check"><input type="checkbox" name="needs_seat"${c.needs_seat ? ' checked' : ''}> <span>Braucht einen Kindersitz / eine Sitzerhöhung</span></label>
            <label>Hinweise für den Fahrer <span class="hint">optional</span><input name="notes" maxlength="300" value="${esc(c.notes || '')}" placeholder="z. B. Allergie, wird an der Haltestelle abgeholt"></label>
            <div class="grid two">
              <label>Notfallkontakt <span class="hint">Name</span><input name="emergency_name" maxlength="100" value="${esc(c.emergency_name || '')}" placeholder="z. B. Oma Maria"></label>
              <label>Telefon Notfallkontakt<input name="emergency_phone" type="tel" value="${esc(c.emergency_phone || '')}" placeholder="+49 …"></label>
            </div>
            <p class="error" role="alert"></p>
            <div class="form-actions"><button class="btn small" type="submit">Speichern</button></div>
          </form></details>` : ''}</li>`).join('')}
      </ul></div>` : emptyState('baby', 'Noch keine Kinder hinterlegt', 'Füge unten dein erstes Kind hinzu.')}
    ${state.waitingChildren.length ? `<div class="notice">${icon('info')}<div><strong>Verknüpfung mit ${esc(state.waitingChildren.join(' und '))} wartet auf Freigabe.</strong>
      <p>Zwei Admins prüfen sie noch.</p></div></div>` : ''}
    ${notifyCard()}
    ${twoFactorCard()}
    ${installCard()}
    <div class="grid two" style="margin-top:1.5rem">
      <form class="card" id="kid">
        <h2>Kind hinzufügen</h2>
        <p class="muted small">Neue Kinder werden von zwei Admins geprüft, bevor sie eingebucht werden können.</p>
        <label>Name<input name="name" required></label>
        <label>Klasse / Schule <span class="hint">optional</span><input name="school_class"></label>
        <label>Einstiegshaltestelle <span class="hint">optional</span><select name="home_stop">${stopOptions('')}</select></label>
        <p class="error" role="alert"></p>
        <div class="form-actions"><button class="btn" type="submit">${icon('plus')}Kind hinzufügen</button></div>
      </form>
      <form class="card" id="pw">
        <h2>Passwort ändern</h2>
        <label>Bisheriges Passwort<input type="password" name="old_password" autocomplete="current-password" required></label>
        <label>Neues Passwort <span class="hint">mindestens 8 Zeichen</span><input type="password" name="new_password" minlength="8" autocomplete="new-password" required></label>
        <p class="error" role="alert"></p>
        <div class="form-actions"><button class="btn secondary" type="submit">${icon('key')}Passwort ändern</button></div>
      </form>
    </div>
    <div class="form-actions" style="margin-top:1rem"><button class="btn ghost" type="button" id="logout2">${icon('logout')}Abmelden</button></div>
    ${deleteAccountCard()}
    <p class="small muted"><a href="#/datenschutz">Datenschutzerklärung</a> · <a href="#/impressum">Impressum</a></p>`;
  bindInstall();
  bindDeleteAccount();
  bindNotifyCard();
  bindTwoFactorCard(viewProfile);
  bindChildParents();
  bindPickup();
  document.getElementById('logout2').addEventListener('click', () => document.getElementById('logout').click());
  $app.querySelectorAll('form[data-kid]').forEach((f) => bindForm(f, async (d) => {
    await api(`/children/${f.dataset.kid}/info`, { method: 'POST', body: { ...d, needs_seat: !!d.needs_seat } });
    await refreshMe();
    toast('Gespeichert.');
    viewProfile();
  }));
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

// Fahrzeug des Elterntaxis (sehen nur Eltern mit einer Buchung)
function vehicleCard() {
  const v = state.vehicle;
  return `<h2 class="section-label">${icon('car')}Mein Auto</h2>
    <form class="card" id="vehicle">
      <p class="muted small">Damit die Kinder ins richtige Auto steigen. Das sehen nur Eltern, die bei dir gebucht haben.</p>
      <div class="grid three">
        <label>Automarke und Modell<input name="model" maxlength="60" value="${esc(v.model || '')}" placeholder="z. B. VW Touran"></label>
        <label>Farbe<input name="color" maxlength="30" value="${esc(v.color || '')}" placeholder="z. B. blau"></label>
        <label>Kennzeichen<input name="plate" maxlength="14" autocapitalize="characters" value="${esc(v.plate || '')}" placeholder="z. B. TÖL-AB 123"></label>
      </div>
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn small" type="submit">Speichern</button></div>
    </form>`;
}

// Abholung: erlaubte Fahrer und Codewort eines Kindes
function pickupSummary(c) {
  const parts = [];
  if (c.driver_rule === 'list') parts.push(`<span class="child-note">${icon('shield')}Nur ausgewählte Fahrer (${c.driver_ids.length})</span>`);
  if (c.codeword) parts.push(`<span class="child-note">${icon('key')}Codewort: ${esc(c.codeword)}</span>`);
  return parts.length ? `<div class="child-info">${parts.join('')}</div>` : '';
}
function pickupForm(c) {
  const name = esc(c.name.split(' ')[0]);
  const list = c.driver_rule === 'list';
  return `<details class="kid-edit" data-pickup><summary>${icon('shield')}Erlaubte Fahrer & Codewort</summary>
    <form data-pickupkid="${c.id}">
      <fieldset><legend>Bei wem darf ${name} mitfahren?</legend>
        <label class="check"><input type="radio" name="driver_rule" value="all"${list ? '' : ' checked'}> <span>Bei allen freigegebenen Elterntaxis</span></label>
        <label class="check"><input type="radio" name="driver_rule" value="list"${list ? ' checked' : ''}> <span>Nur bei Fahrern, die ich auswähle</span></label>
        <div class="driver-pick" data-drivers${list ? '' : ' hidden'}><p class="small muted">Lädt …</p></div></fieldset>
      <label>Codewort <span class="hint">optional</span><input name="codeword" maxlength="40" autocomplete="off" value="${esc(c.codeword || '')}" placeholder="z. B. Murmeltier">
        <span class="hint">Sehen nur die Eltern und der Fahrer, bei dem ${name} eingebucht ist. Mach mit ${name} aus: Nur einsteigen, wenn der Fahrer das Wort kennt.</span></label>
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn small" type="submit">Speichern</button></div>
    </form></details>`;
}
function bindPickup() {
  const car = document.getElementById('vehicle');
  if (car) bindForm(car, async (d) => { await api('/vehicle', { method: 'POST', body: d }); await refreshMe(); toast('Gespeichert.'); viewProfile(); });
  let drivers; // erst beim Öffnen laden, für alle Kinder nur einmal
  $app.querySelectorAll('[data-pickup]').forEach((box) => {
    const f = box.querySelector('form');
    const kid = state.children.find((c) => String(c.id) === f.dataset.pickupkid);
    const pick = box.querySelector('[data-drivers]');
    let loaded = false;
    box.addEventListener('toggle', async () => {
      if (!box.open || loaded) return;
      try {
        drivers = drivers || api('/drivers');
        const all = await drivers;
        pick.innerHTML = all.length ? all.map((x) => `<label class="check"><input type="checkbox" name="d_${esc(x.id)}"${kid.driver_ids.includes(x.id) ? ' checked' : ''}> <span>${esc(x.name)}</span></label>`).join('')
          : '<p class="small muted">Es gibt noch keine anderen freigegebenen Elterntaxis.</p>';
        loaded = true;
      } catch (e) { drivers = null; pick.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
    });
    f.addEventListener('change', () => { pick.hidden = f.elements.driver_rule.value !== 'list'; });
    bindForm(f, async (d) => {
      // Ohne geladene Liste würde das Speichern die bisherige Auswahl löschen
      if (d.driver_rule === 'list' && !loaded) throw new Error('Die Fahrerliste ist noch nicht geladen. Bitte kurz warten.');
      const driver_ids = Object.keys(d).filter((k) => k.startsWith('d_')).map((k) => k.slice(2));
      const res = await api(`/children/${kid.id}/pickup`, { method: 'POST', body: { codeword: d.codeword, driver_rule: d.driver_rule, driver_ids } });
      await refreshMe();
      viewProfile();
      toast('Gespeichert.');
      if (res.conflicts.length) {
        const first = kid.name.split(' ')[0];
        const li = $app.querySelector(`[data-pickupkid="${kid.id}"]`).closest('li');
        li.insertAdjacentHTML('beforeend', `<div class="notice pickup-conflict" role="alert">${icon('alert')}<div><strong>${esc(first)} ist noch bei nicht mehr erlaubten Fahrern eingebucht:</strong>
          <p>${res.conflicts.map((x) => `${esc(shortDay(x.depart_at))}, ${esc(fmtClock(x.depart_at))} bei ${esc(x.driver_name)}`).join('<br>')}</p>
          <p>Die Buchungen bleiben bestehen. Stornieren kannst du sie unter <a href="#/meine">Meine Fahrten</a>.</p></div></div>`);
      }
    });
  });
}

// ---------- Admin: Übersicht und Export ----------
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shortDate = (d) => d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
// 'YYYY-MM-DD' als lokales Datum (new Date('…') wäre Mitternacht UTC)
const localDay = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };

// Obergrenze der Achse: gerade Zahl, damit auch die halbe Höhe eine ganze Zahl ist
function axisMax(n) {
  const step = [2, 4, 6, 8, 10, 12, 16, 20, 30, 40, 60, 80, 100].find((s) => s >= n);
  return step || Math.ceil(n / 50) * 50;
}

function weekChart(weeks) {
  const max = axisMax(Math.max(...weeks.map((w) => w.rides)));
  const rows = weeks.map((w, i) => {
    const start = localDay(w.week);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    return { ...w, start, label: `${shortDate(start)} – ${shortDate(end)}`, now: i === weeks.length - 1 };
  });
  const seats = (w) => plural(w.seats, 'Platz', 'Plätze');
  return `<div class="weeks" role="group" aria-label="Fahrten pro Woche">
      <div class="weeks-axis" aria-hidden="true"><span>${max}</span><span>${max / 2}</span><span>0</span></div>
      <div class="weeks-plot">${rows.map((w) => `<div class="week${w.now ? ' now' : ''}" tabindex="0" role="img"
          aria-label="${w.label}: ${plural(w.rides, 'Fahrt', 'Fahrten')}, ${seats(w)} belegt">
          <div class="week-col"><i style="height:${(w.rides / max) * 100}%">${w.now ? `<b>${w.rides}</b>` : ''}</i></div>
          <span class="week-label">${w.now ? 'jetzt' : shortDate(w.start)}</span>
          <div class="week-tip"><strong>${plural(w.rides, 'Fahrt', 'Fahrten')}</strong>${seats(w)} belegt<br>${w.label}</div></div>`).join('')}</div>
    </div>
    <details class="weeks-table"><summary>Als Tabelle zeigen</summary><div class="table-scroll"><table>
      <thead><tr><th>Woche</th><th>Fahrten</th><th>Mitfahrer</th><th>Leer</th><th>Abgesagt</th></tr></thead>
      <tbody>${rows.slice().reverse().map((w) => `<tr><td>${w.label}</td><td>${w.rides}</td><td>${w.seats}</td><td>${w.empty}</td><td>${w.cancelled}</td></tr>`).join('')}</tbody>
    </table></div></details>`;
}

function adminDashboard(o, s, pendU, pendC, pendL) {
  const open = [...pendU, ...pendC, ...pendL];
  const mine = open.filter((e) => e.can_decide).length;
  const tile = (label, value, sub, extra = '') => `<div class="card tile"><span class="tile-label">${label}</span><strong>${value}</strong><span class="muted small">${sub}</span>${extra}</div>`;
  const now = new Date();
  // Voreinstellung: laufendes Schuljahr (ab 1. September) bis heute
  const from = new Date(now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1, 8, 1);
  return `<div class="tiles">
      ${tile('Offene Freigaben', open.length, open.length ? `${plural(pendU.length, 'Elternteil', 'Eltern')}, ${plural(pendC.length, 'Kind', 'Kinder')}${pendL.length ? `, ${plural(pendL.length, 'Verknüpfung', 'Verknüpfungen')}` : ''}` : 'Alles erledigt',
    open.length ? `<button class="btn small${mine ? '' : ' secondary'}" data-tab="offen">${mine ? `${mine} für dich` : 'Ansehen'}</button>` : '')}
      ${tile('Aktive Nutzer', s.users_recent, `von ${s.users_active} Freigegebenen, letzte 30 Tage und geplant`)}
      ${tile('Elterntaxis', s.drivers_active, 'dürfen Fahrten anbieten')}
      ${tile('Kinder', s.children_active, 'freigegeben')}
    </div>
    <div class="card"><h2>Fahrten pro Woche</h2>
      <p class="muted small">Fahrten mit mindestens einem Mitfahrer, letzte 12 Wochen. In der laufenden Woche zählen geplante Fahrten mit.</p>
      ${weekChart(s.weeks)}</div>
    <form class="card" id="export"><h2>Fahrten als Tabelle herunterladen</h2>
      <p class="muted small">CSV-Datei für Excel, z. B. für Elternbeirat oder Gemeinde. Enthält Datum, Uhrzeit, Strecke, Plätze und Anzahl der Mitfahrer,
        aber keine Namen, Telefonnummern oder Hinweise. Weil sich im Dorf viele kennen, gib die Datei trotzdem nur gezielt weiter.</p>
      <div class="grid two">
        <label>Von<input type="date" name="from" required value="${isoDay(from)}"></label>
        <label>Bis<input type="date" name="to" required value="${isoDay(now)}"></label>
      </div>
      <p class="error" role="alert"></p><div class="form-actions"><button class="btn" type="submit">${icon('download')}Herunterladen</button></div></form>`;
}

const WEEKDAY_NAMES = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
// Semikolon, BOM und CRLF: so öffnet das deutsche Excel die Datei ohne Nachfragen richtig
function ridesCsv(rows) {
  const cell = (v) => (/[";\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = [['Datum', 'Wochentag', 'Abfahrt', 'Von', 'Nach', 'Regelmäßig', 'Angebotene Plätze', 'Kinder', 'Erwachsene', 'Status'],
    ...rows.map((r) => [r.date, WEEKDAY_NAMES[r.weekday - 1], r.time, r.from, r.to, r.regular ? 'ja' : 'nein', r.seats, r.children, r.adults, r.status])];
  return `\uFEFF${lines.map((l) => l.map(cell).join(';')).join('\r\n')}\r\n`;
}

async function saveFile(name, text, type) {
  const file = new File([text], name, { type });
  // iPhone: Teilen-Menü („In Dateien sichern“, Mail …), weil Downloads in installierten Web-Apps dort unzuverlässig sind
  if (isIOS() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

// ---------- Admin ----------
let adminTab = 'uebersicht';
const ADMIN_TABS = ['uebersicht', 'offen', 'eltern', 'kinder', 'ferien', 'feedback'];
async function viewAdmin() {
  if (state.user.role !== 'admin') { location.hash = '#/'; return; }
  if (!state.twoFactor) {
    $app.innerHTML = `${pageHead('Admin-Bereich')}
      <div class="notice">${icon('shield')}<div><strong>Bitte zuerst die Zwei-Faktor-Anmeldung einrichten</strong>
        <p>Admins sehen Namen, Telefonnummern und Hinweise zu allen Kindern. Deshalb reicht hier ein Passwort allein nicht aus.</p></div></div>
      ${twoFactorCard()}`;
    bindTwoFactorCard(viewAdmin);
    return;
  }
  const [o, feedback, holidays, stats, secured] = await Promise.all([
    api('/admin/overview'), api('/admin/feedback'), adminTab === 'ferien' ? api('/holidays') : [],
    adminTab === 'uebersicht' ? api('/admin/stats') : null, adminTab === 'eltern' ? api('/admin/2fa') : []]);
  const pendU = o.users.filter((u) => u.status === 'pending');
  const pendC = o.children.filter((c) => c.status === 'pending');
  const pendL = o.links.filter((l) => l.status === 'pending');
  const parents = o.users.filter((u) => u.status !== 'rejected' && u.status !== 'disabled');

  const approvals = (list) => {
    const ok = list.filter((a) => a.decision === 'approve').length;
    const no = list.some((a) => a.decision !== 'approve');
    const pips = Array.from({ length: o.required }, (_, i) => `<i class="${i < ok ? 'ok' : no && i === ok ? 'no' : ''}"></i>`).join('');
    return `<div class="approval"><span class="pips" aria-hidden="true">${pips}</span><span>Freigaben ${ok}/${o.required}${list.length ? ': ' : ''}
      ${list.map((a) => `${a.decision === 'approve' ? '✔' : '✖'} ${esc(a.admin_name)}${a.comment ? ` („${esc(a.comment)}“)` : ''}`).join(', ')}</span></div>`;
  };
  const actions = (type, e) => (e.can_decide
    ? `<div class="row"><button class="btn small" data-act="approve" data-type="${type}" data-id="${e.id}">Freigeben</button>
       <button class="btn danger small" data-act="reject" data-type="${type}" data-id="${e.id}">Ablehnen</button></div>`
    : e.status === 'pending' ? '<p class="muted small" style="margin:0">Wartet auf die Freigabe eines anderen Admins.</p>' : '');
  const disableBtn = (type, id) => `<button class="btn ghost small" style="color:var(--red-600)" data-act="disable" data-type="${type}" data-id="${id}">Deaktivieren</button>`;
  const userCard = (u) => `<div class="card"><div class="row spread"><div class="entity-head"><strong>${esc(u.name)}</strong>${badge(u.status)}
      ${u.role === 'admin' ? '<span class="badge">Admin</span>' : ''}${u.is_driver ? '<span class="badge">Elterntaxi</span>' : ''}
      ${secured.includes(u.id) ? `<span class="badge active">${icon('key')}Zwei-Faktor</span>` : ''}</div>
      ${u.status === 'active' && u.id !== o.me ? disableBtn('user', u.id) : ''}</div>
    <div class="entity-meta">${esc(u.email)} · ${telLink(u.phone)}<br>
      ${u.self_registered ? 'Selbst registriert' : `Angelegt von ${esc(u.created_by_name)}`} am ${esc(new Date(u.created_at).toLocaleDateString('de-DE'))}</div>
    ${secured.includes(u.id) && u.id !== o.me ? `<button class="link-btn small reset-2fa" data-reset2fa="${u.id}" data-name="${esc(u.name)}">Handy verloren? Zwei-Faktor zurücksetzen</button>` : ''}
    ${approvals(u.approvals)}${actions('user', u)}</div>`;
  const childCard = (c) => `<div class="card"><div class="row spread"><div class="entity-head"><strong>${esc(c.name)}</strong>${badge(c.status)}</div>
      ${c.status === 'active' ? disableBtn('child', c.id) : ''}</div>
    <div class="entity-meta">Elternteil: ${esc([c.parent_name, ...o.links.filter((l) => l.child_id === c.id && l.status === 'active').map((l) => l.user_name)].join(' und '))}${c.school_class ? ` · ${esc(c.school_class)}` : ''}${c.home_stop ? ` · ${esc(stopName(c.home_stop))}` : ''}</div>
    ${approvals(c.approvals)}${actions('child', c)}</div>`;

  const linkCard = (l) => `<div class="card"><div class="entity-head"><strong>${esc(l.user_name)}</strong>${badge(l.status)}</div>
    <div class="entity-meta">Möchte als weiteres Elternteil mit <strong>${esc(l.child_name)}</strong> verknüpft werden, eingeladen von ${esc(l.parent_name)}.<br>
      ${esc(l.user_email)} · ${telLink(l.user_phone)}${l.user_status === 'pending' ? '<br>Das Konto selbst wartet auch noch auf Freigabe.' : ''}</div>
    ${approvals(l.approvals)}${actions('link', l)}</div>`;

  const tabs = {
    uebersicht: () => adminDashboard(o, stats, pendU, pendC, pendL),
    offen: () => `<div class="notice">${icon('shield')}<div><strong>Vier-Augen-Prinzip</strong>
        <p>Jeder Eintrag braucht die Freigabe von ${o.required} verschiedenen Admins. Wer einen Eintrag anlegt, gibt automatisch die erste Freigabe.
        Eigene Einträge (oder die eigener Kinder) kann man nicht freigeben.</p></div></div>
      <h2>Eltern <span class="muted">(${pendU.length})</span></h2>${pendU.map(userCard).join('') || emptyState('shield', 'Nichts offen')}
      <h2>Kinder <span class="muted">(${pendC.length})</span></h2>${pendC.map(childCard).join('') || emptyState('shield', 'Nichts offen')}
      ${pendL.length ? `<h2>Zweites Elternteil <span class="muted">(${pendL.length})</span></h2>${pendL.map(linkCard).join('')}` : ''}`,
    eltern: () => `<form class="card" id="newuser"><h2>Elternteil / Elterntaxi anlegen</h2>
        <div class="grid two">
          <label>Vor- und Nachname<input name="name" required></label>
          <label>Telefonnummer<input name="phone" type="tel" required></label>
          <label>E-Mail<input name="email" type="email" required></label>
          <label>Startpasswort <span class="hint">mindestens 8 Zeichen</span><input name="password" minlength="8" required></label>
          <label>Rolle<select name="role"><option value="parent">Elternteil</option><option value="admin">Admin</option></select></label>
        </div>
        <label class="check"><input type="checkbox" name="is_driver" checked> <span>Darf als Elterntaxi Fahrten anbieten</span></label>
        <p class="error" role="alert"></p><div class="form-actions"><button class="btn" type="submit">Anlegen (1. Freigabe)</button></div></form>
      <h2>Alle Eltern <span class="muted">(${o.users.length})</span></h2>${o.users.map(userCard).join('')}`,
    kinder: () => `<form class="card" id="newchild"><h2>Kind anlegen</h2>
        <div class="grid two">
          <label>Name<input name="name" required></label>
          <label>Elternteil<select name="parent_id" required><option value="">– bitte wählen –</option>
            ${parents.map((p) => `<option value="${p.id}">${esc(p.name)} (${esc(p.email)})</option>`).join('')}</select></label>
          <label>Klasse / Schule<input name="school_class"></label>
          <label>Einstiegshaltestelle<select name="home_stop">${stopOptions('')}</select></label>
        </div>
        <p class="error" role="alert"></p><div class="form-actions"><button class="btn" type="submit">Anlegen (1. Freigabe)</button></div></form>
      <h2>Alle Kinder <span class="muted">(${o.children.length})</span></h2>${o.children.map(childCard).join('')}`,
    ferien: () => {
      const d = (x) => new Date(x).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
      return `<div class="notice">${icon('sun')}<div><strong>Ferienkalender Bayern</strong>
        <p>An diesen Tagen fallen regelmäßige Fahrten automatisch aus (wenn der Fahrer das so eingestellt hat).
        Bitte bei neuen Schuljahren die Termine vom Kultusministerium prüfen und ergänzen.</p></div></div>
      <form class="card" id="newholiday"><h2>Ferien oder freien Tag eintragen</h2>
        <div class="grid two">
          <label>Bezeichnung<input name="name" required placeholder="z. B. Herbstferien, Schulfrei"></label>
          <span></span>
          <label>Von<input type="date" name="start_date" required></label>
          <label>Bis <span class="hint">leer = nur ein Tag</span><input type="date" name="end_date"></label>
        </div>
        <p class="error" role="alert"></p><div class="form-actions"><button class="btn" type="submit">${icon('plus')}Eintragen</button></div></form>
      <h2>Kommende Ferien & Feiertage <span class="muted">(${holidays.length})</span></h2>
      <div class="card"><ul class="holiday-list people">${holidays.map((h) => `<li><div class="who"><strong>${esc(h.name)}</strong>
        <span>${esc(d(h.start_date))}${h.end_date !== h.start_date ? ` – ${esc(d(h.end_date))}` : ''}</span></div>
        <button class="icon-btn danger" data-delholiday="${h.id}" aria-label="${esc(h.name)} löschen" title="Löschen">${icon('x')}</button></li>`).join('')
        || '<li class="muted">Keine Einträge.</li>'}</ul></div>`;
    },
  };

  tabs.feedback = () => feedbackList(feedback);
  const newFeedback = feedback.filter((f) => !f.done_at).length;
  const open = pendU.length + pendC.length + pendL.length;
  $app.innerHTML = `${pageHead('Admin-Bereich', '', `<a class="btn secondary" href="#/einladen">${icon('qr')}Eltern einladen</a>`)}
    <div class="tabs" role="tablist">${[['uebersicht', 'Übersicht'], ['offen', `Offen${open ? `<span class="count">${open}</span>` : ''}`], ['eltern', 'Eltern'], ['kinder', 'Kinder'], ['ferien', 'Ferien'],
      ['feedback', `Feedback${newFeedback ? `<span class="count">${newFeedback}</span>` : ''}`]]
      .map(([k, t]) => `<button role="tab" aria-selected="${k === adminTab}" data-tab="${k}" class="${k === adminTab ? 'active' : ''}">${t}</button>`).join('')}</div>
    <div id="tab" role="tabpanel">${tabs[adminTab]()}</div>`;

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
  $app.querySelectorAll('[data-reset2fa]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(`Zwei-Faktor-Anmeldung von ${b.dataset.name} zurücksetzen?\n\nBitte nur, wenn du sicher bist, dass die Person selbst darum bittet, zum Beispiel nach einem Anruf. Alle ihre Geräte werden abgemeldet.`)) return;
    try { await api(`/admin/2fa/${b.dataset.reset2fa}/reset`, { method: 'POST' }); toast('Zurückgesetzt. Die Anmeldung geht jetzt wieder nur mit Passwort.'); viewAdmin(); } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-fbdone]').forEach((b) => b.addEventListener('click', async () => {
    try { await api(`/admin/feedback/${b.dataset.fbdone}/done`, { method: 'POST', body: { done: b.dataset.done === '1' } }); viewAdmin(); } catch (e) { toast(e.message); }
  }));
  const ex = document.getElementById('export');
  if (ex) bindForm(ex, async (d) => {
    const rows = await api('/admin/export', { method: 'POST', body: d });
    if (!rows.length) throw new Error('In diesem Zeitraum gibt es keine Fahrten.');
    if (await saveFile(`elterntaxi-fahrten_${d.from}_bis_${d.to}.csv`, ridesCsv(rows), 'text/csv')) {
      toast(`${plural(rows.length, 'Fahrt', 'Fahrten')} in der Datei.`);
    }
  });
  const nu = document.getElementById('newuser');
  if (nu) bindForm(nu, async (d) => {
    await api('/admin/users', { method: 'POST', body: { ...d, is_driver: !!d.is_driver } });
    toast('Angelegt. Ein zweiter Admin muss noch freigeben.');
    viewAdmin();
  });
  $app.querySelectorAll('[data-delholiday]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Eintrag löschen?')) return;
    try { await api(`/admin/holidays/${b.dataset.delholiday}`, { method: 'DELETE' }); toast('Gelöscht.'); viewAdmin(); } catch (e) { toast(e.message); }
  }));
  const nh = document.getElementById('newholiday');
  if (nh) bindForm(nh, async (d) => {
    await api('/admin/holidays', { method: 'POST', body: d });
    toast('Eingetragen.');
    viewAdmin();
  });
  const nc = document.getElementById('newchild');
  if (nc) bindForm(nc, async (d) => {
    await api('/admin/children', { method: 'POST', body: d });
    toast('Angelegt. Ein zweiter Admin muss noch freigeben.');
    viewAdmin();
  });
}

// ---------- Feedback ----------
const FEEDBACK_KINDS = { problem: 'Etwas klappt nicht', idee: 'Ich habe eine Idee', lob: 'Das ist gut' };
const PAGE_NAMES = { '#/': 'Fahrten', '#/anbieten': 'Fahrt anbieten', '#/meine': 'Meine Fahrten', '#/kalender': 'Kalender', '#/route': 'Route & Karte', '#/profil': 'Profil',
  '#/admin': 'Admin', '#/kind': 'Einladung zu einem Kind', '#/hinweise': 'Benachrichtigungen', '#/suchen': 'Platz suchen', '#/einladen': 'Einladen' };

function viewFeedback() {
  const from = new URLSearchParams(location.hash.split('?')[1] || '').get('von') || '#/';
  $app.innerHTML = `
    ${pageHead('Feedback geben', 'Was klappt, was nervt, was fehlt? Jede Rückmeldung hilft.')}
    <form class="card" id="feedback" style="max-width:640px">
      <fieldset><legend>Worum geht’s?</legend>
        <div class="chips">${Object.entries(FEEDBACK_KINDS).map(([k, t], i) => `<label class="chip"><input type="radio" name="kind" value="${k}"${i ? '' : ' checked'}><span>${t}</span></label>`).join('')}</div></fieldset>
      <label>Deine Nachricht<textarea name="message" rows="5" maxlength="2000" required placeholder="z. B. Beim Buchen wusste ich nicht, …"></textarea></label>
      <p class="small muted">Die Admins sehen deine Nachricht mit deinem Namen, damit sie nachfragen können.</p>
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn" type="submit">${icon('message')}Abschicken</button></div>
    </form>`;
  bindForm(document.getElementById('feedback'), async (d) => {
    await api('/feedback', { method: 'POST', body: { ...d, page: PAGE_NAMES[from] ? from : null } });
    toast('Danke! Deine Rückmeldung ist bei den Admins.');
    location.hash = PAGE_NAMES[from] ? from : '#/';
  });
}

function feedbackList(list) {
  if (!list.length) return emptyState('message', 'Noch kein Feedback', 'Der Knopf „Feedback geben“ steht unter jeder Seite der App.');
  return list.map((f) => `<div class="card feedback${f.done_at ? ' done' : ''}">
    <div class="row spread"><div class="entity-head"><strong>${esc(f.user_name)}</strong>
        <span class="badge${{ problem: ' cancelled', idee: ' pending', lob: ' active' }[f.kind]}">${{ problem: 'Problem', idee: 'Idee', lob: 'Lob' }[f.kind]}</span></div>
      <button class="btn small ${f.done_at ? 'ghost' : 'secondary'}" data-fbdone="${f.id}" data-done="${f.done_at ? 0 : 1}">${f.done_at ? 'Wieder öffnen' : `${icon('check')}Erledigt`}</button></div>
    <p class="feedback-text">${esc(f.message)}</p>
    <div class="entity-meta">${esc(shortDay(f.created_at))}, ${esc(fmtClock(f.created_at))}${f.page ? ` · Seite: ${esc(PAGE_NAMES[f.page] || f.page)}` : ''} · ${telLink(f.user_phone)}
      ${f.done_at ? `<br>Erledigt${f.done_by_name ? ` von ${esc(f.done_by_name)}` : ''}` : ''}</div></div>`).join('');
}

// ---------- Benachrichtigungen ----------
async function viewNotifications() {
  const list = await api('/notifications');
  const when = (iso) => {
    const d = new Date(iso); const min = Math.round((Date.now() - d) / 60e3);
    if (min < 1) return 'gerade eben';
    if (min < 60) return `vor ${min} Min.`;
    if (dayKey(d) === dayKey(new Date())) return `heute, ${fmtClock(iso)}`;
    return `${shortDay(iso)}, ${fmtClock(iso)}`;
  };
  const KIND_ICON = { booking: 'userPlus', unbooked: 'x', removed: 'x', cancelled: 'ban', new_ride: 'car', new_series: 'repeat',
    picked_up: 'car', arrived: 'check', approved: 'shield', new_request: 'search', request_matched: 'check',
    departed: 'car', delay: 'clock', absent: 'x', feedback: 'message', security: 'key', co_parent: 'baby',
    no_arrival: 'alert', seat: 'baby', pickup: 'shield' };
  $app.innerHTML = `${pageHead('Benachrichtigungen', '', `<a class="btn ghost" href="#/profil">${icon('bell')}Einstellungen</a>`)}
    ${list.length ? `<div class="card"><ul class="people notif-list">${list.map((n) => `<li class="${n.read ? '' : 'unread'} k-${esc(n.kind)}">
      <span class="avatar notif-ic" aria-hidden="true">${icon(KIND_ICON[n.kind] || 'bell')}</span>
      <a class="who" href="${esc(n.url || '#/meine')}"><strong>${esc(n.title)}</strong><span class="pre">${esc(n.body)}</span>
      <small class="muted">${esc(when(n.created_at))}</small></a></li>`).join('')}</ul></div>`
    : emptyState('bell', 'Noch keine Benachrichtigungen', 'Hier erscheint, wenn jemand bei dir bucht, eine Fahrt abgesagt wird oder dein Kind angekommen ist.')}`;
  if (state.notify.unread) {
    await api('/notifications/read', { method: 'POST' });
    state.notify.unread = 0;
    renderNav();
  }
}

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const swReady = () => Promise.race([navigator.serviceWorker.ready,
  new Promise((_, rej) => setTimeout(() => rej(new Error('Die App konnte im Hintergrund nicht starten. Bitte Seite neu laden.')), 8000))]);
function b64ToBytes(b64) {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
async function currentPush() {
  if (!pushSupported() || Notification.permission !== 'granted') return null;
  try { return await (await swReady()).pushManager.getSubscription(); } catch (e) { return null; }
}
async function enablePush() {
  // Zuerst fragen: Das iPhone zeigt den Dialog nur unmittelbar nach dem Antippen, nicht erst nach einer Serverantwort
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Benachrichtigungen sind für diese Seite blockiert. Bitte in den Browser-Einstellungen erlauben.');
  const key = await api('/push/key');
  if (!key) throw new Error('Push ist auf dem Server noch nicht eingerichtet.');
  const reg = await swReady();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
  const j = sub.toJSON();
  await api('/push', { method: 'POST', body: { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, user_agent: navigator.userAgent } });
}
async function disablePush() {
  const sub = await currentPush();
  if (!sub) return;
  await api('/push/delete', { method: 'POST', body: { endpoint: sub.endpoint } });
  await sub.unsubscribe();
}

function notifyCard() {
  const n = state.notify;
  const kidStops = [...new Set(state.children.filter((c) => c.home_stop && c.status === 'active').map((c) => c.home_stop))];
  const watch = n.watch_stops || kidStops;
  return `<form class="card" id="notify"><h2>${icon('bell')} Benachrichtigungen</h2>
    <p class="muted small">Du bekommst eine Nachricht, wenn jemand bei dir bucht oder storniert, eine gebuchte Fahrt abgesagt wird
      wenn der Fahrer losfährt oder sich verspätet und wenn dein Kind eingestiegen und angekommen ist.</p>
    <div class="push-row" id="pushrow"><div><strong>Push auf diesem Gerät</strong><span class="small muted" id="pushstate">wird geprüft …</span></div>
      <button class="btn small secondary" type="button" id="pushbtn" hidden></button></div>
    <label class="check"><input type="checkbox" name="email"${n.email ? ' checked' : ''}> <span>Zusätzlich per E-Mail an ${esc(state.user.email)}</span></label>
    <label class="check"><input type="checkbox" name="new_rides"${n.new_rides !== false ? ' checked' : ''}> <span>Bei neuen Fahrten an diesen Haltestellen:</span></label>
    <details class="stop-pick"${watch.length ? '' : ' open'}><summary>${watch.length ? esc(watch.map(stopName).join(', ')) : 'Haltestellen wählen'}</summary>
      <div class="chips">${state.stops.map((st) => `<label class="chip"><input type="checkbox" name="w_${esc(st.id)}"${watch.includes(st.id) ? ' checked' : ''}><span>${esc(st.name)}</span></label>`).join('')}</div>
    </details>
    <p class="error" role="alert"></p>
    <div class="form-actions"><button class="btn small" type="submit">Speichern</button></div></form>`;
}

async function bindNotifyCard() {
  const f = document.getElementById('notify');
  if (!f) return;
  bindForm(f, async (d) => {
    const watch = Object.keys(d).filter((k) => k.startsWith('w_')).map((k) => k.slice(2));
    await api('/notify-settings', { method: 'POST', body: { email: !!d.email, new_rides: !!d.new_rides, watch_stops: watch } });
    await refreshMe();
    toast('Einstellungen gespeichert.');
  });
  const st = document.getElementById('pushstate'); const btn = document.getElementById('pushbtn');
  const show = (text, label) => { st.textContent = text; btn.hidden = !label; if (label) btn.textContent = label; };
  if (!pushSupported()) {
    return show(isIOS() && !isStandalone() ? 'Auf dem iPhone erst die App zum Home-Bildschirm hinzufügen (siehe unten), dann dort einschalten.'
      : 'Dieser Browser unterstützt keine Push-Nachrichten.', '');
  }
  const refresh = async () => {
    const sub = await currentPush();
    if (Notification.permission === 'denied') show('Im Browser blockiert. Bitte in den Einstellungen der Seite erlauben.', '');
    else if (sub) show('Eingeschaltet', 'Ausschalten');
    else show('Aus', 'Einschalten');
  };
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (await currentPush()) { await disablePush(); dismissNudge('push'); toast('Push ausgeschaltet.'); } else { await enablePush(); updateNudge(); toast('Push eingeschaltet.'); }
    } catch (e) { toast(e.message); }
    btn.disabled = false;
    refresh();
  });
  refresh();
}

// ---------- Als App installieren (PWA) ----------
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  updateNudge();
  // Steht das Profil schon offen, dort den Knopf nachreichen
  const card = document.querySelector('.card.install');
  if (card) { card.outerHTML = installCard(); bindInstall(); }
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  dismissNudge('install');
  toast('Installiert! Öffne das Elterntaxi ab jetzt über das Symbol auf dem Startbildschirm.');
});
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /android/i.test(navigator.userAgent);

async function installApp() {
  const p = installPrompt;
  if (!p) return;
  installPrompt = null; // Der Browser erlaubt den Dialog pro Ereignis nur einmal
  p.prompt();
  await p.userChoice;
  dismissNudge('install');
}

// Apple erlaubt keinen Installationsknopf. Wo „Teilen“ sitzt, hängt von Gerät, Browser und Version ab.
// at: Ecke, auf die der Pfeil zeigt (null = kein Pfeil)
function iosInstallGuide() {
  const ua = navigator.userAgent;
  const add = `<li><span><b>„Zum Home-Bildschirm“</b> wählen (eventuell nach unten wischen), dann <b>„Hinzufügen“</b>.</span></li>`;
  const share = (where) => `<li><span>${where} auf <b>Teilen</b> ${icon('share')} tippen.</span></li>`;
  const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo/.test(ua);
  if (!otherBrowser && (!/Safari\//.test(ua) || /FBAN|FBAV|Instagram/.test(ua))) {
    return { at: null, steps: '<li><span>Diese Seite zuerst in <b>Safari</b> öffnen.</span></li><li><span>Dort erscheint die Anleitung noch einmal.</span></li>' };
  }
  if (/CriOS/.test(ua)) return { at: 'top-right', steps: share('Oben rechts in der Adresszeile') + add };
  if (otherBrowser) return { at: null, steps: share('Im Menü des Browsers') + add };
  if (!/iphone|ipod/i.test(ua)) return { at: 'top-right', steps: share('Oben rechts') + add };
  if (Number((ua.match(/Version\/(\d+)/) || [])[1]) >= 26) {
    return { at: 'bottom-right', steps: `<li><span>Unten rechts auf ${icon('dots')} und dann auf <b>Teilen</b> ${icon('share')} tippen.
      <small>Kein ${icon('dots')} zu sehen? Dann ist ${icon('share')} unten in der Mitte.</small></span></li>${add}` };
  }
  return { at: 'bottom', steps: share('Unten in der Mitte') + add };
}

function installCard() {
  if (isStandalone()) return '';
  const how = isIOS() ? '<button class="btn secondary" type="button" id="install-guide">So geht’s</button>'
    : installPrompt ? `<button class="btn secondary" type="button" id="install">${icon('download')}App installieren</button>`
      : '<p class="small muted">Im Browser-Menü (⋮) „App installieren“ bzw. „Zum Startbildschirm hinzufügen“ wählen.</p>';
  return `<div class="card install"><img src="icons/icon-192.png" alt="" width="56" height="56">
    <div><h2>Elterntaxi als App</h2><p class="muted small">Mit eigenem Symbol auf dem Startbildschirm – schneller da und mit Benachrichtigungen.</p>${how}</div></div>`;
}

function bindInstall() {
  const b = document.getElementById('install');
  if (b) b.addEventListener('click', async () => { await installApp(); render(); });
  const g = document.getElementById('install-guide');
  if (g) g.addEventListener('click', () => showNudge('install'));
}

// ---------- Hinweis am Bildschirmrand: App installieren bzw. danach Push einschalten ----------
const nudgeKey = (kind) => `elterntaxi-hinweis-${kind}`;
const nudgeSeen = {}; // falls der Browser keinen Speicher erlaubt, gilt das Wegklicken wenigstens bis zum Neuladen
function nudgeDismissed(kind) {
  try { return !!nudgeSeen[kind] || !!localStorage.getItem(nudgeKey(kind)); } catch (e) { return !!nudgeSeen[kind]; }
}
function dismissNudge(kind) {
  nudgeSeen[kind] = true;
  try { localStorage.setItem(nudgeKey(kind), '1'); } catch (e) { /* kein Speicher */ }
  hideNudge(kind);
}
function hideNudge(kind) {
  const el = document.getElementById('nudge');
  if (kind && el.dataset.kind !== kind) return;
  el.hidden = true;
  el.dataset.kind = '';
  document.body.classList.remove('has-nudge');
}

async function wantedNudge() {
  if (needsConsent()) return null;
  if (!isStandalone()) return !nudgeDismissed('install') && (isIOS() || (isAndroid() && installPrompt)) ? 'install' : null;
  if (!state.user || nudgeDismissed('push') || !pushSupported() || Notification.permission === 'denied') return null;
  return (await currentPush()) ? null : 'push';
}

async function updateNudge() {
  const kind = await wantedNudge();
  const el = document.getElementById('nudge');
  if (!kind) hideNudge(); else if (el.dataset.kind !== kind) showNudge(kind);
}

function showNudge(kind) {
  const el = document.getElementById('nudge');
  const guide = kind === 'install' && isIOS() ? iosInstallGuide() : null;
  const title = kind === 'push' ? 'Benachrichtigungen einschalten?' : guide ? 'Elterntaxi auf den Home-Bildschirm' : 'Elterntaxi als App';
  const body = guide ? `<ol>${guide.steps}</ol><p class="small muted">Danach über das neue Symbol öffnen und dort einmal anmelden.</p>`
    : kind === 'push' ? '<p>Du erfährst sofort, wenn dein Kind angekommen ist, sich eine Fahrt verspätet oder jemand bei dir bucht.</p>'
      : '<p>Mit eigenem Symbol auf dem Startbildschirm und Benachrichtigungen.</p>';
  const actions = guide ? '' : `<div class="nudge-actions"><button class="btn" type="button" data-go>${kind === 'push' ? `${icon('bell')}Einschalten` : `${icon('download')}App installieren`}</button>
    <button class="btn ghost" type="button" data-close>Nicht jetzt</button></div>`;
  el.className = guide ? `guide ${guide.at ? `at-${guide.at}` : ''}` : '';
  el.dataset.kind = kind;
  el.setAttribute('aria-label', title);
  el.innerHTML = `<button class="nudge-x" type="button" data-close aria-label="Hinweis schließen">${icon('x')}</button>
    <div class="nudge-head"><img src="icons/icon-192.png" alt="" width="40" height="40"><strong>${title}</strong></div>
    ${body}${actions}${guide && guide.at ? `<span class="nudge-arrow">${icon('arrow')}</span>` : ''}`;
  el.hidden = false;
  document.body.classList.add('has-nudge');
  el.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => dismissNudge(kind)));
  const go = el.querySelector('[data-go]');
  if (!go) return;
  go.addEventListener('click', async () => {
    go.disabled = true;
    try {
      if (kind === 'push') { await enablePush(); hideNudge('push'); toast('Benachrichtigungen sind eingeschaltet.'); } else await installApp();
      if (location.hash.split('?')[0] === '#/profil') render();
    } catch (e) {
      toast(e.message);
      if (Notification.permission === 'denied') hideNudge('push');
    }
    go.disabled = false;
  });
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// ---------- Eltern einladen (Link und QR-Code) ----------
const inviteUrl = () => `${location.origin}${location.pathname}#/registrieren`;
const INVITE_TEXT = 'Hallo! Für die Fahrten zur Schule nutzen wir das Elterntaxi Jachenau: Wer fährt, stellt freie Plätze ein, '
  + 'die anderen buchen ihre Kinder mit einem Tipp ein. Hier einmal registrieren (zwei Admins schalten dich dann frei):';

function qrSvg(text, cell = 6, alt = 'QR-Code zur Registrierung') {
  if (!window.qrcode) return '';
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: cell * 4, scalable: true, alt });
}

// Auffälliger Verweis ganz oben auf „Fahrten“ und im Profil
const inviteTeaser = () => `<a class="invite-teaser" href="#/einladen">${icon('userPlus', 'icon big')}
  <span><strong>Eltern einladen</strong><small>Mehr Familien, mehr freie Plätze</small></span><span class="go" aria-hidden="true">›</span></a>`;

function viewInvite() {
  const url = inviteUrl();
  const wa = `https://wa.me/?text=${encodeURIComponent(`${INVITE_TEXT} ${url}`)}`;
  $app.innerHTML = `
    ${pageHead('Eltern einladen', 'Link oder QR-Code teilen – zum Beispiel in der WhatsApp-Gruppe der Klasse oder am Elternabend.')}
    <div class="grid two invite">
      <div class="card">
        <h2>Einladungslink</h2>
        <p class="muted small">Führt direkt zur Registrierung. Wer sich anmeldet, wird wie immer von zwei Admins geprüft.</p>
        <div class="copy-row"><input id="invurl" value="${esc(url)}" readonly aria-label="Einladungslink">
          <button class="btn secondary" type="button" id="copy">Kopieren</button></div>
        <div class="form-actions">
          <a class="btn wa" href="${esc(wa)}" target="_blank" rel="noopener">${icon('note')}Per WhatsApp teilen</a>
          ${navigator.share ? `<button class="btn ghost" type="button" id="share">${icon('userPlus')}Teilen …</button>` : ''}
        </div>
        <h3>Vorlage für die Nachricht</h3>
        <p class="small pre invite-text">${esc(INVITE_TEXT)}\n${esc(url)}</p>
      </div>
      <div class="card qr-card">
        <h2>QR-Code</h2>
        <div class="qr" id="qr">${qrSvg(url) || '<p class="muted">QR-Code konnte nicht erzeugt werden.</p>'}</div>
        <p class="muted small">Mit der Handykamera scannen. Zum Ausdrucken als Aushang für Schule, Kindergarten oder Elternabend:</p>
        <div class="form-actions"><button class="btn" type="button" id="print">Aushang drucken</button></div>
      </div>
    </div>
    <section class="poster" aria-hidden="true">
      <img src="favicon.svg" alt="" width="90" height="90">
      <h1>Elterntaxi Jachenau</h1>
      <p class="lead">Gemeinsam zur Schule – freie Plätze im Auto teilen.</p>
      <div class="qr">${qrSvg(url, 10)}</div>
      <ol>
        <li>QR-Code mit der Handykamera scannen</li>
        <li>Einmal mit Namen, E-Mail und Telefonnummer registrieren</li>
        <li>Nach der Freigabe durch zwei Admins Fahrten anbieten oder Plätze buchen</li>
      </ol>
      <p class="url">${esc(url)}</p>
    </section>`;
  document.getElementById('copy').addEventListener('click', async () => {
    const inp = document.getElementById('invurl');
    try { await navigator.clipboard.writeText(url); } catch (e) { inp.select(); document.execCommand('copy'); }
    toast('Link kopiert.');
  });
  const sh = document.getElementById('share');
  if (sh) sh.addEventListener('click', () => navigator.share({ title: 'Elterntaxi Jachenau', text: INVITE_TEXT, url }).catch(() => {}));
  document.getElementById('print').addEventListener('click', () => window.print());
}

// ---------- Impressum & Datenschutz ----------
const LEGAL = window.ELTERNTAXI_LEGAL || {};
const PRIVACY_VERSION = LEGAL.privacyVersion || '2026-12-21';
const legal = (k, label) => (LEGAL[k] ? esc(LEGAL[k]) : `<mark class="todo">[${esc(label)}]</mark>`);
const legalMail = () => (LEGAL.email ? `<a href="mailto:${esc(LEGAL.email)}">${esc(LEGAL.email)}</a>` : legal('email', 'E-Mail-Adresse'));
const legalAddress = () => `${legal('name', 'Name der verantwortlichen Person')}<br>${legal('street', 'Straße und Hausnummer')}<br>${legal('city', 'PLZ und Ort')}`;

function viewImpressum() {
  $app.innerHTML = `${pageHead('Impressum')}
    <article class="card legal">
      <h2>Angaben gemäß § 5 DDG</h2>
      <p>${legalAddress()}</p>
      <h2>Kontakt</h2>
      <p>E-Mail: ${legalMail()}${LEGAL.phone ? `<br>Telefon: ${esc(LEGAL.phone)}` : ''}</p>
      <h2>Worum es geht</h2>
      <p>Das Elterntaxi Jachenau ist eine private, nicht-kommerzielle Initiative von Eltern für Eltern. Die App vermittelt nur
        den Kontakt: Die Fahrten sind private, unentgeltliche Gefälligkeitsfahrten. Verantwortlich für die einzelne Fahrt ist das
        jeweilige Elternteil, das fährt.</p>
      <h2>Haftung für Links</h2>
      <p>Für Inhalte externer Seiten, auf die wir verlinken (z. B. OpenStreetMap), sind deren Betreiber verantwortlich.</p>
      <p><a href="#/datenschutz">Zur Datenschutzerklärung</a></p>
    </article>`;
}

function viewPrivacy() {
  $app.innerHTML = `${pageHead('Datenschutzerklärung', `Stand: ${esc(new Date(PRIVACY_VERSION).toLocaleDateString('de-DE'))}`)}
    <article class="card legal">
      <h2>1. Wer ist verantwortlich?</h2>
      <p>${legalAddress()}<br>E-Mail: ${legalMail()}</p>
      <p>Das Elterntaxi Jachenau ist eine private, unentgeltliche Mitfahrbörse von Eltern für Eltern. Wir verwenden deine Daten
        nur, damit Eltern gemeinsame Fahrten zur Schule und zurück organisieren können. Keine Werbung, kein Tracking, kein Verkauf von Daten.</p>

      <h2>2. Welche Daten wir speichern</h2>
      <ul>
        <li><strong>Dein Konto:</strong> Vor- und Nachname, E-Mail-Adresse, Telefonnummer, Passwort (nur verschlüsselt als Prüfwert),
          ob du als Elterntaxi fährst, als Fahrer freiwillig Automarke, Farbe und Kennzeichen, Rolle (Elternteil/Admin), Zeitpunkt deiner Einwilligung. Richtest du die Zwei-Faktor-Anmeldung ein,
          auch den Schlüssel dafür.</li>
        <li><strong>Deine Kinder:</strong> Name, Klasse/Schule und Einstiegshaltestelle (freiwillig), außerdem freiwillig: ob ein Kindersitz nötig ist,
          Hinweise für den Fahrer, ein Notfallkontakt (Name und Telefonnummer), ein Codewort und bei welchen Fahrern dein Kind mitfahren darf. Lädst du ein weiteres Elternteil ein,
          auch die Verknüpfung mit dessen Konto.</li>
        <li><strong>Fahrten:</strong> angebotene Fahrten und Rückfahrten, Buchungen, Mitfahrgesuche, Dankeschöns an Fahrer (sieht nur der Fahrer), Absagen mit Grund, die Abholbestätigung
          (Uhrzeit „eingestiegen“ und „angekommen“) sowie gemeldete Abfahrt und Verspätung, die geplante Fahrzeit und ob der Fahrer einen nötigen Kindersitz bestätigt hat. Trägst du ein Kind für heute aus, speichern wir keinen Grund.</li>
        <li><strong>Feedback:</strong> Rückmeldungen zur App, die du uns freiwillig schickst (sehen nur die Admins, mit deinem Namen).</li>
        <li><strong>Freigaben:</strong> welcher Admin wann ein Konto oder Kind freigegeben oder abgelehnt hat (Vier-Augen-Prinzip).</li>
        <li><strong>Benachrichtigungen:</strong> die Nachrichten in der App, deine Einstellungen dazu und – wenn du Push einschaltest – die
          Push-Adresse deines Geräts.</li>
        <li><strong>Kalender-Abo:</strong> nur wenn du es einschaltest, eine geheime Adresse, unter der dein Kalender deine Fahrten abruft.</li>
        <li><strong>Technische Daten:</strong> Beim Aufruf der Seite verarbeiten unsere Dienstleister deine IP-Adresse, Zeitpunkt und Browser,
          um die Seite auszuliefern und vor Missbrauch zu schützen.</li>
      </ul>

      <h2>3. Wofür und auf welcher Grundlage</h2>
      <ul>
        <li>Teilnahme an der Mitfahrbörse (Konto, Kinder, Fahrten, Benachrichtigungen): deine Einwilligung bei der Registrierung
          (Art. 6 Abs. 1 lit. a DSGVO) und die Nutzung der Mitfahrbörse, um die du uns bittest (Art. 6 Abs. 1 lit. b DSGVO).</li>
        <li>Hinweise zu einem Kind können Gesundheitsangaben enthalten (z. B. eine Allergie). Diese sind freiwillig; mit dem Speichern
          willigst du ausdrücklich ein, dass der Fahrer, bei dem dein Kind eingebucht ist, sie sieht (Art. 9 Abs. 2 lit. a DSGVO).</li>
        <li>Die Daten deiner Kinder gibst du als sorgeberechtigtes Elternteil an.</li>
        <li>Technische Daten: berechtigtes Interesse an einem sicheren Betrieb (Art. 6 Abs. 1 lit. f DSGVO).</li>
      </ul>
      <p>Name, E-Mail und Telefonnummer brauchen wir, damit sich die Eltern kennen und erreichen können – das dient der Sicherheit der Kinder.
        Ohne diese Angaben ist eine Teilnahme nicht möglich.</p>

      <h2>4. Wer sieht was</h2>
      <ul>
        <li><strong>Admins</strong> (mindestens zwei Eltern) sehen die Angaben zu Konten und Kindern, um sie zu prüfen und freizugeben. In der App
          nicht angezeigt werden ihnen Codewort, erlaubte Fahrer und Kennzeichen.</li>
        <li><strong>Freigegebene Eltern</strong> sehen bei Fahrten den Namen des Fahrers und bei Mitfahrgesuchen den Namen der suchenden Person.
          Auf der Startseite stehen die Vornamen der Eltern, die am häufigsten fahren.</li>
        <li><strong>Der Fahrer</strong> sieht bei seinen Fahrten Namen und Telefonnummer der Eltern sowie die Namen, Hinweise, das Codewort und den
          Notfallkontakt der eingebuchten Kinder.</li>
        <li><strong>Ein weiteres Elternteil</strong>, das du eingeladen hast und das zwei Admins freigegeben haben, sieht dieselben Angaben und
          Fahrten des Kindes wie du, kann es buchen und austragen und seine Hinweise ändern.</li>
        <li><strong>Wer mitfährt</strong>, sieht Name, Telefonnummer und Auto (Marke, Farbe, Kennzeichen) des Fahrers.</li>
        <li><strong>Elternbeirat oder Gemeinde</strong> können von den Admins eine Fahrtenliste bekommen. Sie enthält nur Datum, Uhrzeit,
          Strecke, Plätze und die Anzahl der Mitfahrer, keine Namen, Kontaktdaten oder Hinweise.</li>
      </ul>

      <h2>5. Dienstleister</h2>
      <p>Außer der Fahrtenliste ohne Namen (siehe 4.) geben wir keine Daten an Dritte weiter. Für den Betrieb nutzen wir diese Dienstleister, die die Daten nur in unserem Auftrag verarbeiten:</p>
      <ul>
        <li><strong>Supabase</strong> (Supabase Inc., USA): Datenbank und Anmeldung. Die Daten liegen auf Servern in Irland (EU).
          Vertrag zur Auftragsverarbeitung mit EU-Standardvertragsklauseln.</li>
        <li><strong>GitHub Pages</strong> (GitHub Inc., USA): liefert die Webseite aus und verarbeitet dabei deine IP-Adresse.
          GitHub ist nach dem EU-US Data Privacy Framework zertifiziert.</li>
        <li><strong>OpenStreetMap</strong> (OpenStreetMap Foundation, Großbritannien): Kartenbilder auf der Seite „Route &amp; Karte“.
          Beim Laden der Karte wird deine IP-Adresse übertragen. Für Großbritannien gilt ein Angemessenheitsbeschluss der EU.</li>
        <li><strong>Push-Dienst deines Browsers</strong> (z. B. Google, Apple, Mozilla): nur wenn du Push einschaltest. Die Nachrichten
          werden verschlüsselt übertragen.</li>
        <li><strong>Open-Meteo</strong> (open-meteo.com): Wetterbild und Glättehinweis für die Jachenau. Dein Browser fragt dort nur die
          Vorhersage für die Jachenau ab; dabei wird deine IP-Adresse übertragen, aber keine Daten aus deinem Konto.</li>
        <li><strong>Dein Kalender-Anbieter</strong> (z. B. Apple oder Google): nur wenn du das Kalender-Abo einschaltest. Er erhält Uhrzeit,
          Haltestellen und die Vornamen der Mitfahrenden, aber keine Telefonnummern oder Hinweise.</li>
        <li><strong>E-Mail-Versand</strong> (Gmail, Google Ireland Ltd.): nur wenn du E-Mail-Benachrichtigungen eingeschaltet hast.
          Dafür werden deine E-Mail-Adresse und der Text der Nachricht an Google übertragen.</li>
      </ul>

      <h2>6. Speicher in deinem Browser</h2>
      <p>Die App speichert im Browser deine Anmeldung (damit du angemeldet bleibst), eine Kopie der Seite für schlechten Empfang
        und welche Hinweise (z. B. „App installieren“) du weggeklickt hast.
        Das ist technisch notwendig (§ 25 Abs. 2 Nr. 2 TDDDG). Es gibt keine Cookies für Werbung oder Statistik.</p>

      <h2>7. Wie lange</h2>
      <p>Deine Daten bleiben gespeichert, bis du dein Konto löschst. Benachrichtigungen werden nach 60 Tagen automatisch gelöscht,
        Push-Anmeldungen beim Ausschalten. Abgelehnte oder deaktivierte Konten löschen die Admins, wenn sie nicht mehr gebraucht werden.</p>

      <h2>8. Deine Rechte</h2>
      <p>Du hast das Recht auf Auskunft (Art. 15 DSGVO), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung (Art. 18),
        Datenübertragbarkeit (Art. 20) und Widerspruch (Art. 21). Deine Einwilligung kannst du jederzeit mit Wirkung für die Zukunft
        widerrufen (Art. 7 Abs. 3).</p>
      <p><strong>Konto löschen:</strong> Unter <a href="#/profil">Profil</a> → „Konto löschen“ entfernst du dein Konto mit allen Kindern,
        Fahrten, Buchungen und Gesuchen sofort. Kinder, die auch mit einem zweiten Elternteil verknüpft sind, bleiben bei dessen Konto. Kommende Fahrten werden abgesagt und die gebuchten Eltern informiert.
        Für alles andere schreib uns an ${legalMail()}.</p>
      <p>Du kannst dich außerdem bei der Datenschutzaufsicht beschweren, in Bayern beim Bayerischen Landesamt für Datenschutzaufsicht,
        Promenade 18, 91522 Ansbach, <a href="https://www.lda.bayern.de" target="_blank" rel="noopener">www.lda.bayern.de</a>.</p>
      <p><a href="#/impressum">Zum Impressum</a></p>
    </article>`;
}

// Einwilligung nachholen (von Admins angelegte Konten, Registrierungen vor Einführung, neue Fassung)
const needsConsent = () => state.user && (!state.privacy || !state.privacy.accepted_at || state.privacy.version !== PRIVACY_VERSION);
function viewConsent() {
  const update = state.privacy && state.privacy.accepted_at;
  $app.innerHTML = `${pageHead(update ? 'Datenschutzerklärung aktualisiert' : 'Kurz zustimmen, dann geht’s los')}
    <form class="card" id="consent" style="max-width:640px">
      <p>${update ? 'Wir haben die Datenschutzerklärung geändert. Bitte lies sie und stimme erneut zu.'
        : 'Bevor du die App nutzt, lies bitte die Datenschutzerklärung und stimme zu.'}</p>
      <p><a href="#/datenschutz" target="_blank" rel="noopener">${icon('shield')} Datenschutzerklärung öffnen</a></p>
      <label class="check"><input type="checkbox" name="ok" required> <span>Ich habe die Datenschutzerklärung gelesen und willige ein, dass
        meine Angaben und die meiner Kinder wie dort beschrieben gespeichert und freigegebenen Eltern bei gemeinsamen Fahrten angezeigt werden.</span></label>
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn" type="submit">Zustimmen</button>
        <button class="btn ghost" type="button" id="nope">Nicht zustimmen und abmelden</button></div>
    </form>`;
  bindForm(document.getElementById('consent'), async () => {
    await api('/me/privacy', { method: 'POST', body: { version: PRIVACY_VERSION } });
    await refreshMe();
    render();
  });
  document.getElementById('nope').addEventListener('click', () => document.getElementById('logout').click());
}

function deleteAccountCard() {
  return `<details class="card danger-zone"><summary><strong>${icon('ban')}Konto löschen</strong></summary>
    <form id="delacc">
      <p class="small">Dein Konto, deine Kinder, Fahrten, Buchungen, Gesuche und Benachrichtigungen werden <strong>sofort und endgültig</strong> gelöscht.
        Kinder mit einem zweiten Elternteil bleiben bei dessen Konto.
        Kommende Fahrten, die du anbietest, werden abgesagt; die gebuchten Eltern bekommen eine Nachricht.</p>
      <label>Zur Bestätigung dein Passwort<input type="password" name="password" autocomplete="current-password" required></label>
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn danger" type="submit">${icon('ban')}Konto endgültig löschen</button></div>
    </form></details>`;
}
function bindDeleteAccount() {
  const f = document.getElementById('delacc');
  if (!f) return;
  bindForm(f, async (d) => {
    if (!confirm('Konto wirklich endgültig löschen? Das lässt sich nicht rückgängig machen.')) return;
    const sub = await currentPush();
    await api('/me/delete', { method: 'POST', body: d });
    if (sub) sub.unsubscribe().catch(() => {});
    state.user = null;
    location.hash = '#/';
    render();
    toast('Dein Konto wurde gelöscht.');
  });
}

// ---------- Mitfahrgesuche ----------
function nextMorning() {
  const d = new Date(); d.setHours(7, 15, 0, 0);
  if (d.getTime() < Date.now() + 30 * 60e3) d.setDate(d.getDate() + 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
  return d;
}

function viewSearch() {
  if (state.user.status !== 'active') { $app.innerHTML = `${pageHead('Platz suchen')}${pendingNotice()}`; return; }
  const kids = state.children.filter((c) => c.status === 'active');
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const home = q.get('from') || (kids.find((c) => c.home_stop) || {}).home_stop || 'jachenau-post';
  const dest = q.get('to') || (home === 'lenggries-schule' ? 'jachenau-post' : 'lenggries-schule');
  const pre = q.has('child') ? q.get('child') : null;
  $app.innerHTML = `
    ${pageHead('Platz suchen', 'Kein passendes Auto dabei? Sag Bescheid, wann ihr wohin müsst – die Elterntaxis an deinen Haltestellen bekommen eine Nachricht.')}
    <form class="card" id="search" style="max-width:640px">
      <h2>Strecke</h2>
      <div class="route-pick">
        <div class="fields">
          <label>Von<select name="from_stop" required>${stopOptions(home)}</select></label>
          <label>Nach<select name="to_stop" required>${stopOptions(dest)}</select></label>
        </div>
        <button class="icon-btn" type="button" id="swap" title="Richtung tauschen" aria-label="Richtung tauschen">${icon('swap')}</button>
      </div>
      <label>Wann? <span class="hint">gewünschte Abfahrt</span><input type="datetime-local" name="depart_at" value="${localInputValue(q.get('at') ? new Date(q.get('at')) : nextMorning())}" required></label>
      <fieldset><legend class="small muted">Wer muss mit?</legend>
        <div class="chips">${kids.map((c) => `<label class="chip"><input type="checkbox" name="c_${c.id}"${(pre === null ? kids.length === 1 : String(c.id) === pre) ? ' checked' : ''}><span>${esc(c.name)}</span></label>`).join('')}
          <label class="chip"><input type="checkbox" name="self"${pre === '' ? ' checked' : ''}><span>ich selbst</span></label></div></fieldset>
      ${kids.length ? '' : '<p class="small muted">Noch kein freigegebenes Kind – unter <a href="#/profil">Profil</a> anlegen.</p>'}
      <label>Hinweis <span class="hint">optional</span><input name="note" maxlength="300" placeholder="z. B. muss um 7:45 an der Schule sein"></label>
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn" type="submit">${icon('search')}Gesuch einstellen</button></div>
    </form>`;
  const f = document.getElementById('search');
  document.getElementById('swap').addEventListener('click', () => {
    const a = f.from_stop.value; f.from_stop.value = f.to_stop.value; f.to_stop.value = a;
  });
  bindForm(f, async (d) => {
    const child_ids = Object.keys(d).filter((k) => k.startsWith('c_')).map((k) => Number(k.slice(2)));
    await api('/requests', { method: 'POST', body: { from_stop: d.from_stop, to_stop: d.to_stop, note: d.note,
      depart_at: new Date(d.depart_at).toISOString(), child_ids, self: !!d.self } });
    toast('Gesuch eingestellt. Sobald dich jemand mitnimmt, bekommst du eine Nachricht.');
    location.hash = '#/meine';
  });
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Gesuch anderer Eltern, für Elterntaxis in der Übersicht
function requestCard(q) {
  const who = q.children ? plural(q.children, 'Kind', 'Kinder') + (q.self ? ' + Elternteil' : '') : 'Elternteil';
  const seats = `<div class="seats want"><strong>${plural(q.seats, 'Platz', 'Plätze')}</strong><small>gesucht</small></div>`;
  const body = rideBody({ ...q, driver_name: '' }, seats, `<span>${icon('user')}${esc(q.requester_name)} · ${esc(who)}</span>${q.child_seats ? `<span class="badge pending">${icon('baby')}${plural(q.child_seats, 'Kindersitz', 'Kindersitze')} nötig</span>` : ''}`);
  const fits = q.my_rides.map((r) => `<button type="button" class="btn small" data-offer="${q.id}" data-ride="${r.id}">
      ${icon('check')}In meiner Fahrt um ${esc(fmtClock(r.depart_at))} mitnehmen</button>`).join('');
  return `<article class="card ride request">${body}
    <div class="ride-foot">
      ${fits ? `<div class="actions">${fits}</div>` : ''}
      <details class="offer"${fits ? '' : ' open'}><summary>${icon('plus')}${fits ? 'Oder eine neue Fahrt anbieten' : 'Ich kann fahren'}</summary>
        <form class="offer-form" data-id="${q.id}">
          <div class="grid two">
            <label>Abfahrt<input type="datetime-local" name="depart_at" value="${localInputValue(new Date(q.depart_at))}" required></label>
            <label>Plätze im Auto <span class="hint">mind. ${q.seats}</span><input type="number" name="seats" min="${q.seats}" max="8" value="${q.seats}" inputmode="numeric" required></label>
          </div>
          <p class="small muted">${q.children ? 'Die Kinder werden' : `${esc(q.requester_name.split(' ')[0])} wird`} direkt eingebucht, ${esc(q.requester_name.split(' ')[0])} bekommt deine Telefonnummer. Weitere freie Plätze sehen die anderen Eltern.</p>
          <p class="error" role="alert"></p>
          <div class="actions"><button class="btn" type="submit">Mitnehmen</button></div>
        </form></details>
    </div></article>`;
}

function bindRequestCards(reload) {
  $app.querySelectorAll('[data-offer]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await api(`/requests/${b.dataset.offer}/offer`, { method: 'POST', body: { ride_id: b.dataset.ride } });
      toast('Eingebucht – die Familie bekommt eine Nachricht.');
      reload();
    } catch (e) { toast(e.message); b.disabled = false; }
  }));
  $app.querySelectorAll('form.offer-form').forEach((f) => bindForm(f, async (d) => {
    await api(`/requests/${f.dataset.id}/offer`, { method: 'POST', body: { seats: Number(d.seats), depart_at: new Date(d.depart_at).toISOString() } });
    toast('Fahrt eingestellt und eingebucht – die Familie bekommt eine Nachricht.');
    reload();
  }));
}

// Eigene Gesuche unter „Meine Fahrten“
function myRequestCard(q) {
  const who = [...q.child_names, ...(q.self ? ['ich selbst'] : [])].join(', ');
  let state_ = '';
  if (q.status === 'open') {
    state_ = `<div class="notice">${icon('search')}<div><strong>Wartet auf ein Elterntaxi</strong>
      <p>Die Elterntaxis an diesen Haltestellen wurden benachrichtigt.</p></div></div>
      <div class="form-actions"><button class="btn ghost small" data-withdraw="${q.id}">${icon('x')}Gesuch zurückziehen</button></div>`;
  } else if (q.ride_status === 'cancelled') {
    state_ = `<div class="notice cancel-note">${icon('ban')}<div><strong>Die Fahrt wurde abgesagt.</strong>
      <p><a href="#/suchen">Neues Gesuch einstellen</a></p></div></div>`;
  } else if (q.status === 'matched') {
    state_ = `<p class="small"><span class="badge active">${icon('check')}Gefunden</span>
      ${esc(q.driver_name || 'Ein Elterntaxi')} nimmt euch ${q.ride_depart_at ? `um ${esc(fmtClock(q.ride_depart_at))} ` : ''}mit – Details unten unter „Ich bin eingebucht“.</p>`;
  }
  return `<article class="card ride request">
    ${rideBody({ ...q, driver_name: '' }, `<div class="seats want"><strong>${plural(q.seats, 'Platz', 'Plätze')}</strong><small>gesucht</small></div>`,
      `<span>${icon('calendar')}${esc(shortDay(q.depart_at))}</span><span>${icon('user')}${esc(who)}</span>`)}
    <div class="ride-foot">${state_}</div></article>`;
}

// ---------- Kalender: Wochenansicht und Abo fürs Handy ----------
const mineTabs = (active) => `<nav class="tabs view-tabs" aria-label="Ansicht">
  ${[['list', '#/meine', 'Liste'], ['week', '#/kalender', 'Kalender']].map(([k, h, t]) => `<a href="${h}" class="${k === active ? 'active' : ''}"${k === active ? ' aria-current="page"' : ''}>${t}</a>`).join('')}</nav>`;

let calWeek = 0; // 0 = diese Woche; Fahrten gibt es höchstens 14 Tage im Voraus
let calOthers = true;
const CAL_WEEKS = 3;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));

// Alles, was in den Kalender gehört, in einer einheitlichen Form
function calendarItems(my, series, mine, free) {
  const items = [];
  const names = (list) => list.map((n) => String(n).split(' ')[0]).join(', ');
  const drivingIds = new Set(my.driving.map((r) => r.id));
  my.driving.forEach((r) => items.push({ ...r, kind: 'drive', href: '#/meine',
    text: r.passengers.length ? `Ich fahre ${names(r.passengers.map((p) => p.child_name || p.parent_name))}` : 'Ich fahre, noch niemand gebucht' }));
  // Leere Termine regelmäßiger Fahrten fehlen in my.driving
  series.forEach((x) => x.upcoming.filter((r) => !drivingIds.has(r.id) && r.status === 'open').forEach((r) => items.push({ ...x, ...r, kind: 'drive',
    href: '#/meine', text: 'Ich fahre, noch niemand gebucht' })));
  const byRide = new Map();
  my.booked.forEach((b) => byRide.set(b.ride_id, [...(byRide.get(b.ride_id) || []), b]));
  byRide.forEach((list) => items.push({ ...list[0], kind: 'booked', href: '#/meine',
    text: `${names(list.map((b) => b.child_name || 'Ich'))} bei ${names([list[0].driver_name])}` }));
  mine.filter((q) => q.status === 'open').forEach((q) => items.push({ ...q, kind: 'request', href: '#/meine',
    text: `Platz gesucht für ${names([...q.child_names, ...(q.self ? ['mich'] : [])])}` }));
  free.filter((r) => !r.own && !byRide.has(r.id)).forEach((r) => items.push({ ...r, kind: 'free', href: '#/',
    text: `${plural(r.free, 'Platz', 'Plätze')} frei bei ${names([r.driver_name])}` }));
  return items.sort((a, b) => new Date(a.depart_at) - new Date(b.depart_at));
}

async function viewCalendar() {
  if (state.user.status !== 'active') { $app.innerHTML = `${pageHead('Meine Fahrten')}${pendingNotice()}`; return; }
  const [my, series, reqs, free, holidays, url] = await Promise.all([api('/my'), state.user.is_driver ? api('/series') : [],
    api('/requests'), api('/rides'), api('/holidays'), api('/calendar')]);
  const items = calendarItems(my, series, reqs.mine, free);
  const draw = () => {
    const today = addDays(new Date(), 0);
    const start = addDays(mondayOf(today), calWeek * 7);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const shown = items.filter((x) => calOthers || x.kind !== 'free');
    const cell = (d) => {
      const list = shown.filter((x) => dayKey(new Date(x.depart_at)) === dayKey(d));
      const off = holidays.find((h) => isoDay(d) >= h.start_date && isoDay(d) <= h.end_date);
      const cls = [dayKey(d) === dayKey(today) ? 'today' : '', d < today ? 'past' : '', list.length ? '' : 'none', d.getDay() % 6 ? '' : 'weekend'].join(' ');
      return `<section class="cal-day ${cls}">
        <h2><span>${esc(d.toLocaleDateString('de-DE', { weekday: 'short' }))}</span><strong>${d.getDate()}.</strong></h2>
        <div class="cal-items">${off ? `<p class="cal-off">${icon('sun')}${esc(off.name)}</p>` : ''}
          ${list.map((x) => `<a class="cal-item ${x.kind}${x.status === 'cancelled' ? ' cancelled' : ''}" href="${x.href}">
            <strong>${esc(fmtClock(expectedAt(x)))}${x.status === 'cancelled' ? ' <em>abgesagt</em>' : x.delay_min ? ' <em>verspätet</em>' : ''}</strong>
            <span>${esc(x.text)}</span><small>${esc(stopName(x.from_stop))} → ${esc(stopName(x.to_stop))}</small></a>`).join('')}
          ${list.length || off ? '' : '<p class="cal-none">–</p>'}</div></section>`;
    };
    document.getElementById('cal').innerHTML = `
      <div class="cal-head"><button class="icon-btn" type="button" data-week="-1" aria-label="Woche zurück"${calWeek === 0 ? ' disabled' : ''}>‹</button>
        <div aria-live="polite"><strong>${['Diese Woche', 'Nächste Woche', 'Übernächste Woche'][calWeek]}</strong>
          <span class="muted small">${shortDate(days[0])} – ${shortDate(days[6])}</span></div>
        <button class="icon-btn" type="button" data-week="1" aria-label="Woche vor"${calWeek === CAL_WEEKS - 1 ? ' disabled' : ''}>›</button></div>
      <div class="cal-week">${days.map(cell).join('')}</div>
      <div class="cal-legend small"><span class="drive">Ich fahre</span><span class="booked">Eingebucht</span><span class="request">Gesuch</span>
        <label class="check"><input type="checkbox" id="cal-others"${calOthers ? ' checked' : ''}> <span>Freie Plätze anderer zeigen</span></label></div>`;
    document.querySelectorAll('[data-week]').forEach((b) => b.addEventListener('click', () => { calWeek += Number(b.dataset.week); draw(); }));
    document.getElementById('cal-others').addEventListener('change', (e) => { calOthers = e.target.checked; draw(); });
  };
  $app.innerHTML = `${pageHead('Meine Fahrten', '', `<a class="btn secondary" href="#/suchen">${icon('search')}Platz suchen</a>`)}
    ${mineTabs('week')}<div id="cal"></div><div id="calfeed">${calendarFeedCard(url)}</div>`;
  draw();
  bindCalendarFeed(url);
}

function calendarFeedCard(url) {
  const head = `<h2>${icon('calendar')} Im Handy-Kalender anzeigen</h2>`;
  if (!url) {
    return `<div class="card feed">${head}
      <p class="muted small">Deine Fahrten erscheinen in deinem eigenen Kalender und werden dort automatisch aktualisiert, auch bei Absagen.
        Dein Kalender-Anbieter (z. B. Apple oder Google) bekommt dafür Uhrzeit, Haltestellen und Vornamen, keine Telefonnummern.</p>
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn" type="button" id="feed-on">Kalender verbinden</button></div></div>`;
  }
  const webcal = url.replace(/^https?:/, 'webcal:');
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
  const once = `<a class="btn ${isAndroid() ? '' : 'secondary'}" href="${esc(url)}&einmalig=1" target="_blank" rel="noopener">${icon('download')}Einmal übernehmen</a>`;
  const abo = `<a class="btn" href="${esc(webcal)}">${icon('calendar')}Kalender abonnieren</a>`;
  return `<div class="card feed">${head}
    <div class="form-actions">${isAndroid() ? once : abo + once}</div>
    <p class="muted small">${isAndroid() ? '' : '<b>Abonnieren</b> hält den Kalender aktuell (iPhone, Mac, Outlook). '}<b>Einmal übernehmen</b> trägt die jetzt geplanten Fahrten ein.
      Spätere Änderungen und Absagen kommen dabei nicht an.</p>
    <p class="small"><b>Google Kalender:</b> einmal am Computer <a href="${esc(google)}" target="_blank" rel="noopener">hier abonnieren</a>, dann erscheint er auch auf dem Android-Handy.
      Google aktualisiert manchmal erst nach vielen Stunden. Kurzfristige Absagen siehst du zuerst hier in der App.</p>
    <details><summary>Adresse anzeigen, erneuern oder ausschalten</summary>
      <p class="small muted">Wer diese Adresse kennt, sieht deine Fahrten. Gib sie nicht weiter.</p>
      <div class="copy-row"><input id="feed-url" value="${esc(url)}" readonly aria-label="Kalender-Adresse"><button class="btn secondary" type="button" id="feed-copy">Kopieren</button></div>
      <div class="form-actions"><button class="btn ghost small" type="button" id="feed-new">Neue Adresse</button>
        <button class="btn danger small" type="button" id="feed-off">Ausschalten</button></div></details>
    <p class="error" role="alert"></p></div>`;
}

async function copyText(text, input) {
  try { await navigator.clipboard.writeText(text); } catch (e) { input.select(); document.execCommand('copy'); }
  toast('Kopiert.');
}

function bindCalendarFeed(url) {
  const box = document.getElementById('calfeed');
  const on = (id, fn) => {
    const b = document.getElementById(id);
    if (b) b.addEventListener('click', async () => {
      b.disabled = true;
      try { await fn(); } catch (e) { box.querySelector('.error').textContent = e.message; }
      b.disabled = false;
    });
  };
  const show = (next) => { box.innerHTML = calendarFeedCard(next); bindCalendarFeed(next); };
  on('feed-on', async () => show(await api('/calendar', { method: 'POST' })));
  on('feed-copy', () => copyText(url, document.getElementById('feed-url')));
  on('feed-new', async () => {
    if (!confirm('Neue Adresse erstellen? Die bisherige gilt dann nicht mehr und du musst den Kalender neu verbinden.')) return;
    show(await api('/calendar', { method: 'POST' })); toast('Neue Adresse erstellt.');
  });
  on('feed-off', async () => {
    if (!confirm('Kalender-Abo ausschalten?')) return;
    await api('/calendar', { method: 'DELETE' }); show(null); toast('Kalender-Abo ausgeschaltet.');
  });
}

// ---------- Zwei-Faktor-Anmeldung ----------
function twoFactorCard() {
  const admin = state.user.role === 'admin';
  return `<div class="card" id="twofa"><h2>${icon('key')} Zwei-Faktor-Anmeldung ${state.twoFactor ? '<span class="badge active">aktiv</span>' : ''}</h2>
    <p class="muted small">Beim Anmelden gibst du zusätzlich zum Passwort einen Code aus einer App auf deinem Handy ein. So kommt niemand in dein Konto,
      der nur dein Passwort kennt. ${admin ? 'Für den Admin-Bereich ist sie Pflicht.' : 'Freiwillig, aber empfohlen.'}</p>
    <div data-2fa-body>${state.twoFactor ? '' : `<p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn${admin ? '' : ' secondary'}" type="button" data-2fa-start>Einrichten</button></div>`}</div></div>`;
}

async function bindTwoFactorCard(reload) {
  const card = document.getElementById('twofa');
  if (!card) return;
  const body = card.querySelector('[data-2fa-body]');
  const bindStart = () => {
    const b = body.querySelector('[data-2fa-start]');
    if (b) b.addEventListener('click', async () => {
      b.disabled = true;
      try { showTwoFactorSetup(body, await api('/2fa/start', { method: 'POST' }), reload); } catch (e) { body.querySelector('.error').textContent = e.message; b.disabled = false; }
    });
  };
  if (!state.twoFactor) { bindStart(); return; }
  try {
    const list = await api('/2fa');
    body.innerHTML = `<ul class="people">${list.map((f) => `<li>${icon('key')}<div class="who"><strong>Authenticator-App</strong><span>${esc(f.name || shortDay(f.created_at))}</span></div>
        <button class="icon-btn danger" type="button" data-2fa-del="${esc(f.id)}" aria-label="Entfernen" title="Entfernen">${icon('x')}</button></li>`).join('')}</ul>
      <p class="small muted">Tipp: Richte sie auf einem zweiten Gerät ein, falls dein Handy verloren geht. Sonst kann ein anderer Admin sie zurücksetzen.</p>
      <p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn secondary small" type="button" data-2fa-start>${icon('plus')}Weiteres Gerät</button></div>`;
    bindStart();
    body.querySelectorAll('[data-2fa-del]').forEach((b) => b.addEventListener('click', async () => {
      const last = list.length === 1;
      if (!confirm(last ? `Zwei-Faktor-Anmeldung ausschalten?${state.user.role === 'admin' ? ' Der Admin-Bereich ist dann gesperrt, bis du sie wieder einrichtest.' : ''}`
        : 'Dieses Gerät entfernen?')) return;
      try { await api(`/2fa/${b.getAttribute('data-2fa-del')}`, { method: 'DELETE' }); await refreshMe(); toast(last ? 'Zwei-Faktor-Anmeldung ausgeschaltet.' : 'Entfernt.'); reload(); } catch (e) { toast(e.message); }
    }));
  } catch (e) { body.innerHTML = `<p class="error">${esc(e.message)}</p>`; }
}

function showTwoFactorSetup(body, f, reload) {
  const phone = isIOS() || isAndroid();
  const qr = `<div class="qr twofa-qr">${qrSvg(f.uri, 5, 'QR-Code für die Authenticator-App')}</div>`;
  const key = `<div class="copy-row"><input id="twofa-key" value="${esc(f.secret)}" readonly aria-label="Schlüssel"><button class="btn secondary" type="button" data-copykey>Kopieren</button></div>`;
  body.innerHTML = `<ol class="steps">
      <li><strong>App bereithalten</strong><span>Zum Beispiel „Passwörter“ (iPhone ab iOS 18), Google Authenticator oder Microsoft Authenticator.</span></li>
      <li><strong>Elterntaxi hinzufügen</strong><span>${phone ? 'Tippe auf den Knopf. Klappt das nicht, füge den Schlüssel in der App von Hand ein.' : 'Scanne den QR-Code mit der App.'}</span></li>
      <li><strong>Code eingeben</strong><span>Die App zeigt einen sechsstelligen Code, der alle 30 Sekunden wechselt.</span></li></ol>
    ${phone ? `<div class="form-actions"><a class="btn secondary" href="${esc(f.uri)}">In Authenticator-App öffnen</a></div>${key}
      <details><summary>QR-Code für ein anderes Gerät</summary>${qr}</details>`
    : `${qr}<details><summary>QR-Code geht nicht? Schlüssel von Hand eingeben</summary>${key}</details>`}
    <form id="twofa-form">${codeInput()}<p class="error" role="alert"></p>
      <div class="form-actions"><button class="btn" type="submit">Aktivieren</button><button class="btn ghost" type="button" data-2fa-cancel>Abbrechen</button></div>
      <p class="small muted">Andere Geräte, auf denen du angemeldet bist, werden dabei abgemeldet.</p></form>`;
  body.querySelector('[data-copykey]').addEventListener('click', () => copyText(f.secret, document.getElementById('twofa-key')));
  body.querySelector('[data-2fa-cancel]').addEventListener('click', () => reload());
  bindForm(document.getElementById('twofa-form'), async (d) => {
    await api('/2fa/confirm', { method: 'POST', body: { id: f.id, code: d.code } });
    await refreshMe();
    toast('Zwei-Faktor-Anmeldung ist aktiv.');
    reload();
  });
}

// ---------- Zweites Elternteil ----------
function otherParents(c) {
  const list = (c.parents || []).filter((p) => !p.me);
  const mine = (c.parents || []).find((p) => p.me && p.link_id);
  if (!list.length) return '';
  return `<div class="co-parents">${list.map((p) => `<span class="small">${icon('user')}${c.own ? 'Zweites Elternteil' : 'Elternteil'}: ${esc(p.name)}
      ${p.status === 'pending' ? badge('pending') : ''}${c.own ? `<button type="button" class="link-btn" data-unlink="${p.link_id}" data-text="${esc(`Verknüpfung von ${p.name} mit ${c.name} entfernen?`)}">Entfernen</button>` : ''}</span>`).join('')}
    ${mine ? `<button type="button" class="link-btn small" data-unlink="${mine.link_id}" data-text="${esc(`Dich selbst von ${c.name} lösen? Du kannst das Kind dann nicht mehr buchen.`)}">Verknüpfung lösen</button>` : ''}</div>`;
}

function bindChildParents() {
  $app.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm(b.dataset.text)) return;
    try { await api(`/child-links/${b.dataset.unlink}`, { method: 'DELETE' }); await refreshMe(); toast('Verknüpfung entfernt.'); viewProfile(); } catch (e) { toast(e.message); }
  }));
  $app.querySelectorAll('[data-invitechild]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const inv = await api(`/children/${b.dataset.invitechild}/invite`, { method: 'POST' });
      const url = `${location.origin}${location.pathname}#/kind?code=${inv.token}`;
      const text = `Hallo! Mit diesem Link verknüpfst du dein Elterntaxi-Konto mit ${b.dataset.name}. Dann können wir beide buchen und austragen:`;
      const box = b.closest('details').querySelector('[data-invitebox]');
      box.innerHTML = `<div class="copy-row"><input value="${esc(url)}" readonly aria-label="Einladungslink"><button class="btn secondary" type="button" data-copy>Kopieren</button></div>
        <div class="form-actions"><a class="btn wa small" href="https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}" target="_blank" rel="noopener">${icon('note')}Per WhatsApp schicken</a>
          ${navigator.share ? `<button class="btn ghost small" type="button" data-share>${icon('share')}Teilen …</button>` : ''}</div>
        <p class="small muted">Gilt einmal und bis ${esc(new Date(inv.expires_at).toLocaleDateString('de-DE'))}. Schick ihn nur direkt an diese Person.</p>`;
      box.querySelector('[data-copy]').addEventListener('click', () => copyText(url, box.querySelector('input')));
      const sh = box.querySelector('[data-share]');
      if (sh) sh.addEventListener('click', () => navigator.share({ text, url }).catch(() => {}));
      b.textContent = 'Neuen Link erstellen';
    } catch (e) { toast(e.message); }
    b.disabled = false;
  }));
}

// Der Einladungscode übersteht Registrierung und E-Mail-Bestätigung im Browser-Speicher
const INVITE_KEY = 'elterntaxi-kind-einladung';
let inviteCode = null;
function savedInvite() {
  try { return inviteCode || localStorage.getItem(INVITE_KEY); } catch (e) { return inviteCode; }
}
function saveInvite(code) {
  inviteCode = code;
  try { if (code) localStorage.setItem(INVITE_KEY, code); else localStorage.removeItem(INVITE_KEY); } catch (e) { /* kein Speicher */ }
}

async function viewChildInvite() {
  const raw = new URLSearchParams(location.hash.split('?')[1] || '').get('code') || '';
  const code = /^[0-9a-f]{64}$/.test(raw) ? raw : null;
  const page = (html) => { $app.innerHTML = `${pageHead('Einladung zu einem Kind')}<div class="card" style="max-width:560px">${html}</div>`; };
  if (!code) { saveInvite(null); page('<p>Der Link ist unvollständig. Bitte lass ihn dir noch einmal schicken.</p>'); return; }
  if (!state.user) {
    saveInvite(code);
    page(`<p>Jemand möchte ein Kind im Elterntaxi mit deinem Konto verknüpfen, damit ihr es beide buchen und austragen könnt.</p>
      <p class="muted small">Melde dich an oder registriere dich. Danach geht es hier weiter.</p>
      <div class="form-actions"><a class="btn" href="#/">${icon('login')}Anmelden</a><a class="btn secondary" href="#/registrieren">${icon('userPlus')}Registrieren</a></div>`);
    return;
  }
  saveInvite(null); // Nur einmal hierher leiten, auch wenn der Link nicht mehr gilt
  let inv;
  try { inv = await api('/child-invite/info', { method: 'POST', body: { code } }); } catch (e) { page(`<p>${esc(e.message)}</p>`); return; }
  if (inv.own) { page(`<p>Das ist dein eigener Link für ${esc(inv.child)}. Schick ihn dem anderen Elternteil.</p><p><a href="#/profil">Zum Profil</a></p>`); return; }
  page(`<p><strong>${esc(inv.invited_by)}</strong> lädt dich ein, <strong>${esc(inv.child)}</strong> mit deinem Konto zu verknüpfen.</p>
    <p>Danach prüfen zwei Admins die Verknüpfung. Sobald sie freigegeben ist, könnt ihr ${esc(inv.child)} beide buchen und austragen und bekommt beide die Nachrichten.</p>
    <p class="muted small">Hast du ${esc(inv.child)} schon selbst angelegt? Dann bitte einen Admin, den doppelten Eintrag zu deaktivieren.</p>
    <form id="accept"><p class="error" role="alert"></p><div class="form-actions"><button class="btn" type="submit">Annehmen</button><a class="btn ghost" href="#/">Nicht jetzt</a></div></form>`);
  bindForm(document.getElementById('accept'), async () => {
    await api('/child-invite/accept', { method: 'POST', body: { code } });
    toast('Angenommen. Jetzt prüfen zwei Admins die Verknüpfung.');
    location.hash = '#/profil';
  });
}

// ---------- Start ----------
(async function init() {
  try {
    state.stops = await api('/stops');
    state.stops.forEach((s) => { state.stopById[s.id] = s; });
    await refreshMe();
  } catch (e) { state.loadError = e.message; toast(e.message); }
  render();
}());
