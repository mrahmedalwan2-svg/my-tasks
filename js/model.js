// model.js: the rules for the task data. Pure functions only (no page, no network),
// so the same code runs in the browser and in the tests.
//
// How two devices stay in step: every task field carries the time it was last
// changed (task.m[field]). When two copies of the data meet, each field takes the
// newer value and the update lists are joined. Deleted things leave a small marker
// ("gone") so the delete reaches the other device too.

// 2: tasks have a start date. Older apps would drop it when merging, so they stop saving (see store.js).
export const VERSION = 2;
export const STATUSES = ['todo', 'doing', 'waiting', 'done'];
export const STATUS_LABEL = { todo: 'To do', doing: 'In progress', waiting: 'Waiting', done: 'Done' };
export const REPEATS = { '': 'Does not repeat', workday: 'Every workday', weekly: 'Every week', monthly: 'Every month' };
export const PRIORITY_LABEL = { 1: 'High', 0: 'Medium', '-1': 'Low' };
export const prioOf = (t) => { const p = Number(t.priority) || 0; return p > 0 ? 1 : p < 0 ? -1 : 0; };
export const TASK_FIELDS = ['title', 'account', 'status', 'priority', 'due', 'waitingOn', 'notes', 'repeat', 'statusAt', 'doneAt', 'spawned', 'starter', 'assignee', 'progress', 'start'];
export const ACCOUNT_COLORS = ['#117072', '#335A89', '#557A2D', '#CA5728', '#DDA32F', '#720F1A', '#43494E', '#7F878D'];

const DAY = 86400000;
export const TOMBSTONE_KEEP_MS = 120 * DAY;
export const ARCHIVE_AFTER_DAYS = 30;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ---------- ids and small helpers ---------- */

export function uid(prefix = 't') {
  const r = crypto.getRandomValues(new Uint32Array(2));
  return prefix + Date.now().toString(36) + (r[0].toString(36) + r[1].toString(36)).slice(0, 8);
}

export const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

/* ---------- dates (all local time, written YYYY-MM-DD) ---------- */

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = (now = new Date()) => ymd(now);
export function parseYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function addDays(s, n) { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); }
export function dayDiff(a, b) { return Math.round((parseYmd(a) - parseYmd(b)) / DAY); }
export const weekday = (s) => parseYmd(s).getDay();
// The work week here runs Sunday to Thursday.
export const isWorkday = (s) => weekday(s) !== 5 && weekday(s) !== 6;
export function endOfWorkWeek(t) { let d = t; while (weekday(d) !== 4) d = addDays(d, 1); return d; }
export function startOfWeek(t) { let d = t; while (weekday(d) !== 0) d = addDays(d, -1); return d; }
export function nextWeekStart(t) { let d = addDays(t, 1); while (weekday(d) !== 0) d = addDays(d, 1); return d; }
export function addMonth(s) {
  const d = parseYmd(s); const day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return ymd(d);
}
// The next due date of a repeating task: always after today.
export function nextDue(due, repeat, t) {
  let next = due || t;
  const step = () => {
    if (repeat === 'workday') { do { next = addDays(next, 1); } while (!isWorkday(next)); }
    else if (repeat === 'weekly') next = addDays(next, 7);
    else if (repeat === 'monthly') next = addMonth(next);
    else next = addDays(next, 1);
  };
  step();
  while (next <= t) step();
  return next;
}
export const monthOf = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

export function fmtDate(s, { weekdayName = true, now = new Date() } = {}) {
  const d = parseYmd(s);
  const year = d.getFullYear() !== now.getFullYear() ? ` ${d.getFullYear()}` : '';
  return `${weekdayName ? DAYS[d.getDay()] + ' ' : ''}${d.getDate()} ${MONTHS[d.getMonth()]}${year}`;
}
export function fmtStamp(ts, now = new Date()) {
  const d = new Date(ts); const day = ymd(d); const t = today(now);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (day === t) return `Today, ${time}`;
  if (day === addDays(t, -1)) return `Yesterday, ${time}`;
  return `${fmtDate(day, { now })}, ${time}`;
}
export function fmtStampAbs(ts, now = new Date()) {
  const d = new Date(ts);
  return `${fmtDate(ymd(d), { now })}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fmtMonth(m) { const [y, mo] = m.split('-').map(Number); return `${MONTHS[mo - 1]} ${y}`; }
export function ago(ts, now = Date.now()) {
  const s = Math.max(0, now - ts);
  if (s < 60000) return 'now';
  if (s < 3600000) return `${Math.floor(s / 60000)} min`;
  if (s < DAY) return `${Math.floor(s / 3600000)} h`;
  const d = Math.floor(s / DAY);
  return d < 60 ? `${d} d` : `${Math.floor(d / 30)} mo`;
}
// What to show for a due date, and how loud it should be.
export function dueInfo(due, t = today()) {
  if (!due) return null;
  const diff = dayDiff(due, t);
  if (diff < 0) return { text: `Late ${fmtDate(due, { weekdayName: false })}`, tone: 'late' };
  if (diff === 0) return { text: 'Today', tone: 'today' };
  if (diff === 1) return { text: 'Tomorrow', tone: 'soon' };
  return { text: fmtDate(due, { weekdayName: diff < 7 }), tone: 'later' };
}
export function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
}

/* ---------- the data shape ---------- */

export function emptyData() {
  return { v: VERSION, settings: { updatedAt: 0, accounts: [{ id: 'general', name: 'General', color: ACCOUNT_COLORS[6] }] }, tasks: {} };
}

// Accept whatever was read from disk or GitHub and return a safe copy. It only
// drops things that are not usable; it never invents values.
export function normalize(raw) {
  const out = emptyData();
  if (!raw || typeof raw !== 'object') return out;
  const s = raw.settings;
  if (s && typeof s === 'object' && Array.isArray(s.accounts)) {
    out.settings = clone(s);
    out.settings.accounts = s.accounts.filter((a) => a && typeof a.id === 'string' && typeof a.name === 'string').map(clone);
    out.settings.updatedAt = Number(s.updatedAt) || 0;
  }
  if (raw.tasks && typeof raw.tasks === 'object') {
    for (const [id, t] of Object.entries(raw.tasks)) {
      if (!t || typeof t !== 'object') continue;
      const c = clone(t); c.id = id;
      if (!c.gone) {
        if (typeof c.title !== 'string') continue;
        if (!c.updates || typeof c.updates !== 'object') c.updates = {};
        if (!STATUSES.includes(c.status)) c.status = 'todo';
        if (c.subs !== undefined && (!c.subs || typeof c.subs !== 'object')) delete c.subs;
      }
      out.tasks[id] = c;
    }
  }
  return out;
}

export const hasContent = (d) => Object.keys(d.tasks).length > 0 || (d.settings.updatedAt || 0) > 0;

/* ---------- merging two copies ---------- */

const stampOf = (o, k) => (o.m && o.m[k]) || 0;
const js = (v) => JSON.stringify(v === undefined ? null : v);

// The latest moment anything happened on a task, including its updates and subtasks.
export function activity(t) {
  let x = t.updatedAt || 0;
  if (t.updates) for (const u of Object.values(t.updates)) if ((u.updatedAt || 0) > x) x = u.updatedAt;
  if (t.subs) for (const u of Object.values(t.subs)) if ((u.updatedAt || 0) > x) x = u.updatedAt;
  return x;
}

function mergeUpdate(a, b) {
  if (!a) return clone(b);
  if (!b) return clone(a);
  const ta = a.updatedAt || 0, tb = b.updatedAt || 0;
  if (ta !== tb) return clone(ta > tb ? a : b);
  if (!!a.gone !== !!b.gone) return clone(a.gone ? a : b);
  return clone(js(a) >= js(b) ? a : b);
}

export function mergeTask(a, b) {
  if (!a) return clone(b);
  if (!b) return clone(a);
  if (a.gone || b.gone) {
    if (a.gone && b.gone) {
      const ta = a.updatedAt || 0, tb = b.updatedAt || 0;
      if (ta !== tb) return clone(ta > tb ? a : b);
      return clone(js(a) >= js(b) ? a : b);
    }
    const tomb = a.gone ? a : b, live = a.gone ? b : a;
    // A delete wins unless the task was touched after it.
    return clone((tomb.updatedAt || 0) >= activity(live) ? tomb : live);
  }
  const out = { id: a.id, createdAt: Math.min(a.createdAt || Infinity, b.createdAt || Infinity), updatedAt: Math.max(a.updatedAt || 0, b.updatedAt || 0), m: {}, updates: {} };
  if (!Number.isFinite(out.createdAt)) out.createdAt = 0;
  for (const k of TASK_FIELDS) {
    const ta = stampOf(a, k), tb = stampOf(b, k);
    const src = ta !== tb ? (ta > tb ? a : b) : (js(a[k]) >= js(b[k]) ? a : b);
    if (src[k] !== undefined) out[k] = clone(src[k]);
    const t = Math.max(ta, tb);
    if (t) out.m[k] = t;
  }
  const ids = new Set([...Object.keys(a.updates || {}), ...Object.keys(b.updates || {})]);
  for (const id of ids) out.updates[id] = mergeUpdate(a.updates && a.updates[id], b.updates && b.updates[id]);
  const sids = new Set([...Object.keys(a.subs || {}), ...Object.keys(b.subs || {})]);
  if (sids.size) { out.subs = {}; for (const id of sids) out.subs[id] = mergeUpdate(a.subs && a.subs[id], b.subs && b.subs[id]); }
  return out;
}

export function mergeData(a, b) {
  const sa = a.settings || { updatedAt: 0, accounts: [] }, sb = b.settings || { updatedAt: 0, accounts: [] };
  const ta = sa.updatedAt || 0, tb = sb.updatedAt || 0;
  const settings = ta !== tb ? (ta > tb ? sa : sb) : (js(sa) >= js(sb) ? sa : sb);
  const out = { v: VERSION, settings: clone(settings), tasks: {} };
  const ids = new Set([...Object.keys(a.tasks || {}), ...Object.keys(b.tasks || {})]);
  for (const id of ids) out.tasks[id] = mergeTask(a.tasks && a.tasks[id], b.tasks && b.tasks[id]);
  return out;
}

// Drop delete markers that are old enough for every device to have seen them.
export function purge(data, now = Date.now()) {
  const out = { v: VERSION, settings: clone(data.settings), tasks: {} };
  for (const [id, t] of Object.entries(data.tasks)) {
    if (t.gone) { if (now - (t.updatedAt || 0) < TOMBSTONE_KEEP_MS) out.tasks[id] = clone(t); continue; }
    const c = clone(t);
    for (const [uidKey, u] of Object.entries(c.updates || {})) {
      if (u.gone && now - (u.updatedAt || 0) >= TOMBSTONE_KEEP_MS) delete c.updates[uidKey];
    }
    for (const [k, u] of Object.entries(c.subs || {})) {
      if (u.gone && now - (u.updatedAt || 0) >= TOMBSTONE_KEEP_MS) delete c.subs[k];
    }
    out.tasks[id] = c;
  }
  return out;
}

/* ---------- writing the file: same data always gives the same text ---------- */

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) o[k] = sortKeys(v[k]); return o; }
  return v;
}
export const stable = (v) => JSON.stringify(sortKeys(v));

// One task per line, so a change shows as one changed line in the repo history.
export function serialize(data) {
  const ids = Object.keys(data.tasks).sort();
  const lines = ids.map((id) => `${JSON.stringify(id)}:${stable(data.tasks[id])}`);
  return `{"v":${VERSION},\n"settings":${stable(data.settings)},\n"tasks":{\n${lines.join(',\n')}\n}}\n`;
}

/* ---------- changing things (each change stamps the field it touched) ---------- */

export function setField(t, k, v, now) {
  t[k] = v;
  if (!t.m) t.m = {};
  t.m[k] = now;
  t.updatedAt = now;
}

export function newTask(props, now) {
  const t = { id: uid('t'), createdAt: now, updatedAt: now, m: {}, updates: {} };
  const base = { title: '', account: '', status: 'todo', priority: 0, start: '', due: '', waitingOn: '', assignee: '', progress: 0, notes: '', repeat: '', statusAt: now, doneAt: 0, ...props };
  for (const [k, v] of Object.entries(base)) setField(t, k, v, now);
  return t;
}

export function addUpdate(t, { text = '', files = [], kind = 'note' }, now) {
  const id = uid('u');
  t.updates[id] = { id, at: now, text, kind, files, updatedAt: now };
  return id;
}
export function editUpdate(t, id, text, now) {
  const u = t.updates[id];
  if (u && !u.gone) { u.text = text; u.updatedAt = now; u.edited = now; }
}
export function removeUpdate(t, id, now) { t.updates[id] = { id, gone: true, updatedAt: now }; }

/* ---------- subtasks: a checklist inside a task ---------- */

export const liveSubs = (t) => Object.values(t.subs || {}).filter((x) => !x.gone).sort((a, b) => (a.at || 0) - (b.at || 0) || (a.id < b.id ? -1 : 1));
export function addSub(t, text, now) {
  const id = uid('s');
  if (!t.subs) t.subs = {};
  t.subs[id] = { id, at: now, text, done: 0, updatedAt: now };
  t.updatedAt = now;
  return id;
}
export function setSub(t, id, patch, now) {
  const x = t.subs && t.subs[id];
  if (!x || x.gone) return;
  Object.assign(x, patch);
  x.updatedAt = now; t.updatedAt = now;
}
export function removeSub(t, id, now) {
  if (!t.subs || !t.subs[id]) return;
  t.subs[id] = { id, gone: true, updatedAt: now };
  t.updatedAt = now;
}
export function subCount(t) { const all = liveSubs(t); return { total: all.length, done: all.filter((x) => x.done).length }; }

// How far a task is, 0 to 100. Subtasks decide it when there are any; otherwise the number you set.
export function progressOf(t) {
  if (t.status === 'done') return 100;
  const { total, done } = subCount(t);
  if (total) return Math.round((done / total) * 100);
  return Math.max(0, Math.min(100, Math.round(Number(t.progress) || 0)));
}

// Change the status and leave a one-line trace in the task's updates.
export function setStatus(t, status, now, note = true) {
  if (t.status === status) return;
  setField(t, 'status', status, now);
  setField(t, 'statusAt', now, now);
  setField(t, 'doneAt', status === 'done' ? now : 0, now);
  if (note) addUpdate(t, { kind: 'status', text: status }, now);
}

// Mark done. A repeating task makes its next copy once.
export function completeTask(data, t, now, t0 = today(new Date(now))) {
  setStatus(t, 'done', now);
  if (t.repeat && !t.spawned) {
    setField(t, 'spawned', 1, now);
    const due = nextDue(t.due, t.repeat, t0);
    // The next copy keeps the same number of days between its start and its due date.
    const start = t.start && t.due && t.start <= t.due ? addDays(due, -dayDiff(t.due, t.start)) : '';
    const next = newTask({ title: t.title, account: t.account, priority: t.priority, assignee: t.assignee || '', repeat: t.repeat, notes: t.notes, start, due }, now + 1);
    const steps = liveSubs(t);
    if (steps.length) {
      next.subs = {};
      steps.forEach((x, i) => { const id = uid('s') + i.toString(36); next.subs[id] = { id, at: now + 1 + i, text: x.text, done: 0, updatedAt: now + 1 }; });
    }
    data.tasks[next.id] = next;
    return next;
  }
  return null;
}

export const tombstone = (t, kind, now, extra = {}) => ({ id: t.id, gone: kind, updatedAt: now, ...extra });

/* ---------- reading for the screen ---------- */

export const liveTasks = (data) => Object.values(data.tasks).filter((t) => !t.gone);
export const liveUpdates = (t) => Object.values(t.updates || {}).filter((u) => !u.gone).sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1));
export const taskFiles = (t) => liveUpdates(t).flatMap((u) => u.files || []);
export function lastNote(t) { return liveUpdates(t).find((u) => u.kind !== 'status' && (u.text || (u.files || []).length)) || null; }
export const noteCount = (t) => liveUpdates(t).filter((u) => u.kind !== 'status').length;

export function cmpOpen(a, b) {
  if (prioOf(b) !== prioOf(a)) return prioOf(b) - prioOf(a);
  if ((a.due || '') !== (b.due || '')) { if (!a.due) return 1; if (!b.due) return -1; return a.due < b.due ? -1 : 1; }
  return (a.createdAt || 0) - (b.createdAt || 0) || (a.id < b.id ? -1 : 1);
}

export function counts(tasks, t = today()) {
  const open = tasks.filter((x) => x.status !== 'done');
  return {
    open: open.length,
    overdue: open.filter((x) => x.due && x.due < t).length,
    today: open.filter((x) => x.due === t).length,
    doing: open.filter((x) => x.status === 'doing').length,
    waiting: open.filter((x) => x.status === 'waiting').length,
  };
}

// The numbers behind the dashboard: where things stand, the next 7 days, and the last 6 weeks.
export function overview(tasks, t = today()) {
  const open = tasks.filter((x) => x.status !== 'done');
  const done = tasks.filter((x) => x.status === 'done');
  const week0 = startOfWeek(t);
  const at = (s) => parseYmd(s).getTime();
  const days = [];
  for (let i = 0; i < 7; i++) { const d = addDays(t, i); days.push({ date: d, count: open.filter((x) => x.due === d).length, weekend: !isWorkday(d) }); }
  const weeks = [];
  for (let i = 5; i >= 0; i--) {
    const from = addDays(week0, -7 * i);
    const to = at(addDays(from, 7));
    weeks.push({ from, count: done.filter((x) => x.doneAt >= at(from) && x.doneAt < to).length, created: tasks.filter((x) => x.createdAt >= at(from) && x.createdAt < to).length });
  }
  const late = open.filter((x) => x.due && x.due < t);
  const waiting = open.filter((x) => x.status === 'waiting');
  return {
    open: open.length,
    overdue: late.length,
    oldestDue: late.reduce((m, x) => (!m || x.due < m ? x.due : m), ''),
    today: open.filter((x) => x.due === t).length,
    todo: open.filter((x) => x.status === 'todo').length,
    doing: open.filter((x) => x.status === 'doing').length,
    waiting: waiting.length,
    waitingSince: waiting.reduce((m, x) => (x.statusAt && (!m || x.statusAt < m) ? x.statusAt : m), 0),
    doneWeek: done.filter((x) => x.doneAt >= at(week0)).length,
    days, weeks,
  };
}

// Open tasks counted by a key (an account, a person), with how many of them are late.
export function tally(tasks, keyOf, t = today()) {
  const map = new Map();
  for (const x of tasks) {
    if (x.status === 'done') continue;
    const k = keyOf(x);
    if (!map.has(k)) map.set(k, { key: k, open: 0, late: 0 });
    const r = map.get(k);
    r.open++;
    if (x.due && x.due < t) r.late++;
  }
  return [...map.values()];
}

// Tasks counted by a key (an account, a person): open ones by status, late ones, and finished ones.
export function breakdown(tasks, keyOf, t = today()) {
  const map = new Map();
  for (const x of tasks) {
    const k = keyOf(x);
    if (!map.has(k)) map.set(k, { key: k, open: 0, late: 0, todo: 0, doing: 0, waiting: 0, done: 0 });
    const r = map.get(k);
    if (x.status === 'done') { r.done++; continue; }
    r.open++;
    if (x.status === 'doing' || x.status === 'waiting') r[x.status]++; else r.todo++;
    if (x.due && x.due < t) r.late++;
  }
  return [...map.values()];
}

// How a group of tasks is doing, from how many are late: ok, warn or bad.
export function healthOf(open, late) {
  if (!late) return 'ok';
  return late >= 3 || late / Math.max(1, open) > 0.3 ? 'bad' : 'warn';
}
export const HEALTH_LABEL = { ok: 'On track', warn: 'Needs attention', bad: 'Behind' };

// The latest things that happened across tasks (notes, files, status changes), newest first.
export function recentActivity(tasks, limit = 8) {
  const out = [];
  for (const t of tasks) for (const u of liveUpdates(t)) out.push({ task: t, u });
  out.sort((a, b) => b.u.at - a.u.at || (a.u.id < b.u.id ? 1 : -1));
  return out.slice(0, limit);
}

// The days a month calendar shows: whole weeks, Sunday first.
export function monthGrid(anyDay) {
  const d = parseYmd(anyDay);
  const first = ymd(new Date(d.getFullYear(), d.getMonth(), 1));
  const last = ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  const days = [];
  let cur = startOfWeek(first);
  while (cur <= last || days.length % 7 !== 0) { days.push(cur); cur = addDays(cur, 1); }
  return { first, last, days };
}

/* ---------- the timeline (a Gantt chart) ---------- */

// Where a task sits on the timeline: a bar from its start to its due date, or one day when
// only one of the two is set. Null when it has neither. A start after the due date is drawn
// the right way round and flagged.
export function spanOf(t) {
  const s = t.start || '', d = t.due || '';
  if (!s && !d) return null;
  if (s && d) return s <= d ? { from: s, to: d, kind: 'bar' } : { from: d, to: s, kind: 'bar', odd: true };
  return s ? { from: s, to: s, kind: 'start' } : { from: d, to: d, kind: 'due' };
}

// The days the timeline shows, for each zoom: how far back and ahead it reaches at least,
// and how far it may stretch to take in tasks with dates further out.
const ZOOMS = {
  day: { back: 7, ahead: 42, maxBack: 60, maxAhead: 183 },
  week: { back: 21, ahead: 112, maxBack: 120, maxAhead: 366 },
  month: { back: 45, ahead: 300, maxBack: 240, maxAhead: 730 },
  fit: { back: 0, ahead: 0, maxBack: 240, maxAhead: 730 },
};
const endOfWeekDay = (d) => { while (weekday(d) !== 6) d = addDays(d, 1); return d; };
const firstOfMonth = (d) => d.slice(0, 8) + '01';
const lastOfMonth = (d) => { const x = parseYmd(d); return ymd(new Date(x.getFullYear(), x.getMonth() + 1, 0)); };

// Days runs from the Sunday of the week before today to six weeks ahead; Weeks and Months
// reach further. All three stretch to take in the tasks' dates, within limits. Fit holds just
// the tasks (and today) with a few days either side. Whole weeks, or whole months for Months.
export function timelineRange(tasks, t = today(), zoom = 'day') {
  const z = ZOOMS[zoom] || ZOOMS.day;
  const min = addDays(t, -z.maxBack), max = addDays(t, z.maxAhead);
  let from = addDays(startOfWeek(t), -z.back), to = addDays(t, z.ahead);
  if (zoom === 'fit') { from = t; to = t; }
  for (const x of tasks) {
    const sp = spanOf(x);
    if (!sp) continue;
    if (sp.from < from) from = sp.from < min ? min : sp.from;
    if (sp.to > to) to = sp.to > max ? max : sp.to;
  }
  if (zoom === 'fit') {
    from = addDays(from, -3); to = addDays(to, 3);
    if (dayDiff(to, from) < 27) to = addDays(from, 27);
  }
  if (zoom === 'month') { from = firstOfMonth(from); to = lastOfMonth(to); }
  else { from = startOfWeek(from); to = endOfWeekDay(to); }
  return { from, to, days: dayDiff(to, from) + 1 };
}

export function todayGroups(tasks, t = today()) {
  const open = tasks.filter((x) => x.status !== 'done');
  const overdue = open.filter((x) => x.due && x.due < t).sort(cmpOpen);
  const dueToday = open.filter((x) => x.due === t).sort(cmpOpen);
  const doing = open.filter((x) => x.status === 'doing' && !(x.due && x.due <= t)).sort(cmpOpen);
  const week = addDays(t, 7);
  const upcoming = open.filter((x) => x.due && x.due > t && x.due <= week && x.status !== 'doing').sort(cmpOpen);
  return { overdue, dueToday, doing, upcoming };
}

export function searchBlob(t, accountName = '') {
  const parts = [t.title, t.notes, t.waitingOn, t.assignee, accountName];
  for (const x of liveSubs(t)) parts.push(x.text);
  for (const u of liveUpdates(t)) { if (u.kind !== 'status') parts.push(u.text); for (const f of u.files || []) parts.push(f.name); }
  return parts.filter(Boolean).join('\n').toLowerCase();
}
export function matches(t, q, accountName) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const blob = searchBlob(t, accountName);
  return words.every((w) => blob.includes(w));
}

/* ---------- text out: copy a summary, export to Excel ---------- */

const accName = (data, id) => (data.settings.accounts.find((a) => a.id === id) || {}).name || 'No account';

export function statusLine(u, t) {
  const label = STATUS_LABEL[u.text] || u.text;
  if (u.text === 'done') return 'Marked done';
  if (u.text === 'todo') return 'Moved back to To do';
  return `Moved to ${label}`;
}

export function taskText(data, t, now = new Date()) {
  const lines = [t.title];
  const meta = [`Status: ${STATUS_LABEL[t.status]}`, `Account: ${accName(data, t.account)}`];
  if (t.start) meta.push(`Start: ${fmtDate(t.start, { now })}`);
  if (t.due) meta.push(`Due: ${fmtDate(t.due, { now })}`);
  if (t.assignee) meta.push(`Assigned to: ${t.assignee}`);
  if (t.waitingOn) meta.push(`Waiting on: ${t.waitingOn}`);
  if (prioOf(t) > 0) meta.push('High priority');
  if (prioOf(t) < 0) meta.push('Low priority');
  const pct = progressOf(t);
  if (t.status !== 'done' && pct > 0) meta.push(`Progress: ${pct}%`);
  lines.push(meta.join(' | '));
  if (t.notes) lines.push('', t.notes);
  const steps = liveSubs(t);
  if (steps.length) { lines.push('', 'Subtasks'); for (const x of steps) lines.push(`${x.done ? '[x]' : '[ ]'} ${x.text}`); }
  const ups = liveUpdates(t).filter((u) => u.kind !== 'status').reverse();
  if (ups.length) {
    lines.push('', 'Updates');
    for (const u of ups) {
      const files = (u.files || []).map((f) => f.name);
      const body = [u.text, files.length ? `[${files.join(', ')}]` : ''].filter(Boolean).join(' ');
      lines.push(`- ${fmtStampAbs(u.at, now)}: ${body}`);
    }
  }
  return lines.join('\n');
}

export function weekText(data, nowMs = Date.now()) {
  const now = new Date(nowMs); const t0 = today(now); const from = nowMs - 7 * DAY;
  const tasks = liveTasks(data);
  const out = [`Week summary, ${fmtDate(addDays(t0, -6), { weekdayName: false, now })} to ${fmtDate(t0, { weekdayName: false, now })}`];
  const order = [...data.settings.accounts.map((a) => a.id), ''];
  const seen = new Set();
  for (const id of order) {
    const mine = tasks.filter((x) => (data.settings.accounts.some((a) => a.id === x.account) ? x.account : '') === id);
    if (!mine.length || seen.has(id)) continue;
    seen.add(id);
    const done = mine.filter((x) => x.status === 'done' && x.doneAt >= from);
    const open = mine.filter((x) => x.status !== 'done');
    const moved = open.filter((x) => x.status !== 'waiting' && liveUpdates(x).some((u) => u.kind !== 'status' && u.at >= from));
    const waiting = open.filter((x) => x.status === 'waiting');
    const late = open.filter((x) => x.due && x.due < t0 && x.status !== 'waiting');
    if (!done.length && !moved.length && !waiting.length && !late.length) continue;
    out.push('', accName(data, id));
    const latest = (x) => { const u = lastNote(x); return u && u.text ? `: ${u.text.replace(/\s+/g, ' ').slice(0, 220)}` : ''; };
    if (done.length) { out.push('Done'); for (const x of done) out.push(`- ${x.title}`); }
    if (moved.length) { out.push('In progress'); for (const x of moved) out.push(`- ${x.title}${latest(x)}`); }
    if (waiting.length) { out.push('Waiting'); for (const x of waiting) out.push(`- ${x.title}${x.waitingOn ? ` (waiting on ${x.waitingOn})` : ''}`); }
    if (late.length) { out.push('Overdue'); for (const x of late) out.push(`- ${x.title} (due ${fmtDate(x.due, { weekdayName: false, now })})`); }
  }
  if (out.length === 1) out.push('', 'Nothing logged in the last 7 days.');
  return out.join('\n');
}

export function toCSV(data, extra = []) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const d = (ts) => (ts ? ymd(new Date(ts)) : '');
  const rows = [['Task', 'Account', 'Status', 'Priority', 'Start', 'Due', 'Assigned to', 'Progress %', 'Subtasks', 'Waiting on', 'Repeat', 'Created', 'Done', 'Last update', 'Last update date', 'Updates', 'Files', 'Notes']];
  const all = [...liveTasks(data), ...extra].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  for (const t of all) {
    const u = lastNote(t);
    const sc = subCount(t);
    rows.push([t.title, accName(data, t.account), STATUS_LABEL[t.status], PRIORITY_LABEL[prioOf(t)], t.start || '', t.due || '', t.assignee || '', progressOf(t), sc.total ? `${sc.done}/${sc.total}` : '', t.waitingOn || '', t.repeat ? REPEATS[t.repeat] : '', d(t.createdAt), d(t.doneAt), u ? u.text : '', u ? d(u.at) : '', noteCount(t), taskFiles(t).map((f) => f.name).join('; '), t.notes || '']);
  }
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
