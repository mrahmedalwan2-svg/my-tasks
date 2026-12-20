// fields.js: the boxes on the task page and in the New task sheet, made to read like the
// rest of the app. A date shows as "Fri 18 Dec" with how far off it is ("2 days late"),
// never as 12/18/2026; a person shows with their face; an account with its colour.
// The real input stays in place underneath the words, so the device's own date picker,
// the keyboard and the people list all work as before, and the date picker opens
// wherever the box is pressed.

import { h, icon } from './dom.js';
import { avatar } from './parts.js';
import * as M from './model.js';

// Runs show() when the code sets the box's value, as well as when you change it.
function watch(el, show) {
  const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value');
  if (desc && desc.get && desc.set) {
    Object.defineProperty(el, 'value', { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); show(); } });
  }
  el.addEventListener('input', show);
  el.addEventListener('change', show);
}

// How far a due date is from today, in words: { text, tone }, or null when it is weeks away.
export function dueTag(due, t = M.today()) {
  if (!due) return null;
  const n = M.dayDiff(due, t);
  if (n < 0) return { text: `${-n} ${n === -1 ? 'day' : 'days'} late`, tone: 'late' };
  if (n === 0) return { text: 'Today', tone: 'today' };
  if (n === 1) return { text: 'Tomorrow', tone: 'soon' };
  if (n < 14) return { text: `In ${n} days`, tone: 'later' };
  return null;
}

// A date box. empty: the words when there is no date. tagOf(value): the small label after
// the date, or null for none.
export function dateBox(input, { empty = 'No date', tagOf = () => null } = {}) {
  const text = h('span', { class: 'xf-text' });
  const tag = h('span', { class: 'due' });
  const face = h('span', { class: 'xf-face', 'aria-hidden': 'true' }, text, tag, icon('calendar', 17));
  const box = h('div', { class: 'xf xf-date' }, input, face);
  const show = () => {
    const v = input.value;
    box.classList.toggle('is-empty', !v);
    // The weekday is its own part, so a narrow phone can drop it ("18 Dec").
    if (v) { const s = M.fmtDate(v); const sp = s.indexOf(' '); text.replaceChildren(h('span', { class: 'xf-wd' }, s.slice(0, sp + 1)), s.slice(sp + 1)); }
    else text.textContent = empty;
    const t = v ? tagOf(v) : null;
    tag.hidden = !t;
    if (t) { tag.className = `due is-${t.tone}`; tag.textContent = t.text; }
  };
  watch(input, show);
  // Chrome and Edge open their calendar only from its small icon; this opens it from anywhere.
  input.addEventListener('click', () => { try { if (input.showPicker) input.showPicker(); } catch (e) { /* already open, or not allowed here */ } });
  box.refresh = show;
  show();
  return box;
}

// A person box: their face before the name. meWhenEmpty: an empty box means you (Assigned to).
export function personBox(input, { meWhenEmpty = false } = {}) {
  const spot = h('span', { class: 'xf-av', 'aria-hidden': 'true' });
  const box = h('div', { class: 'xf xf-person' }, spot, input);
  const show = () => {
    const name = input.value.trim();
    spot.replaceChildren(name ? avatar(name) : meWhenEmpty ? avatar('Me') : icon('user', 16));
    box.classList.toggle('is-empty', !name && !meWhenEmpty);
  };
  watch(input, show);
  box.refresh = show;
  show();
  return box;
}

// An account box: the account's colour before its name. colorOf(id) gives the colour.
export function accountBox(select, colorOf) {
  const sw = h('i', { class: 'xf-sw', 'aria-hidden': 'true' });
  const box = h('div', { class: 'xf xf-account' }, sw, select);
  const show = () => { sw.style.background = colorOf(select.value) || '#BEC4C9'; };
  watch(select, show);
  box.refresh = show;
  show();
  return box;
}
