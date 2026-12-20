// reminders.js: lets this device get a notification when tasks are due.
//
// A web page cannot notify you while it is closed. So the notification is sent by a
// small scheduled job in your private data repo (the files for it are in the
// reminders folder of the app repo). This file only tells that job where to send:
//   1. the browser gives this device an address for notifications,
//   2. the app saves that address as a small file in push/subs/ of the data repo,
//   3. the job reads those files every morning and sends what is due and what is late.
// Turning reminders off removes the file and the address.

import * as M from './model.js';
import * as store from './store.js';

const KEY = 'mytasks.push';                        // { id, endpoint, time } on this device
const PUBLIC_KEY = 'push/public-key.txt';
const JOB = '.github/workflows/reminders.yml';
const fileOf = (id) => `push/subs/${id}.json`;

function read() { try { const j = JSON.parse(localStorage.getItem(KEY)); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } }
function write(j) { try { if (j && Object.keys(j).length) localStorage.setItem(KEY, JSON.stringify(j)); else localStorage.removeItem(KEY); } catch (e) { /* private mode */ } }

export const supported = () => typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const permission = () => (supported() ? Notification.permission : 'unsupported');
export const isOn = () => !!read().endpoint;
export const knownTime = () => read().time || '';

function deviceId() {
  const s = read();
  if (s.id) return s.id;
  const id = M.uid('d');
  write({ ...s, id });
  return id;
}

function bytesOf(b64url) {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
  const raw = atob((b64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function textOf(buf) {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function worker() {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, no) => setTimeout(() => no(new Error('The app is still getting ready on this device. Reload the page and try again.')), 8000)),
  ]);
}

async function subscribe(reg, key) {
  let sub = await reg.pushManager.getSubscription();
  // An address made for another key cannot be used by this repo's job: make a new one.
  const made = sub && sub.options && sub.options.applicationServerKey ? textOf(sub.options.applicationServerKey) : '';
  if (sub && made !== key) { try { await sub.unsubscribe(); } catch (e) { /* replaced below */ } sub = null; }
  if (!sub) {
    try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(key) }); }
    catch (e) { throw new Error('This browser could not set up notifications. Check the connection, or try another browser on this device.'); }
  }
  return sub;
}

async function record(sub) {
  const j = sub.toJSON();
  if (!j || !j.endpoint || !j.keys) throw new Error('This browser gave no address for notifications.');
  const id = deviceId();
  const kind = store.device();
  await store.writeText(fileOf(id), `${JSON.stringify({ endpoint: j.endpoint, keys: j.keys, device: kind, createdAt: new Date().toISOString() }, null, 1)}\n`, `Reminders on for this ${kind}`);
  write({ ...read(), id, endpoint: j.endpoint });
}

export async function turnOn() {
  if (!supported()) throw new Error('This browser cannot receive notifications.');
  if (!store.connected()) throw new Error('Connect GitHub first. Reminders are sent from your data repo.');
  const answer = await Notification.requestPermission();
  if (answer !== 'granted') throw new Error('Notifications are blocked for this page. Allow them in the browser settings for this site, then try again.');
  const key = await store.readText(PUBLIC_KEY);
  if (!key || !key.text.trim()) throw new Error('Your data repo has no reminder job yet. The steps are in the reminders folder of the app repo.');
  const reg = await worker();
  await record(await subscribe(reg, key.text.trim()));
}

// The device stops listening first, so it is off even if GitHub cannot be reached
// right now. The job removes the leftover file by itself on its next run.
export async function turnOff() {
  const s = read();
  try { if (supported()) { const sub = await (await worker()).pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } } catch (e) { /* nothing to stop */ }
  write(s.id ? { id: s.id, time: s.time } : null);
  if (s.id && store.connected()) { try { await store.removePath(fileOf(s.id), `Reminders off for this ${store.device()}`); } catch (e) { /* cleaned up by the job */ } }
}

// On start: browsers sometimes change or drop the address. Put it right quietly.
export async function refresh() {
  const s = read();
  if (!s.endpoint || !supported() || !store.connected()) return;
  if (Notification.permission !== 'granted') { write({ id: s.id, time: s.time }); return; }
  try {
    const reg = await worker();
    const cur = await reg.pushManager.getSubscription();
    if (cur && cur.endpoint === s.endpoint) return;
    const key = await store.readText(PUBLIC_KEY);
    if (!key || !key.text.trim()) return;
    await record(await subscribe(reg, key.text.trim()));
  } catch (e) { /* tried again on the next visit */ }
}

/* ---------- when the job runs ---------- */

// The job's daily time, read from its "cron" line (minute, hour, in UTC).
export function cronClock(yaml) {
  const m = /^[ \t-]*cron:\s*['"]?\s*(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+(\S+?)\s*['"]?\s*(?:#.*)?$/m.exec(String(yaml || ''));
  if (!m) return null;
  const min = Number(m[1]), hour = Number(m[2]);
  if (min > 59 || hour > 23) return null;
  return { hour, min, everyDay: m[3] === '*' };
}
// That time on this device's clock, like 8:30.
export function localClock(utc, day = new Date()) {
  const d = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), utc.hour, utc.min));
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
}
export async function dailyTime() {
  try {
    const f = await store.readText(JOB);
    const c = f && cronClock(f.text);
    const time = c ? localClock(c) : '';
    if (time) write({ ...read(), time });
    return time;
  } catch (e) { return ''; }
}
