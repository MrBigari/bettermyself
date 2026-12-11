// Service worker di The Arena
// Strategia "prima la rete": scarica sempre la versione più recente dal server
// e usa la copia salvata solo quando sei offline. Così non resti mai bloccato
// su una versione vecchia del sito dopo un aggiornamento.
const CACHE = 'arena-v3';
const SHELL = ['./', './index.html', './concepts.json', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  // Solo GET dello stesso sito: Supabase, font e CDN passano direttamente in rete
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req).then(r => r || caches.match('./index.html')))
  );
});

// ── Notifiche push: il promemoria serale inviato da GitHub Actions ──
self.addEventListener('push', e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (_) { data = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(data.title || '⚔️ The Arena', {
    body: data.body || 'Non hai ancora scritto la tua entry di oggi.',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: 'arena-reminder',          // una nuova notifica sostituisce la precedente
    data: { url: data.url || './?scrivi=1' }
  }));
});

// Tocco sulla notifica: riporta in primo piano l'app se è aperta, altrimenti la apre
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './?scrivi=1', self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) { open.postMessage({ type: 'scrivi' }); return open.focus(); }   // app già aperta: porta alla scrittura
    return clients.openWindow(url);                                           // app chiusa: la apre già sulla scrittura
  }));
});
