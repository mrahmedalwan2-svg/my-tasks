// sw.js: lets the app open when there is no connection.
// It always tries the network first, so you get the newest version whenever you
// are online, and falls back to the copy saved from your last visit when you are not.
// It only handles this app's own files. Requests to GitHub are left alone.

const CACHE = 'my-tasks-v1';
const APP_FILES = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/model.js', 'js/store.js', 'js/github.js', 'js/dom.js', 'js/qr.js', 'js/mail.js',
  'js/vendor/qrcode.js', 'js/vendor/msgreader.js', 'js/vendor/postal-mime.js',
  'icons/favicon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    try { const cache = await caches.open(CACHE); await cache.addAll(APP_FILES); } catch (e) { /* will fill up as files are used */ }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE && key.startsWith('my-tasks-')) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scope)) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) { const cache = await caches.open(CACHE); cache.put(req, res.clone()); }
      return res;
    } catch (e) {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') { const page = await caches.match(scope, { ignoreSearch: true }) || await caches.match(scope + 'index.html'); if (page) return page; }
      throw e;
    }
  })());
});
