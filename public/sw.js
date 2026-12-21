// Service Worker: macht die Seite installierbar, hält eine Kopie für schlechten Empfang bereit
// und zeigt Push-Benachrichtigungen an.
// Strategie "erst Netz, dann Kopie": Nach einem Update sieht man sofort die neue Version.
const CACHE = 'elterntaxi-v2';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'api.js', 'config.js', 'rechtliches.js', 'favicon.svg', 'manifest.webmanifest',
  'vendor/leaflet/leaflet.css', 'vendor/leaflet/leaflet.js', 'vendor/supabase.js', 'vendor/qrcode.js', 'vendor/figtree/wght.css'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Nur eigene Dateien; Datenbank (Supabase) und Kartenkacheln gehen immer direkt ins Netz
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  // no-cache: beim Server nachfragen, ob es etwas Neues gibt. GitHub Pages erlaubt dem Browser sonst,
  // Dateien 10 Minuten lang ungeprüft weiterzuverwenden – dann mischen sich nach einem Update alte und neue.
  e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true })
    .then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))));
});

// ---------- Push-Benachrichtigungen ----------
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Elterntaxi Jachenau', {
    body: d.body || '',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: d.tag || undefined,
    data: { url: d.url || './#/meine' },
    lang: 'de',
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL(e.notification.data && e.notification.data.url || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      if (c.url.startsWith(self.registration.scope)) { c.navigate(target).catch(() => {}); return c.focus(); }
    }
    return self.clients.openWindow(target);
  }));
});
