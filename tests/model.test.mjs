// Checks the data rules in js/model.js. Run: node tests/model.test.mjs
import * as M from '../js/model.js';
import assert from 'node:assert/strict';

let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.log('FAIL  ' + name + '\n      ' + (e.stack || e.message).split('\n').slice(0, 4).join('\n      ')); process.exitCode = 1; } };
const eq = (a, b, msg) => assert.equal(M.stable(a), M.stable(b), msg);

// A tiny seeded random generator so a failing fuzz run can be repeated.
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

test('dates: work week is Sunday to Thursday', () => {
  assert.equal(M.weekday('2026-12-20'), 0);               // a Sunday
  assert.equal(M.endOfWorkWeek('2026-12-20'), '2026-12-24');
  assert.equal(M.endOfWorkWeek('2026-12-24'), '2026-12-24');
  assert.equal(M.endOfWorkWeek('2026-12-25'), '2026-12-31');
  assert.equal(M.nextWeekStart('2026-12-20'), '2026-12-27');
  assert.equal(M.nextWeekStart('2026-12-26'), '2026-12-27');
  assert.equal(M.isWorkday('2026-12-25'), false);         // Friday
  assert.equal(M.isWorkday('2026-12-26'), false);         // Saturday
  assert.equal(M.isWorkday('2026-12-27'), true);
});

test('dates: adding days and months, across year end and short months', () => {
  assert.equal(M.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(M.addDays('2027-03-01', -1), '2027-02-28');
  assert.equal(M.addMonth('2026-12-20'), '2027-01-20');
  assert.equal(M.addMonth('2027-01-31'), '2027-02-28');
  assert.equal(M.dayDiff('2027-01-02', '2026-12-30'), 3);
  assert.equal(M.monthOf(new Date(2026, 10, 3, 9).getTime()), '2026-11');
});

test('repeat: next due date is always after today', () => {
  assert.equal(M.nextDue('2026-12-17', 'weekly', '2026-12-20'), '2026-12-24');   // finished late
  assert.equal(M.nextDue('2026-12-24', 'weekly', '2026-12-20'), '2026-12-31');   // finished early
  assert.equal(M.nextDue('2026-12-24', 'weekly', '2026-12-24'), '2026-12-31');
  assert.equal(M.nextDue('2026-12-03', 'weekly', '2026-12-24'), '2026-12-31');   // weeks late: skips the missed ones
  assert.equal(M.nextDue('2026-12-24', 'workday', '2026-12-24'), '2026-12-27');  // Thu, then Sun
  assert.equal(M.nextDue('2026-12-20', 'workday', '2026-12-20'), '2026-12-21');
  assert.equal(M.nextDue('', 'weekly', '2026-12-20'), '2026-12-27');             // no date: a week from today
  assert.equal(M.nextDue('2026-11-30', 'monthly', '2026-12-20'), '2026-12-30');
  assert.equal(M.nextDue('2026-12-01', 'monthly', '2026-12-20'), '2027-01-01');
});

test('due label: late, today, tomorrow, later', () => {
  assert.deepEqual(M.dueInfo('2026-12-18', '2026-12-20'), { text: 'Late 18 Dec', tone: 'late' });
  assert.deepEqual(M.dueInfo('2026-12-20', '2026-12-20'), { text: 'Today', tone: 'today' });
  assert.deepEqual(M.dueInfo('2026-12-21', '2026-12-20'), { text: 'Tomorrow', tone: 'soon' });
  assert.equal(M.dueInfo('2026-12-24', '2026-12-20').tone, 'later');
  assert.equal(M.dueInfo('', '2026-12-20'), null);
});

const mk = (props, now) => M.newTask(props, now);

test('merge: same data merged with itself is unchanged', () => {
  const d = M.emptyData(); const t = mk({ title: 'A' }, 100); d.tasks[t.id] = t; M.addUpdate(t, { text: 'x' }, 110);
  eq(M.mergeData(d, d), d);
});

test('merge: each field keeps its newest value (laptop edits notes, phone marks done)', () => {
  const base = M.emptyData(); const t = mk({ title: 'Reply to client', notes: '' }, 100); base.tasks[t.id] = t;
  const laptop = M.clone(base), phone = M.clone(base);
  M.setField(laptop.tasks[t.id], 'notes', 'see clause 4.7', 200);
  M.setStatus(phone.tasks[t.id], 'done', 300);
  const m1 = M.mergeData(laptop, phone), m2 = M.mergeData(phone, laptop);
  eq(m1, m2, 'order of merging must not matter');
  assert.equal(m1.tasks[t.id].notes, 'see clause 4.7');
  assert.equal(m1.tasks[t.id].status, 'done');
  assert.equal(m1.tasks[t.id].doneAt, 300);
});

test('merge: updates from both devices are all kept', () => {
  const base = M.emptyData(); const t = mk({ title: 'T' }, 100); base.tasks[t.id] = t;
  const a = M.clone(base), b = M.clone(base);
  M.addUpdate(a.tasks[t.id], { text: 'from laptop' }, 200);
  M.addUpdate(b.tasks[t.id], { text: 'from phone' }, 210);
  const m = M.mergeData(a, b);
  assert.deepEqual(M.liveUpdates(m.tasks[t.id]).map((u) => u.text), ['from phone', 'from laptop']);
});

test('merge: a deleted task stays deleted, unless it was touched after the delete', () => {
  const base = M.emptyData(); const t = mk({ title: 'T' }, 100); base.tasks[t.id] = t;
  const a = M.clone(base), b = M.clone(base);
  a.tasks[t.id] = M.tombstone(a.tasks[t.id], 'deleted', 300);
  M.setField(b.tasks[t.id], 'title', 'older edit', 200);
  assert.equal(M.mergeData(a, b).tasks[t.id].gone, 'deleted');
  const c = M.clone(base); M.addUpdate(c.tasks[t.id], { text: 'later note' }, 400);
  const m = M.mergeData(a, c);
  assert.equal(m.tasks[t.id].gone, undefined, 'a newer update brings the task back');
  eq(M.mergeData(c, a), m);
});

test('merge: a deleted update stays deleted', () => {
  const base = M.emptyData(); const t = mk({ title: 'T' }, 100); base.tasks[t.id] = t; const uid = M.addUpdate(t, { text: 'x' }, 110);
  const a = M.clone(base), b = M.clone(base);
  M.removeUpdate(a.tasks[t.id], uid, 200);
  M.editUpdate(b.tasks[t.id], uid, 'edited earlier', 150);
  assert.equal(M.liveUpdates(M.mergeData(a, b).tasks[t.id]).length, 0);
});

test('merge: the newer account list wins as a whole', () => {
  const a = M.emptyData(), b = M.emptyData();
  a.settings = { updatedAt: 10, accounts: [{ id: 'x', name: 'Old', color: '#000' }] };
  b.settings = { updatedAt: 20, accounts: [{ id: 'x', name: 'New', color: '#000' }, { id: 'y', name: 'Two', color: '#111' }] };
  assert.equal(M.mergeData(a, b).settings.accounts.length, 2);
  eq(M.mergeData(a, b), M.mergeData(b, a));
});

// The real protocol: a device reads the shared copy, merges it into its own, and writes
// the result back if it differs. Random edits on three devices, random sync order.
// At the end, after everyone has synced, all devices and the shared copy must be equal,
// and one more round must change nothing.
test('merge fuzz: three devices doing random things settle on the same data', () => {
  let worstRounds = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed);
    const base = M.emptyData();
    const ids = [];
    for (let i = 0; i < 4; i++) { const t = mk({ title: 'task ' + i }, 1000 + i); base.tasks[t.id] = t; ids.push(t.id); }
    const devs = [M.clone(base), M.clone(base), M.clone(base)];
    let remote = M.clone(base);
    const sync = (i) => { const merged = M.mergeData(devs[i], remote); const changed = M.stable(merged) !== M.stable(remote) || M.stable(merged) !== M.stable(devs[i]); devs[i] = merged; remote = M.clone(merged); return changed; };
    let clock = 2000;
    for (let step = 0; step < 60; step++) {
      const i = Math.floor(r() * 3);
      const d = devs[i];
      const id = ids[Math.floor(r() * ids.length)];
      const t = d.tasks[id];
      const now = clock + Math.floor(r() * 3);            // equal times do happen: the tie-break must hold
      clock += Math.floor(r() * 2);
      const op = Math.floor(r() * 13);
      if (op === 8 || op === 9) { sync(i); continue; }
      if (!t) continue;
      if (t.gone) { if (op === 0) { const nt = mk({ title: 'new ' + step }, now); d.tasks[nt.id] = nt; ids.push(nt.id); } continue; }
      if (op === 0) M.setField(t, 'title', 'title ' + step, now);
      else if (op === 1) M.setStatus(t, M.STATUSES[Math.floor(r() * 4)], now);
      else if (op === 2) M.addUpdate(t, { text: 'note ' + step }, now);
      else if (op === 3) { const us = Object.values(t.updates).filter((u) => !u.gone); if (us.length) M.removeUpdate(t, us[0].id, now); }
      else if (op === 4) d.tasks[id] = M.tombstone(t, 'deleted', now);
      else if (op === 5) M.setField(t, 'due', '2026-12-' + String(10 + Math.floor(r() * 15)), now);
      else if (op === 6) { const us = Object.values(t.updates).filter((u) => !u.gone); if (us.length) M.editUpdate(t, us[0].id, 'edit ' + step, now); }
      else if (op === 7) { d.settings.accounts.push({ id: 'a' + step, name: 'acc' + step, color: '#000' }); d.settings.updatedAt = now; }
      else if (op === 10) M.addSub(t, 'step ' + step, now);
      else if (op === 11) { const ss = M.liveSubs(t); if (ss.length) M.setSub(t, ss[Math.floor(r() * ss.length)].id, { done: r() < 0.5 ? 1 : 0 }, now); else M.setField(t, 'assignee', 'P' + step, now); }
      else if (op === 12) { const ss = M.liveSubs(t); if (ss.length) M.removeSub(t, ss[0].id, now); else M.setField(t, 'progress', Math.floor(r() * 11) * 10, now); }
    }
    // Merging is the same whichever side comes first.
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) assert.equal(M.stable(M.mergeData(devs[a], devs[b])), M.stable(M.mergeData(devs[b], devs[a])), 'seed ' + seed + ': order matters');
    // Everyone keeps syncing until nothing changes any more.
    let rounds = 0, changed = true;
    while (changed) { changed = false; rounds++; assert.ok(rounds < 8, 'seed ' + seed + ': does not settle'); for (let i = 0; i < 3; i++) if (sync(i)) changed = true; }
    worstRounds = Math.max(worstRounds, rounds);
    for (let i = 0; i < 3; i++) assert.equal(M.stable(devs[i]), M.stable(remote), 'seed ' + seed + ': device ' + i + ' differs from the shared copy');
  }
  assert.ok(worstRounds <= 3, 'settles within three rounds, took ' + worstRounds);
});

// Nothing a person typed may vanish when two devices that did not delete anything meet.
test('merge fuzz: without deletes, every edit and every update survives', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const r = rng(seed * 7919);
    const base = M.emptyData(); const t0 = mk({ title: 'base' }, 1000); base.tasks[t0.id] = t0;
    const a = M.clone(base), b = M.clone(base);
    const texts = []; const steps = []; const lastField = {};
    let clock = 2000;
    for (let step = 0; step < 30; step++) {
      const d = r() < 0.5 ? a : b; const t = d.tasks[t0.id]; const now = ++clock;
      const op = Math.floor(r() * 6);
      if (op === 0) { M.addUpdate(t, { text: 'n' + step }, now); texts.push('n' + step); }
      else if (op === 4) { M.addSub(t, 's' + step, now); steps.push('s' + step); }
      else if (op === 5) { M.setField(t, 'assignee', 'A' + step, now); lastField.assignee = 'A' + step; }
      else if (op === 1) { M.setField(t, 'title', 'T' + step, now); lastField.title = 'T' + step; }
      else if (op === 2) { M.setField(t, 'notes', 'N' + step, now); lastField.notes = 'N' + step; }
      else { M.setField(t, 'waitingOn', 'W' + step, now); lastField.waitingOn = 'W' + step; }
    }
    const m = M.mergeData(a, b).tasks[t0.id];
    assert.deepEqual(M.liveUpdates(m).map((u) => u.text).sort(), texts.slice().sort(), 'seed ' + seed + ': an update was lost');
    assert.deepEqual(M.liveSubs(m).map((x) => x.text).sort(), steps.slice().sort(), 'seed ' + seed + ': a subtask was lost');
    for (const [k, v] of Object.entries(lastField)) assert.equal(m[k], v, 'seed ' + seed + ': newest ' + k + ' lost');
  }
});

test('file text: same data gives the same text, and it reads back', () => {
  const d = M.emptyData(); const t = mk({ title: 'Quote " and \\ and \n newline, عربي' }, 100); d.tasks[t.id] = t; M.addUpdate(t, { text: 'u' }, 120);
  const s1 = M.serialize(d), s2 = M.serialize(M.clone(d));
  assert.equal(s1, s2);
  eq(M.normalize(JSON.parse(s1)), d);
  assert.ok(s1.split('\n').length >= 5, 'one task per line');
});

test('normalize: junk is dropped, nothing is invented', () => {
  const n = M.normalize({ tasks: { a: null, b: { title: 5 }, c: { title: 'ok', status: 'weird' }, d: { gone: 'deleted', updatedAt: 5 } }, settings: 'x' });
  assert.deepEqual(Object.keys(n.tasks).sort(), ['c', 'd']);
  assert.equal(n.tasks.c.status, 'todo');
  assert.equal(M.normalize(null).settings.accounts.length, 1);
});

test('purge: delete markers leave after 120 days, live data never', () => {
  const d = M.emptyData(); const t = mk({ title: 'keep' }, 100); d.tasks[t.id] = t;
  const u1 = M.addUpdate(t, { text: 'x' }, 100); M.removeUpdate(t, u1, 1000);
  d.tasks.old = { id: 'old', gone: 'deleted', updatedAt: 1000 };
  const now = 1000 + M.TOMBSTONE_KEEP_MS + 1;
  d.tasks.fresh = { id: 'fresh', gone: 'deleted', updatedAt: now - 5 };
  const p = M.purge(d, now);
  assert.deepEqual(Object.keys(p.tasks).sort(), ['fresh', t.id].sort());
  assert.equal(Object.keys(p.tasks[t.id].updates).length, 0);
});

test('finishing a repeating task makes exactly one next copy', () => {
  const d = M.emptyData(); const t = mk({ title: 'Weekly report', repeat: 'weekly', due: '2026-12-17', account: 'general', priority: 1 }, 100); d.tasks[t.id] = t;
  const next = M.completeTask(d, t, new Date(2026, 11, 20, 10).getTime(), '2026-12-20');
  assert.equal(next.due, '2026-12-24'); assert.equal(next.repeat, 'weekly'); assert.equal(next.status, 'todo'); assert.equal(next.priority, 1);
  M.setStatus(t, 'todo', 999999999999); 
  assert.equal(M.completeTask(d, t, 9999999999999, '2026-12-20'), null, 'finishing it again must not make another copy');
  assert.equal(M.liveTasks(d).length, 2);
});

test('today view: overdue, due today, in progress, next 7 days, without doubles', () => {
  const t0 = '2026-12-20'; const d = M.emptyData(); const add = (p) => { const t = mk(p, 100 + Object.keys(d.tasks).length); d.tasks[t.id] = t; return t; };
  add({ title: 'late', due: '2026-12-18' }); add({ title: 'today', due: t0 }); add({ title: 'doing no date', status: 'doing' });
  add({ title: 'doing today', status: 'doing', due: t0 }); add({ title: 'soon', due: '2026-12-24' }); add({ title: 'far', due: '2027-02-01' });
  add({ title: 'done late', due: '2026-12-01', status: 'done' }); add({ title: 'waiting late', due: '2026-12-10', status: 'waiting' });
  const g = M.todayGroups(M.liveTasks(d), t0);
  assert.deepEqual(g.overdue.map((x) => x.title), ['waiting late', 'late']);
  assert.deepEqual(g.dueToday.map((x) => x.title).sort(), ['doing today', 'today']);
  assert.deepEqual(g.doing.map((x) => x.title), ['doing no date']);
  assert.deepEqual(g.upcoming.map((x) => x.title), ['soon']);
  const c = M.counts(M.liveTasks(d), t0);
  assert.deepEqual(c, { open: 7, overdue: 2, today: 2, doing: 2, waiting: 1 });
});

test('search looks in title, notes, person, account, updates and file names', () => {
  const t = mk({ title: 'Pump test', notes: 'unit 16', waitingOn: 'Sam' }, 1); M.addUpdate(t, { text: 'sent plan', files: [{ name: 'Plan_Rev2.docx' }] }, 2);
  for (const q of ['pump', 'unit 16', 'sam', 'north', 'plan sent', 'rev2.docx']) assert.ok(M.matches(t, q, 'North field'), q);
  assert.equal(M.matches(t, 'nothing', 'North field'), false);
});

test('Excel export: every field quoted, formulas made harmless, Arabic safe', () => {
  const d = M.emptyData(); const t = mk({ title: '=SUM(A1) "quoted", عربي', account: 'general' }, new Date(2026, 11, 20).getTime()); d.tasks[t.id] = t;
  const csv = M.toCSV(d);
  assert.ok(csv.startsWith('\uFEFF"Task","Account"'));
  assert.ok(csv.includes(`"'=SUM(A1) ""quoted"", عربي","General","To do"`));
  assert.ok(csv.endsWith('\r\n'));
});

test('copy as text and week summary read sensibly', () => {
  const now = new Date(2026, 11, 20, 12, 0).getTime();
  const d = M.emptyData(); d.settings.accounts = [{ id: 'nf', name: 'North field', color: '#000' }];
  const a = mk({ title: 'Finish report', account: 'nf', status: 'doing' }, now - 3 * 86400000); d.tasks[a.id] = a; M.addUpdate(a, { text: 'Draft sent for review' }, now - 86400000);
  const b = mk({ title: 'Chase PO', account: 'nf', status: 'waiting', waitingOn: 'Client' }, now - 86400000 * 2); d.tasks[b.id] = b;
  const c = mk({ title: 'Send tickets', account: 'nf' }, now - 86400000 * 4); d.tasks[c.id] = c; M.setStatus(c, 'done', now - 3600000);
  const e = mk({ title: 'Old overdue', account: '', due: '2026-12-10' }, now - 86400000 * 20); d.tasks[e.id] = e;
  const w = M.weekText(d, now);
  assert.ok(w.startsWith('Week summary, 14 Dec to 20 Dec'), w.split('\n')[0]);
  for (const s of ['North field', 'Done\n- Send tickets', 'In progress\n- Finish report: Draft sent for review', 'Waiting\n- Chase PO (waiting on Client)', 'No account', 'Overdue\n- Old overdue (due 10 Dec)']) assert.ok(w.includes(s), 'missing: ' + s + '\n' + w);
  const txt = M.taskText(d, a, new Date(now));
  assert.ok(txt.includes('Status: In progress | Account: North field'));
  assert.ok(/- Sat 19 Dec, 12:00: Draft sent for review/.test(txt), txt);
});

/* ---------- version 2: priority levels, assigned person, progress, subtasks, dashboard ---------- */

test('priority: High, Medium, Low; data from the first version still reads right', () => {
  const t = (p) => { const x = M.newTask({ title: 'p' + p }, 1000); x.priority = p; return x; };
  assert.equal(M.PRIORITY_LABEL[M.prioOf(t(1))], 'High');      // the old "high priority" flag
  assert.equal(M.PRIORITY_LABEL[M.prioOf(t(0))], 'Medium');    // the old default
  assert.equal(M.PRIORITY_LABEL[M.prioOf(t(-1))], 'Low');
  assert.equal(M.prioOf({}), 0);
  assert.equal(M.prioOf({ priority: true }), 1);
  assert.equal(M.prioOf({ priority: 'junk' }), 0);
  const order = [t(-1), t(1), t(0)].sort(M.cmpOpen).map((x) => M.prioOf(x));
  assert.deepEqual(order, [1, 0, -1]);
});

test('subtasks: add, tick, rename, remove; they drive the progress', () => {
  const t = M.newTask({ title: 'Monthly report' }, 1000);
  assert.equal(M.progressOf(t), 0);
  assert.equal(t.subs, undefined, 'a task without subtasks carries no empty list');
  const a = M.addSub(t, 'Collect the numbers', 1001);
  const b = M.addSub(t, 'Write the summary', 1002);
  const c = M.addSub(t, 'Send it', 1003);
  assert.deepEqual(M.liveSubs(t).map((x) => x.text), ['Collect the numbers', 'Write the summary', 'Send it']);
  assert.deepEqual(M.subCount(t), { total: 3, done: 0 });
  M.setSub(t, a, { done: 1 }, 1010);
  assert.equal(M.progressOf(t), 33);
  M.setSub(t, b, { text: 'Write the one-page summary' }, 1011);
  assert.equal(M.liveSubs(t)[1].text, 'Write the one-page summary');
  M.removeSub(t, c, 1012);
  assert.deepEqual(M.subCount(t), { total: 2, done: 1 });
  assert.equal(M.progressOf(t), 50);
  assert.equal(M.activity(t), 1012, 'a subtask change counts as activity on the task');
  M.setStatus(t, 'done', 1020);
  assert.equal(M.progressOf(t), 100, 'a finished task is at 100%');
});

test('progress without subtasks is the number you set, kept between 0 and 100', () => {
  const t = M.newTask({ title: 'x' }, 1000);
  M.setField(t, 'progress', 40, 1001); assert.equal(M.progressOf(t), 40);
  M.setField(t, 'progress', 250, 1002); assert.equal(M.progressOf(t), 100);
  M.setField(t, 'progress', -5, 1003); assert.equal(M.progressOf(t), 0);
  M.setField(t, 'progress', 'junk', 1004); assert.equal(M.progressOf(t), 0);
  M.setField(t, 'progress', 70, 1005);
  M.addSub(t, 'one step', 1006);
  assert.equal(M.progressOf(t), 0, 'once there are subtasks, they decide');
});

test('merge: subtasks from both devices are kept; the newest change to one subtask wins', () => {
  const base = M.emptyData(); const t = M.newTask({ title: 'shared' }, 1000); base.tasks[t.id] = t;
  const first = M.addSub(t, 'first', 1001);
  const lap = M.clone(base), ph = M.clone(base);
  M.addSub(lap.tasks[t.id], 'from laptop', 2000);
  M.addSub(ph.tasks[t.id], 'from phone', 2001);
  M.setSub(lap.tasks[t.id], first, { text: 'first, renamed' }, 2002);
  M.setSub(ph.tasks[t.id], first, { done: 1 }, 2003);
  const m1 = M.mergeData(lap, ph), m2 = M.mergeData(ph, lap);
  eq(m1, m2, 'same result whichever side merges first');
  const subs = M.liveSubs(m1.tasks[t.id]);
  assert.deepEqual(subs.map((x) => x.text).sort(), ['first', 'from laptop', 'from phone']);
  assert.equal(subs.find((x) => x.id === first).done, 1, 'the later tick is kept');
  // A removed subtask stays removed.
  M.removeSub(lap.tasks[t.id], first, 3000);
  assert.equal(M.liveSubs(M.mergeData(lap, ph).tasks[t.id]).some((x) => x.id === first), false);
  // A task deleted on one device comes back if a subtask was ticked on another device after that.
  const del = M.clone(base); del.tasks[t.id] = M.tombstone(del.tasks[t.id], 'deleted', 5000);
  const late = M.clone(base); M.setSub(late.tasks[t.id], first, { done: 1 }, 6000);
  assert.ok(!M.mergeData(del, late).tasks[t.id].gone, 'touched after the delete: kept');
  const early = M.clone(base); M.setSub(early.tasks[t.id], first, { done: 1 }, 4000);
  assert.equal(M.mergeData(del, early).tasks[t.id].gone, 'deleted', 'touched before the delete: stays deleted');
});

test('merge: assigned person and progress are fields like the others', () => {
  const base = M.emptyData(); const t = M.newTask({ title: 'f' }, 1000); base.tasks[t.id] = t;
  const a = M.clone(base), b = M.clone(base);
  M.setField(a.tasks[t.id], 'assignee', 'Ali', 2000);
  M.setField(b.tasks[t.id], 'progress', 60, 2001);
  M.setField(b.tasks[t.id], 'assignee', 'Sara', 2002);
  const m = M.mergeData(a, b).tasks[t.id];
  assert.equal(m.assignee, 'Sara'); assert.equal(m.progress, 60);
  // A copy written by the first version of the app has neither field: nothing is lost on merge.
  const old = M.clone(base); delete old.tasks[t.id].assignee; delete old.tasks[t.id].progress; delete old.tasks[t.id].m.assignee; delete old.tasks[t.id].m.progress;
  const m2 = M.mergeData(old, M.mergeData(a, b)).tasks[t.id];
  assert.equal(m2.assignee, 'Sara'); assert.equal(m2.progress, 60);
});

test('repeat: the next copy keeps the person and the checklist, unticked and in order', () => {
  const data = M.emptyData();
  const t = M.newTask({ title: 'Weekly report', repeat: 'weekly', due: '2026-12-20', assignee: 'Ali', priority: 1 }, 1000);
  data.tasks[t.id] = t;
  M.addSub(t, 'Pull the stock numbers', 1001); const b = M.addSub(t, 'Update the status sheet', 1002); M.addSub(t, 'Send to the client', 1003);
  M.setSub(t, b, { done: 1 }, 1004);
  const next = M.completeTask(data, t, 5000, '2026-12-20');
  assert.equal(next.due, '2026-12-27'); assert.equal(next.assignee, 'Ali'); assert.equal(M.prioOf(next), 1);
  assert.deepEqual(M.liveSubs(next).map((x) => [x.text, x.done]), [['Pull the stock numbers', 0], ['Update the status sheet', 0], ['Send to the client', 0]]);
  assert.equal(M.progressOf(next), 0);
  assert.equal(M.subCount(t).done, 1, 'the finished copy keeps its own ticks');
  assert.equal(new Set([...Object.keys(t.subs), ...Object.keys(next.subs)]).size, 6, 'the new subtasks have their own ids');
});

test('dashboard numbers: status, late, next 7 days, finished per week', () => {
  const T = '2026-12-20';                                   // a Sunday
  const at = (d, h = 12) => new Date(d + 'T' + String(h).padStart(2, '0') + ':00:00').getTime();
  const mkT = (props, doneAt) => { const x = M.newTask({ title: 't', ...props }, at('2026-12-01')); if (doneAt) { x.status = 'done'; x.doneAt = doneAt; } return x; };
  const tasks = [
    mkT({ due: '2026-12-18' }), mkT({ due: '2026-12-10', status: 'doing' }),           // 2 late, oldest 10 Dec
    mkT({ due: T }), mkT({ due: T, status: 'waiting', statusAt: at('2026-12-14') }),    // 2 due today
    mkT({ due: '2026-12-22' }), mkT({ due: '2026-12-26' }), mkT({ due: '2026-12-27' }), // 22nd, 26th (Saturday), 27th is outside the 7 days
    mkT({}),                                                                            // no date
    mkT({ due: '2026-12-19' }, at(T, 9)), mkT({}, at('2026-12-21')),                    // finished this week
    mkT({}, at('2026-12-19')), mkT({}, at('2026-12-13')), mkT({}, at('2026-11-15')),    // last week (2) and five weeks back
  ];
  const o = M.overview(tasks, T);
  assert.equal(o.open, 8); assert.equal(o.overdue, 2); assert.equal(o.oldestDue, '2026-12-10'); assert.equal(o.today, 2);
  assert.equal(o.todo, 6); assert.equal(o.doing, 1); assert.equal(o.waiting, 1); assert.equal(o.waitingSince, at('2026-12-14'));
  assert.equal(o.doneWeek, 2);
  assert.deepEqual(o.days.map((d) => d.count), [2, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual(o.days.map((d) => d.weekend), [false, false, false, false, false, true, true]);
  assert.deepEqual(o.weeks.map((w) => w.from), ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06', '2026-12-13', '2026-12-20']);
  assert.deepEqual(o.weeks.map((w) => w.count), [1, 0, 0, 0, 2, 2]);
  const empty = M.overview([], T);
  assert.equal(empty.open, 0); assert.equal(empty.oldestDue, ''); assert.equal(empty.waitingSince, 0);
});

test('counting open tasks by account or person, with the late ones', () => {
  const T = '2026-12-20';
  const mkT = (props) => M.newTask({ title: 't', ...props }, 1000);
  const tasks = [mkT({ assignee: 'Ali', due: '2026-12-01' }), mkT({ assignee: 'Ali' }), mkT({ assignee: '' , due: T }), mkT({ assignee: 'Sara', status: 'done' })];
  const rows = M.tally(tasks, (x) => x.assignee || '', T);
  assert.deepEqual(rows.find((r) => r.key === 'Ali'), { key: 'Ali', open: 2, late: 1 });
  assert.deepEqual(rows.find((r) => r.key === ''), { key: '', open: 1, late: 0 });
  assert.equal(rows.some((r) => r.key === 'Sara'), false, 'finished tasks are not counted');
});

test('month calendar: whole weeks, Sunday first', () => {
  const dec = M.monthGrid('2026-12-20');
  assert.equal(dec.first, '2026-12-01'); assert.equal(dec.last, '2026-12-31');
  assert.equal(dec.days[0], '2026-11-29'); assert.equal(dec.days[dec.days.length - 1], '2027-01-02');
  assert.equal(dec.days.length, 35);
  const feb = M.monthGrid('2026-02-10');                    // starts on a Sunday, 28 days: exactly four weeks
  assert.equal(feb.days[0], '2026-02-01'); assert.equal(feb.days.length, 28);
  const may = M.monthGrid('2026-05-31');                    // needs six weeks
  assert.equal(may.days[0], '2026-04-26'); assert.equal(may.days.length, 42);
  for (const g of [dec, feb, may]) for (let i = 0; i < g.days.length; i += 7) assert.equal(M.weekday(g.days[i]), 0);
  assert.equal(M.startOfWeek('2026-12-26'), '2026-12-20'); assert.equal(M.startOfWeek('2026-12-20'), '2026-12-20');
});

test('export and copy as text carry the new details', () => {
  const data = M.emptyData(); data.settings.accounts = [{ id: 'a1', name: 'North field', color: '#000' }];
  const t = M.newTask({ title: 'Stock report', account: 'a1', priority: -1, assignee: 'Ali', due: '2026-12-22' }, new Date('2026-12-19T12:00:00').getTime());
  data.tasks[t.id] = t;
  const s1 = M.addSub(t, 'Count the drums', 2000); M.addSub(t, '=HYPERLINK("x")', 2001);
  M.setSub(t, s1, { done: 1 }, 2002);
  const lines = M.toCSV(data).replace(/^\uFEFF/, '').split('\r\n');
  const head = lines[0].split(',').map((c) => c.replace(/"/g, ''));
  const row = lines[1].split('","').map((c) => c.replace(/"/g, ''));
  const col = (name) => row[head.indexOf(name)];
  assert.equal(col('Priority'), 'Low'); assert.equal(col('Assigned to'), 'Ali'); assert.equal(col('Progress %'), '50'); assert.equal(col('Subtasks'), '1/2');
  const txt = M.taskText(data, t, new Date('2026-12-20T12:00:00'));
  assert.ok(txt.includes('Assigned to: Ali') && txt.includes('Low priority') && txt.includes('Progress: 50%'), txt);
  assert.ok(txt.includes('Subtasks\n[x] Count the drums\n[ ] =HYPERLINK("x")'), txt);
  assert.ok(M.matches(t, 'ali drums', 'North field'), 'search finds the person and a subtask');
});


/* ---------- version 4: account cards, workload, activity, created vs finished ---------- */

test('breakdown: open tasks by status, late ones and finished ones, per key', () => {
  const T2 = '2026-12-21';
  const mk = (id, props) => ({ id, title: id, status: 'todo', due: '', createdAt: 1, ...props });
  const tasks = [mk('a', { account: 'x', status: 'doing', due: '2026-12-01' }), mk('b', { account: 'x', status: 'waiting' }), mk('c', { account: 'x', status: 'done' }), mk('d', { account: 'y', due: '2026-12-20' }), mk('e', { account: 'y', due: T2 }), mk('f', { account: 'x' })];
  const rows = Object.fromEntries(M.breakdown(tasks, (t) => t.account, T2).map((r) => [r.key, r]));
  assert.deepEqual(rows.x, { key: 'x', open: 3, late: 1, todo: 1, doing: 1, waiting: 1, done: 1 });
  assert.deepEqual(rows.y, { key: 'y', open: 2, late: 1, todo: 2, doing: 0, waiting: 0, done: 0 });
});

test('health: on track with nothing late; behind with three late or a third of the open ones', () => {
  assert.equal(M.healthOf(5, 0), 'ok');
  assert.equal(M.healthOf(13, 2), 'warn');
  assert.equal(M.healthOf(20, 3), 'bad');
  assert.equal(M.healthOf(2, 1), 'bad');
  assert.equal(M.healthOf(0, 0), 'ok');
  assert.equal(M.HEALTH_LABEL.warn, 'Needs attention');
});

test('recent activity: notes, files and status changes from every task, newest first, deleted ones left out', () => {
  const a = { id: 'a', title: 'A', updates: { u1: { id: 'u1', at: 100, kind: 'note', text: 'first' }, u2: { id: 'u2', at: 300, kind: 'status', text: 'doing' }, u3: { id: 'u3', at: 500, gone: true } } };
  const b = { id: 'b', title: 'B', updates: { v1: { id: 'v1', at: 200, kind: 'note', text: '', files: [{ name: 'x.pdf' }] } } };
  const list = M.recentActivity([a, b], 2);
  assert.deepEqual(list.map((x) => [x.task.id, x.u.id]), [['a', 'u2'], ['b', 'v1']]);
  assert.equal(M.recentActivity([a, b]).length, 3);
  assert.deepEqual(M.recentActivity([{ id: 'c', updates: {} }]), []);
});

test('overview weeks count the tasks created as well as the ones finished', () => {
  const T2 = '2026-12-21';
  const at = (d, h = 10) => M.parseYmd(d).getTime() + h * 3600000;
  const tasks = [
    { id: '1', status: 'done', createdAt: at('2026-12-14'), doneAt: at('2026-12-21') },
    { id: '2', status: 'todo', createdAt: at('2026-12-20') },
    { id: '3', status: 'todo', createdAt: at('2026-12-01') },
  ];
  const w = M.overview(tasks, T2).weeks;
  assert.equal(w.length, 6);
  assert.deepEqual(w.map((x) => [x.from, x.created, x.count]), [['2026-11-15', 0, 0], ['2026-11-22', 0, 0], ['2026-11-29', 1, 0], ['2026-12-06', 0, 0], ['2026-12-13', 1, 0], ['2026-12-20', 1, 1]]);
});

test('start dates: kept when two devices merge, in the export, and on the next copy of a repeating task', () => {
  const base = M.newTask({ title: 'Coupon pull', start: '2026-12-21', due: '2026-12-24', repeat: 'weekly' }, 1000);
  assert.equal(M.VERSION, 2, 'data version raised so older apps stop saving');
  const a = M.normalize(JSON.parse(M.serialize({ ...M.emptyData(), tasks: { [base.id]: base } }))).tasks[base.id];
  const b = JSON.parse(JSON.stringify(a));
  M.setField(b, 'start', '2026-12-22', 3000);
  M.setField(a, 'title', 'Coupon pull, north side', 2000);
  const m = M.mergeTask(a, b);
  assert.equal(m.start, '2026-12-22', 'the newer start wins');
  assert.equal(m.title, 'Coupon pull, north side', 'and the other edit stays');
  const data = M.emptyData(); data.tasks[m.id] = m;
  const lines = M.toCSV(data).replace(/^\uFEFF/, '').split('\r\n');
  const head = lines[0].split(',').map((c) => c.replace(/"/g, ''));
  assert.equal(lines[1].split('","')[head.indexOf('Start')], '2026-12-22');
  assert.ok(M.taskText(data, m, new Date('2026-12-20T12:00:00')).includes('Start: Tue 22 Dec'));
  const next = M.completeTask(data, m, 5000, '2026-12-23');
  assert.equal(next.due, '2026-12-31');
  assert.equal(next.start, '2026-12-29', 'the copy keeps two days between start and due');
  const odd = M.newTask({ title: 'x', start: '2026-12-30', due: '2026-12-24', repeat: 'weekly' }, 1000);
  assert.equal(M.completeTask(M.emptyData(), odd, 5000, '2026-12-23').start, '', 'a start after the due date is not carried over');
});

test('timeline: where a task sits, and which days are shown', () => {
  assert.deepEqual(M.spanOf({ start: '2026-12-21', due: '2026-12-24' }), { from: '2026-12-21', to: '2026-12-24', kind: 'bar' });
  assert.deepEqual(M.spanOf({ start: '2026-12-28', due: '2026-12-24' }), { from: '2026-12-24', to: '2026-12-28', kind: 'bar', odd: true });
  assert.deepEqual(M.spanOf({ due: '2026-12-24' }), { from: '2026-12-24', to: '2026-12-24', kind: 'due' });
  assert.deepEqual(M.spanOf({ start: '2026-12-24', due: '' }), { from: '2026-12-24', to: '2026-12-24', kind: 'start' });
  assert.equal(M.spanOf({ title: 'no dates' }), null);
  const T = '2026-12-20';   // a Sunday
  let r = M.timelineRange([], T);
  assert.deepEqual([r.from, r.to, r.days], ['2026-12-13', '2027-02-06', 56], 'a week back to six weeks ahead, whole weeks');
  assert.equal(M.weekday(r.from), 0); assert.equal(M.weekday(r.to), 6);
  r = M.timelineRange([{ start: '2026-11-30', due: '2027-03-10' }], T);
  assert.deepEqual([r.from, r.to], ['2026-11-29', '2027-03-13'], 'stretched to the dates, still whole weeks');
  r = M.timelineRange([{ start: '2025-01-01', due: '2030-01-01' }], T);
  assert.ok(r.from >= '2026-10-18' && r.to <= '2027-06-26' && M.weekday(r.from) === 0, 'kept within two months back and six ahead: ' + r.from + ' ' + r.to);
});

test('timeline zoom: weeks and months reach further, months run whole months, fit holds just the tasks', () => {
  const T = '2026-12-20';
  const tasks = [{ start: '2026-12-22', due: '2027-01-05' }, { due: '2027-02-10' }];
  let r = M.timelineRange([], T, 'week');
  assert.ok(r.from <= '2026-11-29' && r.to >= '2027-04-10' && M.weekday(r.from) === 0 && M.weekday(r.to) === 6, 'weeks: ' + r.from + ' ' + r.to);
  r = M.timelineRange([], T, 'month');
  assert.equal(r.from.slice(8), '01', 'months start on the 1st');
  assert.equal(M.addDays(r.to, 1).slice(8), '01', 'and end on the last day of a month');
  assert.ok(r.from <= '2026-11-01' && r.to >= '2027-10-01', 'months: ' + r.from + ' ' + r.to);
  r = M.timelineRange(tasks, T, 'fit');
  assert.ok(r.from <= '2026-12-17' && r.from >= '2026-12-06' && r.to >= '2027-02-13' && r.to <= '2027-02-20', 'fit: ' + r.from + ' ' + r.to);
  assert.equal(M.weekday(r.from), 0); assert.equal(M.weekday(r.to), 6);
  r = M.timelineRange([], T, 'fit');
  assert.ok(r.days >= 28 && r.days <= 42, 'fit with nothing dated still shows about four weeks: ' + r.days);
  r = M.timelineRange([{ due: '2031-01-01' }], T, 'month');
  assert.ok(r.to <= '2028-12-31', 'kept within two years ahead: ' + r.to);
});

console.log(`\n${passed} checks passed${process.exitCode ? ', SOME FAILED' : ''}`);
