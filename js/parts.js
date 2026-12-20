// parts.js: small pieces that every screen shows on a task: the due label,
// the priority, the person it is assigned to, and how far it is.

import * as M from './model.js';
import { h, icon } from './dom.js';

export function initials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const first = [...words[0]][0] || '';
  const second = words.length > 1 ? [...words[words.length - 1]][0] : ([...words[0]][1] || '');
  return (first + second).toUpperCase();
}

export const avatar = (name) => h('span', { class: 'av', title: `Assigned to ${name}` }, initials(name));

// Medium is the normal case and shows nothing, so High stands out.
export function prioChip(t) {
  const p = M.prioOf(t);
  if (p > 0) return h('span', { class: 'pr is-high' }, icon('flag', 13), 'High');
  if (p < 0) return h('span', { class: 'pr is-low' }, 'Low');
  return null;
}

export function dueBadge(t) {
  if (t.status === 'done') return null;
  const d = M.dueInfo(t.due);
  return d ? h('span', { class: `due is-${d.tone}` }, d.text) : null;
}

export function progressBit(t) {
  if (t.status === 'done') return null;
  const sc = M.subCount(t);
  const pct = M.progressOf(t);
  if (!sc.total && !pct) return null;
  return h('span', { class: 'pg', title: `${pct}% done` },
    h('span', { class: 'pg-bar' }, h('i', { style: { width: `${pct}%` } })),
    h('span', { class: 'pg-t' }, sc.total ? `${sc.done}/${sc.total}` : `${pct}%`));
}
