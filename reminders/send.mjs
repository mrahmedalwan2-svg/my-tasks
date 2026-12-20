// Sends the My Tasks reminders to the devices that turned them on in the app.
// It is run by .github/workflows/reminders.yml, on GitHub's computers, not on yours.
//
//   node .github/reminders/send.mjs daily     what is due today and what is late (nothing is sent on a quiet day)
//   node .github/reminders/send.mjs welcome   a short "reminders are on" message to the devices named in CHANGED
//
// Each device is a small file in push/subs/. The message is encrypted for that device:
// the notification service that carries it cannot read it.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const ROOT = process.env.DATA_DIR || '.';
const SUBS = path.join(ROOT, 'push', 'subs');
const TZ = process.env.REMIND_TZ || 'UTC';
const APP_URL = process.env.APP_URL || '';

// Today's date (YYYY-MM-DD) where you live, not where GitHub's computer is.
export function todayIn(tz, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// The reminder for one day, or null when nothing is due or late.
export function buildMessage(data, today, url = APP_URL) {
  const open = Object.values((data && data.tasks) || {}).filter((t) => t && !t.gone && t.status !== 'done' && typeof t.title === 'string');
  const prio = (t) => { const p = Number(t.priority) || 0; return p > 0 ? 1 : p < 0 ? -1 : 0; };
  const due = open.filter((t) => t.due === today).sort((a, b) => prio(b) - prio(a) || (a.createdAt || 0) - (b.createdAt || 0));
  const late = open.filter((t) => t.due && t.due < today).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : prio(b) - prio(a)));
  if (!due.length && !late.length) return null;
  const head = [];
  if (due.length) head.push(`${due.length} due today`);
  if (late.length) head.push(`${late.length} late`);
  const lines = [...due.map((t) => `Today: ${t.title}`), ...late.map((t) => `Late: ${t.title}`)];
  const shown = lines.slice(0, 4).map((s) => (s.length > 90 ? `${s.slice(0, 87)}...` : s));
  if (lines.length > shown.length) shown.push(`and ${lines.length - shown.length} more`);
  return { title: `My Tasks: ${head.join(', ')}`, body: shown.join('\n'), tag: `due-${today}`, url };
}

export async function run(mode, env = process.env) {
  // Load the sender and the keys first, so a broken setup shows as a failed run even on a quiet day.
  const require = createRequire(path.join(env.SENDER_DIR || process.cwd(), 'x.js'));
  const webpush = require('web-push');
  const pub = fs.readFileSync(path.join(ROOT, 'push', 'public-key.txt'), 'utf8').trim();
  const priv = fs.readFileSync(path.join(ROOT, 'push', 'private-key.txt'), 'utf8').trim();
  webpush.setVapidDetails(env.VAPID_SUBJECT || APP_URL || 'https://github.com', pub, priv);

  const all = fs.existsSync(SUBS) ? fs.readdirSync(SUBS).filter((f) => f.endsWith('.json')) : [];
  let targets = all;
  let payload;
  if (mode === 'welcome') {
    const changed = String(env.CHANGED || '').split('\n').map((s) => path.basename(s.trim())).filter(Boolean);
    targets = all.filter((f) => changed.includes(f));
    payload = { title: 'My Tasks: reminders are on', body: 'This device gets a reminder in the morning when tasks are due or late.', tag: 'welcome', url: APP_URL };
  } else {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'active.json'), 'utf8'));
    payload = buildMessage(data, todayIn(TZ));
    if (!payload) { console.log('Nothing is due or late today. No reminder sent.'); return { sent: 0, gone: 0, failed: 0 }; }
  }
  if (!targets.length) { console.log('No device to notify.'); return { sent: 0, gone: 0, failed: 0 }; }

  let sent = 0, gone = 0, failed = 0;
  for (const f of targets) {
    let sub;
    try { sub = JSON.parse(fs.readFileSync(path.join(SUBS, f), 'utf8')); if (!sub.endpoint || !sub.keys) throw new Error('incomplete'); }
    catch (e) { failed++; console.log(`${f}: could not be read, skipped`); continue; }
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, JSON.stringify(payload), { TTL: mode === 'welcome' ? 900 : 12 * 3600, urgency: 'high' });
      sent++;
      console.log(`${f}: sent (${sub.device || 'device'})`);
    } catch (e) {
      const code = e && e.statusCode;
      if (code === 404 || code === 410) { fs.rmSync(path.join(SUBS, f)); gone++; console.log(`${f}: this device no longer takes notifications, removed`); }
      else { failed++; console.log(`${f}: not sent (${code || ''} ${String((e && e.body) || (e && e.message) || e).replace(/\s+/g, ' ').slice(0, 200)})`); }
    }
  }
  console.log(`Sent ${sent}, removed ${gone}, failed ${failed}.`);
  return { sent, gone, failed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv[2] === 'welcome' ? 'welcome' : 'daily').then((r) => { if (r.failed) process.exitCode = 1; }).catch((e) => { console.error(`Reminders could not run: ${e.message}`); process.exitCode = 1; });
}
