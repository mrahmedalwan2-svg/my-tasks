// Checks the reminder sender (reminders/send.mjs) without touching the network:
// a stand-in for the notification library records what would be sent.
// Run: node tests/reminders.test.mjs
// One extra check uses the real web-push library when it is installed (set WEBPUSH_DIR to its folder).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'reminders', 'send.mjs');
const { buildMessage, todayIn } = await import(SCRIPT);

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`FAIL  ${name}\n      ${String(e.stack || e).split('\n').slice(0, 4).join('\n      ')}`); }
}

const T = '2026-12-21';
const task = (title, props = {}) => ({ title, status: 'todo', priority: 0, due: '', createdAt: 1, ...props });
const data = (list) => ({ v: 1, settings: { accounts: [] }, tasks: Object.fromEntries(list.map((t, i) => [`t${i}`, { id: `t${i}`, ...t }])) });

test('the date is taken where the owner lives, not where the server is', () => {
  assert.equal(todayIn('Asia/Tokyo', new Date('2026-12-20T14:59:00Z')), '2026-12-20');
  assert.equal(todayIn('Asia/Tokyo', new Date('2026-12-20T15:00:00Z')), '2026-12-21');
  assert.equal(todayIn('America/New_York', new Date('2026-12-21T04:59:00Z')), '2026-12-20');
  assert.equal(todayIn('UTC', new Date('2026-12-21T00:00:00Z')), '2026-12-21');
});

test('message: due today first (high priority first), then late (oldest first); done, deleted, undated and future tasks are left out', () => {
  const m = buildMessage(data([task('Low one', { due: T, priority: -1 }), task('High one', { due: T, priority: 1 }), task('Late new', { due: '2026-12-19' }), task('Late old', { due: '2026-12-01' }),
    task('Done', { due: T, status: 'done' }), { gone: 'deleted', updatedAt: 5 }, task('No date'), task('Future', { due: '2026-12-25' }), task('Waiting today', { due: T, status: 'waiting' })]), T, 'https://example.test/app/');
  assert.equal(m.title, 'My Tasks: 3 due today, 2 late');
  assert.equal(m.body, 'Today: High one\nToday: Waiting today\nToday: Low one\nLate: Late old\nand 1 more');
  assert.equal(m.tag, 'due-2026-12-21');
  assert.equal(m.url, 'https://example.test/app/');
});

test('message: only late, only today, nothing; a long title is cut', () => {
  assert.equal(buildMessage(data([task('A', { due: '2026-12-01' })]), T).title, 'My Tasks: 1 late');
  assert.equal(buildMessage(data([task('A', { due: T })]), T).title, 'My Tasks: 1 due today');
  assert.equal(buildMessage(data([task('A'), task('B', { due: '2027-01-01' })]), T), null);
  assert.equal(buildMessage({}, T), null);
  const long = buildMessage(data([task('x'.repeat(200), { due: T })]), T);
  assert.ok(long.body.length <= 90 && long.body.endsWith('...'));
});

// The stand-in library writes every call to a log file. An address containing "gone" answers 410, "boom" answers 500.
const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-sender-'));
fs.mkdirSync(path.join(fake, 'node_modules', 'web-push'), { recursive: true });
fs.writeFileSync(path.join(fake, 'node_modules', 'web-push', 'index.js'), `
const fs = require('fs'); const LOG = process.env.FAKE_LOG;
module.exports = {
  setVapidDetails(subject, pub, priv) { fs.appendFileSync(LOG, JSON.stringify({ vapid: [subject, pub.length, priv.length] }) + '\\n'); },
  async sendNotification(sub, payload, opts) {
    fs.appendFileSync(LOG, JSON.stringify({ to: sub.endpoint, payload: JSON.parse(payload), opts }) + '\\n');
    if (sub.endpoint.includes('gone')) { const e = new Error('gone'); e.statusCode = 410; throw e; }
    if (sub.endpoint.includes('boom')) { const e = new Error('server'); e.statusCode = 500; e.body = 'try later'; throw e; }
    return { statusCode: 201 };
  } };`);

function repo(tasks, subs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'data-'));
  fs.mkdirSync(path.join(dir, 'push', 'subs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'active.json'), JSON.stringify(data(tasks)));
  fs.writeFileSync(path.join(dir, 'push', 'public-key.txt'), `${'P'.repeat(87)}\n`);
  fs.writeFileSync(path.join(dir, 'push', 'private-key.txt'), `${'S'.repeat(43)}\n`);
  fs.writeFileSync(path.join(dir, 'push', 'subs', 'README.md'), 'x');
  for (const [name, endpoint] of Object.entries(subs)) fs.writeFileSync(path.join(dir, 'push', 'subs', `${name}.json`), JSON.stringify({ endpoint, keys: { p256dh: 'p', auth: 'a' }, device: 'phone' }));
  return dir;
}
function run(dir, mode, extra = {}) {
  const log = path.join(dir, 'calls.log');
  const r = spawnSync('node', [SCRIPT, mode], { encoding: 'utf8', env: { ...process.env, DATA_DIR: dir, SENDER_DIR: fake, FAKE_LOG: log, REMIND_TZ: 'Asia/Tokyo', APP_URL: 'https://example.test/app/', ...extra } });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  return { code: r.status, out: r.stdout + r.stderr, sends: calls.filter((c) => c.to), vapid: calls.filter((c) => c.vapid), subs: fs.readdirSync(path.join(dir, 'push', 'subs')).filter((f) => f.endsWith('.json')).sort() };
}
const today = todayIn('Asia/Tokyo');

test('daily: every device gets the reminder; the keys are loaded; no task name or address is printed', () => {
  const r = run(repo([task('Send the report', { due: today }), task('Old one', { due: '2020-01-01' })], { a: 'https://push.test/a', b: 'https://push.test/b' }), 'daily');
  assert.equal(r.code, 0, r.out);
  assert.equal(r.sends.length, 2);
  assert.equal(r.sends[0].payload.title, 'My Tasks: 1 due today, 1 late');
  assert.equal(r.sends[0].payload.url, 'https://example.test/app/');
  assert.deepEqual(r.sends[0].opts, { TTL: 43200, urgency: 'high' });
  assert.deepEqual(r.vapid[0].vapid, ['https://example.test/app/', 87, 43]);
  assert.ok(!r.out.includes('Send the report') && !r.out.includes('push.test'), `the log names no task and no address: ${r.out}`);
  assert.match(r.out, /Sent 2, removed 0, failed 0\./);
});

test('daily: a quiet day sends nothing', () => {
  const r = run(repo([task('Later', { due: '2099-01-01' }), task('No date')], { a: 'https://push.test/a' }), 'daily');
  assert.equal(r.code, 0);
  assert.equal(r.sends.length, 0);
  assert.ok(r.out.includes('Nothing is due or late today'));
});

test('a device that turned notifications off is removed; the others still get theirs', () => {
  const r = run(repo([task('Due', { due: today })], { a: 'https://push.test/gone', b: 'https://push.test/b' }), 'daily');
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(r.subs, ['b.json']);
  assert.match(r.out, /Sent 1, removed 1, failed 0\./);
});

test('a failed send is reported and fails the run, and the device is kept', () => {
  const r = run(repo([task('Due', { due: today })], { a: 'https://push.test/boom', b: 'https://push.test/b' }), 'daily');
  assert.equal(r.code, 1);
  assert.deepEqual(r.subs, ['a.json', 'b.json']);
  assert.match(r.out, /Sent 1, removed 0, failed 1\./);
});

test('welcome: only the device that just turned reminders on gets the message', () => {
  const r = run(repo([task('Due', { due: today })], { a: 'https://push.test/a', b: 'https://push.test/b' }), 'welcome', { CHANGED: 'push/subs/b.json\npush/subs/README.md' });
  assert.equal(r.code, 0, r.out);
  assert.equal(r.sends.length, 1);
  assert.equal(r.sends[0].to, 'https://push.test/b');
  assert.equal(r.sends[0].payload.title, 'My Tasks: reminders are on');
  assert.equal(r.sends[0].opts.TTL, 900);
  const none = run(repo([], { a: 'https://push.test/a' }), 'welcome', { CHANGED: '' });
  assert.equal(none.code, 0);
  assert.equal(none.sends.length, 0);
  assert.ok(none.out.includes('No device to notify'));
});

test('a device file that cannot be read is skipped and reported', () => {
  const dir = repo([task('Due', { due: today })], { a: 'https://push.test/a' });
  fs.writeFileSync(path.join(dir, 'push', 'subs', 'broken.json'), '{ not json');
  const r = run(dir, 'daily');
  assert.equal(r.code, 1);
  assert.equal(r.sends.length, 1);
  assert.match(r.out, /broken\.json: could not be read, skipped/);
});

test('a missing key file fails the run with a plain message', () => {
  const dir = repo([task('Due', { due: today })], { a: 'https://push.test/a' });
  fs.rmSync(path.join(dir, 'push', 'private-key.txt'));
  const r = run(dir, 'daily');
  assert.equal(r.code, 1);
  assert.ok(r.out.includes('Reminders could not run'));
});

// With the real library: the keys it makes are accepted, and a message is encrypted for a browser.
let webpush = null;
try { webpush = createRequire(path.join(process.env.WEBPUSH_DIR || process.cwd(), 'x.js'))('web-push'); } catch (e) { webpush = null; }
if (webpush) {
  test('the real library signs and encrypts a reminder for a browser', () => {
    const keys = webpush.generateVAPIDKeys();
    assert.equal(Buffer.from(keys.publicKey, 'base64url').length, 65, 'the public key is an uncompressed P-256 point');
    webpush.setVapidDetails('https://example.test/app/', keys.publicKey, keys.privateKey);
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/test-device', keys: { p256dh: ecdh.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
    const d = webpush.generateRequestDetails(sub, JSON.stringify(buildMessage(data([task('Due', { due: T })]), T)), { TTL: 60, urgency: 'high' });
    assert.equal(d.method, 'POST');
    assert.equal(d.endpoint, sub.endpoint);
    assert.match(d.headers.Authorization, /^vapid t=.+, k=.+/);
    assert.equal(d.headers['Content-Encoding'], 'aes128gcm');
    assert.equal(d.headers.Urgency, 'high');
    assert.ok(d.body.length > 100);
  });
} else console.log('  --  the real web-push library is not installed here: its check was skipped');

console.log(`\n${passed} reminder checks passed${process.exitCode ? ', SOME FAILED' : ''}`);
