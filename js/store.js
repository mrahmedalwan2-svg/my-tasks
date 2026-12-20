// store.js: holds the tasks in memory, keeps a copy on this device, and keeps
// that copy in step with the data repo on GitHub.
//
// The rule is "this device first": every change is applied here at once and
// saved to this browser, then sent to GitHub in the background. If the network
// is away the change waits; when two devices changed things, the copies are
// merged (see model.js) instead of one overwriting the other.

import * as M from './model.js';
import { createClient, GhError, b64FromText, b64FromBlob, textFromB64 } from './github.js';

const K = { cfg: 'mytasks.cfg', data: 'mytasks.data', api: 'mytasks.api', poll: 'mytasks.poll', arch: 'mytasks.archived' };
const DATA_FILE = 'active.json';
export const MAX_FILE = 25 * 1024 * 1024;
const DAY = 86400000;

const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* private mode */ } },
  raw(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
};

// What the screen reads. state: local | syncing | saving | idle | offline | auth | error
export const S = { cfg: null, data: M.emptyData(), state: 'local', error: '', lastSync: 0, pendingSetup: null };

let client = null;
let sha = null;      // version of active.json on GitHub that we last saw
let etag = null;     // lets GitHub answer "nothing changed" cheaply
let fmode = 'object'; // how the data file is asked for (see getFile in github.js)
let dirty = false;   // this device holds changes GitHub does not have yet
let mutSeq = 0;
let pauseUntil = 0;
let remoteStable = null;   // the data GitHub holds, as text, when we know it

const listeners = new Set();
export const on = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (what) => { for (const fn of [...listeners]) fn(what); };
function setState(s) { S.state = s; emit('status'); }

export const connected = () => !!client;
export const isDirty = () => dirty;

/* ---------- the copy kept on this device ---------- */

let localTimer = 0;
let leaving = false;   // set while this device is being disconnected, so nothing is written back
function saveLocal() {
  clearTimeout(localTimer);
  if (leaving) return;
  ls.set(K.data, { data: S.data, sha, etag, fmode, dirty });
}
function saveLocalSoon() { clearTimeout(localTimer); localTimer = setTimeout(saveLocal, 250); }

function apiBase() {
  // Tests point the app at a stand-in server on this computer. Nothing else is accepted.
  const o = ls.raw(K.api);
  return o && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o) ? o : 'https://api.github.com';
}
const makeClient = () => createClient({ repo: S.cfg.repo, token: S.cfg.token, apiBase: apiBase() });

export function init() {
  readSetupLink();
  S.cfg = ls.get(K.cfg);
  const cached = ls.get(K.data);
  if (cached && cached.data) {
    S.data = M.normalize(cached.data);
    sha = cached.sha || null; etag = cached.etag || null; fmode = cached.fmode === 'raw' ? 'raw' : 'object'; dirty = !!cached.dirty;
  }
  window.addEventListener('pagehide', saveLocal);
  // The app may be open in two tabs of the same browser. They share the copy on this
  // device, so each tab takes in what the other one saved instead of overwriting it.
  window.addEventListener('storage', (e) => {
    if (e.key === K.cfg) { leaving = true; location.reload(); return; }
    if (e.key !== K.data || !e.newValue || leaving) return;
    try {
      const other = JSON.parse(e.newValue);
      if (!other || !other.data) return;
      const merged = M.mergeData(S.data, M.normalize(other.data));
      if (other.dirty) dirty = true;
      if (M.stable(merged) !== M.stable(S.data)) { S.data = merged; emit('data'); }
    } catch (err) { /* unreadable: ignore */ }
  });
  if (S.cfg && S.cfg.repo && S.cfg.token) {
    client = makeClient();
    S.state = 'syncing';
    startLoops();
    syncNow();
  } else {
    S.cfg = null; S.state = 'local';
  }
}

/* ---------- changing the data ---------- */

let syncTimer = 0;
function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms); }

// Every change goes through here: fn gets the data and the current time.
export function mutate(fn) {
  const result = fn(S.data, Date.now());
  dirty = true; mutSeq++;
  saveLocalSoon();
  emit('data');
  if (client && S.state !== 'auth') scheduleSync(1200);
  return result;
}

/* ---------- talking to GitHub, one request at a time ---------- */

let chain = Promise.resolve();
function enqueue(job) {
  const p = chain.then(job, job);
  chain = p.catch(() => {});
  return p;
}

let syncWaiting = null;
export function syncNow() {
  if (!client) return Promise.resolve();
  if (syncWaiting) return syncWaiting;
  clearTimeout(syncTimer);
  syncWaiting = enqueue(async () => { syncWaiting = null; await doSync(); });
  return syncWaiting;
}

export function device() { return /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'phone' : 'computer'; }

async function doSync() {
  if (!client) return;
  // While a problem is showing (offline, token, error) a retry runs quietly: the message
  // stays until the retry works, instead of flickering between "Saving" and the problem.
  const quiet = S.state === 'error' || S.state === 'auth' || S.state === 'offline';
  if (!quiet) setState(dirty ? 'saving' : 'syncing');
  let refused = '';   // GitHub's last reason for not taking a save
  try {
    for (let i = 0; i < 6; i++) {
      // 1. Read what GitHub has and fold it into what this device has.
      const r = await client.getFile(DATA_FILE, etag, fmode, sha);
      fmode = r.mode || 'object';
      if (r.status === 304 && r.etag) etag = r.etag;
      if (r.status === 200) {
        let remote, raw;
        try { raw = JSON.parse(r.text); remote = M.normalize(raw); }
        catch (e) { throw new GhError('other', 200, 'The data file on GitHub could not be read, so nothing was changed there.'); }
        // Data saved by a newer version of the app may hold things this version would drop. Do not write over it.
        if (raw && Number(raw.v) > M.VERSION) throw new GhError('other', 200, 'A newer version of My Tasks saved this data. Reload this page to get the update. Nothing was changed.');
        const merged = M.mergeData(S.data, remote);
        if (M.stable(merged) !== M.stable(S.data)) { S.data = merged; emit('data'); }
        remoteStable = M.stable(remote);
        if (M.stable(M.purge(S.data)) !== remoteStable) dirty = true;
        sha = r.sha; etag = r.etag;
      } else if (r.status === 404) {
        sha = null; etag = null; remoteStable = null;
        if (M.hasContent(S.data)) dirty = true;
      }
      if (!dirty) break;

      // 2. Send the merged result. If GitHub changed meanwhile, go round again.
      if (!quiet) setState('saving');
      const seq = mutSeq;
      const out = M.purge(S.data);
      const outStable = M.stable(out);
      if (remoteStable !== null && outStable === remoteStable) {
        // GitHub already holds exactly this: nothing to send.
        if (mutSeq === seq) { dirty = false; break; }
        continue;
      }
      try {
        const res = await client.putFile(DATA_FILE, b64FromText(M.serialize(out)), sha, `Tasks updated from ${device()}`);
        sha = res.sha; etag = null; remoteStable = outStable;
        if (mutSeq === seq) {
          dirty = false;
          if (M.stable(out) !== M.stable(S.data)) S.data = out;
          break;
        }
      } catch (e) {
        if (e instanceof GhError && (e.kind === 'conflict' || (e.kind === 'notfound' && sha))) {
          // Another device saved first (or GitHub has not caught up yet): wait a moment, read again, merge, resend.
          refused = e.message || `GitHub answered ${e.status}`;
          etag = null;
          await new Promise((r) => setTimeout(r, 250 * (i + 1)));
          continue;
        }
        throw e;
      }
    }
    saveLocal();
    if (dirty && refused) {
      // Six tries and GitHub still says no: show its reason. The regular check keeps trying.
      S.error = `GitHub did not take the save yet (${refused}). Your changes are safe on this device.`;
      setState('error');
    } else if (dirty) { S.error = ''; setState('saving'); scheduleSync(2000); }
    else { S.lastSync = Date.now(); S.error = ''; setState('idle'); archivePass().catch(() => {}); }
  } catch (e) {
    const kind = e instanceof GhError ? e.kind : 'other';
    saveLocal();
    if (kind === 'network') { S.error = ''; setState('offline'); }
    else if (kind === 'auth') { S.error = 'GitHub did not accept the saved token. It may have expired or been removed.'; lastAuthTry = Date.now(); setState('auth'); }
    else if (kind === 'rate') { S.error = 'GitHub asked the app to slow down. Sync starts again in a few minutes.'; pauseUntil = Date.now() + 5 * 60000; setState('error'); }
    else if (kind === 'forbidden') { S.error = 'The token can read but cannot save. Give it the Contents permission "Read and write".'; setState('error'); }
    else if (kind === 'notfound') { S.error = `GitHub cannot find ${S.cfg.repo} with this token. Check the repo name and that the token includes it.`; setState('error'); }
    else { S.error = (e && e.message) || 'Sync did not work'; setState('error'); }
  }
}

let loopsStarted = false;
let lastFocus = 0;
let lastAuthTry = 0;
function tick() {
  if (!client || Date.now() < pauseUntil) return;
  // After GitHub refuses the token, ask again only now and then, in case it was a passing fault.
  if (S.state === 'auth') { if (Date.now() - lastAuthTry < 5 * 60000) return; lastAuthTry = Date.now(); }
  syncNow();
}
function startLoops() {
  if (loopsStarted) return;
  loopsStarted = true;
  const ms = Math.max(500, Number(ls.raw(K.poll)) || 15000);
  setInterval(() => { if (document.visibilityState === 'visible') tick(); }, ms);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tick();
    else if (dirty) syncNow();
  });
  window.addEventListener('online', tick);
  window.addEventListener('focus', () => { if (Date.now() - lastFocus > 3000) { lastFocus = Date.now(); tick(); } });
}

/* ---------- connecting a device ---------- */

export function guessRepo() {
  const m = /^([a-z0-9-]+)\.github\.io$/i.exec(location.hostname);
  const first = location.pathname.split('/').filter(Boolean)[0];
  return m && first ? `${m[1]}/${first}-data` : '';
}

export function cleanRepoName(s) {
  return String(s || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
}

// Check the repo and token, then remember them on this device and sync.
export async function connect(repoInput, tokenInput) {
  // A setup link from another device may be pasted in place of the token: it carries both values.
  const link = /setup=([A-Za-z0-9_-]+)/.exec(String(tokenInput || ''));
  if (link) {
    try {
      const j = JSON.parse(textFromB64(link[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (j && typeof j.r === 'string' && typeof j.t === 'string') { repoInput = j.r; tokenInput = j.t; }
    } catch (e) { /* not a setup link: treat it as a token */ }
  }
  const repo = cleanRepoName(repoInput);
  const token = String(tokenInput || '').trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Write the repo as owner/name, for example yourname/my-tasks-data.');
  if (!token) throw new Error('Paste the token from GitHub.');
  const probe = createClient({ repo, token, apiBase: apiBase() });
  let info;
  try { info = await probe.getRepo(); }
  catch (e) {
    if (e instanceof GhError && e.kind === 'auth') throw new Error('GitHub did not accept this token. Copy it again, all of it.');
    if (e instanceof GhError && e.kind === 'notfound') throw new Error(`This token cannot see ${repo}. When you create the token choose "Only select repositories" and pick that repo.`);
    if (e instanceof GhError && e.kind === 'network') throw new Error('No connection to GitHub. Check the internet and try again.');
    throw e;
  }
  if (info && info.private === false) throw new Error(`${repo} is a public repo, so anyone could read your tasks. Use a private repo for the data.`);
  S.cfg = { repo, token };
  ls.set(K.cfg, S.cfg);
  client = makeClient();
  sha = null; etag = null; fmode = 'object'; remoteStable = null;
  if (M.hasContent(S.data)) dirty = true;
  startLoops();
  await syncNow();
  return info;
}

// Forget the token on this device. With wipe, the local copy of the tasks goes too.
export function disconnect(wipe) {
  leaving = true;
  clearTimeout(localTimer); clearTimeout(syncTimer);
  client = null;
  ls.del(K.cfg);
  if (wipe) { ls.del(K.data); ls.del(K.arch); }
  location.reload();
}

/* A setup link carries the repo name and token to another device of yours.
   It is read once and removed from the address bar straight away. */
const b64url = (s) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export function setupLink() {
  if (!S.cfg) return '';
  return `${location.origin}${location.pathname}#setup=${b64url(JSON.stringify({ r: S.cfg.repo, t: S.cfg.token }))}`;
}
// A setup link opened in a tab where the app is already running: take it in now.
export function takeSetupLink() { readSetupLink(); return S.pendingSetup; }
function readSetupLink() {
  const m = /[#&]setup=([A-Za-z0-9_-]+)/.exec(location.hash || '');
  if (!m) return;
  try {
    const j = JSON.parse(textFromB64(m[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (j && typeof j.r === 'string' && typeof j.t === 'string') S.pendingSetup = { repo: cleanRepoName(j.r), token: j.t };
  } catch (e) { /* not a setup link */ }
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; }
}

/* ---------- attached files (kept as files in the data repo) ---------- */

const TYPES = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
  txt: 'text/plain', csv: 'text/csv', json: 'application/json', md: 'text/markdown', html: 'text/html',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppt: 'application/vnd.ms-powerpoint',
  msg: 'application/vnd.ms-outlook', eml: 'message/rfc822', zip: 'application/zip', mp4: 'video/mp4', mov: 'video/quicktime',
};
export const extOf = (name) => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; };
export const typeOf = (rec) => rec.type || TYPES[extOf(rec.name)] || 'application/octet-stream';

const blobs = new Map();
function keepBlob(path, blob) {
  blobs.set(path, blob);
  let total = 0;
  for (const b of blobs.values()) total += b.size;
  for (const k of blobs.keys()) { if (total <= 80 * 1048576 || blobs.size <= 1) break; total -= blobs.get(k).size; blobs.delete(k); }
}

async function withRetry(job) {
  for (let i = 0; ; i++) {
    try { return await job(); }
    catch (e) {
      const again = e instanceof GhError && (e.kind === 'conflict' || e.kind === 'server') && i < 3;
      if (!again) throw e;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
}

export async function uploadFile(taskId, file, onProgress) {
  if (!client) throw new Error('Connect to GitHub first to attach files.');
  if (!file.size) throw new Error(`${file.name} is empty.`);
  if (file.size > MAX_FILE) throw new Error(`${file.name} is ${M.fmtSize(file.size)}. The limit is 25 MB a file.`);
  const id = M.uid('f');
  const ext = extOf(file.name);
  const path = `files/${taskId}/${id}${ext ? '.' + ext : ''}`;
  const content = await b64FromBlob(file);
  const res = await enqueue(() => withRetry(() => client.putFile(path, content, null, `Attach ${file.name}`.slice(0, 120), onProgress)));
  keepBlob(path, file);
  return { id, name: file.name, size: file.size, type: file.type || '', path, sha: res.sha };
}

export async function fileBlob(rec) {
  if (blobs.has(rec.path)) return blobs.get(rec.path);
  if (!client) throw new Error('Connect to GitHub to open attached files.');
  const raw = await client.getBlob(rec.path, rec.sha);
  const blob = new Blob([raw], { type: typeOf(rec) });
  keepBlob(rec.path, blob);
  return blob;
}

export function deleteFiles(recs) {
  if (!client) return;
  for (const f of recs) {
    if (!f || !f.path || !f.sha) continue;
    blobs.delete(f.path);
    enqueue(() => client.deleteFile(f.path, f.sha, `Remove ${f.name}`.slice(0, 120))).catch(() => {});
  }
}

export function deleteTask(id) {
  const t = S.data.tasks[id];
  if (!t || t.gone) return;
  const files = M.taskFiles(t);
  mutate((d, now) => { d.tasks[id] = M.tombstone(t, 'deleted', now); });
  deleteFiles(files);
}

export function deleteUpdate(taskId, updateId) {
  const t = S.data.tasks[taskId];
  const u = t && !t.gone && t.updates[updateId];
  if (!u || u.gone) return;
  const files = u.files || [];
  mutate((d, now) => { M.removeUpdate(d.tasks[taskId], updateId, now); });
  deleteFiles(files);
}

/* ---------- small text files beside the tasks (used by reminders) ---------- */

// The text of a file in the data repo, or null if it is not there.
export async function readText(path) {
  if (!client) throw new Error('Connect to GitHub first.');
  const r = await client.getFile(path, null, 'object');
  return r.status === 200 ? { text: r.text, sha: r.sha } : null;
}
export async function writeText(path, text, message) {
  if (!client) throw new Error('Connect to GitHub first.');
  return enqueue(() => withRetry(async () => {
    const cur = await client.getFile(path, null, 'object');
    return client.putFile(path, b64FromText(text), cur.status === 200 ? cur.sha : null, message);
  }));
}
export async function removePath(path, message) {
  if (!client) return;
  await enqueue(() => withRetry(async () => {
    const cur = await client.getFile(path, null, 'object');
    if (cur.status === 200) await client.deleteFile(path, cur.sha, message);
  }));
}

/* ---------- old finished tasks move to monthly archive files ---------- */

const shardPath = (month) => `archive/${month}.json`;
const emptyShard = (month) => ({ v: 1, month, tasks: {} });
function readShard(text, month) {
  const j = JSON.parse(text);
  const out = emptyShard(month);
  if (j && j.tasks && typeof j.tasks === 'object') for (const [id, t] of Object.entries(j.tasks)) if (t && typeof t.title === 'string') out.tasks[id] = t;
  return out;
}
const writeShard = (s) => `{"v":1,"month":${JSON.stringify(s.month)},\n"tasks":{\n${Object.keys(s.tasks).sort().map((id) => `${JSON.stringify(id)}:${M.stable(s.tasks[id])}`).join(',\n')}\n}}\n`;

async function changeShard(month, change) {
  return enqueue(async () => {
    for (let i = 0; ; i++) {
      const r = await client.getFile(shardPath(month));
      const shard = r.status === 200 ? readShard(r.text, month) : emptyShard(month);
      change(shard);
      try { await client.putFile(shardPath(month), b64FromText(writeShard(shard)), r.status === 200 ? r.sha : null, `Archive ${month}`); return shard; }
      catch (e) { if (e instanceof GhError && e.kind === 'conflict' && i < 3) continue; throw e; }
    }
  });
}

// Tasks finished more than 30 days ago leave the main file, so it stays small and quick.
export async function archivePass(force) {
  if (!client || dirty) return 0;
  const last = Number(ls.raw(K.arch)) || 0;
  if (!force && Date.now() - last < 12 * 3600000) return 0;
  ls.set(K.arch, Date.now());
  const cutoff = Date.now() - M.ARCHIVE_AFTER_DAYS * DAY;
  const old = M.liveTasks(S.data).filter((t) => t.status === 'done' && t.doneAt && t.doneAt < cutoff);
  if (!old.length) return 0;
  const byMonth = new Map();
  for (const t of old) { const m = M.monthOf(t.doneAt); if (!byMonth.has(m)) byMonth.set(m, []); byMonth.get(m).push(M.clone(t)); }
  let moved = 0;
  for (const [month, list] of byMonth) {
    await changeShard(month, (shard) => { for (const t of list) shard.tasks[t.id] = M.mergeTask(shard.tasks[t.id], t); });
    mutate((d, now) => {
      for (const t of list) {
        const cur = d.tasks[t.id];
        if (cur && !cur.gone && cur.status === 'done' && M.activity(cur) === M.activity(t)) { d.tasks[t.id] = M.tombstone(cur, 'archived', now, { month }); moved++; }
      }
    });
    delete archiveCache[month];
  }
  return moved;
}

const archiveCache = {};
export async function archiveMonths() {
  if (!client) return [];
  const list = await client.listDir('archive');
  return list.map((f) => f.name).filter((n) => /^\d{4}-\d{2}\.json$/.test(n)).map((n) => n.slice(0, 7)).sort().reverse();
}
export async function archiveTasks(month) {
  if (!archiveCache[month]) {
    const r = await client.getFile(shardPath(month));
    archiveCache[month] = r.status === 200 ? readShard(r.text, month) : emptyShard(month);
  }
  // A task that is back in the main list is shown there, not here.
  return Object.values(archiveCache[month].tasks).filter((t) => { const cur = S.data.tasks[t.id]; return !cur || cur.gone; })
    .sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
}
export async function restoreArchived(month, id) {
  const list = await archiveTasks(month);
  const t = list.find((x) => x.id === id);
  if (!t) return;
  mutate((d, now) => { const back = M.clone(t); M.setStatus(back, 'todo', now); d.tasks[id] = back; });
  await changeShard(month, (shard) => { delete shard.tasks[id]; });
  delete archiveCache[month];
}
export async function deleteArchived(month, id) {
  const list = await archiveTasks(month);
  const t = list.find((x) => x.id === id);
  if (!t) return;
  await changeShard(month, (shard) => { delete shard.tasks[id]; });
  deleteFiles(M.taskFiles(t));
  delete archiveCache[month];
}

/* ---------- a full copy to keep somewhere else ---------- */
export const backupText = () => M.serialize(M.purge(S.data));
