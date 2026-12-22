// sw.js: lets the app open when there is no connection, and shows reminders.
// It always tries the network first, so you get the newest version whenever you
// are online, and falls back to the copy saved from your last visit when you are not.
// It only handles this app's own files. Requests to GitHub are left alone. The word list
// for Correct (js/vendor/words-en.txt) is not fetched in advance: it is saved the first time
// Correct uses it, so spelling can be checked offline after that.
// A reminder arrives here from the job in your data repo, also while the app is closed.

const CACHE = 'my-tasks-v11';
const PAGE_VERSION = 11;   // pages answer with their own number: see start() in js/app.js
const APP_FILES = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest',
  'js/app.js', 'js/today.js', 'js/agenda.js', 'js/views.js', 'js/parts.js', 'js/brand.js', 'js/model.js', 'js/store.js', 'js/github.js', 'js/dom.js', 'js/qr.js', 'js/mail.js', 'js/mail-read.js', 'js/mail-worker.js', 'js/correct.js', 'js/spell.js', 'js/fields.js', 'js/smart.js', 'js/theme.js', 'js/cmdk.js', 'js/reminders.js',
  'js/vendor/qrcode.js', 'js/vendor/msgreader.js', 'js/vendor/postal-mime.js',
  'icons/favicon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png', 'icons/badge-96.png'];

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
    // The reload is started and not waited for: it can only be answered once this step is over.
    if (upgraded) for (const page of await self.clients.matchAll({ type: 'window' })) if (!(await isCurrent(page))) page.navigate(page.url).catch(() => { /* it updates on its next load */ });
  })());
});

function isCurrent(page) {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(false), 1500);
    ch.port1.onmessage = (e) => { clearTimeout(t); resolve(!!(e.data && e.data.v >= PAGE_VERSION)); };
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

/* ---------- reminders ---------- */

// The job sends { title, body, tag, url }. Whatever arrives, something is shown:
// browsers expect a visible notification for every message.
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { try { d = { body: event.data.text() }; } catch (e2) { d = {}; } }
  if (!d || typeof d !== 'object') d = {};
  const title = typeof d.title === 'string' && d.title ? d.title.slice(0, 120) : 'My Tasks';
  const body = typeof d.body === 'string' ? d.body.slice(0, 600) : '';
  event.waitUntil(self.registration.showNotification(title, {
    body,
    tag: typeof d.tag === 'string' && d.tag ? d.tag.slice(0, 60) : 'my-tasks',
    renotify: true,
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-96.png',
  }));
});

// A tap opens the app on today's tasks: the open page if there is one, else a new one.
// It always opens this app's own address, never one that came with the message.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const page = pages.find((p) => p.url.startsWith(scope));
    if (page) {
      try { await page.focus(); page.postMessage({ type: 'show', view: 'today' }); return; } catch (e) { /* open a new one */ }
    }
    await self.clients.openWindow(`${scope}#today`);
  })());
});
