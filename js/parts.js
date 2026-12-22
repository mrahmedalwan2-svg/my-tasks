// parts.js: small pieces that every screen shows on a task: the due date, the priority,
// how far it is, and the colour of its account or status.

import * as M from './model.js';
import { h } from './dom.js';

// The owner of the app. A task assigned to nobody else is his.
export const OWNER = 'Ahmed Alwan';

// One colour for each status, the same on every screen. The values are in css/app.css, one
// set for the light look and one for the dark.
export const STATUS_COLOR = { todo: 'var(--s-todo)', doing: 'var(--s-doing)', waiting: 'var(--s-waiting)', done: 'var(--s-done)' };
export const NO_ACCOUNT = '#BEC4C9';
export const swatch = (color) => h('i', { class: 'sw', style: { background: color || NO_ACCOUNT } });

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// High stands out and Low steps back. Medium is the normal case, so it is only named where
// a column asks for it (all).
export function prioMark(t, { all = false } = {}) {
  const p = M.prioOf(t);
  if (p > 0) return h('span', { class: 'pr is-high' }, 'High');
  if (p < 0) return h('span', { class: 'pr is-low' }, 'Low');
  return all ? h('span', { class: 'pr is-med' }, 'Medium') : null;
}

// How late a due date is, in words: "1 day late". Empty when it is not late.
export function lateText(due, t0 = M.today()) {
  const n = due ? M.dayDiff(t0, due) : 0;
  return n > 0 ? `${plural(n, 'day')} late` : '';
}

// The due date of an open task: a red label when it is late, else plain words.
export function dueMark(t) {
  if (t.status === 'done' || !t.due) return null;
  const late = lateText(t.due);
  if (late) return h('span', { class: 'due is-late' }, late);
  const d = M.dueInfo(t.due);
  return h('span', { class: `due is-${d.tone}` }, d.text);
}

// "2 of 3" for a task with subtasks, "60%" for one set by hand, with a thin bar.
export function progressText(t) {
  if (t.status === 'done') return '';
  const sc = M.subCount(t);
  if (sc.total) return `${sc.done} of ${sc.total}`;
  const pct = M.progressOf(t);
  return pct ? `${pct}%` : '';
}
export function progressMark(t) {
  const text = progressText(t);
  return text ? h('span', { class: 'pg' }, h('u', {}, h('s', { style: { width: `${M.progressOf(t)}%` } })), h('span', { class: 'pg-t' }, text)) : null;
}
