// Checks for the Today screen's reading of the tasks (js/agenda.js).
// Run: node tests/agenda.test.mjs
import * as M from '../js/model.js';
import { groupsOf, loadOf, lineOf, doneToday, DAYS_AHEAD } from '../js/agenda.js';

let passed = 0, failed = 0;
const eq = (a, b, name) => { if (JSON.stringify(a) === JSON.stringify(b)) passed++; else { failed++; console.log(`FAIL  ${name}\n      got      ${JSON.stringify(a)}\n      expected ${JSON.stringify(b)}`); } };
const T0 = '2026-12-22';   // a Tuesday
const at = (day, h = 10) => { const d = M.parseYmd(day); d.setHours(h); return d.getTime(); };
let n = 0;
const task = (title, props = {}) => ({ ...M.newTask({ title, ...props }, 1000 + n++), ...(props.doneAt ? { doneAt: props.doneAt } : {}), ...(props.status ? { status: props.status } : {}) });
const shape = (groups) => groups.map((g) => [g.kind, g.date, g.items.map((t) => t.title).join()]);

eq(shape(groupsOf([], T0)), [['day', T0, '']], 'no tasks: today still shows, empty');
const list = [
  task('low today', { due: T0, priority: -1 }), task('high today', { due: T0, priority: 1 }), task('plain today', { due: T0 }),
  task('late new', { due: '2026-12-21', priority: 1 }), task('late old', { due: '2026-12-10' }),
  task('tomorrow', { due: '2026-12-23' }), task('last day in view', { due: M.addDays(T0, DAYS_AHEAD - 1) }),
  task('just outside', { due: M.addDays(T0, DAYS_AHEAD) }), task('far', { due: '2027-03-01', priority: 1 }),
  task('no date', {}), task('no date high', { priority: 1 }),
  task('finished', { due: T0, status: 'done', doneAt: at(T0) }),
];
eq(shape(groupsOf(list, T0)), [
  ['late', '', 'late old,late new'],
  ['day', T0, 'high today,plain today,low today'],
  ['day', '2026-12-23', 'tomorrow'],
  ['day', '2027-01-04', 'last day in view'],
  ['later', '', 'just outside,far'],
  ['none', '', 'no date high,no date'],
], 'late (oldest first), each day (High first), later (soonest first), no date; finished tasks stay out');
eq(groupsOf(list, T0).reduce((k, g) => k + g.items.length, 0), list.filter((t) => t.status !== 'done').length, 'every open task shows exactly once');

const load = loadOf(list, T0, 7);
eq(load.days.map((d) => d.count), [3, 1, 0, 0, 0, 0, 0], 'open tasks per day, finished ones not counted');
eq(load.days.map((d) => d.off), [false, false, false, true, true, false, false], 'Friday and Saturday are the weekend');
eq([load.late, load.days.length, loadOf(list, T0, 14).days.length], [2, 7, 14], 'late ones are counted apart');

const line = (tasks) => { const l = lineOf(tasks, T0); return [l.due, l.late, l.calm, l.done].filter(Boolean).join(' '); };
eq(line([]), 'Nothing due today or tomorrow. Nothing is late.', 'nothing at all');
eq(line([task('a', { due: T0 })]), '1 task due today, none tomorrow. Nothing is late.', 'one today');
eq(line([task('a', { due: '2026-12-23' }), task('b', { due: '2026-12-23' })]), 'Nothing due today, 2 tasks tomorrow. Nothing is late.', 'tomorrow only');
eq(line(list), '3 tasks due today, 1 tomorrow. 2 late 1 done today.', 'today, tomorrow, late and done');

const done = [task('early', { status: 'done', doneAt: at(T0, 8) }), task('late in the day', { status: 'done', doneAt: at(T0, 17) }), task('yesterday', { status: 'done', doneAt: at('2026-12-21', 23) }), task('open', {})];
eq(doneToday(done, T0).map((t) => t.title), ['late in the day', 'early'], 'finished today only, the latest first');

console.log(`agenda: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
