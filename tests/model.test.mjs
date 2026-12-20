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
      const op = Math.floor(r() * 10);
      if (op >= 8) { sync(i); continue; }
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
    const texts = []; const lastField = {};
    let clock = 2000;
    for (let step = 0; step < 30; step++) {
      const d = r() < 0.5 ? a : b; const t = d.tasks[t0.id]; const now = ++clock;
      const op = Math.floor(r() * 4);
      if (op === 0) { M.addUpdate(t, { text: 'n' + step }, now); texts.push('n' + step); }
      else if (op === 1) { M.setField(t, 'title', 'T' + step, now); lastField.title = 'T' + step; }
      else if (op === 2) { M.setField(t, 'notes', 'N' + step, now); lastField.notes = 'N' + step; }
      else { M.setField(t, 'waitingOn', 'W' + step, now); lastField.waitingOn = 'W' + step; }
    }
    const m = M.mergeData(a, b).tasks[t0.id];
    assert.deepEqual(M.liveUpdates(m).map((u) => u.text).sort(), texts.slice().sort(), 'seed ' + seed + ': an update was lost');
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

console.log(`\n${passed} checks passed${process.exitCode ? ', SOME FAILED' : ''}`);
