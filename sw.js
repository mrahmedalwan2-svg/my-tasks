// sw.js: lets the app open when there is no connection.
// It always tries the network first, so you get the newest version whenever you
// are online, and falls back to the copy saved from your last visit when you are not.
// It only handles this app's own files. Requests to GitHub are left alone.

const CACHE = 'my-tasks-v2';
const APP_FILES = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/views.js', 'js/parts.js', 'js/charts.js', 'js/model.js', 'js/store.js', 'js/github.js', 'js/dom.js', 'js/qr.js', 'js/mail.js', 'js/mail-read.js', 'js/mail-worker.js',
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
    let upgraded = false;
    for (const key of await caches.keys()) if (key !== CACHE && key.startsWith('my-tasks-')) { await caches.delete(key); upgraded = true; }
    await self.clients.claim();
    // After an update, a page still running the earlier version is reloaded, so two
    // versions never save side by side. Pages already on this version answer and are left alone.
    if (upgraded) for (const page of await self.clients.matchAll({ type: 'window' })) if (!(await isCurrent(page))) { try { await page.navigate(page.url); } catch (e) { /* it updates on its next load */ } }
  })());
});

function isCurrent(page) {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(false), 1500);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(!!(e.data && e.data.v >= 2)); };
    try { page.postMessage({ type: 'version?' }, [ch.port2]); } catch (e) { clearTimeout(t); resolve(true); }
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scope)) return;
  event.respondWith((async () => {
    try {
      // Ask the server every time, so an update shows on the next load and not ten minutes later.
      const res = await fetch(req.mode === 'navigate' ? url.href : req, { cache: 'no-cache' });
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
