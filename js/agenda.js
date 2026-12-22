// agenda.js: what the Today screen shows, worked out from the tasks: the open tasks in groups
// by day, how many are due on each day, and the line that says where things stand.
// Nothing is drawn here, so it can be tested on its own (tests/agenda.test.mjs).

import * as M from './model.js';

export const DAYS_AHEAD = 14;

// Late tasks first (the oldest on top), then a group for each of the next 14 days that has
// tasks (today always shows), then Later and No date. Inside a day, High comes first.
export function groupsOf(tasks, t0 = M.today(), ahead = DAYS_AHEAD) {
  const end = M.addDays(t0, ahead);
  const late = [], later = [], none = [];
  const days = new Map([[t0, []]]);
  for (const t of tasks.filter((x) => x.status !== 'done').sort(M.cmpOpen)) {
    if (!t.due) none.push(t);
    else if (t.due < t0) late.push(t);
    else if (t.due >= end) later.push(t);
    else { if (!days.has(t.due)) days.set(t.due, []); days.get(t.due).push(t); }
  }
  const byDue = (a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : M.cmpOpen(a, b));
  const groups = [];
  if (late.length) groups.push({ kind: 'late', key: 'late', date: '', items: late.sort(byDue) });
  for (const date of [...days.keys()].sort()) groups.push({ kind: 'day', key: date, date, items: days.get(date) });
  if (later.length) groups.push({ kind: 'later', key: 'later', date: '', items: later.sort(byDue) });
  if (none.length) groups.push({ kind: 'none', key: 'none', date: '', items: none });
  return groups;
}

// How many open tasks are due on each of the next n days, and how many are late.
export function loadOf(tasks, t0 = M.today(), n = 7) {
  const open = tasks.filter((x) => x.status !== 'done' && x.due);
  const days = Array.from({ length: n }, (_, i) => {
    const date = M.addDays(t0, i);
    return { date, count: open.filter((x) => x.due === date).length, off: !M.isWorkday(date) };
  });
  return { days, late: open.filter((x) => x.due < t0).length };
}

// What was finished today, the latest first.
export const doneToday = (tasks, t0 = M.today()) => tasks
  .filter((x) => x.status === 'done' && x.doneAt && M.ymd(new Date(x.doneAt)) === t0)
  .sort((a, b) => b.doneAt - a.doneAt);

// "1 task due today, 6 tomorrow." with what is late and what was finished kept apart, so the
// screen can mark the late part.
export function lineOf(tasks, t0 = M.today()) {
  const open = tasks.filter((x) => x.status !== 'done');
  const n = (d) => open.filter((x) => x.due === d).length;
  const today = n(t0), tomorrow = n(M.addDays(t0, 1)), late = open.filter((x) => x.due && x.due < t0).length;
  const word = (k) => `${k} ${k === 1 ? 'task' : 'tasks'}`;
  const due = today && tomorrow ? `${word(today)} due today, ${tomorrow} tomorrow.`
    : today ? `${word(today)} due today, none tomorrow.`
      : tomorrow ? `Nothing due today, ${word(tomorrow)} tomorrow.`
        : 'Nothing due today or tomorrow.';
  const done = doneToday(tasks, t0).length;
  return { due, late: late ? `${late} late` : '', calm: late ? '' : 'Nothing is late.', done: done ? `${done} done today.` : '' };
}
