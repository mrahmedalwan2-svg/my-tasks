// today.js: the first screen. The open tasks day by day, and the summary beside them (its own
// tab on a phone): how the work is spread over status, account and person, what was added and
// finished each week, and the latest updates. The counting is in agenda.js and model.js.

import * as M from './model.js';
import { h, icon } from './dom.js';
import { groupsOf, loadOf, doneToday } from './agenda.js';
import { STATUS_COLOR, plural, swatch } from './parts.js';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const mon3 = (d) => MONTHS[d.getMonth()].slice(0, 3);
export const longDate = (s) => { const d = M.parseYmd(s); return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };
export const shortDate = (s) => { const d = M.parseYmd(s); return `${DOW[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`; };

/* ---------- how much is due on each day (in the dark band) ---------- */

// A column a day, today in white. A press goes to that day's tasks. Late tasks, if there are
// any, get a red column of their own in front.
export function loadChart(ctx, days) {
  const t0 = M.today();
  const load = loadOf(ctx.tasks(), t0, days);
  const max = Math.max(1, load.late, ...load.days.map((d) => d.count));
  const col = (n, label, sub, cls, aria, run) => h('button', { type: 'button', class: `lc${cls}`, 'aria-label': aria, onclick: run },
    h('em', {}, n ? String(n) : ''), h('i', { style: { height: `${Math.max(2, Math.round((n / max) * 64))}px` } }), h('b', {}, label), h('small', {}, sub));
  return h('div', { class: 'load', role: 'group', 'aria-label': `Tasks due in the next ${days} days` },
    load.late ? col(load.late, 'Late', '', ' is-late', `${plural(load.late, 'task')} late`, () => ctx.jumpTo('late')) : null,
    load.days.map((d, i) => {
      const x = M.parseYmd(d.date);
      const el = col(d.count, DOW[x.getDay()], String(x.getDate()), `${i === 0 ? ' is-now' : ''}${d.off ? ' is-off' : ''}`, `${longDate(d.date)}: ${d.count ? `${plural(d.count, 'task')} due` : 'nothing due'}`, () => ctx.jumpTo(d.date));
      el.dataset.date = d.date;
      return el;
    }));
}

/* ---------- the tasks, day by day ---------- */

export function renderAgenda(root, ctx) {
  const t0 = M.today();
  const tasks = ctx.tasks();
  const kids = groupsOf(tasks, t0).map((g) => dayGroup(g, t0, ctx));
  const done = doneToday(tasks, t0);
  if (done.length) kids.push(doneGroup(done, ctx));
  root.replaceChildren(...kids);
}

function dayGroup(g, t0, ctx) {
  let head, name;
  if (g.kind === 'day') {
    const d = M.parseYmd(g.date);
    const n = M.dayDiff(g.date, t0);
    // Under the weekday: today, tomorrow, or the month once it is no longer this one.
    const note = n === 0 ? 'today' : n === 1 ? 'tomorrow' : d.getMonth() !== M.parseYmd(t0).getMonth() ? mon3(d) : '';
    name = `${longDate(g.date)}${n === 0 ? ', today' : n === 1 ? ', tomorrow' : ''}`;
    head = [h('b', { class: 'day-n' }, String(d.getDate())), h('span', { class: 'day-w' }, DOW[d.getDay()]), note ? h('small', {}, note) : null];
  } else {
    name = { late: 'Late', later: 'Later', none: 'No date' }[g.kind];
    head = [h('b', { class: 'day-t' }, name), h('small', {}, plural(g.items.length, 'task'))];
  }
  return h('section', { class: `day is-${g.kind}${g.date === t0 ? ' is-today' : ''}`, dataset: { day: g.key } },
    h('h2', { class: 'day-h', 'aria-label': `${name}: ${plural(g.items.length, 'task')}` }, head),
    h('div', { class: 'rows' }, g.items.length
      ? g.items.map((t) => ctx.row(t, { due: g.kind !== 'day' }))
      : h('p', { class: 'day-none' }, 'Nothing due today.')));
}

// What was finished today, folded away until you ask for it.
function doneGroup(done, ctx) {
  const open = !!ctx.ui.fold['home:done'];
  return h('section', { class: 'day is-done', dataset: { day: 'done' } },
    h('h2', { class: 'day-h', 'aria-label': `Finished today: ${done.length}` }, h('b', { class: 'day-t' }, 'Done'), h('small', {}, 'today')),
    h('div', { class: 'rows' },
      h('button', { type: 'button', class: 'day-more', 'aria-expanded': open ? 'true' : 'false', onclick: () => { ctx.ui.fold['home:done'] = !open; ctx.saveUi(); ctx.redraw(); } },
        icon(open ? 'up' : 'down', 16), open ? 'Hide' : `Show ${plural(done.length, 'finished task')}`),
      open ? done.map((t) => ctx.row(t, { due: false })) : null));
}

/* ---------- the summary ---------- */

const block = (title, note, ...body) => h('section', { class: 'sb' }, h('h2', {}, title, note ? h('small', {}, note) : null), body);

export function renderSummary(root, ctx) {
  const t0 = M.today();
  const tasks = ctx.tasks();
  const o = M.overview(tasks, t0);

  // By status: one bar for all open tasks. A press opens that column of the board.
  const parts = [['todo', o.todo], ['doing', o.doing], ['waiting', o.waiting]];
  const status = block('By status', `${o.open} open`,
    o.open ? h('div', { class: 'stack', 'aria-hidden': 'true' }, parts.map(([k, n]) => (n ? h('i', { style: { flex: String(n), background: STATUS_COLOR[k] } }) : null))) : null,
    h('div', { class: 'key' }, parts.map(([k, n]) => h('button', { type: 'button', class: 'key-b', dataset: { status: k }, onclick: () => ctx.go('board', { col: k }) }, swatch(STATUS_COLOR[k]), M.STATUS_LABEL[k], ' ', h('b', {}, String(n))))));

  // By account and by person: open tasks, the late ones in red at the start of the bar.
  const bars = (rows) => {
    const max = Math.max(1, ...rows.map((r) => r.open));
    return [rows.map((r) => h('button', { type: 'button', class: 'hb', onclick: r.run, 'aria-label': `${r.name}: ${r.open} open${r.late ? `, ${r.late} late` : ''}` },
      h('span', { class: 'hb-l', dir: 'auto' }, r.name),
      h('span', { class: 'hb-t' }, r.late ? h('i', { class: 'is-late', style: { width: `${(r.late / max) * 100}%` } }) : null, h('i', { style: { width: `${((r.open - r.late) / max) * 100}%` } })),
      h('b', {}, String(r.open)))),
    rows.some((r) => r.late) ? h('p', { class: 'key' }, h('span', {}, swatch('var(--red)'), 'Late')) : null];
  };
  const byAcc = new Map(M.breakdown(tasks, (x) => ctx.knownAccount(x), t0).map((r) => [r.key, r]));
  const accRows = [...ctx.accounts(), { id: '', name: 'No account' }].filter((a) => byAcc.has(a.id) && byAcc.get(a.id).open)
    .map((a) => ({ name: a.name, open: byAcc.get(a.id).open, late: byAcc.get(a.id).late, run: () => ctx.filterAccount(a.id || '__none') }))
    .sort((a, b) => b.open - a.open);
  const people = M.breakdown(tasks, (x) => (x.assignee || '').trim(), t0).filter((r) => r.open)
    .sort((a, b) => b.open - a.open || (b.key === '') - (a.key === '') || a.key.localeCompare(b.key))
    .map((r) => ({ name: r.key || 'Me', open: r.open, late: r.late, run: () => (r.key ? ctx.search(r.key) : ctx.goList('all')) }));

  // Tasks added and finished in each of the last six weeks, side by side.
  const maxW = Math.max(1, ...o.weeks.map((w) => Math.max(w.count, w.created)));
  const now = o.weeks[o.weeks.length - 1];
  const pairCol = (n, cls) => h('span', { class: cls }, h('em', {}, n ? String(n) : ''), h('i', { style: { height: `${Math.round((n / maxW) * 72)}px` } }));
  const weeks = o.weeks.some((w) => w.count || w.created)
    ? block('Added and finished', `this week ${now.created} and ${now.count}`,
      h('div', { class: 'weeks' }, o.weeks.map((w, i) => {
        const d = M.parseYmd(w.from);
        return h('div', { class: `wk${i === o.weeks.length - 1 ? ' is-now' : ''}`, role: 'img', 'aria-label': `Week of ${d.getDate()} ${MONTHS[d.getMonth()]}: ${w.created} added, ${w.count} finished` },
          h('span', { class: 'wk-c' }, pairCol(w.created, 'is-new'), pairCol(w.count, 'is-fin')),
          h('small', {}, `${d.getDate()} ${mon3(d)}`));
      })),
      h('p', { class: 'key' }, h('span', {}, swatch('var(--c-new)'), 'Added'), h('span', {}, swatch('var(--c-fin)'), 'Finished')))
    : null;

  const recent = M.recentActivity(tasks, 6);
  const latest = recent.length ? block('Latest updates', '', recent.map(({ task, u }) => {
    const files = (u.files || []).length;
    const what = u.kind === 'status' ? M.statusLine(u, task) : u.text ? u.text.replace(/\s+/g, ' ') : `Attached ${plural(files, 'file')}`;
    return h('button', { type: 'button', class: 'lt', onclick: () => ctx.openTask(task.id) },
      h('time', {}, M.ago(u.at)), h('span', { class: 'lt-b' }, h('b', { dir: 'auto' }, task.title || 'Untitled'), h('span', { dir: 'auto' }, what)));
  })) : null;

  root.replaceChildren(...[status,
    accRows.length ? block('By account', '', bars(accRows)) : null,
    people.length ? block('By person', '', bars(people)) : null,
    weeks, latest].filter(Boolean));
}

/* ---------- before there is any task ---------- */

export function welcome(ctx) {
  return h('div', { class: 'welcome' },
    h('h2', {}, 'No tasks yet'),
    h('p', {}, 'Add the first one. Give it a due date and it shows here on that day, on the board and in the calendar.'),
    h('button', { type: 'button', class: 'btn btn-main', onclick: () => ctx.newTask({}) }, 'New task'));
}

