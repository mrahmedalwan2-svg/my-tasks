// parts.js: small pieces that every screen shows on a task: the status, the due
// label, the priority, the person it is assigned to, and how far it is.

import * as M from './model.js';
import { h, icon } from './dom.js';

export function initials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  const first = [...words[0]][0] || '';
  const second = words.length > 1 ? [...words[words.length - 1]][0] : ([...words[0]][1] || '');
  return (first + second).toUpperCase();
}

// Each person keeps one colour, picked from their name, so faces are easy to tell apart.
const FACES = ['#335A89', '#117072', '#557A2D', '#CA5728', '#43494E', '#243B5E', '#0F545A', '#720F1A'];
export function faceColor(name) {
  let n = 0;
  for (const ch of String(name || '').trim().toLowerCase()) n = (n * 31 + ch.codePointAt(0)) >>> 0;
  return FACES[n % FACES.length];
}
// The owner of the app. "Me" on a task means him, and his face is the red one.
export const OWNER = 'Ahmed Alwan';
export const avatar = (name) => (name === 'Me'
  ? h('span', { class: 'av me-av is-me', title: `Me, ${OWNER}` }, initials(OWNER))
  : h('span', { class: 'av', title: `Assigned to ${name}`, style: { background: faceColor(name) } }, initials(name)));

export const statusPill = (t) => h('span', { class: `st st-${t.status}` }, h('i', { class: 'st-dot' }), M.STATUS_LABEL[t.status] || 'To do');

// Medium is the normal case. Lists show only High and Low; the table shows all three.
export function prioChip(t, { all = false } = {}) {
  const p = M.prioOf(t);
  if (p > 0) return h('span', { class: 'pr is-high' }, icon('flag', 13), 'High');
  if (p < 0) return h('span', { class: 'pr is-low' }, icon('flag', 13), 'Low');
  return all ? h('span', { class: 'pr is-med' }, icon('flag', 13), 'Medium') : null;
}

export function dueBadge(t) {
  if (t.status === 'done') return null;
  const d = M.dueInfo(t.due);
  return d ? h('span', { class: `due is-${d.tone}` }, icon(d.tone === 'late' ? 'alert' : 'calendar', 13), d.text) : null;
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
