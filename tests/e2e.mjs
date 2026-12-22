// End-to-end checks: drives the real page in a headless browser as a laptop and
// as a phone, against the stand-in GitHub server in mock-github.mjs.
// Run: node tests/e2e.mjs            (needs Playwright and Chrome on this computer)

import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startMock } from './mock-github.mjs';
import { startCheckers } from './mock-checkers.mjs';

const require = createRequire(process.env.NPM_TOOLS || '/opt/npm-tools/');
const { chromium } = require('playwright');
const sharp = require('sharp');

const SHOTS = process.env.SHOTS || path.join(os.tmpdir(), 'my-tasks-shots');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

let failed = 0, passed = 0;
// E2E_ONLY="first visit,accounts:" runs just the steps whose names contain one of these (for quick reruns).
const ONLY = (process.env.E2E_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
async function step(name, fn) {
  if (ONLY.length && !ONLY.some((o) => name.includes(o))) return;
  const t0 = Date.now();
  try { await fn(); passed++; console.log(`  ok  ${name}  (${Date.now() - t0} ms)`); }
  catch (e) { failed++; console.log(`FAIL  ${name}\n      ${String(e.stack || e.message || e).split('\n').slice(0, 6).join('\n      ')}`); }
}
function assert(cond, msg) { if (!cond) throw new Error('assert: ' + msg); }
async function until(fn, msg = '', timeout = 9000) {
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < timeout) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    await sleep(80);
  }
  throw new Error(`timed out waiting for: ${msg}${last instanceof Error ? ` (${last.message})` : ''}`);
}

const REPO = 'tester/my-tasks-data', TOKEN = 'github_pat_TESTTOKEN';
const mock = await startMock({ repo: REPO, token: TOKEN });
const checkers = await startCheckers();
const ORIGIN = new URL(mock.siteUrl).origin;
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--no-proxy-server'], env: { ...process.env, LC_ALL: 'C.UTF-8', LANG: 'C.UTF-8' } });

const problems = [];
async function device(name, opts) {
  const ctx = await browser.newContext({ bypassCSP: true, acceptDownloads: true, ...opts });
  await ctx.addInitScript(([api, fixApi]) => {
    localStorage.setItem('mytasks.api', api); localStorage.setItem('mytasks.poll', '600'); localStorage.setItem('mytasks.correct.api', fixApi);
    // A headless browser has no notification service to register with. This stands in for it:
    // it hands out an address, remembers it across reloads, and notes what the app asked for.
    if (window.PushManager) {
      const read = () => { try { return JSON.parse(localStorage.getItem('__push')); } catch (e) { return null; } };
      const wrap = (rec) => rec && ({ endpoint: rec.endpoint, options: { applicationServerKey: Uint8Array.from(atob(rec.key), (c) => c.charCodeAt(0)).buffer },
        toJSON() { return { endpoint: rec.endpoint, expirationTime: null, keys: { p256dh: 'BTESTp256dh', auth: 'TESTauth' } }; },
        async unsubscribe() { localStorage.removeItem('__push'); localStorage.setItem('__pushOff', String(Number(localStorage.getItem('__pushOff') || 0) + 1)); return true; } });
      PushManager.prototype.getSubscription = async function () { return wrap(read()); };
      PushManager.prototype.subscribe = async function (opts) {
        const bytes = new Uint8Array(opts.applicationServerKey.buffer || opts.applicationServerKey);
        const rec = { endpoint: `https://push.example.test/send/${Math.random().toString(36).slice(2)}`, key: btoa(String.fromCharCode(...bytes)), visible: opts.userVisibleOnly === true, keyBytes: bytes.length };
        localStorage.setItem('__push', JSON.stringify(rec));
        return wrap(rec);
      };
    }
    // Most checks start in the list. The Today screen, the board and the calendar have their own checks further down.
    if (!localStorage.getItem('mytasks.ui')) localStorage.setItem('mytasks.ui', JSON.stringify({ nav: 'list', view: 'all' }));
    try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__clip = t; } }, configurable: true }); } catch (e) { /* keep the real one */ }
  }, [mock.apiUrl, checkers.url]);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(`${name} page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR_|status of 4\d\d|status of 5\d\d/.test(m.text())) problems.push(`${name} console: ${m.text()}`); });
  return { ctx, page, name };
}
const laptop = await device('laptop', { viewport: { width: 1440, height: 900 } });
const phone = await device('phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });

const rowOf = (page, title) => page.locator('.row', { has: page.locator('.row-title', { hasText: title }) });
// Show one account: a row of names on a computer, a small menu on a phone.
async function acctFilter(page, name) {
  if (await page.locator('.atab:visible').count()) { await page.locator('.atab', { hasText: name }).click(); return; }
  await page.click('#acct-pick');
  await page.locator('.menu .menu-item', { hasText: name }).click();
}
const cardOf = (page, title) => page.locator('.card', { has: page.locator('.card-title', { hasText: title }) });
const remote = () => mock.json('active.json');
// A damaged "Outlook" file built from a seed. With seed 22 the reader never finishes on it.
function damagedMsg(seed, size = 90000) {
  const out = Buffer.alloc(size + 8);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(out);
  let x = seed >>> 0 || 1;
  for (let i = 8; i < out.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; out[i] = x & 255; }
  return out;
}
const remoteTask = (title) => Object.values((remote() || { tasks: {} }).tasks).find((t) => t.title === title);
const pill = (page) => page.locator('#sync-btn .sync-text').textContent();
const synced = (page) => until(async () => (await pill(page)) === 'Synced' && !(await page.evaluate(async () => (await import('./js/store.js')).isDirty())), 'synced');
async function add(page, title) { await page.fill('#add-input', title); await page.press('#add-input', 'Enter'); await until(() => rowOf(page, title).count(), `row "${title}"`); }
async function nav(page, key) {
  const on = await page.evaluate((k) => { const b = [...document.querySelectorAll(`.nav-b[data-nav="${k}"]`)].find((x) => x.offsetParent !== null); return !!b && b.classList.contains('is-on'); }, key);
  if (!on) await page.locator(`.nav-b[data-nav="${key}"]:visible`).first().click();
  await until(() => page.evaluate((k) => !document.getElementById(`view-${k}`).hidden, key), `screen ${key}`);
}
async function view(page, v) { await nav(page, 'list'); await page.click(`.tab[data-view="${v}"]`); }
const bandLine = (page) => page.locator('#today-line').textContent();
async function openTask(page, title) { await rowOf(page, title).locator('.row-main').click(); await until(() => page.locator('#detail-col.is-open .d-title').count(), 'task page'); }
async function closeTask(page) { await page.locator('.d-close').click(); await until(async () => !(await page.locator('#detail-col.is-open').count()), 'task page closed'); }
const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });

/* ---------- sample files ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-files-'));
const files = {
  docx: path.join(tmp, 'Method statement Rev 2.docx'),
  msg: path.join(tmp, 'RE Method comments.msg'),
  png: path.join(tmp, 'site photo.png'),
  pdf: path.join(tmp, 'Lab report (final).pdf'),
};
// A file with an Arabic name is passed to the page as bytes (this test computer's file system has no Unicode names).
const arabic = { name: 'تقرير المختبر.txt', mimeType: 'text/plain', buffer: Buffer.from('نتيجة الفحص: مطابق\n') };
const original = (key) => (key === 'ar' ? arabic.buffer : fs.readFileSync(files[key]));
const nameOf = (key) => (key === 'ar' ? arabic.name : path.basename(files[key]));
fs.writeFileSync(files.docx, Buffer.concat([Buffer.from('PK\x03\x04'), crypto.randomBytes(230000)]));
fs.writeFileSync(files.msg, Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), crypto.randomBytes(90000)]));
await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 204, g: 0, b: 0 } } }).png().toFile(files.png);
fs.writeFileSync(files.pdf, '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

/* ---------- the checks ---------- */

await step('first visit: setup sheet opens; a wrong token and a wrong repo are explained', async () => {
  await laptop.page.goto(mock.siteUrl);
  await until(() => laptop.page.locator('.sheet-h h2', { hasText: 'Connect to GitHub' }).count(), 'setup sheet');
  const href = await laptop.page.locator('.steps a.btn').getAttribute('href');
  const u = new URL(href);
  assert(u.origin + u.pathname === 'https://github.com/settings/personal-access-tokens/new', 'token link target: ' + href);
  assert(u.searchParams.get('contents') === 'write' && u.searchParams.get('expires_in') === '366' && u.searchParams.get('name').length <= 40, 'token link parameters: ' + href);
  await shot(laptop.page, '01-laptop-setup');
  await laptop.page.fill('#s-repo', REPO); await laptop.page.fill('#s-token', 'wrong-token');
  await laptop.page.click('.setup button[type=submit]');
  await until(async () => /did not accept this token/.test(await laptop.page.locator('.form-msg').textContent()), 'bad token message');
  await laptop.page.fill('#s-repo', 'tester/other-repo'); await laptop.page.fill('#s-token', TOKEN);
  await laptop.page.click('.setup button[type=submit]');
  await until(async () => /cannot see tester\/other-repo/.test(await laptop.page.locator('.form-msg').textContent()), 'wrong repo message');
  await laptop.page.fill('#s-repo', ' https://github.com/tester/my-tasks-data.git ');
  await laptop.page.click('.setup button[type=submit]');
  await until(async () => !(await laptop.page.locator('.overlay').count()), 'sheet closes after connecting');
  await synced(laptop.page);
  assert(mock.state.files.size === 0, 'nothing is written to an empty repo before there is something to save');
});

await step('adding tasks saves them to the data repo; Today gives a due date', async () => {
  await nav(laptop.page, 'home');
  await laptop.page.locator('.welcome').waitFor();
  assert(await laptop.page.locator('#add-home').isHidden(), 'with no tasks at all, Today asks for the first one and nothing else');
  await view(laptop.page, 'all');
  await add(laptop.page, 'Just to have one');
  await nav(laptop.page, 'home');
  await add(laptop.page, 'Reply to the client about the test method');
  await laptop.page.evaluate(async () => { const st = await import('./js/store.js'); for (const t of Object.values(st.S.data.tasks)) if (t.title === 'Just to have one') st.deleteTask(t.id); });
  await view(laptop.page, 'all');
  await add(laptop.page, 'Check the month-end invoices');
  await until(() => remoteTask('Check the month-end invoices'), 'second task on GitHub');
  const a = remoteTask('Reply to the client about the test method');
  const today = await laptop.page.evaluate(async () => (await import('./js/model.js')).today());
  assert(a.due === today, 'task added from Today is due today');
  assert(remoteTask('Check the month-end invoices').due === '', 'task added from All has no date');
  await nav(laptop.page, 'home');
  assert((await laptop.page.locator('.lc.is-now em').textContent()) === '1' && (await bandLine(laptop.page)).startsWith('1 task due today'), 'Today counts it: ' + await bandLine(laptop.page));
  await nav(laptop.page, 'list');
  const text = mock.text('active.json');
  assert(text.split('\n').length >= 6 && text.endsWith('}}\n'), 'file is written one task per line');
});

let setupLink = '';
await step('the phone connects with the setup link, and the link is removed from the address', async () => {
  await laptop.page.click('#menu-btn');
  await laptop.page.locator('.menu-row', { hasText: 'Connect another device' }).click();
  await until(() => laptop.page.locator('.qr svg path').count(), 'QR code drawn');
  await shot(laptop.page, '02-laptop-connect-device');
  await laptop.page.locator('.sheet .btn', { hasText: 'Copy the link' }).click();
  setupLink = await until(() => laptop.page.evaluate(() => window.__clip), 'copied link');
  assert(setupLink.startsWith(mock.siteUrl + '#setup='), 'link shape: ' + setupLink.slice(0, 60));
  await laptop.page.locator('.sheet-h .icon-btn').click();
  await phone.page.goto(setupLink);
  await until(() => phone.page.locator('.sheet-h h2', { hasText: 'Connect this device?' }).count(), 'phone asks before connecting');
  assert(!(await phone.page.evaluate(() => location.hash)), 'token is no longer in the address bar');
  assert((await phone.page.locator('.ask-text').textContent()).includes(REPO), 'the question names the repo');
  await shot(phone.page, '03-phone-connect-question');
  await phone.page.locator('.sheet .btn-main').click();
  await view(phone.page, 'all');
  await until(() => rowOf(phone.page, 'Check the month-end invoices').count(), 'laptop tasks appear on the phone');
  await synced(phone.page);
});

await step('a change on the phone shows on the laptop without reloading', async () => {
  await openTask(phone.page, 'Check the month-end invoices');
  await phone.page.click('.seg-b[data-status="doing"]');
  await phone.page.fill('.comp-text', 'Asked finance for the order numbers');
  await phone.page.locator('.comp-row .btn-main').click();
  await until(() => phone.page.locator('.tl-text', { hasText: 'Asked finance for the order numbers' }).count(), 'update on the phone');
  await shot(phone.page, '04-phone-task');
  await until(() => rowOf(laptop.page, 'Check the month-end invoices').locator('.row-last', { hasText: 'Asked finance' }).count(), 'update reaches the laptop');
  await nav(laptop.page, 'home');
  await until(async () => (await laptop.page.locator('.key-b[data-status="doing"] b').textContent()) === '1', 'In progress count in the summary on the laptop');
  await nav(laptop.page, 'list');
  await phone.page.goBack();
  await until(async () => !(await phone.page.locator('#detail-col.is-open').count()), 'Back closes the task page on the phone');
});

await step('edits made on two devices while one is offline are both kept', async () => {
  const title = 'Reply to the client about the test method';
  await laptop.ctx.setOffline(true);
  await view(laptop.page, 'all');
  await openTask(laptop.page, title);
  await laptop.page.fill('#f-notes', 'Keep the first method as a screen. See clause 4.7.');
  await laptop.page.click('#f-more');
  await laptop.page.fill('#f-who', 'Sam');
  await laptop.page.locator('#f-who').blur();
  await until(async () => (await pill(laptop.page)) === 'Offline', 'laptop shows Offline');
  await shot(laptop.page, '05-laptop-offline-split');
  await openTask(phone.page, title);
  await phone.page.click('.seg-b[data-status="waiting"]');
  await phone.page.fill('.comp-text', 'Sent the reply, waiting for their answer');
  await phone.page.locator('.comp-row .btn-main').click();
  await synced(phone.page);
  await phone.page.goBack();
  await laptop.ctx.setOffline(false);
  await laptop.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await synced(laptop.page);
  const t = await until(() => { const x = remoteTask(title); return x && x.notes && x.status === 'waiting' ? x : null; }, 'merged task on GitHub');
  assert(t.notes === 'Keep the first method as a screen. See clause 4.7.' && t.waitingOn === 'Sam', 'laptop fields kept');
  assert(Object.values(t.updates).some((u) => u.text === 'Sent the reply, waiting for their answer'), 'phone update kept');
  await until(() => laptop.page.locator('.tl-text', { hasText: 'Sent the reply' }).count(), 'phone update shows in the open task on the laptop');
  await until(async () => (await laptop.page.locator('.seg-b.is-on[data-status]').getAttribute('data-status')) === 'waiting', 'status on the laptop follows the phone');
  assert((await laptop.page.inputValue('#f-notes')).includes('clause 4.7'), 'notes still in the field');
  await view(phone.page, 'waiting');
  await until(() => phone.page.locator('.sec-h', { hasText: 'Sam' }).count(), 'Waiting view groups by person on the phone');
  await shot(phone.page, '06-phone-waiting');
});

let taskId = '';
await step('attach Word, Outlook, picture, PDF and an Arabic-named file; bytes on GitHub are identical', async () => {
  const title = 'Reply to the client about the test method';
  taskId = remoteTask(title).id;
  await laptop.page.setInputFiles('#file-input', [files.docx, files.msg, files.png, files.pdf]);
  await until(async () => (await laptop.page.locator('.pend').count()) === 4, 'four files waiting');
  await laptop.page.setInputFiles('#file-input', [arabic]);
  await until(async () => (await laptop.page.locator('.pend').count()) === 5, 'five files waiting');
  await laptop.page.fill('.comp-text', 'Final method statement and the email with their comments');
  await laptop.page.locator('.composer .comp-row .btn-main').click();
  await until(async () => (await laptop.page.locator('.tl .file').count()) === 5, 'five files in the update', 20000);
  await synced(laptop.page);
  const t = remoteTask(title);
  const u = Object.values(t.updates).find((x) => x.text && x.text.startsWith('Final method'));
  assert(u && u.files.length === 5, 'update lists five files');
  for (const key of ['docx', 'msg', 'png', 'pdf', 'ar']) {
    const rec = u.files.find((f) => f.name === nameOf(key));
    assert(rec, 'record for ' + key);
    assert(rec.path.startsWith(`files/${taskId}/`) && /^[\x20-\x7e]+$/.test(rec.path), 'safe path: ' + rec.path);
    const stored = mock.state.files.get(rec.path);
    assert(stored && sha256(stored) === sha256(original(key)), 'bytes match for ' + key);
  }
  await shot(laptop.page, '07-laptop-task-with-files');
});

await step('the phone opens the picture and downloads the Word file and the Outlook email unchanged', async () => {
  const title = 'Reply to the client about the test method';
  await view(phone.page, 'all');
  await until(() => rowOf(phone.page, title).locator('.row-sub', { hasText: '5 files' }).count(), 'file count on the phone row');
  await openTask(phone.page, title);
  await phone.page.locator('.file', { hasText: 'site photo.png' }).click();
  await until(() => phone.page.evaluate(() => { const i = document.querySelector('.file-view img'); return i && i.complete && i.naturalWidth === 900; }), 'picture shown at full size');
  await shot(phone.page, '08-phone-picture');
  await phone.page.goBack();
  for (const key of ['docx', 'msg', 'ar']) {
    const name = nameOf(key);
    await until(async () => !(await phone.page.locator('.overlay').count()), 'sheet closed');
    await phone.page.locator('.file', { hasText: name }).click();
    const btn = phone.page.locator('.sheet .btn', { hasText: 'Download' });
    await until(() => btn.count(), 'Download button for ' + name);
    const [dl] = await Promise.all([phone.page.waitForEvent('download'), btn.click()]);
    assert(dl.suggestedFilename() === name, `download name: ${dl.suggestedFilename()}`);
    const got = fs.readFileSync(await dl.path());
    assert(sha256(got) === sha256(original(key)), 'downloaded bytes match for ' + key);
    await phone.page.goBack();
  }
  await until(async () => !(await phone.page.locator('.overlay').count()), 'sheet closed');
  await phone.page.goBack();
});

await step('if the usual download address fails, the file still comes through by its version id', async () => {
  const title = 'Reply to the client about the test method';
  mock.state.mode.rawDown = true;
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, bypassCSP: true, acceptDownloads: true });
  await ctx.addInitScript(([api, cfg]) => { localStorage.setItem('mytasks.api', api); localStorage.setItem('mytasks.poll', '600'); localStorage.setItem('mytasks.cfg', cfg); }, [mock.apiUrl, JSON.stringify({ repo: REPO, token: TOKEN })]);
  const page = await ctx.newPage();
  await page.goto(mock.siteUrl);
  await view(page, 'all');
  await openTask(page, title);
  await page.locator('.file', { hasText: nameOf('docx') }).click();
  const btn = page.locator('.sheet .btn', { hasText: 'Download' });
  await until(() => btn.count(), 'file loaded through the second address', 15000);
  const [dl] = await Promise.all([page.waitForEvent('download'), btn.click()]);
  assert(sha256(fs.readFileSync(await dl.path())) === sha256(original('docx')), 'bytes match');
  mock.state.mode.rawDown = false;
  await ctx.close();
});

await step('PDF opens in a tab with a fixed safe type', async () => {
  await laptop.page.locator('.file', { hasText: 'Lab report (final).pdf' }).click();
  const link = laptop.page.locator('.sheet a.btn', { hasText: 'Open' });
  await until(() => link.count(), 'Open link');
  const type = await laptop.page.evaluate(async () => { const a = document.querySelector('.sheet a.btn'); const r = await fetch(a.href); return (await r.blob()).type; });
  assert(type === 'application/pdf', 'type is ' + type);
  await laptop.page.locator('.sheet-h .icon-btn').click();
  await until(async () => !(await laptop.page.locator('.overlay').count()), 'sheet closed');
});

await step('search finds a task by update text and by file name', async () => {
  await laptop.page.click('#search-btn');
  await laptop.page.fill('#search-input', 'statement rev');
  await until(async () => (await laptop.page.locator('.row').count()) === 1 && (await rowOf(laptop.page, 'Reply to the client').count()) === 1, 'one hit by file name');
  await laptop.page.fill('#search-input', 'finance order');
  await until(async () => (await laptop.page.locator('.row').count()) === 1 && (await rowOf(laptop.page, 'Check the month-end invoices').count()) === 1, 'one hit by update text');
  await laptop.page.fill('#search-input', 'zzz-nothing');
  await until(() => laptop.page.locator('.empty-t', { hasText: 'Nothing matches' }).count(), 'empty result');
  await laptop.page.click('#search-close');
});

await step('text typed into a task can never run as code', async () => {
  const evil = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
  await add(laptop.page, evil);
  await openTask(laptop.page, evil);
  await laptop.page.fill('.comp-text', evil + ' https://example.com/a?b=1.');
  await laptop.page.locator('.composer .comp-row .btn-main').click();
  await until(() => laptop.page.locator('.tl-text a[href="https://example.com/a?b=1"]').count(), 'link made clickable, full stop left out');
  await sleep(300);
  assert((await laptop.page.evaluate(() => window.__xss)) === undefined, 'no script ran');
  assert((await rowOf(laptop.page, evil).locator('.row-title').textContent()) === evil, 'shown as plain text');
  assert((await laptop.page.locator('.tl-text a').getAttribute('rel')) === 'noopener noreferrer', 'links open safely');
  await until(() => rowOf(phone.page, evil).count(), 'reaches the phone as text');
  assert((await phone.page.evaluate(() => window.__xss)) === undefined, 'no script ran on the phone');
});

await step('deleting an update removes its files from the repo; deleting a task removes it everywhere', async () => {
  const title = 'Reply to the client about the test method';
  await view(laptop.page, 'all');
  await openTask(laptop.page, title);
  const before = [...mock.state.files.keys()].filter((k) => k.startsWith('files/')).length;
  assert(before === 5, 'five stored files before, got ' + before);
  await laptop.page.locator('.tl', { hasText: 'Final method' }).locator('.icon-btn').click();
  await laptop.page.locator('.menu-item', { hasText: 'Delete update' }).click();
  await until(() => laptop.page.locator('.ask-text', { hasText: '5 attached files' }).count(), 'warning counts the files');
  await laptop.page.locator('.sheet .btn-danger').click();
  await until(() => [...mock.state.files.keys()].filter((k) => k.startsWith('files/')).length === 0, 'files removed from the repo');
  await synced(laptop.page);
  const evil = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
  await openTask(laptop.page, evil);
  await laptop.page.locator('.d-more').click();
  await laptop.page.locator('.menu-item', { hasText: 'Delete task' }).click();
  await laptop.page.locator('.sheet .btn-danger').click();
  await until(async () => !(await rowOf(laptop.page, evil).count()), 'gone on the laptop');
  await until(async () => !(await rowOf(phone.page, evil).count()), 'gone on the phone');
  await until(() => { const t = Object.values(remote().tasks).find((x) => x.gone === 'deleted'); return !!t; }, 'delete marker on GitHub');
});

await step('a weekly task makes its next copy when finished, and Undo takes both back', async () => {
  await view(laptop.page, 'all');
  await add(laptop.page, 'Weekly status report');
  await openTask(laptop.page, 'Weekly status report');
  assert(await laptop.page.locator('#f-repeat').isHidden(), 'details most tasks do not use wait behind one button');
  await laptop.page.click('#f-more');
  assert(await laptop.page.locator('#f-more').isHidden(), 'the button goes once they show');
  await laptop.page.selectOption('#f-repeat', 'weekly');
  const M = await laptop.page.evaluate(async () => { const m = await import('./js/model.js'); const t = m.today(); return { today: t, next: m.nextDue(t, 'weekly', t), after: m.addDays(t, 14) }; });
  await laptop.page.fill('#f-due', M.today);
  await laptop.page.locator('#f-due').blur();
  await closeTask(laptop.page);
  await rowOf(laptop.page, 'Weekly status report').locator('.tick').click();
  // The tick plays for a moment before it is saved, so wait for the message that it was.
  await until(() => laptop.page.locator('.toast span', { hasText: 'The next one is due' }).count(), 'finished, with the next copy made');
  await until(async () => (await rowOf(laptop.page, 'Weekly status report').count()) === 1, 'one open copy in All');
  await synced(laptop.page);
  const copies = Object.values(remote().tasks).filter((t) => t.title === 'Weekly status report');
  assert(copies.length === 2, 'two records: finished one and next one');
  const next = copies.find((t) => t.status === 'todo');
  assert(next.due === M.next && next.repeat === 'weekly', `next copy is due ${next.due}, expected ${M.next}`);
  await laptop.page.locator('.toast button', { hasText: 'Undo' }).click().catch(() => {});
  await synced(laptop.page);
  const after = Object.values(remote().tasks).filter((t) => t.title === 'Weekly status report' && !t.gone);
  assert(after.length === 1 && after[0].status === 'todo', 'Undo leaves the single original, open');
});

await step('a repeating task ticked before its date asks first, so repeated taps cannot run ahead', async () => {
  const title = 'Weekly status report';
  const copies = () => Object.values(remote().tasks).filter((t) => t.title === title && !t.gone);
  const after = await laptop.page.evaluate(async () => { const m = await import('./js/model.js'); return m.addDays(m.today(), 14); });
  await view(laptop.page, 'all');
  await rowOf(laptop.page, title).locator('.tick').click();                    // due today: no question
  await until(() => copies().length === 2, 'next copy made');
  assert(!(await laptop.page.locator('.overlay').count()), 'no question for a task that is due');
  assert(/The next one is due /.test(await laptop.page.locator('.toast span').textContent()), 'the message says when the next one is due');
  // The next copy sits where the finished one was. Ticking again must ask, not finish next week's copy.
  await rowOf(laptop.page, title).locator('.tick').click();
  await until(() => laptop.page.locator('.sheet-h h2', { hasText: 'Not due yet' }).count(), 'question before finishing early');
  assert((await laptop.page.locator('.ask-text').textContent()).includes('Mark it done now?'), 'question text');
  await laptop.page.locator('.sheet .btn', { hasText: 'Not yet' }).click();
  await until(async () => !(await laptop.page.locator('.overlay').count()), 'question closed');
  await sleep(500); await synced(laptop.page);
  assert(copies().length === 2 && copies().filter((t) => t.status === 'todo').length === 1, 'nothing changed after Not yet');
  // The same question on the task page. Saying yes still works.
  await openTask(laptop.page, title);
  await laptop.page.click('.seg-b[data-status="done"]');
  await until(() => laptop.page.locator('.sheet-h h2', { hasText: 'Not due yet' }).count(), 'question on the task page');
  await laptop.page.locator('.sheet .btn-main', { hasText: 'Mark done' }).click();
  await until(() => copies().length === 3, 'finishing early on purpose still works');
  assert(copies().find((t) => t.status === 'todo').due === after, 'the copy after that is two weeks out');
  await closeTask(laptop.page);
  const doneIds = copies().filter((t) => t.status === 'done').map((t) => t.id);
  await laptop.page.evaluate(async (ids) => { const st = await import('./js/store.js'); for (const id of ids) st.deleteTask(id); }, doneIds);
  await until(() => copies().length === 1, 'tidy: one open copy left');
  await laptop.page.evaluate(() => document.getElementById('toast-root').replaceChildren());
});

await step('accounts: add one, rename it, file a task under it, filter by it', async () => {
  await laptop.page.click('#menu-btn');
  await laptop.page.locator('.menu-row', { hasText: 'Accounts' }).click();
  await laptop.page.locator('.sheet .btn', { hasText: 'Add account' }).click();
  const inputs = laptop.page.locator('.acc-row input');
  await until(async () => (await inputs.count()) === 2, 'two accounts');
  await inputs.nth(1).fill('North field');
  await inputs.nth(1).blur();
  await laptop.page.locator('.sheet-h .icon-btn').click();
  await until(() => laptop.page.locator('.atab', { hasText: 'North field' }).count(), 'the new account is in the filter');
  await openTask(laptop.page, 'Check the month-end invoices');
  await laptop.page.selectOption('#f-account', { label: 'North field' });
  await closeTask(laptop.page);
  await acctFilter(laptop.page, 'North field');
  await until(async () => (await laptop.page.locator('.row').count()) === 1 && (await rowOf(laptop.page, 'Check the month-end invoices').count()) === 1, 'filter shows only that account');
  await add(laptop.page, 'New task while filtered');
  await synced(laptop.page);
  const acc = remote().settings.accounts.find((a) => a.name === 'North field');
  assert(remoteTask('New task while filtered').account === acc.id, 'a task added under a filter takes that account');
  await until(() => phone.page.locator('.atab', { hasText: 'North field' }).count(), 'account reaches the phone');
  await acctFilter(laptop.page, 'All accounts');
});

await step('new task sheet on the phone: name, account, date, priority and person are saved', async () => {
  const title = 'Order the scale inhibitor';
  await nav(phone.page, 'board');
  await phone.page.click('#fab');
  await until(() => phone.page.locator('.sheet-h h2', { hasText: 'New task' }).count(), 'sheet opens');
  await phone.page.locator('.sheet .btn-main').click();
  await until(async () => (await phone.page.locator('.form-msg').textContent()) === 'Give the task a name.', 'asks for a name');
  await phone.page.fill('#nt-title', title);
  await phone.page.selectOption('#nt-account', { label: 'North field' });
  await phone.page.locator('.nt .chip', { hasText: 'Tomorrow' }).click();
  await phone.page.locator('.nt .seg-b[data-prio="1"]').click();
  await phone.page.fill('#nt-who', 'Omar');
  await shot(phone.page, '19-phone-new-task');
  await phone.page.locator('.sheet .btn-main').click();
  const t = await until(() => remoteTask(title), 'new task on GitHub');
  const tomorrow = await phone.page.evaluate(async () => { const m = await import('./js/model.js'); return m.addDays(m.today(), 1); });
  const acc = remote().settings.accounts.find((a) => a.name === 'North field');
  assert(t.due === tomorrow && t.priority === 1 && t.assignee === 'Omar' && t.account === acc.id && t.status === 'todo', 'fields saved: ' + JSON.stringify([t.due, t.priority, t.assignee, t.account, t.status]));
  const card = cardOf(phone.page, title);
  await until(() => card.count(), 'card on the board');
  assert((await card.locator('.pr.is-high').count()) === 1 && (await card.locator('.card-sub').textContent()) === 'North fieldOmar' && (await card.locator('.due').textContent()) === 'Tomorrow', 'card shows priority, account, person and date');
  await phone.page.locator('.toast button', { hasText: 'Open' }).click();
  await until(() => phone.page.locator('#detail-col.is-open .d-title').count(), 'Open in the message shows the task page');
  assert((await phone.page.inputValue('#f-assignee')) === 'Omar', 'person on the task page');
  assert((await phone.page.locator('.seg-3 .seg-b.is-on').getAttribute('data-prio')) === '1', 'High is marked on the task page');
  await phone.page.goBack();
  await until(async () => !(await phone.page.locator('#detail-col.is-open').count()), 'task page closed');
  await view(laptop.page, 'all');
  await until(async () => (await rowOf(laptop.page, title).locator('.c-who').textContent().catch(() => '')) === 'Omar', 'the laptop row shows the person');
  assert((await rowOf(laptop.page, title).locator('.pr.is-high').count()) === 1, 'the laptop row shows High');
});

await step('subtasks fill the progress bar on both devices; the first tick starts the task, the last offers to finish it', async () => {
  const title = 'Order the scale inhibitor';
  const subs = () => Object.values(remoteTask(title).subs || {}).filter((x) => !x.gone);
  await view(laptop.page, 'all');
  await openTask(laptop.page, title);
  assert(await laptop.page.locator('#f-progress').isVisible(), 'without subtasks the progress is set by hand');
  for (const text of ['Get the quote', 'Raise the order', 'Confirm the delivery date']) { await laptop.page.fill('#sub-input', text); await laptop.page.press('#sub-input', 'Enter'); }
  await until(() => subs().length === 3, 'three subtasks on GitHub');
  assert((await laptop.page.locator('.sub').count()) === 3, 'three rows on the task page');
  assert(await laptop.page.locator('#f-progress').isHidden(), 'with subtasks the slider goes away');
  await laptop.page.locator('.sub-tick').nth(0).click();
  await until(() => remoteTask(title).status === 'doing', 'the first tick moves the task to In progress');
  assert((await laptop.page.locator('.prog b').textContent()) === '33%', 'progress shows 33%');
  await view(phone.page, 'all');
  await until(async () => (await rowOf(phone.page, title).locator('.row-sub .nw').first().textContent().catch(() => '')) === '1 of 3', 'progress on the phone row');
  await openTask(phone.page, title);
  await phone.page.locator('.sub-t').nth(2).fill('Confirm the delivery date with the supplier');
  await phone.page.locator('.sub-t').nth(2).blur();
  await laptop.page.locator('.sub-tick').nth(1).click();
  await until(() => subs().filter((x) => x.done).length === 2 && subs().some((x) => x.text === 'Confirm the delivery date with the supplier'), 'a tick on the laptop and a rename on the phone are both kept');
  await until(async () => (await phone.page.locator('.sub.is-done').count()) === 2, 'ticks reach the open task page on the phone');
  await shot(phone.page, '19b-phone-subtasks');
  await until(async () => (await laptop.page.locator('.sub-t').nth(2).inputValue()) === 'Confirm the delivery date with the supplier', 'the rename reaches the laptop');
  await laptop.page.locator('.sub-tick').nth(2).click();
  await until(() => laptop.page.locator('.toast', { hasText: 'All subtasks done.' }).count(), 'offer to finish the task');
  await laptop.page.locator('.toast button', { hasText: 'Mark task done' }).click();
  await until(() => remoteTask(title).status === 'done', 'task finished from the message');
  await laptop.page.locator('.toast button', { hasText: 'Undo' }).click();
  await until(() => remoteTask(title).status === 'doing', 'Undo puts it back in progress');
  await laptop.page.locator('.sub .icon-btn').nth(2).click();
  await until(() => subs().length === 2, 'a removed subtask is gone on GitHub');
  await closeTask(laptop.page);
  await phone.page.goBack();
  // A task with no subtasks: progress by hand.
  await openTask(laptop.page, 'New task while filtered');
  await laptop.page.locator('#f-progress').evaluate((el) => { el.value = '60'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await until(() => { const t = remoteTask('New task while filtered'); return t.progress === 60 && t.status === 'doing'; }, 'progress saved, and the task started');
  await closeTask(laptop.page);
  assert((await rowOf(laptop.page, 'New task while filtered').locator('.pg-t').textContent()) === '60%', 'the row shows 60%');
});

await step('Today: every open task once, by day; the chart and the summary match the data and lead to those tasks', async () => {
  const p = laptop.page;
  await nav(p, 'home');
  const want = await p.evaluate(async () => {
    const m = await import('./js/model.js'), a = await import('./js/agenda.js'), { S } = await import('./js/store.js');
    const all = m.liveTasks(S.data), t0 = m.today();
    const by = (key) => m.breakdown(all, key).filter((r) => r.open);
    return { groups: a.groupsOf(all, t0).map((g) => [g.key, g.items.map((t) => t.title)]), load: a.loadOf(all, t0, 14).days.map((d) => (d.count ? String(d.count) : '')), o: m.overview(all, t0), l: a.lineOf(all, t0),
      people: by((t) => (t.assignee || '').trim()).map((r) => [r.key || 'Me', r.open]), accounts: by((t) => t.account).map((r) => [(S.data.settings.accounts.find((x) => x.id === r.key) || { name: 'No account' }).name, r.open]) };
  });
  const shown = await p.locator('.day:not(.is-done)').evaluateAll((els) => els.map((e) => [e.dataset.day, [...e.querySelectorAll('.row-title')].map((x) => x.textContent)]));
  assert(JSON.stringify(shown) === JSON.stringify(want.groups), `the days and their tasks:\n${JSON.stringify(shown)}\n${JSON.stringify(want.groups)}`);
  assert(want.o.open > 0 && shown.reduce((n, g) => n + g[1].length, 0) === want.o.open, 'every open task shows once');
  assert(JSON.stringify(await p.locator('.lc[data-date] em').allTextContents()) === JSON.stringify(want.load), 'the chart counts what is due on each of the 14 days');
  assert((await bandLine(p)).replace(/\s+/g, ' ').trim() === [want.l.due, want.l.late || want.l.calm, want.l.done].filter(Boolean).join(' '), 'the line says where things stand: ' + await bandLine(p));
  for (const [key, val] of [['todo', want.o.todo], ['doing', want.o.doing], ['waiting', want.o.waiting]]) assert((await p.locator(`.key-b[data-status="${key}"] b`).textContent()) === String(val), `${key} should show ${val}`);
  const bars = async (title) => p.locator('.sb', { has: p.locator('h2', { hasText: title }) }).locator('.hb').evaluateAll((els) => els.map((e) => [e.querySelector('.hb-l').textContent, Number(e.querySelector('b').textContent)]));
  const sorted = (x) => JSON.stringify([...x].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  assert(sorted(await bars('By account')) === sorted(want.accounts), 'a bar for each account with open tasks: ' + JSON.stringify(await bars('By account')));
  assert(sorted(await bars('By person')) === sorted(want.people) && want.people.some((r) => r[0] === 'Omar'), 'a bar for each person: ' + JSON.stringify(await bars('By person')));
  assert((await p.locator('.wk').count()) === 6 && (await p.locator('.lt').count()) >= 1, 'six weeks of added and finished, and the latest updates');
  await shot(p, '20-laptop-today');
  // What a press leads to.
  await p.locator('.key-b[data-status="waiting"]').click();
  await until(() => p.evaluate(() => !document.getElementById('view-board').hidden), 'a status opens the board');
  await nav(p, 'home');
  await p.locator('.hb', { hasText: 'North field' }).click();
  await until(async () => (await p.locator('.atab.is-on').textContent()).includes('North field') && (await p.locator('.tab.is-on').getAttribute('data-view')) === 'all', 'an account bar shows that account in the list');
  await nav(p, 'home');
  assert((await p.locator('.day .row').count()) < want.o.open, 'the filter holds on Today too');
  await acctFilter(p, 'All accounts');
  await p.locator('.hb', { hasText: 'Omar' }).click();
  await until(async () => (await p.locator('#view-title').textContent()) === 'Search', 'a person bar searches for that person');
  assert(/^\d+ tasks? for "Omar"\.$/.test(await bandLine(p)) && (await rowOf(p, 'Order the scale inhibitor').count()) === 1, 'the search finds the task assigned to Omar: ' + await bandLine(p));
  await p.click('#search-close');
  await until(() => p.evaluate(() => !document.getElementById('view-home').hidden), 'closing the search goes back to Today');
  // Latest updates open their task; the task that is open is marked in its row.
  const first = await p.locator('.lt b').first().textContent();
  await p.locator('.lt').first().click();
  await until(async () => (await p.locator('.d-title').inputValue().catch(() => '')) === first, 'an update opens its task');
  await closeTask(p);
  await nav(p, 'list');
});

await step('Today on the phone: tasks first, the summary on its own tab, one account from the menu, and a day of the chart leads to its tasks', async () => {
  const p = phone.page;
  await nav(p, 'home');
  const top = await p.locator('.day .row').first().boundingBox();
  assert(top.y + top.height < 844 - 66, 'the first task is in sight without scrolling');
  assert((await p.locator('.lc[data-date]').count()) === 7 && await p.locator('#summary').isHidden(), 'seven days in the chart, and no summary under the tasks');
  await shot(p, '21-phone-today');
  await p.locator('.tab[data-pane="summary"]').click();
  await until(() => p.locator('.sb h2', { hasText: 'By status' }).isVisible(), 'the summary has its own tab');
  assert(!(await p.locator('.day').count()), 'and the tasks make way');
  await shot(p, '21b-phone-summary');
  // Tomorrow has a task: its column leads there, from the summary as well.
  const d = await p.evaluate(async () => { const m = await import('./js/model.js'); const t = m.today(); return { tom: m.addDays(t, 1), free: [2, 3, 4, 5, 6].map((n) => m.addDays(t, n)) }; });
  await p.locator(`.lc[data-date="${d.tom}"]`).click();
  await until(() => p.locator(`.day[data-day="${d.tom}"]`).count(), 'back on the tasks');
  await until(() => p.locator(`.day[data-day="${d.tom}"]`).evaluate((el) => { const y = el.getBoundingClientRect().top; const end = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2; return (y >= 50 && y < 75) || end; }), 'tomorrow is at the top');
  // A day with nothing due opens the calendar on that day.
  let empty = '';
  for (const x of d.free) if (!(await p.locator(`.day[data-day="${x}"]`).count())) { empty = x; break; }
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.locator(`.lc[data-date="${empty}"]`).click();
  await until(() => p.locator(`.cday.is-sel[data-date="${empty}"]`).count(), 'a day with nothing due opens in the calendar');
  // One account, for every screen.
  await nav(p, 'home');
  await acctFilter(p, 'North field');
  await until(async () => (await p.locator('#acct-pick').textContent()).includes('North field'), 'the picked account is named in the band');
  assert(await p.locator('.day .row').evaluateAll((els) => els.every((e) => e.querySelector('.s-acc') && e.querySelector('.s-acc').textContent === 'North field')), 'only its tasks show');
  await acctFilter(p, 'All accounts');
  await nav(p, 'list');
});

await step('list: group by status, priority or due date with the right counts; a group folds away and stays folded; the plus sits in the phone tab bar', async () => {
  const p = laptop.page;
  await view(p, 'all');
  // One late task for the check, taken away again at the end.
  const lateId = await p.evaluate(async () => {
    const m = await import('./js/model.js'); const st = await import('./js/store.js');
    let id = null;
    st.mutate((d, now) => { const t = m.newTask({ title: 'Late for the grouping check', due: m.addDays(m.today(), -2) }, now); d.tasks[t.id] = t; id = t.id; });
    return id;
  });
  const want = await p.evaluate(async () => {
    const m = await import('./js/model.js'); const st = await import('./js/store.js');
    const open = m.liveTasks(st.S.data).filter((t) => t.status !== 'done'); const t0 = m.today();
    const n = (f) => open.filter(f).length;
    return { 's-doing': n((t) => t.status === 'doing'), 's-waiting': n((t) => t.status === 'waiting'), 's-todo': n((t) => t.status === 'todo'),
      'p-1': n((t) => m.prioOf(t) === 1), 'p-0': n((t) => m.prioOf(t) === 0), 'p--1': n((t) => m.prioOf(t) === -1),
      'd-late': n((t) => t.due && t.due < t0), 'd-today': n((t) => t.due === t0), 'd-none': n((t) => !t.due), open: open.length };
  });
  const count = async (key) => { const el = p.locator(`#list .sec-h[data-sec="${key}"] small`); return (await el.count()) ? Number(await el.textContent()) : 0; };
  for (const [group, keys] of [['status', ['s-doing', 's-waiting', 's-todo']], ['priority', ['p-1', 'p-0', 'p--1']], ['due', ['d-late', 'd-today', 'd-none']]]) {
    await p.click(`.grp .pick-b[data-group="${group}"]`);
    await until(async () => (await p.locator(`.grp .pick-b[data-group="${group}"]`).getAttribute('aria-pressed')) === 'true', `grouped by ${group}`);
    for (const key of keys) assert((await count(key)) === want[key], `${key}: ${await count(key)} shown, ${want[key]} in the data`);
    assert((await p.locator('#list .row').count()) === want.open, `every open task shows once when grouped by ${group}`);
  }
  assert((await p.locator('#list .sec-h[data-sec="d-late"]').getAttribute('class')).includes('is-late') && (await rowOf(p, 'Late for the grouping check').locator('.due.is-late').textContent()) === '2 days late', 'the late group and its task are marked');
  await shot(p, '22b-laptop-group-by-due');
  // Fold a group: its rows go away, and it stays folded after a reload.
  const first = p.locator('#list .sec-h').first();
  const key = await first.getAttribute('data-sec');
  const inGroup = await count(key);
  await first.locator('.sec-fold').click();
  await until(async () => (await p.locator('#list .row').count()) === want.open - inGroup, 'the folded group hides its rows');
  await p.reload();
  await view(p, 'all');
  assert((await p.locator(`#list .sec-h[data-sec="${key}"] .sec-fold`).getAttribute('aria-expanded')) === 'false' && (await p.locator('#list .row').count()) === want.open - inGroup, 'still folded after a reload');
  await p.locator(`#list .sec-h[data-sec="${key}"] .sec-fold`).click();
  await until(async () => (await p.locator('#list .row').count()) === want.open, 'unfolded');
  await p.click('.grp .pick-b[data-group="account"]');
  await until(async () => (await p.locator('.grp .pick-b[data-group="account"]').getAttribute('aria-pressed')) === 'true', 'back to accounts');
  await p.evaluate(async (id) => { const st = await import('./js/store.js'); st.deleteTask(id); }, lateId);
  await until(() => !remoteTask('Late for the grouping check'), 'the check task is gone again', 15000);
  await synced(p);
  // The phone: the plus is the middle of the tab bar, and it opens a new task.
  assert(await phone.page.locator('#tabbar > :nth-child(3)#fab').isVisible(), 'the plus is the third item of the phone tab bar');
});

await step('board: four columns; a card moves by its menu and, on a computer, by dragging; Undo puts it back', async () => {
  const title = 'Check the month-end invoices';
  const col = (page, st) => page.locator(`.bcol[data-status="${st}"]`);
  const start = remoteTask(title).status;
  assert(start === 'doing', 'the test task starts in progress, got ' + start);
  await nav(laptop.page, 'board');
  assert((await laptop.page.locator('.bcol').count()) === 4, 'four columns');
  await until(() => col(laptop.page, 'doing').locator('.card', { hasText: title }).count(), 'card in In progress');
  await cardOf(laptop.page, title).locator('.card-more').click();
  await laptop.page.locator('.menu-item', { hasText: 'Move to Waiting' }).click();
  await until(() => remoteTask(title).status === 'waiting', 'moved by the menu');
  await until(() => col(laptop.page, 'waiting').locator('.card', { hasText: title }).count(), 'card shows in Waiting');
  await laptop.page.locator('.toast button', { hasText: 'Undo' }).click();
  await until(() => remoteTask(title).status === 'doing', 'Undo moves it back');
  await until(() => col(laptop.page, 'doing').locator('.card', { hasText: title }).count(), 'card back in In progress');
  assert(await cardOf(laptop.page, title).evaluate((el) => el.draggable), 'cards can be dragged on a computer');
  await cardOf(laptop.page, title).dragTo(col(laptop.page, 'todo').locator('.bcol-b'));
  await until(() => remoteTask(title).status === 'todo', 'moved by dragging');
  const n = await col(laptop.page, 'todo').locator('.card').count();
  assert((await col(laptop.page, 'todo').locator('.bcol-h small').textContent()) === String(n), 'a column header counts its cards');
  await shot(laptop.page, '22-laptop-board');
  await nav(phone.page, 'board');
  await until(() => cardOf(phone.page, title).count(), 'card on the phone board');
  assert(!(await cardOf(phone.page, title).evaluate((el) => el.draggable)), 'no dragging on a touch screen: the menu moves cards there');
  await phone.page.locator('.tab[data-col="done"]').click();
  await until(() => phone.page.evaluate(() => document.querySelector('.board').scrollLeft > 200), 'the column switcher scrolls the board');
  await until(async () => (await phone.page.locator('.tab.is-on').getAttribute('data-col')) === 'done', 'the switcher marks the column in view');
  await phone.page.locator('.tab[data-col="waiting"]').click();
  await until(async () => (await phone.page.locator('.tab.is-on').getAttribute('data-col')) === 'waiting', 'back to Waiting');
  await col(phone.page, 'waiting').locator('.bcol-add').click();
  await until(() => phone.page.locator('.sheet-h h2', { hasText: 'New task in Waiting' }).count(), 'the sheet names the column');
  await phone.page.fill('#nt-title', 'Wait for the lab result');
  await phone.page.locator('.sheet .btn-main').click();
  await until(() => { const t = remoteTask('Wait for the lab result'); return t && t.status === 'waiting'; }, 'task created straight into Waiting');
  await until(() => col(phone.page, 'waiting').locator('.card', { hasText: 'Wait for the lab result' }).count(), 'its card is in Waiting');
  await shot(phone.page, '23-phone-board');
  await nav(laptop.page, 'list'); await nav(phone.page, 'list');
});

await step('calendar: a day lists what is due; a task added from a day gets that date; dragging changes the date', async () => {
  const d = await laptop.page.evaluate(async () => { const m = await import('./js/model.js'); const t = m.today(); return { t, tomorrow: m.addDays(t, 1) }; });
  const cell = (page, day) => page.locator(`.cday[data-date="${day}"]`);
  await nav(laptop.page, 'calendar');
  assert(await cell(laptop.page, d.t).evaluate((el) => el.classList.contains('is-sel')), 'it starts on today');
  await cell(laptop.page, d.tomorrow).click();
  await until(() => cell(laptop.page, d.tomorrow).evaluate((el) => el.classList.contains('is-sel')), 'a day is picked with a click');
  assert(/^[A-Z][a-z]+ \d{4}$/.test(await laptop.page.locator('#view-title').textContent()), 'the band names the month: ' + await laptop.page.locator('#view-title').textContent());
  await until(() => laptop.page.locator('.cpanel .row-title', { hasText: 'Order the scale inhibitor' }).count(), 'its tasks are listed beside the month');
  assert((await cell(laptop.page, d.tomorrow).locator('.cchip', { hasText: 'Order the scale' }).count()) === 1, 'the task shows on its day');
  await laptop.page.locator('.cpanel .btn', { hasText: 'Add task' }).click();
  assert((await laptop.page.inputValue('#nt-due')) === d.tomorrow, 'the sheet starts with that date');
  await laptop.page.fill('#nt-title', 'Book the site visit');
  await laptop.page.press('#nt-title', 'Enter');
  await until(() => { const t = remoteTask('Book the site visit'); return t && t.due === d.tomorrow; }, 'task saved with the day');
  await until(() => cell(laptop.page, d.tomorrow).locator('.cchip', { hasText: 'Book the site visit' }).count(), 'chip on the day');
  const cells = laptop.page.locator('.cday');
  const first = await cells.nth(0).getAttribute('data-date');
  const target = first === d.tomorrow ? cells.nth(1) : cells.nth(0);
  const targetDate = await target.getAttribute('data-date');
  await cell(laptop.page, d.tomorrow).locator('.cchip', { hasText: 'Book the site visit' }).dragTo(target);
  await until(() => remoteTask('Book the site visit').due === targetDate, 'dragging to another day changes the date');
  await laptop.page.locator('.toast button', { hasText: 'Undo' }).click();
  await until(() => remoteTask('Book the site visit').due === d.tomorrow, 'Undo restores the date');
  await shot(laptop.page, '24-laptop-calendar');
  await laptop.page.locator('.tab[data-mode="week"]').click();
  await until(async () => (await laptop.page.locator('.wday').count()) === 7, 'seven days in the week view');
  assert((await laptop.page.locator(`.wday[data-date="${d.tomorrow}"] .row-title`, { hasText: 'Book the site visit' }).count()) === 1, 'the task is in its day column');
  await shot(laptop.page, '24b-laptop-week');
  await laptop.page.locator('.tab[data-mode="month"]').click();
  await laptop.page.locator('.nodate summary').click();
  await until(() => laptop.page.locator('.nodate .row').count(), 'tasks without a date are listed under the calendar');
  await nav(phone.page, 'calendar');
  await phone.page.locator('.tab-x .btn', { hasText: 'Today' }).click();
  await until(() => phone.page.locator('.cpanel .row-title', { hasText: 'Reply to the client' }).count(), 'phone: Today picks today, and its task is listed under the month');
  assert((await cell(phone.page, d.t).locator('.cdot').count()) >= 1, 'days with tasks carry dots on the phone');
  assert(await cell(phone.page, d.t).evaluate((el) => el.classList.contains('is-today')), 'today is marked');
  await shot(phone.page, '25-phone-calendar');
  await view(laptop.page, 'all'); await view(phone.page, 'all');
});


/* ---------- Correct ---------- */

const sheetTitle = (page, text) => until(() => page.locator('.sheet-h h2', { hasText: text }).count(), `sheet "${text}"`);
const noSheet = (page) => until(async () => !(await page.locator('.overlay').count()), 'sheet closed');
const toastSays = (page, text) => until(() => page.locator('.toast', { hasText: text }).count(), `message "${text}"`);
const checks = () => checkers.state.log.filter((x) => x.path === '/v2/check');
// A tap on a marked change opens its choices; one is picked by its words.
async function pickChoice(page, change, label) {
  await change.click();
  await until(() => page.locator('.menu .menu-item').count(), 'the choices open');
  await page.locator('.menu .menu-item', { hasText: label }).first().click();
  await until(async () => !(await page.locator('.menu').count()), 'the choices close');
}
const menuLabels = (page) => page.locator('.menu .menu-item').allTextContents();

await step('Correct: the first use says where the text goes; every change is marked and one can be taken back; names and codes stay', async () => {
  const p = laptop.page;
  const typed = 'Recieved teh reprot from Sara for batch AB-1200x , is it "final" ?';
  await view(p, 'all');
  await add(p, 'Chase the lab results');
  await openTask(p, 'Chase the lab results');
  const comp = p.locator('.composer .comp-text');
  await comp.fill(typed);
  await p.locator('.composer .fix-btn').click();
  await sheetTitle(p, 'Check this text online?');
  assert(checkers.state.log.length === 0, 'nothing is sent before you agree');
  await shot(p, '29-laptop-correct-ask');
  await p.locator('.sheet .btn-main').click();
  await sheetTitle(p, 'Corrected text');
  const sent = checks();
  assert(sent.length === 1 && sent[0].text === typed, 'the text of the box is what was sent');
  assert(JSON.stringify(sent[0].fields) === '["language","text"]' && sent[0].language === 'en-US', 'only the text and its language go out: ' + JSON.stringify(sent[0].fields));
  assert(!sent[0].auth && !sent[0].cookie && /x-www-form-urlencoded/.test(sent[0].type), 'no token or cookie goes with it');
  assert((await p.locator('.fix-box').textContent()) === 'Received the report from Sara for batch AB-1200x, is it "final"?', 'corrected text: ' + await p.locator('.fix-box').textContent());
  assert((await p.locator('.fix-ch').count()) === 5 && (await p.locator('.fix-ch.is-on').count()) === 5, 'five changes are marked');
  assert((await p.locator('.fix-hint').textContent()).startsWith('5 changes'), 'the count is said');
  const link = p.locator('.fix-by a');
  assert((await link.getAttribute('href')) === 'https://languagetool.org' && !/nofollow/.test(await link.getAttribute('rel') || ''), 'the checker is named with a link');
  await shot(p, '30-laptop-corrected');
  await p.locator('.fix-ch').nth(1).click();                       // the choices for "the"
  await until(() => p.locator('.menu .menu-item').count(), 'the choices open');
  const offered = await menuLabels(p);
  assert(offered[0] === 'the' && offered.includes('ten') && offered.includes('Keep "teh"') && offered.includes('Always keep "teh"'), 'the word, the others that fit, and keeping mine: ' + JSON.stringify(offered));
  assert((await p.locator('.menu .menu-item').first().locator('svg').count()) === 1, 'the word in use is ticked');
  await shot(p, '30b-laptop-word-choices');
  await p.keyboard.press('Escape');
  await pickChoice(p, p.locator('.fix-ch').nth(1), /^Keep "teh"$/);   // keep my own "teh"
  assert((await p.locator('.fix-ch').nth(1).textContent()) === 'teh' && (await p.locator('.fix-ch.is-off').count()) === 1, 'Keep takes one change back');
  assert((await p.locator('.fix-hint').textContent()).startsWith('4 of 5 changes'), 'the count follows');
  await p.locator('.fix-ch').nth(1).focus();                         // the keyboard opens the choices too
  await p.keyboard.press('Enter');
  await until(() => p.locator('.menu .menu-item').count(), 'Enter opens the choices');
  await p.keyboard.press('Enter');                                   // the first one: "the"
  assert((await p.locator('.fix-ch.is-on').count()) === 5 && (await p.locator('.fix-ch').nth(1).textContent()) === 'the', 'Enter picks a word as well');
  await pickChoice(p, p.locator('.fix-ch').nth(1), /^ten$/);          // another word that fits
  assert((await p.locator('.fix-box').textContent()) === 'Received ten report from Sara for batch AB-1200x, is it "final"?', 'another word is used');
  await pickChoice(p, p.locator('.fix-ch').nth(1), /^Keep "teh"$/);
  await p.click('#fix-use');
  await noSheet(p);
  assert((await comp.inputValue()) === 'Received teh report from Sara for batch AB-1200x, is it "final"?', 'the box holds the corrected text, with my own word kept: ' + await comp.inputValue());
  await p.locator('.toast button', { hasText: 'Undo' }).click();
  assert((await comp.inputValue()) === typed, 'Undo brings my text back');
  // The second time there is no question, and Keep mine changes nothing.
  await p.locator('.composer .fix-btn').click();
  await sheetTitle(p, 'Corrected text');
  await p.click('#fix-keep');
  await noSheet(p);
  assert((await comp.inputValue()) === typed && checks().length === 2, 'Keep mine leaves the box alone');
  await comp.fill('');
});

await step('Correct: a title and notes are saved once corrected; an update can be corrected while it is edited; nothing to fix says so', async () => {
  const p = laptop.page;
  await p.locator('.d-title').fill('Chase teh lab results befor Friday');
  await p.locator('.d-title-row .fix-btn').click();
  await sheetTitle(p, 'Corrected text');
  await p.click('#fix-use');
  await until(() => remoteTask('Chase the lab results before Friday'), 'the corrected title reaches GitHub');
  await p.fill('#f-notes', 'Wating for the sampels.\nAsk again tommorow.');
  await p.locator('.field-notes .fix-btn').click();
  await sheetTitle(p, 'Corrected text');
  await p.click('#fix-use');
  await until(() => remoteTask('Chase the lab results before Friday').notes === 'Waiting for the samples.\nAsk again tomorrow.', 'the corrected notes reach GitHub, line break kept');
  const comp = p.locator('.composer .comp-text');
  await comp.fill('The clinet called');
  await p.locator('.comp-row .btn-main').click();
  await until(() => Object.values(remoteTask('Chase the lab results before Friday').updates).some((u) => u.text === 'The clinet called'), 'the update is saved as typed');
  await p.locator('.tl .icon-btn').first().click();
  await p.locator('.menu-item', { hasText: 'Edit text' }).click();
  await p.locator('.tl-edit .fix-btn').click();
  await sheetTitle(p, 'Corrected text');
  await p.click('#fix-use');
  await noSheet(p);
  assert((await p.locator('.tl-edit .comp-text').inputValue()) === 'The client called', 'the edit box holds the corrected update');
  await p.locator('.tl-edit .btn-main').click();
  await until(() => Object.values(remoteTask('Chase the lab results before Friday').updates).some((u) => u.text === 'The client called'), 'the corrected update reaches GitHub');
  const before = checks().length;
  await comp.fill('All good here.');
  await p.locator('.composer .fix-btn').click();
  await toastSays(p, 'found nothing to correct');
  await comp.fill('   ');
  await p.locator('.composer .fix-btn').click();
  await toastSays(p, 'Write something first');
  assert(checks().length === before + 1, 'an empty box is not sent');
  await comp.fill('');
});

await step('Correct: when the online checker is busy, broken or unreachable, the spelling is checked on this device and the reason is said', async () => {
  const p = laptop.page;
  const comp = p.locator('.composer .comp-text');
  await comp.fill('teh pumpp is late, scuffulr');
  for (const [mode, says] of [[{ busy: true }, 'The online checker is busy.'], [{ busy: false, broke: true }, 'could not read'], [{ broke: false, down: true }, 'could not be reached']]) {
    Object.assign(checkers.state.mode, mode);
    await p.locator('.composer .fix-btn').click();
    await sheetTitle(p, 'Corrected text');
    const note = await p.locator('.fix-note').textContent();
    assert(note.includes(says) && note.includes('Only the spelling was checked, on this device.'), `the reason is said: ${note}`);
    assert(!(await p.locator('.fix-by a').count()), 'the online checker is not named as having checked it');
    assert((await p.locator('.fix-box').textContent()) === 'the pump is late, scuffulr', 'the spelling is corrected here: ' + await p.locator('.fix-box').textContent());
    assert((await p.locator('.fix-ch.is-guess').count()) === 1 && (await p.locator('.fix-ch.is-guess').textContent()) === 'scuffulr', 'a far guess is marked to check, not used');
    assert((await p.locator('.fix-hint').textContent()).includes('1 word to check'), 'and the hint says so: ' + await p.locator('.fix-hint').textContent());
    if (mode.busy) await shot(p, '30c-laptop-corrected-offline');
    await p.click('#fix-keep');
    await noSheet(p);
    assert((await comp.inputValue()) === 'teh pumpp is late, scuffulr', `text untouched until Use, when ${says}`);
    await until(async () => !(await p.locator('.composer .fix-btn').isDisabled()), 'the button comes back');
  }
  Object.assign(checkers.state.mode, { busy: false, broke: false, down: false });
  await comp.fill('teh pumpp is late');
  // The text changes while the checker is still thinking: the answer is not used.
  checkers.state.mode.slow = 700;
  await p.locator('.composer .fix-btn').click();
  await comp.fill('teh pumpp is late and I kept typing');
  await toastSays(p, 'changed while it was being checked');
  checkers.state.mode.slow = 0;
  assert((await comp.inputValue()) === 'teh pumpp is late and I kept typing', 'what I typed meanwhile is kept');
  await comp.fill('');
  await closeTask(p);
});

await step('Correct for subtasks: all of them, and the one being typed, in one check; each keeps its place; Undo; one edited meanwhile is left alone', async () => {
  const p = laptop.page;
  const title = 'Chase the lab results before Friday';
  const subs = () => Object.values(remoteTask(title).subs || {}).filter((x) => !x.gone).sort((a, b) => (a.at || 0) - (b.at || 0) || (a.id < b.id ? -1 : 1)).map((x) => x.text);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  await view(p, 'all');
  await openTask(p, title);
  for (const text of ['Get the sampels', 'Send teh reprot to the clinet', 'Call the lab']) { await p.fill('#sub-input', text); await p.press('#sub-input', 'Enter'); }
  await until(() => subs().length === 3, 'three subtasks on GitHub');
  await p.fill('#sub-input', 'Book teh truck');
  const before = checks().length;
  await p.locator('.subsec .sub-fix').click();
  await sheetTitle(p, 'Corrected subtasks');
  assert(checks().length === before + 1, 'one request for all of them');
  assert(checks()[checks().length - 1].text === 'Get the sampels\n\nSend teh reprot to the clinet\n\nCall the lab\n\nBook teh truck', 'every subtask, a blank line between them: ' + JSON.stringify(checks()[checks().length - 1].text));
  assert(same(await p.locator('.fix-cap').allTextContents(), ['Subtask 1', 'Subtask 2', 'New subtask, not added yet']), 'only the subtasks with a change are shown, with their place');
  assert(same(await p.locator('.fix-box').allTextContents(), ['Get the samples', 'Send the report to the client', 'Book the truck']), 'each one corrected on its own');
  assert((await p.locator('.fix-hint').textContent()).startsWith('5 changes'), 'five changes in all');
  await sleep(350);
  await shot(p, '35-laptop-corrected-subtasks');
  await pickChoice(p, p.locator('.fix-item').nth(1).locator('.fix-ch').nth(2), /^Keep "clinet"$/);     // keep my own "clinet"
  assert((await p.locator('.fix-hint').textContent()).startsWith('4 of 5 changes'), 'the count follows across the boxes');
  await p.click('#fix-use');
  await noSheet(p);
  await toastSays(p, '3 subtasks corrected');
  await until(() => same(subs(), ['Get the samples', 'Send the report to the clinet', 'Call the lab']), 'the corrected subtasks reach GitHub, in their places');
  assert((await p.inputValue('#sub-input')) === 'Book the truck', 'the one being typed is corrected in its box and not added yet');
  assert(same(await p.locator('.sub-t').evaluateAll((els) => els.map((e) => e.value)), ['Get the samples', 'Send the report to the clinet', 'Call the lab']), 'the page shows them');
  await p.locator('.toast button', { hasText: 'Undo' }).click();
  await until(() => same(subs(), ['Get the sampels', 'Send teh reprot to the clinet', 'Call the lab']), 'Undo puts the subtasks back');
  assert((await p.inputValue('#sub-input')) === 'Book teh truck', 'and the box');
  // A subtask edited while the checker is still answering is left as it is now.
  await p.fill('#sub-input', '');
  checkers.state.mode.slow = 800;
  await p.locator('.subsec .sub-fix').click();
  await p.locator('.sub-t').nth(0).fill('Get the sampels today');
  await p.locator('.sub-t').nth(0).press('Enter');
  await until(() => subs()[0] === 'Get the sampels today', 'the edit is saved');
  await sheetTitle(p, 'Corrected subtasks');
  checkers.state.mode.slow = 0;
  await p.click('#fix-use');
  await toastSays(p, 'Subtask corrected. 1 changed meanwhile and was left as it is');
  await until(() => same(subs(), ['Get the sampels today', 'Send the report to the client', 'Call the lab']), 'the edited one stays as typed, the other is corrected');
  await closeTask(p);
});

await step('Correct: Always keep a word; it is saved with the tasks, left alone next time, and listed in My words', async () => {
  const p = laptop.page;
  const remoteWords = () => ((remote() || { settings: {} }).settings.words || []);
  await view(p, 'all');
  await openTask(p, 'Chase the lab results before Friday');
  const comp = p.locator('.composer .comp-text');
  await comp.fill('The qatrana pumpp is ready');
  await p.locator('.composer .fix-btn').click();
  await sheetTitle(p, 'Corrected text');
  assert((await p.locator('.fix-ch').count()) === 2, 'two words are marked');
  await pickChoice(p, p.locator('.fix-ch').first(), /^Always keep "qatrana"$/);
  await toastSays(p, '"qatrana" is kept from now on');
  assert((await p.locator('.fix-box').textContent()) === 'The qatrana pump is ready', 'my word stays: ' + await p.locator('.fix-box').textContent());
  await p.click('#fix-use');
  await noSheet(p);
  assert((await comp.inputValue()) === 'The qatrana pump is ready', 'the box holds my word and the corrected one');
  await until(() => remoteWords().includes('qatrana'), 'the word is saved with the tasks on GitHub');
  // The next check leaves it alone, and the online checker's flag on it is not shown.
  await comp.fill('The qatrana visit is booked');
  await p.locator('.composer .fix-btn').click();
  await toastSays(p, 'found nothing to correct');
  // My words lists it, and a word can be added and removed there.
  await p.click('#menu-btn');
  assert(/1 word Correct leaves as you typed/.test(await p.locator('.menu-row', { hasText: 'My words' }).textContent()), 'the menu counts my words');
  await p.locator('.menu-row', { hasText: 'My words' }).click();
  await sheetTitle(p, 'My words');
  assert((await p.locator('.word-chip').allTextContents()).join() === 'qatrana', 'the word is listed');
  await p.fill('#word-new', 'Zibrax');
  await p.press('#word-new', 'Enter');
  await until(async () => (await p.locator('.word-chip').allTextContents()).join() === 'qatrana,zibrax', 'a typed word is added, in small letters');
  await shot(p, '35b-laptop-my-words');
  await p.locator('.word-chip', { hasText: 'qatrana' }).locator('.word-x').click();
  await until(async () => (await p.locator('.word-chip').allTextContents()).join() === 'zibrax', 'a word is removed');
  await until(() => remoteWords().join() === 'zibrax', 'the change reaches GitHub');
  await p.keyboard.press('Escape');
  await noSheet(p);
  await comp.fill('');
  await closeTask(p);
});

await step('Correct on the phone: a new task name is fixed before it is added', async () => {
  const p = phone.page;
  await nav(p, 'list');
  await p.click('#fab');
  await sheetTitle(p, 'New task');
  await p.fill('#nt-title', 'Send teh reprot to the clinet');
  await p.locator('.nt .fix-btn').click();
  await sheetTitle(p, 'Check this text online?');                  // this device has not been asked yet
  await p.locator('.sheet .btn-main').last().click();
  await sheetTitle(p, 'Corrected text');
  await shot(p, '31-phone-corrected');
  await p.click('#fix-use');
  await until(async () => (await p.locator('.overlay').count()) === 1, 'back on the new task sheet');
  assert((await p.inputValue('#nt-title')) === 'Send the report to the client', 'the name is corrected in the sheet');
  await p.locator('.nt button[type=submit]').click();
  await until(() => remoteTask('Send the report to the client'), 'the task is added with the corrected name');
  await synced(p);
});

/* ---------- reminders ---------- */

const PUSH_KEY = crypto.createECDH('prime256v1').generateKeys('base64url');          // shaped like the real public key: 65 bytes
const JOB = "name: Due reminders\non:\n  schedule:\n    - cron: '30 4 * * *'\n  push:\n    branches: [main]\n    paths: ['push/subs/**']\n";
const subFiles = () => [...mock.state.files.keys()].filter((k) => k.startsWith('push/subs/') && k.endsWith('.json'));

await step('reminders: a device without the job or without permission is told why; turning on saves this device\'s address in the data repo', async () => {
  const p = laptop.page, ph = phone.page;
  const { localClock } = await import('../js/reminders.js');
  const clock = localClock({ hour: 4, min: 30 });                     // 04:30 UTC on this computer's clock
  await laptop.ctx.grantPermissions(['notifications'], { origin: ORIGIN });
  const open = async (page) => { await page.click('#menu-btn'); await page.locator('.menu-row', { hasText: 'Reminders' }).click(); await sheetTitle(page, 'Reminders'); };

  // No reminder job in the data repo yet.
  await open(p);
  assert((await p.locator('.rem-state').textContent()) === 'Reminders are off on this computer.', 'off to begin with');
  assert(/^Every morning, this computer/.test(await p.locator('.rem p').nth(1).textContent()), 'no time is claimed while the job is not there');
  await p.click('#rem-btn');
  await until(async () => /no reminder job yet/.test(await p.locator('.rem .form-msg').textContent()), 'the missing job is explained');
  assert(subFiles().length === 0 && !(await p.evaluate(() => localStorage.getItem('__push'))), 'nothing was registered');
  await p.locator('.sheet-h .icon-btn').click();
  await noSheet(p);

  mock.write('push/public-key.txt', `${PUSH_KEY}\n`);
  mock.write('.github/workflows/reminders.yml', JOB);

  // The phone has not allowed notifications.
  await open(ph);
  await until(async () => (await ph.locator('.rem p').nth(1).textContent()).startsWith(`Every morning at ${clock}, this phone`), 'the time comes from the job file: ' + clock);
  await ph.click('#rem-btn');
  await until(async () => /Notifications are blocked for this page/.test(await ph.locator('.rem .form-msg').textContent()), 'a blocked permission is explained');
  assert(subFiles().length === 0, 'no address is saved without permission');
  await shot(ph, '33-phone-reminders-blocked');
  await ph.locator('.sheet-h .icon-btn').click();
  await noSheet(ph);

  // The laptop allows them.
  await open(p);
  await p.click('#rem-btn');
  await until(async () => /A test notification should reach this computer/.test(await p.locator('.rem-ok').textContent()), 'turned on');
  assert((await p.locator('.rem-state').textContent()) === 'Reminders are on for this computer.' && (await p.locator('#rem-btn').textContent()) === 'Turn off on this device', 'the sheet shows it is on');
  await shot(p, '34-laptop-reminders-on');
  const asked = await p.evaluate(() => JSON.parse(localStorage.getItem('__push')));
  assert(asked.visible === true && asked.keyBytes === 65, 'the browser was given the repo\'s public key and promised visible notifications');
  assert(subFiles().length === 1 && /^push\/subs\/d[a-z0-9]+\.json$/.test(subFiles()[0]), 'one file for this device: ' + subFiles());
  const rec = mock.json(subFiles()[0]);
  assert(rec.endpoint === asked.endpoint && rec.keys.p256dh === 'BTESTp256dh' && rec.keys.auth === 'TESTauth' && rec.device === 'computer' && !Number.isNaN(Date.parse(rec.createdAt)), 'the file holds the address, its keys and the kind of device');
  assert(JSON.stringify(Object.keys(rec).sort()) === '["createdAt","device","endpoint","keys"]', 'and nothing else, no token: ' + Object.keys(rec));
  await p.locator('.sheet-h .icon-btn').click();
  await noSheet(p);
  await p.click('#menu-btn');
  assert(/On for this computer/.test(await p.locator('.menu-row', { hasText: 'Reminders' }).textContent()), 'the menu shows reminders are on');
  await p.locator('.sheet-h .icon-btn').click();
  await noSheet(p);
});

await step('reminders: the service worker shows what the job sends, and a tap leads to today\'s tasks', async () => {
  const p = laptop.page;
  await p.evaluate(() => navigator.serviceWorker.ready);
  const cdp = await laptop.ctx.newCDPSession(p);
  const regs = [];
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => regs.push(...e.registrations));
  await cdp.send('ServiceWorker.enable');
  const reg = await until(() => regs.find((r) => r.scopeURL === mock.siteUrl && !r.isDeleted), 'the app\'s service worker');
  const shown = () => p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, icon: n.icon })));
  const deliver = (data) => cdp.send('ServiceWorker.deliverPushMessage', { origin: ORIGIN, registrationId: reg.registrationId, data });
  await deliver(JSON.stringify({ title: 'My Tasks: 2 due today, 1 late', body: 'Today: Send the report\nToday: Call the lab\nLate: Order the parts', tag: 'due-2026-12-21', url: 'https://elsewhere.example/' }));
  const first = await until(async () => (await shown()).find((n) => n.tag === 'due-2026-12-21'), 'the reminder is shown as a notification');
  assert(first.title === 'My Tasks: 2 due today, 1 late' && first.body.split('\n').length === 3 && first.icon.endsWith('/my-tasks/icons/icon-192.png'), 'title, lines and the app icon: ' + JSON.stringify(first));
  await deliver('plain words, not the usual shape');
  await until(async () => (await shown()).find((n) => n.title === 'My Tasks' && n.body === 'plain words, not the usual shape'), 'an odd message still shows something');
  await deliver(JSON.stringify({ title: 7, body: { a: 1 }, tag: 'x'.repeat(500) }));
  await until(async () => (await shown()).find((n) => n.title === 'My Tasks' && n.body === '' && n.tag.length === 60), 'wrong kinds of values are replaced by safe ones');
  await cdp.detach();

  // What a tap does to an open page: it gets the word to show today's tasks, for every account.
  await nav(p, 'board');
  const sw = laptop.ctx.serviceWorkers().find((w) => w.url().endsWith('/my-tasks/sw.js'));
  assert(sw, 'the service worker is running');
  await sw.evaluate(async () => { for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ type: 'show', view: 'today' }); });
  await until(() => p.evaluate(() => !document.getElementById('view-home').hidden), 'the open page jumps to Today');
  // And what it does when the app was closed: it opens the app with #today.
  const onToday = (page) => page.evaluate(() => !document.getElementById('view-home').hidden && !location.hash);
  await nav(p, 'board');
  const fresh = await laptop.ctx.newPage();
  await fresh.goto(`${mock.siteUrl}#today`);
  await until(() => onToday(fresh), 'a closed app opens on Today, and the mark leaves the address');
  await fresh.close();
  // The same address typed into a tab where the app is already open.
  await nav(p, 'calendar');
  await p.goto(`${mock.siteUrl}#today`);
  await until(() => onToday(p), 'an open tab follows the link too');
  await synced(p);
});

await step('reminders: a changed address is saved again on the next visit; turning off removes the file; a browser without notifications says so', async () => {
  const p = laptop.page;
  const file = subFiles()[0];
  const old = mock.json(file).endpoint;
  // Nothing changed: a visit does not write the file again.
  const commits = mock.state.commits;
  await sleep(6500);
  assert(mock.state.commits === commits && mock.json(file).endpoint === old, 'an unchanged address is left alone');
  // The browser hands out a new address (it may do that at any time).
  await p.evaluate(() => { const r = JSON.parse(localStorage.getItem('__push')); r.endpoint = 'https://push.example.test/send/renewed'; localStorage.setItem('__push', JSON.stringify(r)); });
  await p.reload();
  await until(() => mock.json(file) && mock.json(file).endpoint === 'https://push.example.test/send/renewed', 'the new address replaces the old one in the same file', 15000);
  assert(subFiles().length === 1, 'still one file for this device');
  // Turn off.
  await p.click('#menu-btn');
  await p.locator('.menu-row', { hasText: 'Reminders' }).click();
  await sheetTitle(p, 'Reminders');
  await p.click('#rem-btn');
  await until(async () => /gets no more reminders/.test(await p.locator('.rem-ok').textContent()), 'turned off');
  await until(() => subFiles().length === 0, 'the file is removed from the data repo');
  assert((await p.evaluate(() => [localStorage.getItem('__push'), localStorage.getItem('__pushOff')])).join() === ',1', 'the browser stopped listening');
  assert((await p.locator('.rem-state').textContent()) === 'Reminders are off on this computer.', 'the sheet shows it is off');
  await p.locator('.sheet-h .icon-btn').click();
  await noSheet(p);
  await synced(p);

  // A browser with no notification support.
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, bypassCSP: true });
  await ctx.addInitScript(() => { delete window.PushManager; });
  const page = await ctx.newPage();
  await page.goto(mock.siteUrl);
  await page.locator('.setup .btn', { hasText: 'Not now' }).click();
  await noSheet(page);
  await page.click('#menu-btn');
  await page.locator('.menu-row', { hasText: 'Reminders' }).click();
  await until(async () => (await page.locator('.rem-state').textContent()) === 'This browser cannot receive notifications.', 'no support is said plainly');
  assert(await page.locator('#rem-btn').isHidden(), 'and no button is offered');
  await ctx.close();
});

await step('the logo comes from the private data repo: shown on a connected device, kept for offline use, never part of the public app', async () => {
  const p = laptop.page;
  const pic = async (rgb) => sharp({ create: { width: 574, height: 41, channels: 4, background: { ...rgb, alpha: 1 } } }).png().toBuffer();
  const red = await pic({ r: 204, g: 0, b: 0 }), white = await pic({ r: 255, g: 255, b: 255 });
  assert((await p.locator('#brand').textContent()) === 'My Tasks' && !(await p.locator('#brand img').count()), 'without a logo in the data repo the bar shows the app\'s name');
  mock.state.files.set('brand/logo.png', red); mock.state.files.set('brand/logo-dark.png', white);
  mock.write('brand/brand.json', JSON.stringify({ v: 1, name: 'Sample Works' }));
  await p.reload();
  await until(() => p.evaluate(() => { const i = document.querySelector('#brand .brand-light'); return i && i.complete && i.naturalWidth === 574 && i.offsetWidth === 182 && document.querySelector('#brand .brand-dark').offsetWidth === 0; }), 'the logo is drawn', 15000);
  assert((await p.locator('#brand').getAttribute('aria-label')) === 'Sample Works, My Tasks. Go to Today', 'and read out by its name');
  const src = await p.locator('#brand .brand-light').getAttribute('src');
  assert(sha256(Buffer.from(src.split(',')[1], 'base64')) === sha256(red), 'the picture is the one in the data repo');
  await p.evaluate(() => window.myTheme.set('dark'));
  assert(await p.evaluate(() => document.querySelector('#brand .brand-light').offsetWidth === 0 && document.querySelector('#brand .brand-dark').offsetWidth === 182 && getComputedStyle(document.getElementById('top')).backgroundColor === 'rgb(0, 0, 0)'), 'the dark look uses the other picture, on solid black');
  await p.evaluate(() => window.myTheme.set('light'));
  // The next visit draws it from the copy on the device, with GitHub out of reach.
  mock.state.mode.down = true;
  await p.reload();
  await until(() => p.locator('#brand .brand-light').count(), 'it is there without a connection');
  mock.state.mode.down = false;
  await synced(p);
  // A press on it leads to Today.
  await nav(p, 'board');
  await p.click('#brand');
  await until(() => p.evaluate(() => !document.getElementById('view-home').hidden), 'a press goes to Today');
  // Something that is not a picture is left alone, and taking the file away brings the name back.
  mock.state.files.set('brand/logo.png', Buffer.from('<svg onload="window.__xss=1"></svg>'));
  mock.write('brand/brand.json', JSON.stringify({ v: 2, name: 'Sample Works' }));
  const again = () => p.evaluate(async () => { await (await import('./js/brand.js')).refresh(true); });
  await again();
  assert((await p.locator('#brand .brand-light').getAttribute('src')) === src && (await p.evaluate(() => window.__xss)) === undefined, 'a file that is not a PNG picture is not used');
  mock.state.files.delete('brand/brand.json');
  await again();
  assert((await p.locator('#brand').textContent()) === 'My Tasks', 'no logo in the data repo, no logo in the bar');
  // The public files hold no picture of a logo.
  const files = await p.evaluate(async () => (await (await fetch('sw.js')).text()).match(/'[^']+\.(png|svg|jpg)'/g));
  assert(files.every((f) => f.startsWith("'icons/")), 'the app\'s own pictures are its icons only: ' + files);
  await nav(p, 'list');
});

await step('the task page: the update box stays in reach while the page scrolls, and above the on-screen keyboard; the task follows a window that changes size', async () => {
  const p = phone.page;
  await view(p, 'all');
  await openTask(p, 'Chase the lab results before Friday');
  const box = () => p.locator('.composer').evaluate((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; });
  const [top0, end0] = await box();
  assert(end0 === 844, 'the update box sits at the bottom of the screen: ' + end0);
  await p.evaluate(() => { const s = document.querySelector('.d-scroll'); s.scrollTop = s.scrollHeight; });
  assert((await box())[0] === top0, 'and stays there while the details scroll');
  assert(await p.locator('.composer .fix-btn').isHidden(), 'Correct shows once there is text');
  await p.locator('.composer .comp-text').fill('One line\nand another\nand a third');
  assert(await p.locator('.composer .fix-btn').isVisible() && (await box())[0] < top0 - 30, 'the box grows with the text');
  // An iPhone keyboard covers the page without making it shorter. The box moves up by as much.
  await p.evaluate(() => { const vv = window.visualViewport; Object.defineProperty(vv, 'height', { configurable: true, get: () => 508 }); vv.dispatchEvent(new Event('resize')); });
  assert((await box())[1] === 508, 'the box is right above the keyboard: ' + (await box())[1]);
  await p.evaluate(() => { const vv = window.visualViewport; delete vv.height; vv.dispatchEvent(new Event('resize')); });
  assert((await box())[1] === 844, 'and back down when it closes');
  // A new update shows on top of the updates, scrolled into sight.
  await p.locator('.composer .comp-text').fill('Called them, answer on Sunday');
  await p.evaluate(() => { document.querySelector('.d-scroll').scrollTop = 0; });
  await p.locator('.comp-row .btn-main').tap();
  await until(() => p.locator('.tl .tl-text').first().evaluate((el) => { const r = el.getBoundingClientRect(), c = document.querySelector('.composer').getBoundingClientRect(); return el.textContent === 'Called them, answer on Sunday' && r.top > 50 && r.bottom <= c.top + 1; }), 'the update is in sight above the box');
  await p.goBack();
  await until(async () => !(await p.locator('#detail-col.is-open').count()), 'task page closed');
  // The New task sheet keeps its buttons above the keyboard, and the bar at the bottom makes way while you type.
  await p.tap('#fab');
  await until(() => p.locator('.sheet').count(), 'new task sheet');
  await p.evaluate(() => { const vv = window.visualViewport; Object.defineProperty(vv, 'height', { configurable: true, get: () => 508 }); vv.dispatchEvent(new Event('resize')); });
  await sleep(250);
  const sh = await p.locator('.sheet').evaluate((el) => { const r = el.getBoundingClientRect(), b = el.querySelector('button[type=submit]').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), Math.round(b.bottom)]; });
  assert(sh[0] >= 0 && sh[1] === 508 && sh[2] < 508, 'the sheet and its Add task button fit above the keyboard: ' + sh);
  await p.evaluate(() => { const vv = window.visualViewport; delete vv.height; vv.dispatchEvent(new Event('resize')); });
  await p.locator('.sheet-h .icon-btn').tap();
  await until(async () => !(await p.locator('.overlay').count()), 'sheet closed');
  // Android makes the page itself shorter. The bar comes back when the keyboard is closed, also while the box is still in use.
  const keyboard = async (px) => { await p.evaluate((h) => { const vv = window.visualViewport; if (h) Object.defineProperty(vv, 'height', { configurable: true, get: () => window.innerHeight - h }); else delete vv.height; vv.dispatchEvent(new Event('resize')); }, px); await sleep(80); };
  await p.locator('#add-input').tap();
  assert(await p.locator('#tabbar').isVisible(), 'the bar stays until the keyboard is there');
  await keyboard(330);
  assert(await p.locator('#tabbar').isHidden(), 'no bar over the keyboard while typing');
  await keyboard(0);
  assert(await p.locator('#tabbar').isVisible() && await p.evaluate(() => document.activeElement.id === 'add-input'), 'keyboard closed, box still in use: the bar is back');
  await keyboard(330);
  await p.locator('#add-input').blur();
  await sleep(80);
  assert(await p.locator('#tabbar').isVisible(), 'and it is back as soon as the box is left');
  await keyboard(0);
  // A computer window made narrow, with a task open and an update half written.
  const q = laptop.page;
  await view(q, 'all');
  await openTask(q, 'Chase the lab results before Friday');
  await q.locator('.composer .comp-text').fill('Half written');
  await q.setInputFiles('#file-input', [arabic]);
  await until(() => q.locator('.pend').count(), 'a file waiting to go with it');
  await q.setViewportSize({ width: 700, height: 900 });
  await until(() => q.locator('#tabbar').isVisible(), 'the phone layout takes over');
  await until(async () => (await q.locator('.composer .comp-text').inputValue()) === 'Half written' && (await q.locator('.d-title').inputValue()) === 'Chase the lab results before Friday', 'the task and the update stay');
  assert((await q.locator('.pend').count()) === 1, 'and the file that waits');
  assert(await q.locator('.detail-col').evaluate((el) => el.getBoundingClientRect().width === 700), 'the task fills the screen');
  await q.setViewportSize({ width: 1440, height: 900 });
  await until(() => q.locator('#top-nav').isVisible(), 'and back');
  assert(await q.locator('.detail-col').evaluate((el) => el.getBoundingClientRect().width === 560) && await rowOf(q, 'Chase the lab results before Friday').evaluate((el) => el.classList.contains('is-open')), 'the task is a panel beside the list, and its row is marked');
  await q.locator('.pend .icon-btn').click();
  await q.locator('.composer .comp-text').fill('');
  await closeTask(q);
});

await step('data saved by a newer version of the app is not written over', async () => {
  await view(laptop.page, 'all');
  await synced(laptop.page);
  const V = await laptop.page.evaluate(async () => (await import('./js/model.js')).VERSION);
  mock.write('active.json', mock.text('active.json').replace(`{"v":${V},`, '{"v":99,'));
  await laptop.page.evaluate(async () => { (await import('./js/store.js')).syncNow(); });
  await until(() => laptop.page.locator('.banner.is-bad', { hasText: 'newer version' }).count(), 'the reason is shown');
  await add(laptop.page, 'Typed on the older version');
  await sleep(2500);
  assert(mock.text('active.json').startsWith('{"v":99,') && !remoteTask('Typed on the older version'), 'nothing was written over the newer data');
  mock.write('active.json', mock.text('active.json').replace('{"v":99,', `{"v":${V},`));
  await laptop.page.evaluate(async () => { (await import('./js/store.js')).syncNow(); });
  await until(() => remoteTask('Typed on the older version'), 'the change goes up once the versions match');
  await until(async () => !(await laptop.page.locator('.banner.is-bad').count()), 'message cleared');
  await synced(laptop.page);
});

await step('expired token: changes stay on the device and go up after reconnecting', async () => {
  mock.state.mode.auth401 = true;
  await until(() => laptop.page.locator('.banner.is-bad', { hasText: 'needs a new token' }).count(), 'banner about the token');
  assert((await pill(laptop.page)) === 'Sign in again', 'pill says Sign in again');
  await add(laptop.page, 'Added while signed out');
  await shot(laptop.page, '09-laptop-token-expired');
  await sleep(1500);
  assert(!remoteTask('Added while signed out'), 'not on GitHub yet');
  mock.state.mode.auth401 = false;
  await laptop.page.locator('.banner .link-btn', { hasText: 'Reconnect' }).click();
  await laptop.page.fill('#s-token', TOKEN);
  await laptop.page.click('.setup button[type=submit]');
  await until(() => remoteTask('Added while signed out'), 'task saved after reconnecting');
  await synced(laptop.page);
  // The phone used the same token, so it asks too. It reconnects the same way.
  await until(() => phone.page.locator('.banner.is-bad', { hasText: 'needs a new token' }).count(), 'phone also asks for a token');
  await shot(phone.page, '09b-phone-token-expired');
  await phone.page.locator('.banner .link-btn', { hasText: 'Reconnect' }).click();
  await phone.page.fill('#s-token', TOKEN);
  await phone.page.click('.setup button[type=submit]');
  await until(() => rowOf(phone.page, 'Added while signed out').count(), 'and it reaches the phone', 15000);
  await synced(phone.page);
});

await step('a token without write permission is explained, then recovers', async () => {
  mock.state.mode.readOnly = true;
  await add(laptop.page, 'Added with a read-only token');
  await until(() => laptop.page.locator('.banner.is-bad', { hasText: 'Read and write' }).count(), 'banner explains the permission');
  mock.state.mode.readOnly = false;
  await until(() => remoteTask('Added with a read-only token'), 'saved once the permission is right');
  await synced(laptop.page);
});

await step('GitHub refusing a save (409 twice, then a 500 error) does not lose the change', async () => {
  mock.state.mode.failSeq = [409, 409, 500];
  await add(laptop.page, 'Saved through two conflicts and a server error');
  await until(() => remoteTask('Saved through two conflicts and a server error'), 'saved on the next try', 15000);
  assert(mock.state.mode.failSeq.length === 0, 'all three refusals were met');
  await synced(laptop.page);
  await until(async () => !(await laptop.page.locator('.banner.is-bad').count()), 'no error message is left behind');
  // a save that GitHub keeps refusing is reported with GitHub's own reason, and goes through once it stops
  mock.state.mode.failSeq = Array(14).fill(422);
  await add(laptop.page, 'Refused many times');
  await until(() => laptop.page.locator('.banner.is-bad', { hasText: 'did not take the save yet (simulated failure)' }).count(), 'the reason is shown', 20000);
  mock.state.mode.failSeq = [];
  await until(() => remoteTask('Refused many times'), 'saved once GitHub accepts', 15000);
  await synced(laptop.page);
  // a file that vanished on GitHub while this device still holds its version id: 404 instead of 422
  mock.state.mode.missingShaStatus = 404;
  mock.state.files.delete('active.json');
  await add(laptop.page, 'Saved after the file went missing');
  await until(() => remoteTask('Saved after the file went missing') && remoteTask('Check the month-end invoices'), 'file written again with everything in it', 15000);
  mock.state.mode.missingShaStatus = 422;
  await synced(laptop.page);
});

await step('finished tasks older than 30 days move to a monthly file and can be brought back', async () => {
  const data = remote();
  const now = Date.now(); const doneAt = now - 45 * 86400000;
  const id = 'told' + now.toString(36);
  data.tasks[id] = { id, title: 'Old finished task', account: '', status: 'done', priority: 0, due: '', waitingOn: '', notes: 'kept', repeat: '', statusAt: doneAt, doneAt, createdAt: doneAt - 86400000, updatedAt: doneAt,
    m: { title: doneAt, status: doneAt, doneAt, statusAt: doneAt }, updates: { u1: { id: 'u1', at: doneAt, text: 'closing note', kind: 'note', files: [], updatedAt: doneAt } } };
  mock.write('active.json', JSON.stringify(data));
  await laptop.page.evaluate(() => localStorage.removeItem('mytasks.archived'));
  const month = await laptop.page.evaluate(async (ts) => (await import('./js/model.js')).monthOf(ts), doneAt);
  await until(() => mock.json(`archive/${month}.json`), 'monthly archive file written', 15000);
  assert(mock.json(`archive/${month}.json`).tasks[id].updates.u1.text === 'closing note', 'archived with its updates');
  await until(() => remote().tasks[id] && remote().tasks[id].gone === 'archived', 'main file keeps only a marker');
  await synced(laptop.page);
  await view(laptop.page, 'done');
  await laptop.page.locator('.older .btn', { hasText: 'Show older' }).click();
  await laptop.page.locator('.sec-h.is-btn').first().click();
  await until(() => rowOf(laptop.page, 'Old finished task').count(), 'old task listed');
  await rowOf(laptop.page, 'Old finished task').locator('.row-main').click();
  await until(() => laptop.page.locator('.tl-text', { hasText: 'closing note' }).count(), 'its update is readable');
  await shot(laptop.page, '10-laptop-older-task');
  await laptop.page.locator('.btn', { hasText: 'Move back to To do' }).click();
  await until(() => remote().tasks[id] && remote().tasks[id].status === 'todo', 'back in the main file as To do', 15000);
  await until(() => !mock.json(`archive/${month}.json`).tasks[id], 'removed from the archive file');
  await view(laptop.page, 'all');
  await until(() => rowOf(laptop.page, 'Old finished task').count(), 'back in All');
  await until(() => rowOf(phone.page, 'Old finished task').count(), 'and on the phone', 15000);
});

await step('starter tasks show a one-time note and can be kept', async () => {
  const data = remote(); const now = Date.now();
  data.tasks.tstarter1 = { id: 'tstarter1', title: 'Starter item', account: '', status: 'todo', priority: 0, due: '', waitingOn: '', notes: '', repeat: '', statusAt: now, doneAt: 0, starter: 1, createdAt: now, updatedAt: now, m: { title: now, starter: now }, updates: {} };
  mock.write('active.json', JSON.stringify(data));
  await until(() => laptop.page.locator('.banner', { hasText: '1 starter task was loaded' }).count(), 'starter note');
  await laptop.page.locator('.banner .link-btn', { hasText: 'Keep them' }).click();
  await until(async () => !(await laptop.page.locator('.banner').count()), 'note goes away');
  await until(() => remote().tasks.tstarter1.starter === 0, 'flag cleared on GitHub');
});

await step('week summary, Excel export and backup produce real content', async () => {
  await laptop.page.click('#menu-btn');
  await laptop.page.locator('.menu-row', { hasText: 'Copy week summary' }).click();
  const txt = await until(() => laptop.page.evaluate(() => (window.__clip && window.__clip.startsWith('Week summary') ? window.__clip : '')), 'summary copied');
  assert(txt.includes('North field') && txt.includes('Check the month-end invoices'), 'summary names the account and task:\n' + txt);
  await until(async () => !(await laptop.page.locator('.overlay').count()), 'menu closed');
  await laptop.page.click('#menu-btn');
  const [csv] = await Promise.all([laptop.page.waitForEvent('download'), laptop.page.locator('.menu-row', { hasText: 'Export to Excel' }).click()]);
  const csvText = fs.readFileSync(await csv.path(), 'utf8');
  assert(/^my-tasks-\d{4}-\d{2}-\d{2}\.csv$/.test(csv.suggestedFilename()) && csvText.charCodeAt(0) === 0xfeff && csvText.includes('"Check the month-end invoices","North field","To do","Medium",'), 'csv content');
  assert(csvText.includes('"Priority","Start","Due","Assigned to","Progress %","Subtasks"') && /"Order the scale inhibitor","North field","In progress","High","","\d{4}-\d{2}-\d{2}","Omar","100","2\/2"/.test(csvText), 'csv carries priority, start, person, progress and subtasks:\n' + csvText.split('\r\n').filter((l) => l.includes('scale inhibitor')).join('\n'));
  await until(async () => !(await laptop.page.locator('.overlay').count()), 'menu closed');
  await laptop.page.click('#menu-btn');
  const [bak] = await Promise.all([laptop.page.waitForEvent('download'), laptop.page.locator('.menu-row', { hasText: 'Download a backup' }).click()]);
  const b = JSON.parse(fs.readFileSync(await bak.path(), 'utf8'));
  assert(Object.keys(b.tasks).length >= 5 && b.settings.accounts.length === 2, 'backup holds the tasks and accounts');
});

await step('a data file over 1 MB still loads and saves (GitHub sends it without content)', async () => {
  const data = remote(); const now = Date.now();
  for (let i = 0; i < 900; i++) { const id = 'tbulk' + i; data.tasks[id] = { id, title: 'Bulk task ' + i, account: '', status: 'todo', priority: 0, due: '', waitingOn: '', notes: 'x'.repeat(1100), repeat: '', statusAt: now, doneAt: 0, createdAt: now + i, updatedAt: now, m: { title: now }, updates: {} }; }
  mock.write('active.json', JSON.stringify(data));
  assert(mock.state.files.get('active.json').length > 1048576, 'file is over 1 MB');
  await until(async () => (await laptop.page.locator('.tab[data-view="all"] small').textContent()) >= '900', 'all tasks loaded on the laptop', 20000);
  await add(laptop.page, 'Added after the big load');
  await until(() => remoteTask('Added after the big load') && Object.keys(remote().tasks).length > 900, 'saved without dropping anything', 20000);
  await synced(laptop.page);
  // The device that saved must not download the big file again: one small description, then 304s.
  mock.state.log.length = 0;
  await sleep(2500);
  const mine = mock.state.log.filter((c) => c.path.endsWith('/active.json'));
  assert(mine.filter((c) => c.accept.includes('raw')).length <= 1, 'at most one full download in the quiet period (the phone picking up the change): ' + mine.map((c) => `${c.status}${c.accept.includes('raw') ? 'raw' : ''}`).join(','));
  mock.state.log.length = 0;
  await sleep(2000);
  const quietCalls = mock.state.log.filter((c) => c.path.endsWith('/active.json'));
  assert(quietCalls.length >= 2 && quietCalls.every((c) => c.status === 304), 'big file polled with 304s: ' + quietCalls.map((c) => c.status).join(','));
  // GitHub refusing to describe a big file at all: the app switches to asking for the bytes, still with 304s
  mock.state.mode.refuseBig = true;
  await add(laptop.page, 'Added while big files are refused');
  await until(() => remoteTask('Added while big files are refused') && Object.keys(remote().tasks).length > 901, 'saved in raw mode', 20000);
  await synced(laptop.page);
  await until(() => rowOf(phone.page, 'Added while big files are refused').count(), 'the phone reads it in raw mode too', 20000);
  await sleep(2000);
  mock.state.log.length = 0;
  await sleep(2500);
  const rawCalls = mock.state.log.filter((c) => c.path.endsWith('/active.json'));
  assert(rawCalls.length >= 2 && rawCalls.every((c) => c.status === 304 && c.accept.includes('raw')), 'raw mode polled with 304s: ' + rawCalls.map((c) => `${c.status}`).join(','));
  mock.state.mode.refuseBig = false;
  // tidy up so the screenshots below show a normal list
  const d2 = remote(); for (const k of Object.keys(d2.tasks)) if (k.startsWith('tbulk')) d2.tasks[k] = { id: k, gone: 'deleted', updatedAt: Date.now() };
  mock.write('active.json', JSON.stringify(d2));
  await until(async () => Number(await laptop.page.locator('.tab[data-view="all"] small').textContent()) < 50, 'bulk tasks removed', 20000);
  await synced(laptop.page);
});

await step('reload keeps everything, including while offline', async () => {
  await phone.ctx.setOffline(true);
  await add(phone.page, 'Added on the phone with no signal');
  await sleep(500);
  await phone.ctx.setOffline(false);
  // reload while GitHub cannot be reached: the task must still be there, from the copy on the device
  mock.state.mode.down = true;
  await phone.page.reload();
  await view(phone.page, 'all');
  await until(() => rowOf(phone.page, 'Added on the phone with no signal').count(), 'task survives a reload with no connection');
  assert((await pill(phone.page)) === 'Offline', 'pill says Offline');
  await shot(phone.page, '11-phone-offline-list');
  mock.state.mode.down = false;
  await until(() => remoteTask('Added on the phone with no signal'), 'sent once GitHub is reachable', 15000);
  await synced(phone.page);
});

await step('disconnect removes the token and the local copy from the device', async () => {
  await phone.page.evaluate(() => localStorage.setItem('mytasks.brand', JSON.stringify({ at: Date.now(), sha: 'x' })));
  await phone.page.click('#sync-btn');
  await phone.page.locator('.sheet .btn-danger', { hasText: 'Disconnect' }).click();
  await phone.page.locator('.sheet .btn-danger', { hasText: 'Disconnect' }).last().click();
  await until(() => phone.page.locator('.sheet-h h2', { hasText: 'Connect to GitHub' }).count(), 'back to the setup sheet');
  const left = await phone.page.evaluate(() => ({ cfg: localStorage.getItem('mytasks.cfg'), data: localStorage.getItem('mytasks.data'), fix: localStorage.getItem('mytasks.correct'), brand: localStorage.getItem('mytasks.brand') }));
  assert(left.cfg === null && left.data === null, 'nothing left on the device');
  assert(left.fix === null && left.brand === null, 'the checker choice and the logo are removed too: ' + left.fix);
  assert(remoteTask('Check the month-end invoices'), 'data on GitHub untouched');
});

await step('a public data repo is refused', async () => {
  mock.state.isPrivate = false;
  await phone.page.fill('#s-repo', REPO); await phone.page.fill('#s-token', TOKEN);
  await phone.page.click('.setup button[type=submit]');
  await until(async () => /public repo/.test(await phone.page.locator('.form-msg').textContent()), 'refusal message');
  mock.state.isPrivate = true;
  // Connect by pasting the setup link into the token box, with the repo box empty.
  await phone.page.fill('#s-repo', ''); await phone.page.fill('#s-token', setupLink);
  await phone.page.click('.setup button[type=submit]');
  await until(async () => !(await phone.page.locator('.overlay').count()), 'connects with a pasted link once the repo is private');
  await synced(phone.page);
  assert((await phone.page.evaluate(() => JSON.parse(localStorage.getItem('mytasks.cfg')).repo)) === REPO, 'repo taken from the pasted link');
});

await step('with the page security policy on: loads clean, works on the device alone, QR code draws', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(mock.siteUrl);
  await until(() => page.locator('.sheet-h h2', { hasText: 'Connect to GitHub' }).count(), 'setup sheet under the policy');
  await shot(page, '12-phone-setup');
  await page.locator('.setup .btn', { hasText: 'Not now' }).click();
  await until(async () => !(await page.locator('.overlay').count()), 'sheet closed');
  await until(() => page.locator('.welcome h2', { hasText: 'No tasks yet' }).count(), 'an empty Today asks for the first task');
  await shot(page, '12b-phone-welcome');
  await page.locator('.welcome .btn-main').click();
  await page.fill('#nt-title', 'First task');
  await page.press('#nt-title', 'Enter');
  await until(() => page.locator('.day.is-none .row').count(), 'the days take over once there is a task');
  for (const key of ['board', 'calendar', 'list']) await nav(page, key);
  await add(page, 'Local only task');
  assert((await pill(page)) === 'This device only', 'pill says This device only');
  await until(() => page.locator('.banner', { hasText: 'saved on this device only' }).count(), 'note about connecting');
  await shot(page, '13-phone-local-only');
  const qr = await page.evaluate(async () => { const { makeQr } = await import('./js/qr.js'); const svg = await makeQr('https://example.github.io/my-tasks/#setup=' + 'A'.repeat(180)); return svg.querySelector('path').getAttribute('d').length; });
  assert(qr > 2000, 'QR path drawn');
  const subject = await page.evaluate(async () => {
    const mail = await import('./js/mail.js');
    const el = await mail.render(new Blob(['From: a@example.com\r\nTo: b@example.com\r\nSubject: Policy check\r\nMIME-Version: 1.0\r\nContent-Type: text/plain\r\n\r\nHello\r\n']), 'note.eml');
    return el.querySelector('.mail-subject').textContent;
  });
  assert(subject === 'Policy check', 'the background email reader runs under the policy');
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  assert(/connect-src 'self' https:\/\/api\.github\.com https:\/\/api\.languagetool\.org;/.test(policy), 'the page may talk to GitHub and the free checker only: ' + policy);
  assert(/script-src 'self';/.test(policy) && !/unsafe-eval/.test(policy), 'scripts still come from the app only');
  assert(errs.length === 0, 'console errors: ' + errs.join(' | '));
  await ctx.close();
});

await step('an attached email (.eml and Outlook .msg) is readable on the phone, with its own attachments', async () => {
  const inner = crypto.randomBytes(3000);
  const eml = [
    'From: =?UTF-8?B?2KPYrdmF2K8=?= <sender@example.com>', 'To: First Person <one@example.com>, two@example.com', 'Cc: "Third, Person" <three@example.com>',
    'Subject: =?UTF-8?Q?RE:_Test_method_=E2=80=93_=D8=AA=D9=82=D8=B1=D9=8A=D8=B1?=', 'Date: Sat, 19 Dec 2026 09:30:00 +0400', 'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mix"', '', '--mix', 'Content-Type: multipart/alternative; boundary="alt"', '',
    '--alt', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Dear team,=0D=0AThe test result is attached =E2=9C=93. See https://example.com/r/1=', '23 for details.', '',
    '--alt', 'Content-Type: text/html; charset=UTF-8', '', '<html><body><p>Dear team,</p><script>window.__mailxss=1</script><img src=x onerror="window.__mailxss=2"></body></html>', '--alt--',
    '--mix', 'Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document; name="result.docx"', 'Content-Disposition: attachment; filename="result.docx"', 'Content-Transfer-Encoding: base64', '',
    inner.toString('base64').replace(/(.{76})/g, '$1\r\n'), '--mix--', ''].join('\r\n');
  const samples = process.env.MSG_SAMPLES || '';
  const haveMsg = !!samples && fs.existsSync(path.join(samples, 'attachmentsOrder.msg'));
  await view(laptop.page, 'all');
  await add(laptop.page, 'Email preview check');
  await openTask(laptop.page, 'Email preview check');
  const list = [{ name: 'RE Test method.eml', mimeType: 'message/rfc822', buffer: Buffer.from(eml) }];
  if (haveMsg) for (const f of ['attachmentsOrder.msg', 'Hello +CJK.msg', 'newOutlook Microsoft Outlook test.msg']) list.push({ name: f, mimeType: 'application/vnd.ms-outlook', buffer: fs.readFileSync(path.join(samples, f)) });
  await laptop.page.setInputFiles('#file-input', list);
  await laptop.page.locator('.composer .comp-row .btn-main').click();
  await until(async () => (await laptop.page.locator('.tl .file').count()) === list.length, 'emails attached', 20000);
  await synced(laptop.page);
  await view(phone.page, 'all');
  await until(() => rowOf(phone.page, 'Email preview check').locator('.row-sub', { hasText: list.length === 1 ? '1 file' : `${list.length} files` }).count(), 'reaches the phone');
  await openTask(phone.page, 'Email preview check');
  await phone.page.locator('.file', { hasText: 'RE Test method.eml' }).click();
  await until(() => phone.page.locator('.mail-subject').count(), 'email shown', 15000);
  const txt = await phone.page.locator('.mail').innerText();
  for (const part of ['RE: Test method – تقرير', 'أحمد <sender@example.com>', 'First Person <one@example.com>; two@example.com', 'Third, Person <three@example.com>', 'Sat, 19 Dec 2026', 'The test result is attached ✓. See https://example.com/r/123 for details.', 'result.docx']) assert(txt.includes(part), `email text lacks "${part}":\n${txt}`);
  assert((await phone.page.evaluate(() => window.__mailxss)) === undefined, 'nothing inside the email ran');
  await shot(phone.page, '17-phone-email');
  const [dl] = await Promise.all([phone.page.waitForEvent('download'), phone.page.locator('.mail .file', { hasText: 'result.docx' }).click()]);
  assert(dl.suggestedFilename() === 'result.docx' && sha256(fs.readFileSync(await dl.path())) === sha256(inner), 'attachment inside the email downloads unchanged');
  await phone.page.goBack();
  if (haveMsg) {
    const cases = [['attachmentsOrder.msg', ['Attachments order', 'A.docx', 'D.docx']], ['Hello +CJK.msg', ['Hello +CJK', '你好', 'こんにちは', '안녕하세요']], ['newOutlook Microsoft Outlook test.msg', ['Microsoft Outlook', 'ku@digitaldolphins.jp']]];
    for (const [file, parts] of cases) {
      await until(async () => !(await phone.page.locator('.overlay').count()), 'sheet closed');
      await phone.page.locator('.file', { hasText: file }).click();
      await until(() => phone.page.locator('.mail-subject').count(), file + ' shown', 15000);
      const t = await phone.page.locator('.mail').innerText();
      for (const part of parts) assert(t.includes(part), `${file} lacks "${part}":\n${t}`);
      assert((await phone.page.locator('.mail-body').innerText()).trim().length > 3, file + ' has body text');
      if (file === 'attachmentsOrder.msg') {
        await shot(phone.page, '18-phone-outlook-msg');
        const [d2] = await Promise.all([phone.page.waitForEvent('download'), phone.page.locator('.mail .file', { hasText: 'B.docx' }).click()]);
        const bytes = fs.readFileSync(await d2.path());
        assert(d2.suggestedFilename() === 'B.docx' && bytes.length === 11631 && bytes[0] === 0x50 && bytes[1] === 0x4b, 'Word file inside the Outlook email downloads whole');
      }
      await phone.page.goBack();
    }
  } else console.log('      (MSG_SAMPLES not set: the Outlook .msg part was skipped)');
  await until(async () => !(await phone.page.locator('.overlay').count()), 'sheet closed');
  await phone.page.goBack();
});

await step('a damaged email file cannot freeze the app: the preview gives up and Download still works', async () => {
  const bytes = damagedMsg(22);
  if (!(await laptop.page.locator('#detail-col.is-open').count())) { await view(laptop.page, 'all'); await openTask(laptop.page, 'Email preview check'); }
  await laptop.page.setInputFiles('#file-input', [{ name: 'Damaged.msg', mimeType: 'application/vnd.ms-outlook', buffer: bytes }]);
  await laptop.page.locator('.composer .comp-row .btn-main').click();
  await until(() => laptop.page.locator('.tl .file', { hasText: 'Damaged.msg' }).count(), 'damaged file attached', 20000);
  await laptop.page.locator('.tl .file', { hasText: 'Damaged.msg' }).click();
  const btn = laptop.page.locator('.sheet .btn', { hasText: 'Download' });
  await until(() => btn.count(), 'Download is offered without waiting for the preview', 4000);
  await sleep(1500);
  const t0 = Date.now();
  assert((await laptop.page.evaluate(() => 1 + 1)) === 2 && Date.now() - t0 < 1500, 'the page still answers while the reader is stuck');
  const [dl] = await Promise.all([laptop.page.waitForEvent('download'), btn.click()]);
  assert(sha256(fs.readFileSync(await dl.path())) === sha256(bytes), 'the damaged file still downloads unchanged');
  await until(() => laptop.page.locator('.file-view', { hasText: 'cannot be shown here' }).count(), 'the preview gives up with a clear message', 16000);
  await laptop.page.locator('.sheet-h .icon-btn').click();
  await until(async () => !(await laptop.page.locator('.overlay').count()), 'sheet closed');
  await closeTask(laptop.page);
});

await step('after one visit the app opens with no connection at all', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await page.goto(mock.siteUrl);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await until(() => page.evaluate(async () => { const c = await caches.open('my-tasks-v11'); const urls = (await c.keys()).map((r) => r.url); return urls.length >= 27 && ['js/today.js', 'js/agenda.js', 'js/brand.js', 'js/correct.js', 'js/spell.js', 'js/fields.js', 'js/reminders.js', 'icons/badge-96.png'].every((f) => urls.some((u) => u.endsWith(f))); }), 'app files saved for offline use, the new ones included');
  await page.locator('.setup .btn', { hasText: 'Not now' }).click();
  await until(async () => !(await page.locator('.overlay').count()), 'sheet closed');
  await nav(page, 'list');
  await add(page, 'Written before going offline');
  await sleep(400);
  await ctx.setOffline(true);
  await page.reload();
  await until(() => rowOf(page, 'Written before going offline').count(), 'page and task load offline');
  await add(page, 'Written while offline');
  await page.locator('#menu-btn').click();
  await until(() => page.locator('.menu-row', { hasText: 'Accounts' }).count(), 'menu works offline');
  await ctx.close();
});

await step('the phone closes the page while an update is half written: the task opens again with the text; Back and Add clear it', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, bypassCSP: true });
  const page = await ctx.newPage();
  await page.goto(mock.siteUrl);
  await page.locator('.setup .btn', { hasText: 'Not now' }).click();
  await until(async () => !(await page.locator('.overlay').count()), 'sheet closed');
  await nav(page, 'list');
  await add(page, 'Ask about the crane'); await add(page, 'Another task');
  await openTask(page, 'Ask about the crane');
  const text = page.locator('.composer .comp-text');
  await text.fill('Called at nine, he is asking');
  await sleep(500);
  await page.reload();
  await until(async () => (await page.locator('#detail-col.is-open').count()) && (await page.locator('.d-title').inputValue()) === 'Ask about the crane' && (await text.inputValue()) === 'Called at nine, he is asking', 'the task is open again, with the text');
  assert(await page.locator('.comp-more').isVisible(), 'the box is as tall as its text needs, with Correct under it');
  // The Back key closes the task once, as before, and stays in the app.
  await page.goBack();
  await until(async () => !(await page.locator('#detail-col.is-open').count()) && (await page.locator('#list .row').count()) === 2, 'Back closes the task');
  assert(page.url().startsWith(mock.siteUrl), 'still in the app');
  await page.reload();
  await until(() => page.locator('#list .row').count(), 'loaded again');
  await sleep(250);
  assert(!(await page.locator('#detail-col.is-open').count()), 'a task that was closed stays closed');
  await openTask(page, 'Another task');
  assert((await text.inputValue()) === '', 'the text belongs to its own task');
  await page.locator('.d-close').tap();
  await openTask(page, 'Ask about the crane');
  assert((await text.inputValue()) === 'Called at nine, he is asking', 'and is still there');
  await page.locator('.comp-row .btn-main').tap();
  await until(async () => (await page.locator('.tl .tl-text').first().textContent()) === 'Called at nine, he is asking' && (await text.inputValue()) === '', 'added');
  assert((await page.evaluate(() => localStorage.getItem('mytasks.drafts'))) === null, 'nothing is left behind on the device');
  await ctx.close();
});

await step('an update reaches a page that was left open on the earlier version; a page on the new version is left alone', async () => {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const old = await ctx.newPage();
  await old.goto(mock.siteUrl);
  await old.evaluate(() => navigator.serviceWorker.ready);
  await until(() => old.evaluate(() => !!navigator.serviceWorker.controller), 'the page is looked after by the service worker');
  // Make it the earlier version: its saved files have an earlier number, and that is what it answers.
  await old.evaluate(async () => {
    await caches.open('my-tasks-v1');
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (m, ...rest) { return post.call(this, m && m.v ? { v: 1 } : m, ...rest); };
    window.earlier = true;
  });
  mock.state.swNote = '\n// the next version\n';
  const fresh = await ctx.newPage();
  await fresh.goto(mock.siteUrl);
  await fresh.evaluate(() => { window.stays = true; });
  await until(() => Promise.race([old.evaluate(() => !window.earlier && !!document.querySelector('.nav-b')).catch(() => false), sleep(700)]), 'the page left open is loaded again', 12000);
  assert(await fresh.evaluate(() => window.stays === true), 'the page that was just opened is not loaded a second time');
  assert(!(await fresh.evaluate(() => caches.keys())).includes('my-tasks-v1'), 'the files of the earlier version are gone');
  // A page that nobody loads again looks for the new version by itself when you leave it, once an hour at most.
  await old.close();
  const leave = () => fresh.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; });
  await fresh.evaluate(() => { window.worker = navigator.serviceWorker.controller; });
  const renewed = () => fresh.evaluate(() => navigator.serviceWorker.controller !== window.worker).catch(() => false);
  mock.state.swNote = '\n// the version after that\n';
  await leave(); await sleep(900);
  assert(!(await renewed()), 'not within the hour');
  await fresh.clock.setFixedTime(new Date(Date.now() + 2 * 3600000));
  await leave();
  await until(renewed, 'the page that stayed open has the new version ready', 8000);
  mock.state.swNote = '';
  await ctx.close();
});

await step('two tabs in one browser, offline: a change in one is not lost by the other', async () => {
  const ctx = laptop.ctx;
  const tabB = await ctx.newPage();
  await tabB.goto(mock.siteUrl);
  await view(tabB, 'all');
  await synced(tabB);
  await ctx.setOffline(true);
  await view(laptop.page, 'all');
  await add(laptop.page, 'Typed in tab A while offline');
  await until(() => rowOf(tabB, 'Typed in tab A while offline').count(), 'tab B shows it at once');
  await sleep(400);
  await tabB.reload();                         // tab B writes its copy as it reloads
  await view(tabB, 'all');
  await until(() => rowOf(tabB, 'Typed in tab A while offline').count(), 'still there after tab B reloads');
  await ctx.setOffline(false);
  await tabB.evaluate(() => window.dispatchEvent(new Event('online')));
  await until(() => remoteTask('Typed in tab A while offline'), 'tab B sends tab A\'s change', 15000);
  await tabB.close();
  await synced(laptop.page);
});

await step('Today with nothing due says so, and still shows a task that has no date; finished tasks fold away under Done', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, bypassCSP: true });
  const page = await ctx.newPage();
  await page.goto(mock.siteUrl);
  await page.locator('.setup .btn', { hasText: 'Not now' }).click();
  await until(async () => !(await page.locator('.overlay').count()), 'sheet closed');
  await view(page, 'all');
  await add(page, 'No date yet');
  await nav(page, 'home');
  assert((await page.locator('.day.is-today .day-none').textContent()) === 'Nothing due today.' && (await bandLine(page)) === 'Nothing due today or tomorrow. Nothing is late.', 'said plainly: ' + await bandLine(page));
  assert((await page.locator('.day.is-none .row-title').allTextContents()).join() === 'No date yet', 'the task without a date is at the end');
  await page.locator('.day.is-none .tick').tap();
  await until(() => page.locator('.day.is-done .day-more', { hasText: 'Show 1 finished task' }).count(), 'finished today: folded away under Done');
  assert((await bandLine(page)).endsWith('1 done today.') && !(await page.locator('.day.is-done .row').count()), 'and counted in the line');
  await page.locator('.day-more').tap();
  await until(() => page.locator('.day.is-done .row.is-done').count(), 'a tap shows it');
  await page.locator('.day.is-done .tick').tap();
  await until(() => page.locator('.day.is-none .row').count(), 'ticking it again puts it back');
  await ctx.close();
});

await step('the date buttons: today, tomorrow, the end of this work week, the next one; no day twice; No date only when there is one', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, bypassCSP: true });
  const page = await ctx.newPage();
  const shown = () => page.locator('.nt .quick .chip:visible').allTextContents();
  for (const [day, want] of [['2026-12-22', 'Today,Tomorrow,Thu 24,Sun 27'], ['2026-12-23', 'Today,Tomorrow,Sun 27'], ['2026-12-24', 'Today,Tomorrow,Sun 27'], ['2026-12-26', 'Today,Tomorrow,Thu 31']]) {
    await page.clock.setFixedTime(new Date(`${day}T12:00:00Z`));
    await page.goto(mock.siteUrl);
    await page.locator('.setup .btn', { hasText: 'Not now' }).click();
    await until(async () => !(await page.locator('.overlay').count()), 'sheet closed');
    await page.tap('#fab');
    await until(() => page.locator('.nt .quick').count(), 'new task sheet');
    assert((await shown()).join() === want, `${day}: ${await shown()}`);
    await page.locator('.nt .quick .chip', { hasText: 'Tomorrow' }).tap();
    assert((await shown()).join() === `${want},No date` && (await page.locator('.nt .quick .is-on').allTextContents()).join() === 'Tomorrow', `${day}: tomorrow is marked once, and No date is offered`);
    await page.locator('.nt .quick .chip', { hasText: 'No date' }).tap();
    assert((await shown()).join() === want && !(await page.inputValue('#nt-due')) && !(await page.locator('.nt .quick .is-on').count()), `${day}: the date is gone and so is the button`);
    assert(await page.evaluate(() => document.activeElement.matches('.nt .quick .chip')), 'the keyboard stays in the row of buttons');
  }
  await ctx.close();
});

const toastText = (page) => page.locator('.toast span').first().textContent().catch(() => '');

await step('smart add: a date, #account, !priority and @person typed in the line are used; a chip can keep its words as text', async () => {
  const p = laptop.page;
  await view(p, 'all');
  await p.click('#add-input');
  await until(() => p.locator('#add-chips.is-hint:visible').count(), 'a tip shows in the empty box');
  await p.fill('#add-input', 'Send the pump report fri #north !high @om');
  const chips = p.locator('#add-chips .qa-chip');
  await until(async () => (await chips.count()) === 4, 'four chips');
  const fri = await p.evaluate(async () => { const m = await import('./js/model.js'); let d = m.addDays(m.today(), 1); while (m.weekday(d) !== 5) d = m.addDays(d, 1); return { ymd: d, label: m.fmtDate(d) }; });
  const labels = await chips.locator('.qa-l').allTextContents();
  assert(JSON.stringify(labels) === JSON.stringify([fri.label, 'North field', 'High priority', 'Omar']), 'chip labels: ' + JSON.stringify(labels));
  await shot(p, '40-laptop-smart-add');
  await p.press('#add-input', 'Enter');
  await until(() => rowOf(p, 'Send the pump report').count(), 'row with the clean title');
  const said = await toastText(p);
  assert(said === `Task added: due ${fri.label}, North field, High priority, for Omar`, 'the message says where it went: ' + said);
  assert((await p.inputValue('#add-input')) === '' && (await chips.count()) === 0, 'box and chips cleared');
  await synced(p);
  const acc = remote().settings.accounts.find((a) => a.name === 'North field');
  const t = remoteTask('Send the pump report');
  assert(t && t.due === fri.ymd && t.account === acc.id && t.priority === 1 && t.assignee === 'Omar', 'saved: ' + JSON.stringify(t && [t.due, t.account, t.priority, t.assignee]));
  // The cross on a chip keeps those words in the title.
  await p.fill('#add-input', 'Call Tom tomorrow');
  await until(async () => (await chips.count()) === 1, 'a date chip');
  await p.locator('#add-chips .qa-x').click();
  await until(async () => (await chips.count()) === 0, 'chip gone');
  await p.press('#add-input', 'Enter');
  await until(() => rowOf(p, 'Call Tom tomorrow').count(), 'title kept as written');
  await synced(p);
  assert(remoteTask('Call Tom tomorrow').due === '', 'no date: ' + remoteTask('Call Tom tomorrow').due);
  // A date and no name: nothing is added, and it says why.
  await p.fill('#add-input', 'tomorrow');
  await p.press('#add-input', 'Enter');
  await until(async () => (await toastText(p)) === 'Add a name for the task as well.', 'asks for a name');
  assert((await p.inputValue('#add-input')) === 'tomorrow', 'the text stays in the box');
  await p.fill('#add-input', '');
});

await step('smart add in the New task sheet: the fields follow the title, and a field changed by hand wins', async () => {
  const p = phone.page;
  await nav(p, 'board');
  await p.click('#fab');
  await until(() => p.locator('.sheet-h h2', { hasText: 'New task' }).count(), 'sheet opens');
  const d = await p.evaluate(async () => { const m = await import('./js/model.js'); return { today: m.today(), tomorrow: m.addDays(m.today(), 1) }; });
  const before = await p.inputValue('#nt-due');
  await p.fill('#nt-title', 'Check the dosing pumps tomorrow !low #north');
  await until(async () => (await p.inputValue('#nt-due')) === d.tomorrow, 'the date follows the title');
  assert((await p.locator('.nt .seg-b.is-on').getAttribute('data-prio')) === '-1', 'Low is marked');
  assert((await p.locator('#nt-account option:checked').textContent()) === 'North field', 'the account follows');
  assert((await p.locator('.nt .qa-chip').count()) === 3 && !(await p.locator('.nt-tip').isVisible()), 'three chips, and the tip makes way');
  await shot(p, '41-phone-smart-sheet');
  await p.fill('#nt-title', 'Check the dosing pumps !low #north');
  await until(async () => (await p.inputValue('#nt-due')) === before, 'taking the word out puts the date back');
  await p.fill('#nt-title', 'Check the dosing pumps by thu !low #north');
  await until(async () => (await p.inputValue('#nt-due')) !== before, 'thu is read');
  await p.locator('.nt .quick .chip', { hasText: 'Today' }).click();
  await until(async () => (await p.locator('.nt .qa-chip.is-date').count()) === 0, 'the date chip goes once a date is picked by hand');
  await p.locator('.sheet .btn-main').click();
  const t = await until(() => remoteTask('Check the dosing pumps by thu'), 'saved, with the words kept in the title');
  assert(t.due === d.today && t.priority === -1, 'the picked date and Low: ' + JSON.stringify([t.due, t.priority]));
});

await step('finishing a task: the box is ticked and the title is struck through, then it is saved as done', async () => {
  const p = laptop.page;
  await view(p, 'all');
  const row = rowOf(p, 'Call Tom tomorrow');
  await until(() => row.count(), 'row');
  await row.locator('.tick').click();
  await until(() => p.locator('.row.is-pop .sbox-done').count(), 'the box is ticked at once', 350);
  assert((await p.evaluate(async () => Object.values((await import('./js/store.js')).S.data.tasks).find((x) => x.title === 'Call Tom tomorrow').status)) === 'todo', 'not saved yet while it plays');
  await until(async () => (await toastText(p)) === 'Marked done', 'then saved as done');
  await synced(p);
  assert(remoteTask('Call Tom tomorrow').status === 'done', 'done on GitHub');
  // With reduced motion there is nothing to wait for.
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await add(p, 'Finished at once');
  await rowOf(p, 'Finished at once').locator('.tick').click();
  await until(async () => (await toastText(p)) === 'Marked done', 'saved straight away', 300);
  assert(!(await p.locator('.row.is-pop').count()), 'no animation');
  await p.emulateMedia({ reducedMotion: 'no-preference' });
});

await step('swipe on the phone: right finishes, left moves to tomorrow, a short swipe does nothing; each can be undone', async () => {
  const p = phone.page;
  const title = 'Send the pump report';
  await view(p, 'all');
  const row = rowOf(p, title);
  await until(() => row.count(), 'row on the phone');
  const cdp = await phone.ctx.newCDPSession(p);
  const swipe = async (dx) => {
    // In the middle of the screen, clear of the top bar and the tab bar.
    await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await sleep(150);
    const b = await row.boundingBox();
    // Start on the side the finger moves away from, so it stays on the screen like a real one.
    const y = b.y + b.height / 2, x0 = b.x + b.width * (dx < 0 ? 0.85 : Math.abs(dx) > 100 ? 0.3 : 0.5);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / 10, y }] }); await sleep(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const d = await p.evaluate(async () => { const m = await import('./js/model.js'); const t = m.addDays(m.today(), 1); return { tomorrow: t, label: m.fmtDate(t) }; });
  // Short: back in place, and the touch opens nothing.
  await swipe(45);
  await sleep(450);
  await shot(p, '43-phone-after-short-swipe');
  assert(!(await p.locator('#detail-col.is-open').count()), 'a short swipe opens nothing');
  assert(await row.count(), 'the row is still there (view: ' + (await p.evaluate(() => [...document.querySelectorAll('.view')].filter((v) => !v.hidden).map((v) => v.id).join())) + ')');
  assert((await row.evaluate((el) => el.style.transform)) === '' && !(await p.locator('.swipe-bg').count()), 'the row is back in place');
  // Left: tomorrow, with Undo.
  await swipe(-210);
  await until(async () => (await toastText(p)) === `Due ${d.label}`, 'moved to tomorrow');
  await synced(p);
  assert(remoteTask(title).due === d.tomorrow, 'due tomorrow on GitHub');
  // Right: done, then Undo.
  await until(() => row.count(), 'row drawn again');
  await swipe(230);
  await until(async () => (await toastText(p)) === 'Marked done', 'marked done');
  await synced(p);
  assert(remoteTask(title).status === 'done', 'done on GitHub');
  await p.locator('.toast button', { hasText: 'Undo' }).click();
  await synced(p);
  assert(remoteTask(title).status === 'todo', 'Undo reopens it');
  assert(!(await p.locator('.swipe-bg').count()), 'no backdrop left behind');
  // A redraw that arrives halfway through a swipe (from a sync, say) waits for the finger to lift.
  await until(() => row.count(), 'row drawn again');
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await sleep(150);
  const b = await row.boundingBox();
  const y = b.y + b.height / 2, x0 = b.x + b.width * 0.3;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
  for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + 22 * i, y }] }); await sleep(16); }
  await p.evaluate(async () => {
    const st = await import('./js/store.js'), m = await import('./js/model.js');
    st.mutate((data, now) => { const x = Object.values(data.tasks).find((t) => t.title === 'New task while filtered'); m.setField(x, 'title', 'Renamed during a swipe', now); });
  });
  assert((await row.evaluate((el) => el.classList.contains('is-swiping') && el.style.transform !== '')) && !(await rowOf(p, 'Renamed during a swipe').count()), 'the swiped row stays under the finger');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(async () => (await toastText(p)) === 'Marked done', 'the swipe still counts');
  await until(() => rowOf(p, 'Renamed during a swipe').count(), 'the held redraw shows afterwards');
  await p.locator('.toast button', { hasText: 'Undo' }).click();
  await synced(p);
  assert(remoteTask(title).status === 'todo' && remoteTask('Renamed during a swipe'), 'both changes saved, Undo applied');
  await cdp.detach();
});

await step('start dates: set on the task page, flagged when after the due date, saved in the new data version', async () => {
  const p = laptop.page;
  await view(p, 'all');
  await add(p, 'Plan the coupon pull');
  const d = await p.evaluate(async () => { const m = await import('./js/model.js'); const t = m.today(); return { s: m.addDays(t, 2), e: m.addDays(t, 6), late: m.addDays(t, 9), V: m.VERSION }; });
  await openTask(p, 'Plan the coupon pull');
  await p.click('#f-more');
  await p.fill('#f-start', d.s); await p.locator('#f-start').blur();
  await p.fill('#f-due', d.e); await p.locator('#f-due').blur();
  await until(async () => { const t = Object.values((await p.evaluate(async () => (await import('./js/store.js')).S.data)).tasks).find((x) => x.title === 'Plan the coupon pull'); return t && t.start === d.s && t.due === d.e; }, 'both dates on the task');
  assert(!(await p.locator('.prop-note').isVisible()), 'no warning while the start is before the due date');
  await p.fill('#f-start', d.late); await p.locator('#f-start').blur();
  await until(() => p.locator('.prop-note:visible', { hasText: 'after the due date' }).count(), 'a start after the due date is pointed out');
  await p.fill('#f-start', d.s); await p.locator('#f-start').blur();
  await closeTask(p);
  await synced(p);
  assert(d.V === 2 && mock.text('active.json').startsWith('{"v":2,'), 'the data file says version 2');
  const t = remoteTask('Plan the coupon pull');
  assert(t.start === d.s && t.due === d.e, 'saved on GitHub: ' + JSON.stringify([t.start, t.due]));
  // The phone picks it up on its next sync and keeps the start date.
  const onPhone = () => phone.page.evaluate(async () => { const st = await import('./js/store.js'); const t = Object.values(st.S.data.tasks).find((x) => x.title === 'Plan the coupon pull'); if (!t || !t.start) st.syncNow(); return t ? t.start : ''; });
  await until(async () => (await onPhone()) === d.s, 'the start date reaches the phone', 15000);
});

await step('timeline: open tasks as bars by account, today marked, a click opens the task, and the choice is kept', async () => {
  const p = laptop.page;
  await nav(p, 'calendar');
  await p.locator('.tab[data-mode="timeline"]').click();
  await until(() => p.locator('.gt-row').count(), 'rows drawn');
  const want = await p.evaluate(async () => {
    const m = await import('./js/model.js'); const { S } = await import('./js/store.js');
    const open = m.liveTasks(S.data).filter((t) => t.status !== 'done');
    return { rows: open.filter((t) => m.spanOf(t)).length, bars: open.filter((t) => (m.spanOf(t) || {}).kind === 'bar').length, none: open.filter((t) => !m.spanOf(t)).length };
  });
  assert((await p.locator('.gt-row:not(.is-free)').count()) === want.rows && (await p.locator('.gt-bar').count()) === want.bars && (await p.locator('.gt-pin').count()) === want.rows - want.bars, 'one row per dated open task, bars and diamonds');
  assert((await p.locator('.gt-now').count()) === 1 && (await p.locator('.gt-day.is-today').count()) === 1, 'today is marked');
  assert((await p.locator('.gt-grp').count()) >= 2, 'grouped by account');
  if (want.none) assert((await p.locator('.gt-grp.is-none small').textContent()) === String(want.none), 'tasks without dates are listed under No dates yet');
  const row = p.locator('.gt-row', { has: p.locator('.gt-name', { hasText: 'Plan the coupon pull' }) });
  assert((await row.locator('.gt-tag').textContent()).includes(' to '), 'the bar is labelled with its dates');
  await shot(p, '45-laptop-timeline');
  await row.locator('.gt-bar').click();
  await until(() => p.locator('#detail-col.is-open .d-title').count(), 'a click opens the task');
  assert((await p.inputValue('.d-title')) === 'Plan the coupon pull', 'the right task');
  await closeTask(p);
  await p.reload();
  await nav(p, 'calendar');
  await until(() => p.locator('.gt-row').count(), 'still on the timeline after a reload');
});

await step('timeline on a computer: drag a bar to move both dates, drag its end to change the due date, Undo', async () => {
  const p = laptop.page;
  const title = 'Plan the coupon pull';
  const row = p.locator('.gt-row', { has: p.locator('.gt-name', { hasText: title }) });
  await row.scrollIntoViewIfNeeded();
  const d = await p.evaluate(async () => { const m = await import('./js/model.js'); const t = m.today(); return { s: m.addDays(t, 2), e: m.addDays(t, 6), s2: m.addDays(t, 4), e2: m.addDays(t, 8), e3: m.addDays(t, 7) }; });
  const dw = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.gt-in')).getPropertyValue('--dw')));
  const drag = async (fromX, dx) => {
    const b = await row.locator('.gt-bar').boundingBox();
    const y = b.y + b.height / 2, x0 = fromX(b);
    await p.mouse.move(x0, y); await p.mouse.down();
    await p.mouse.move(x0 + dx / 2, y, { steps: 4 }); await p.mouse.move(x0 + dx, y, { steps: 4 });
    await p.mouse.up();
  };
  await drag((b) => b.x + b.width / 2, 2 * dw + 3);
  await synced(p);
  let t = remoteTask(title);
  assert(t.start === d.s2 && t.due === d.e2, 'both dates moved two days: ' + JSON.stringify([t.start, t.due]));
  await p.locator('.toast button', { hasText: 'Undo' }).click();
  await synced(p);
  t = remoteTask(title);
  assert(t.start === d.s && t.due === d.e, 'Undo puts both back');
  await drag((b) => b.x + b.width - 3, dw + 2);
  await synced(p);
  t = remoteTask(title);
  assert(t.start === d.s && t.due === d.e3, 'the end moves the due date only: ' + JSON.stringify([t.start, t.due]));
  assert(!(await p.locator('#detail-col.is-open').count()), 'a drag opens nothing');
});

await step('timeline on the phone: names above the bars, a tap opens the task', async () => {
  const p = phone.page;
  await nav(p, 'calendar');
  await p.locator('.tab[data-mode="timeline"]').click();
  await until(() => p.locator('.gt.is-compact .gt-row').count(), 'compact timeline');
  const row = p.locator('.gt-row', { has: p.locator('.gt-name', { hasText: 'Plan the coupon pull' }) });
  // A sync can redraw the chart at any moment; try again if the row was swapped meanwhile.
  await until(async () => { await row.scrollIntoViewIfNeeded({ timeout: 2000 }); return true; }, 'row in view');
  const w = await until(() => row.locator('.gt-name').evaluate((el) => el.scrollWidth <= el.clientWidth + 1, null, { timeout: 2000 }), 'name measured');
  assert(w, 'the whole name fits');
  await shot(p, '46-phone-timeline');
  await row.locator('.gt-bar').tap();
  await until(() => p.locator('#detail-col.is-open .d-title').count(), 'a tap opens the task');
  await p.goBack();
  await until(async () => !(await p.locator('#detail-col.is-open').count()), 'closed');
  await p.locator('.tab[data-mode="month"]').click();
});

await step('timeline: zoom to weeks, months or fit; group by person or status; show finished; a folded group stays folded', async () => {
  const p = laptop.page;
  await nav(p, 'calendar');
  await p.locator('.tab[data-mode="timeline"]').click();
  await until(() => p.locator('.gt-tools').count(), 'the timeline bar');
  const scale = () => p.evaluate(() => ({ kind: ['is-day', 'is-week', 'is-month'].find((c) => document.querySelector('.gt').classList.contains(c)), bottom: [...document.querySelectorAll('.gt-band.is-bottom .gt-seg b')].slice(0, 3).map((b) => b.textContent), days: document.querySelectorAll('.gt-day').length, dw: parseFloat(getComputedStyle(document.querySelector('.gt-in')).getPropertyValue('--dw')) }));
  await p.locator('.gt-tools [data-zoom="week"]').click();
  await until(async () => (await scale()).kind === 'is-week', 'weeks');
  let sc = await scale();
  assert(sc.days === 0 && sc.bottom.length && sc.bottom.every((t) => /^\d{1,2} [A-Z][a-z]{2}$/.test(t)), 'weeks are labelled by their Sunday: ' + JSON.stringify(sc.bottom));
  assert((await p.locator('.gt-tick').textContent()) === 'Today', 'today is tagged on the scale');
  await p.locator('.gt-tools [data-zoom="month"]').click();
  await until(async () => (await scale()).kind === 'is-month', 'months');
  sc = await scale();
  assert(sc.bottom.every((t) => /^[A-Z][a-z]{2}$/.test(t)), 'months are named: ' + JSON.stringify(sc.bottom));
  await p.locator('.gt-tools [data-zoom="fit"]').click();
  await until(async () => (await p.locator('.gt-tools [data-zoom="fit"]').getAttribute('aria-pressed')) === 'true', 'fit');
  const fits = await p.evaluate(() => { const g = document.querySelector('.gt'); return g.scrollWidth <= g.clientWidth + 2; });
  assert(fits, 'Fit shows every date without scrolling sideways');
  await shot(p, '49-laptop-timeline-fit');
  await p.locator('.gt-tools [data-zoom="day"]').click();
  await until(async () => (await scale()).kind === 'is-day', 'back to days');
  // Person: one group per person, you first.
  await p.locator('.gt-tools [data-group="person"]').click();
  await until(async () => (await p.locator('.gt-grp:not(.is-none) .gt-fold .gt-gl').first().textContent()) === 'Me', 'you come first');
  const people = await p.locator('.gt-grp:not(.is-none) .gt-fold .gt-gl').allTextContents();
  assert(people.includes('Omar'), 'Omar has a group: ' + JSON.stringify(people));
  // Status: in progress, to do, waiting; finished ones only when asked for.
  await p.locator('.gt-tools [data-group="status"]').click();
  await until(async () => (await p.locator('.gt-grp:not(.is-none) .gt-fold .gt-gl').first().textContent()) !== 'Me', 'status groups');
  let groups = await p.locator('.gt-grp:not(.is-none) .gt-fold .gt-gl').allTextContents();
  assert(!groups.includes('Done') && groups.every((g) => ['In progress', 'To do', 'Waiting'].includes(g)), 'open statuses only: ' + JSON.stringify(groups));
  // A finished task with a date, so there is something to show.
  await p.evaluate(async () => {
    const st = await import('./js/store.js'), m = await import('./js/model.js');
    st.mutate((d, now) => { const t = m.newTask({ title: 'Finished trial report', start: m.addDays(m.today(), -3), due: m.addDays(m.today(), -1) }, now); d.tasks[t.id] = t; m.completeTask(d, t, now); });
  });
  await p.locator('.gt-tools .gt-done').click();
  await until(async () => (await p.locator('.gt-grp:not(.is-none) .gt-fold .gt-gl').allTextContents()).includes('Done'), 'finished tasks show');
  const doneRows = await p.locator('.gt-row.is-done').count();
  const doneWithDates = await p.evaluate(async () => { const m = await import('./js/model.js'); const { S } = await import('./js/store.js'); return m.liveTasks(S.data).filter((t) => t.status === 'done' && m.spanOf(t)).length; });
  assert(doneRows === doneWithDates && doneRows > 0, `one row per finished task with a date: ${doneRows} of ${doneWithDates}`);
  await p.locator('.gt-tools .gt-done').click();
  await p.locator('.gt-tools [data-group="account"]').click();
  // Fold a group: its rows go, and stay gone after a reload.
  const grp = p.locator('.gt-grp', { has: p.locator('.gt-fold .gt-gl', { hasText: 'North field' }) });
  const before = await p.locator('.gt-row:not(.is-free)').count();
  await grp.locator('.gt-fold').click();
  await until(async () => (await p.locator('.gt-row:not(.is-free)').count()) < before, 'the group folds');
  await p.reload();
  await nav(p, 'calendar');
  await until(() => p.locator('.gt-grp.is-folded').count(), 'still folded after a reload');
  await p.locator('.gt-grp.is-folded', { has: p.locator('.gt-fold .gt-gl', { hasText: 'North field' }) }).locator('.gt-fold').click();
  await until(async () => (await p.locator('.gt-row:not(.is-free)').count()) === before, 'opens again');
});

await step('timeline: a task with no dates is planned with a click or a drag on its row; + adds a task to a group', async () => {
  const p = laptop.page;
  await nav(p, 'calendar');
  if (await p.locator('.gt-tools').count()) await p.locator('.gt-tools [data-group="account"]').click();
  await view(p, 'all');
  await add(p, 'Plan the shutdown chemicals');
  await add(p, 'Order spare dosing pumps');
  await nav(p, 'calendar');
  const none = p.locator('.gt-grp.is-none');
  await until(() => none.count(), 'No dates yet');
  if (await none.evaluate((el) => el.classList.contains('is-folded'))) await none.locator('.gt-fold').click();
  const row = p.locator('.gt-row.is-free', { has: p.locator('.gt-name', { hasText: 'Order spare dosing pumps' }) });
  await until(() => row.count(), 'its row');
  await row.scrollIntoViewIfNeeded();
  const dw = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.gt-in')).getPropertyValue('--dw')));
  // Click: due date on the day under the pointer (one day right of today's column).
  const target = await p.evaluate(() => { const today = document.querySelector('.gt-day.is-today'); const r = today.getBoundingClientRect(); return { x: r.left + r.width / 2 }; });
  let b = await row.locator('.gt-track').boundingBox();
  const want = await p.evaluate(async () => { const m = await import('./js/model.js'); const t = m.today(); return { d1: m.addDays(t, 1), d3: m.addDays(t, 3) }; });
  await p.mouse.click(target.x + dw, b.y + b.height / 2);
  await until(async () => (await toastText(p)).startsWith('Due '), 'a click sets the due date');
  await synced(p);
  let t = remoteTask('Order spare dosing pumps');
  assert(t.due === want.d1 && !t.start, 'due tomorrow, no start: ' + JSON.stringify([t.start, t.due]));
  // Drag: start and due.
  const row2 = p.locator('.gt-row.is-free', { has: p.locator('.gt-name', { hasText: 'Plan the shutdown chemicals' }) });
  {
    await until(() => row2.count(), 'the second row');
    await row2.scrollIntoViewIfNeeded();
    b = await row2.locator('.gt-track').boundingBox();
    const t2 = await p.evaluate(() => { const r = document.querySelector('.gt-day.is-today').getBoundingClientRect(); return r.left + r.width / 2; });
    await p.mouse.move(t2 + dw, b.y + b.height / 2); await p.mouse.down();
    await p.mouse.move(t2 + 2 * dw, b.y + b.height / 2, { steps: 3 }); await p.mouse.move(t2 + 3 * dw, b.y + b.height / 2, { steps: 3 });
    await p.mouse.up();
    await until(async () => / to /.test(await toastText(p)), 'a drag sets both dates');
    await synced(p);
    t = remoteTask('Plan the shutdown chemicals');
    assert(t.start === want.d1 && t.due === want.d3, 'start and due from the drag: ' + JSON.stringify([t.start, t.due]));
  }
  // + on a group opens New task with that account.
  const grp = p.locator('.gt-grp', { has: p.locator('.gt-fold .gt-gl', { hasText: 'North field' }) });
  await grp.locator('.gt-add').click();
  await until(() => p.locator('.sheet-h h2', { hasText: 'New task' }).count(), 'New task opens');
  assert((await p.locator('#nt-account option:checked').textContent()) === 'North field', 'with the group\'s account');
  await p.keyboard.press('Escape');
  await until(async () => !(await p.locator('.overlay').count()), 'closed');
  await p.locator('.gt-tools [data-group="person"]').click();
  const omar = p.locator('.gt-grp', { has: p.locator('.gt-fold .gt-gl', { hasText: 'Omar' }) });
  await omar.locator('.gt-add').click();
  await until(() => p.locator('#nt-who').count(), 'New task opens');
  assert((await p.inputValue('#nt-who')) === 'Omar', 'with the group\'s person');
  await p.keyboard.press('Escape');
  await until(async () => !(await p.locator('.overlay').count()), 'closed');
  await p.locator('.gt-tools [data-group="account"]').click();
});

await step('timeline on the phone: a tap plans a task with no dates; press and hold a bar, then slide it', async () => {
  const p = phone.page;
  await nav(p, 'calendar');
  if (!(await p.locator('.gt').count())) await p.locator('.tab[data-mode="timeline"]').click();
  await until(() => p.locator('.gt.is-compact').count(), 'phone timeline');
  await view(laptop.page, 'all');
  await add(laptop.page, 'Check the injection quills');
  await synced(laptop.page);
  await nav(laptop.page, 'calendar');
  // The phone shows every account, and picks the new task up on its next sync.
  if (await p.evaluate(() => JSON.parse(localStorage.getItem('mytasks.ui') || '{}').account)) await acctFilter(p, 'All accounts');
  const none = p.locator('.gt-grp.is-none');
  await until(async () => {
    await p.evaluate(async () => (await import('./js/store.js')).syncNow());
    return p.evaluate(async () => Object.values((await import('./js/store.js')).S.data.tasks).some((t) => t.title === 'Check the injection quills'));
  }, 'the new task reaches the phone', 15000);
  await until(() => none.count(), 'No dates yet', 15000);
  if (await none.evaluate((el) => el.classList.contains('is-folded'))) await none.locator('.gt-fold').tap();
  const row = p.locator('.gt-row.is-free', { has: p.locator('.gt-name', { hasText: 'Check the injection quills' }) });
  await until(() => row.count(), 'its row', 15000);
  await row.scrollIntoViewIfNeeded();
  const b = await row.locator('.gt-track').boundingBox();
  const todayX = await p.evaluate(() => { const r = document.querySelector('.gt-day.is-today').getBoundingClientRect(); return r.left + r.width / 2; });
  await p.touchscreen.tap(todayX, b.y + b.height / 2);
  await until(async () => (await toastText(p)) === 'Due Today' || /^Due /.test(await toastText(p)), 'a tap sets the due date');
  await synced(p);
  const today = await p.evaluate(async () => (await import('./js/model.js')).today());
  assert(remoteTask('Check the injection quills').due === today, 'due today');
  // Hold and slide: two days later.
  const bar = p.locator('.gt-row', { has: p.locator('.gt-name', { hasText: 'Plan the coupon pull' }) }).locator('.gt-bar');
  await bar.scrollIntoViewIfNeeded();
  const before = remoteTask('Plan the coupon pull');
  const bb = await bar.boundingBox();
  const dw = await p.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.gt-in')).getPropertyValue('--dw')));
  const cdp = await phone.ctx.newCDPSession(p);
  const sx = Math.max(bb.x + 10, 30), sy = bb.y + bb.height / 2;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: sx, y: sy }] });
  await sleep(650);
  assert(await bar.evaluate((el) => el.classList.contains('is-drag')), 'the bar lifts after a press');
  for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: sx + (2 * dw * i) / 8, y: sy }] }); await sleep(20); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await until(async () => / to /.test(await toastText(p)), 'moved');
  await synced(p);
  const after = remoteTask('Plan the coupon pull');
  const shift = await p.evaluate(async ([a, b2]) => (await import('./js/model.js')).dayDiff(a, b2), [after.start, before.start]);
  assert(shift === 2 && (await p.evaluate(async ([a, b2]) => (await import('./js/model.js')).dayDiff(a, b2), [after.due, before.due])) === 2, 'both dates two days later: ' + shift);
  assert(!(await p.locator('#detail-col.is-open').count()), 'the hold opened nothing');
  await p.locator('.toast button', { hasText: 'Undo' }).click();
  await synced(p);
  assert(remoteTask('Plan the coupon pull').start === before.start, 'Undo puts it back');
  await cdp.detach();
  await p.locator('.tab[data-mode="month"]').click();
});

await step('command menu: Ctrl+K from anywhere, find a task and open it, run an action, add a task with smart add', async () => {
  const p = laptop.page;
  await view(p, 'all');
  await p.click('#add-input');
  await p.keyboard.press('Control+k');
  await until(() => p.locator('.cmdk-input').count(), 'opens even while typing in a box');
  assert(await p.evaluate(() => document.activeElement.classList.contains('cmdk-input')), 'the menu has the focus');
  await p.keyboard.type('coupon pull');
  await until(async () => (await p.locator('.cmdk-item .cmdk-l').first().textContent()) === 'Plan the coupon pull', 'the task is the first result');
  await shot(p, '47-laptop-command-menu');
  await p.keyboard.press('Enter');
  await until(() => p.locator('#detail-col.is-open .d-title').count(), 'Enter opens the task');
  assert((await p.inputValue('.d-title')) === 'Plan the coupon pull', 'the right task');
  await closeTask(p);
  // Arrow keys move, Escape closes.
  await p.keyboard.press('Control+k');
  await until(() => p.locator('.cmdk-item.is-on').count(), 'first item marked');
  const first = await p.locator('.cmdk-item.is-on .cmdk-l').textContent();
  await p.keyboard.press('ArrowDown');
  assert((await p.locator('.cmdk-item.is-on .cmdk-l').textContent()) !== first, 'down moves the mark');
  await p.keyboard.press('Escape');
  await until(async () => !(await p.locator('.cmdk').count()), 'Escape closes');
  // An action: go to the timeline.
  await p.keyboard.press('Control+k');
  await p.keyboard.type('timeline');
  await until(async () => (await p.locator('.cmdk-item .cmdk-l').allTextContents()).includes('Timeline'), 'Timeline is offered');
  await p.locator('.cmdk-item', { hasText: 'Timeline' }).first().click();
  await until(() => p.locator('.gt-row').count(), 'the timeline opens');
  // Add a task straight from the menu: the smart words are read.
  await p.keyboard.press('Control+k');
  await p.keyboard.type('Order sample bottles tomorrow !high');
  const add = p.locator('.cmdk-item', { hasText: 'Add task: Order sample bottles' });
  await until(() => add.count(), 'Add task is offered');
  assert(/due .*High priority/.test(await add.locator('.cmdk-h').textContent()), 'it says what it read');
  await add.click();
  await until(async () => /^Task added: due /.test(await toastText(p)), 'it says the task was added');
  await synced(p);
  const t = await until(() => remoteTask('Order sample bottles'), 'on GitHub');
  const tomorrow = await p.evaluate(async () => { const m = await import('./js/model.js'); return m.addDays(m.today(), 1); });
  assert(t && t.due === tomorrow && t.priority === 1, 'added with its date and priority: ' + JSON.stringify(t && [t.due, t.priority]));
  await nav(p, 'list');
});

await step('appearance: dark, light or automatic; kept on the device after a reload', async () => {
  const p = laptop.page;
  const look = () => p.evaluate(() => [document.documentElement.dataset.theme, document.querySelector('meta[name="theme-color"]').content, getComputedStyle(document.body).backgroundColor]);
  assert(JSON.stringify(await look()) === JSON.stringify(['light', '#FFFFFF', 'rgb(255, 255, 255)']), 'light to start with: ' + JSON.stringify(await look()));
  await p.click('#menu-btn');
  await p.locator('.menu-row', { hasText: 'Appearance' }).click();
  await p.locator('.look-opt[data-look="dark"]').click();
  await until(async () => (await look())[0] === 'dark', 'dark now');
  assert(JSON.stringify(await look()) === JSON.stringify(['dark', '#000000', 'rgb(42, 47, 48)']), 'dark page and bar colour: ' + JSON.stringify(await look()));
  await shot(p, '48-laptop-dark');
  await p.reload();
  await until(async () => (await look())[0] === 'dark', 'still dark after a reload');
  // Automatic follows the computer.
  await p.evaluate(() => window.myTheme.set('auto'));
  await p.emulateMedia({ colorScheme: 'light' });
  await until(async () => (await look())[0] === 'light', 'automatic and the computer is light');
  await p.emulateMedia({ colorScheme: 'dark' });
  await until(async () => (await look())[0] === 'dark', 'automatic follows the computer to dark');
  await p.emulateMedia({ colorScheme: 'light' });
  await p.click('#menu-btn');
  await p.locator('.menu-row', { hasText: 'Appearance' }).click();
  await p.locator('.look-opt[data-look="light"]').click();
  await until(async () => (await look())[0] === 'light', 'back to light');
  assert(await p.evaluate(() => localStorage.getItem('mytasks.theme')) === 'light', 'the choice is kept on this device');
});

await step('screens for review', async () => {
  await nav(laptop.page, 'home');
  await laptop.page.click('#menu-btn');
  await shot(laptop.page, '14-laptop-menu');
  await laptop.page.locator('.sheet-h .icon-btn').click();
  await until(async () => !(await laptop.page.locator('.overlay').count()), 'menu closed');
  await nav(phone.page, 'home');
  await shot(phone.page, '15-phone-today');
  await view(phone.page, 'all');
  await shot(phone.page, '16-phone-all');
  for (const [key, name] of [['home', '26-phone-home-end'], ['board', '27-phone-board-end'], ['calendar', '28-phone-calendar-end']]) { await nav(phone.page, key); await shot(phone.page, name); }
  await nav(phone.page, 'list');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (problems.length) { console.log('Page problems:\n  ' + [...new Set(problems)].join('\n  ')); }
const calls = mock.state.log;
console.log(`API calls: ${calls.length} (304s: ${calls.filter((c) => c.status === 304).length}, PUTs: ${calls.filter((c) => c.method === 'PUT').length}, commits: ${mock.state.commits})`);
console.log('Screens saved in ' + SHOTS);
await browser.close(); mock.close(); checkers.close();
process.exit(failed || problems.length ? 1 : 0);
