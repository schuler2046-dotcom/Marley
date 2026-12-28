// Cached nur die App selbst, nie die Daten. Bei Änderungen die Version hochzählen.
const CACHE = 'marley-v10';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'core.js', 'store.js', 'firebase-config.js', 'manifest.json', 'icons/icon-180.png', 'icons/icon-192.png'];
const SDK = ['app', 'firestore', 'auth'].map(n => `https://www.gstatic.com/firebasejs/10.12.2/firebase-${n}.js`);

self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll([...FILES, ...SDK].map(u => new Request(u, { cache: 'no-cache' })))).then(() => self.skipWaiting())));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('marley-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const own = url.origin === location.origin, sdk = url.hostname === 'www.gstatic.com';
  if (e.request.method !== 'GET' || !(own || sdk)) return;
  // Sofort aus dem Cache, im Hintergrund aktualisieren.
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: own });
    const net = fetch(e.request, own ? { cache: 'no-cache' } : {}).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});
