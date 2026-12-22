// views.js: the board, the calendar and the timeline.
// Each one is drawn from the tasks it is given and calls back into app.js
// (through "ctx") when you tap something. The Today screen is in today.js; the list and
// the task page are in app.js.

import * as M from './model.js';
import { h, icon, statusBox, popMenu } from './dom.js';
import { STATUS_COLOR, NO_ACCOUNT, swatch, plural, prioMark, dueMark, progressMark } from './parts.js';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* ---------- board ---------- */

export const COLS = [['todo', 'To do'], ['doing', 'In progress'], ['waiting', 'Waiting'], ['done', 'Done']];
export const DONE_DAYS = 14;    // how long a finished task stays on the board
let boardJump = null;           // the column the tabs are scrolling to, for a short while

export function boardItems(tasks) {
  const cutoff = Date.now() - DONE_DAYS * 86400000;
  return {
    todo: tasks.filter((t) => t.status === 'todo').sort(M.cmpOpen),
    doing: tasks.filter((t) => t.status === 'doing').sort(M.cmpOpen),
    waiting: tasks.filter((t) => t.status === 'waiting').sort((a, b) => (a.statusAt || 0) - (b.statusAt || 0)),
    done: tasks.filter((t) => t.status === 'done' && (t.doneAt || 0) >= cutoff).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)).slice(0, 30),
  };
}

// The column tabs of the phone sit in the row under the dark band; they follow the board as
// it is swiped, and a tap on one brings its column in view.
const markTab = (key) => { for (const b of document.querySelectorAll('.tab[data-col]')) { const on = b.dataset.col === key; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); } };
export function showColumn(key, smooth = true) {
  const board = document.querySelector('.board');
  const el = board && board.querySelector(`.bcol[data-status="${key}"]`);
  if (!el) return;
  // A tap scrolls smoothly. If a sync redraws the board meanwhile, the new board goes
  // straight to that column instead of stopping halfway.
  if (smooth) boardJump = { key, until: Date.now() + 1500 };
  board.scrollTo({ left: el.offsetLeft, behavior: smooth ? 'smooth' : 'auto' });
}

export function renderBoard(root, ctx) {
  const items = boardItems(ctx.tasks());
  const old = root.querySelector('.board');
  const keepX = old ? old.scrollLeft : null;
  const board = h('div', { class: 'board' }, COLS.map(([key, title]) => column(key, title, items[key], ctx)));
  const mark = () => {
    let best = COLS[0][0], dist = Infinity;
    for (const col of board.children) { const d = Math.abs(col.offsetLeft - board.scrollLeft); if (d < dist) { dist = d; best = col.dataset.status; } }
    markTab(best);
  };
  board.addEventListener('scroll', mark, { passive: true });
  root.replaceChildren(board);
  if (ctx.ui.boardCol) { showColumn(ctx.ui.boardCol, false); ctx.ui.boardCol = null; }
  else if (boardJump && Date.now() < boardJump.until) showColumn(boardJump.key, false);
  else if (keepX !== null) board.scrollLeft = keepX;
  mark();
}

function column(key, title, items, ctx) {
  const body = h('div', { class: 'bcol-b' }, items.length
    ? items.map((t) => card(t, ctx))
    : h('p', { class: 'bcol-empty' }, key === 'done' ? `Tasks finished in the last ${DONE_DAYS} days show here.` : 'Nothing here.'));
  const foot = key === 'done'
    ? h('button', { type: 'button', class: 'bcol-add', onclick: () => ctx.goList('done') }, 'All finished tasks')
    : h('button', { type: 'button', class: 'bcol-add', onclick: () => ctx.newTask({ status: key }) }, icon('plus', 16), 'Add task');
  const col = h('section', { class: 'bcol', dataset: { status: key }, style: { '--col': STATUS_COLOR[key] }, 'aria-label': `${title}: ${items.length}` },
    h('header', { class: 'bcol-h' }, h('h2', {}, title), h('small', {}, String(items.length))), body, foot);
  col.addEventListener('dragover', (e) => { if (ctx.drag.id) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('is-over'); } });
  col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('is-over'); });
  col.addEventListener('drop', (e) => {
    e.preventDefault();
    col.classList.remove('is-over');
    const id = ctx.drag.id;
    ctx.drag.id = null;
    if (id) ctx.moveTask(id, key);
  });
  return col;
}

function card(t, ctx) {
  const acc = ctx.accountById(t.account);
  const done = t.status === 'done';
  const files = M.taskFiles(t).length;
  const who = (t.assignee || '').trim();
  const waitOn = (t.waitingOn || '').trim();
  const sub = [acc ? h('span', { class: 's-acc', dir: 'auto' }, swatch(acc.color), acc.name) : null,
    who ? h('span', { dir: 'auto' }, who) : null,
    t.status === 'waiting' && waitOn ? h('span', { dir: 'auto' }, `waiting on ${waitOn}`) : null,
    t.repeat && !done ? h('span', {}, M.REPEATS[t.repeat].toLowerCase()) : null,
    files ? h('span', {}, plural(files, 'file')) : null].filter(Boolean);
  const foot = done
    ? [t.doneAt ? h('span', {}, `Done ${M.fmtDate(M.ymd(new Date(t.doneAt)), { weekdayName: false })}`) : null]
    : [dueMark(t), prioMark(t), progressMark(t)];
  const el = h('article', { class: `card${done ? ' is-done' : ''}${ctx.ui.open === t.id ? ' is-open' : ''}`, dataset: { id: t.id } },
    h('button', { type: 'button', class: 'tick', 'aria-label': done ? `Mark not done: ${t.title}` : `Mark done: ${t.title}`, onclick: (e) => ctx.toggleDone(t.id, e.currentTarget.closest('.card')) }, statusBox(t.status)),
    h('button', { type: 'button', class: 'card-main', onclick: () => ctx.openTask(t.id) },
      h('span', { class: 'card-title', dir: 'auto' }, t.title || 'Untitled'),
      sub.length ? h('span', { class: 'card-sub' }, sub) : null,
      foot.some(Boolean) ? h('span', { class: 'card-foot' }, foot) : null),
    h('button', { type: 'button', class: 'icon-btn card-more', 'aria-label': `Move: ${t.title}`, onclick: (e) => moveMenu(e.currentTarget, t, ctx) }, icon('more', 18)));
  if (ctx.canDrag()) {
    el.draggable = true;
    el.addEventListener('dragstart', (e) => { ctx.drag.id = t.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.title || ''); el.classList.add('is-drag'); });
    el.addEventListener('dragend', () => { ctx.drag.id = null; el.classList.remove('is-drag'); for (const x of document.querySelectorAll('.is-over')) x.classList.remove('is-over'); });
  }
  return el;
}

function moveMenu(anchor, t, ctx) {
  popMenu(anchor, [
    ...COLS.filter(([k]) => k !== t.status).map(([k, label]) => ({ label: `Move to ${label}`, lead: statusBox(k, 18), run: () => ctx.moveTask(t.id, k) })),
    { label: 'Open task', icon: 'open', run: () => ctx.openTask(t.id) },
  ]);
}

/* ---------- calendar ---------- */

let chart = null;     // the timeline on screen, for its Today button

// What the dark band shows for the calendar: the month or the week, how much is due in it,
// and the buttons that move through time.
export function calendarBand(ctx) {
  const cal = ctx.ui.cal;
  const t0 = M.today();
  const cur = M.parseYmd(cal.cursor);
  const tasks = ctx.tasks();
  const today = h('button', { type: 'button', class: 'btn', onclick: () => { if (cal.mode === 'timeline') { if (chart) chart.toToday(true); return; } cal.cursor = t0; cal.sel = t0; ctx.redraw(); } }, 'Today');
  if (cal.mode === 'timeline') {
    const open = tasks.filter((t) => t.status !== 'done');
    const dated = open.filter((t) => M.spanOf(t)).length;
    return { title: 'Timeline', line: open.length ? `${plural(dated, 'open task')} with dates${open.length > dated ? `, ${open.length - dated} without` : ''}.` : 'No open tasks.', tools: h('div', { class: 'steps-t' }, today) };
  }
  const month = cal.mode === 'month';
  const week = M.startOfWeek(cal.cursor), end = M.addDays(week, 6);
  const a = M.parseYmd(week), b = M.parseYmd(end);
  const title = month ? `${MONTH_NAMES[cur.getMonth()]} ${cur.getFullYear()}`
    : a.getMonth() === b.getMonth() ? `${a.getDate()} to ${b.getDate()} ${MONTH_NAMES[b.getMonth()]}` : `${M.fmtDate(week, { weekdayName: false })} to ${M.fmtDate(end, { weekdayName: false })}`;
  const within = tasks.filter((t) => t.due && (month ? t.due.slice(0, 7) === cal.cursor.slice(0, 7) : t.due >= week && t.due <= end));
  const left = within.filter((t) => t.status !== 'done').length, done = within.length - left;
  const unit = month ? 'month' : 'week';
  const step = (dir) => { cal.cursor = month ? M.ymd(new Date(cur.getFullYear(), cur.getMonth() + dir, 1)) : M.addDays(cal.cursor, 7 * dir); ctx.redraw(); };
  return {
    title,
    line: within.length ? `${left ? plural(left, 'task') : 'Nothing left'} due this ${unit}${done ? `, ${done} done` : ''}.` : `Nothing due this ${unit}.`,
    tools: h('div', { class: 'steps-t' },
      h('button', { type: 'button', class: 'btn is-ic', 'aria-label': `Previous ${unit}`, onclick: () => step(-1) }, icon('left', 18)),
      today,
      h('button', { type: 'button', class: 'btn is-ic', 'aria-label': `Next ${unit}`, onclick: () => step(1) }, icon('right', 18))),
  };
}

export function renderCalendar(root, ctx) {
  const cal = ctx.ui.cal;
  const t0 = M.today();
  const scope = ctx.tasks();
  const byDay = new Map();
  for (const t of scope) { if (!t.due) continue; if (!byDay.has(t.due)) byDay.set(t.due, []); byDay.get(t.due).push(t); }
  const dayList = (d) => (byDay.get(d) || []).slice().sort((a, b) => (a.status === 'done') - (b.status === 'done') || M.cmpOpen(a, b));
  const colorOf = (t) => (t.status === 'done' ? 'var(--line)' : (ctx.accountById(t.account) || {}).color || '#7F878D');
  const weekStart = M.startOfWeek(cal.cursor);
  const tl = cal.mode === 'timeline';
  chart = null;

  // A day (a month cell or a week column) takes a dragged task and gives it that date.
  const dropTarget = (el, d) => {
    el.addEventListener('dragover', (e) => { if (ctx.drag.id) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('is-over'); } });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('is-over'); });
    el.addEventListener('drop', (e) => { e.preventDefault(); el.classList.remove('is-over'); const id = ctx.drag.id; ctx.drag.id = null; if (id) ctx.setDue(id, d); });
  };
  const draggable = (el, t) => {
    if (!ctx.canDrag()) return el;
    el.draggable = true;
    el.addEventListener('dragstart', (e) => { ctx.drag.id = t.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.title || ''); });
    el.addEventListener('dragend', () => { ctx.drag.id = null; for (const x of document.querySelectorAll('.is-over')) x.classList.remove('is-over'); });
    return el;
  };

  let body;
  if (tl) {
    const cs = getComputedStyle(root);   // the width the chart gets: the screen less its side padding
    chart = gantt(ctx, scope, t0, root.clientWidth - parseFloat(cs.paddingLeft || 0) - parseFloat(cs.paddingRight || 0));
    body = chart.el;
  } else if (cal.mode === 'month') {
    const grid = M.monthGrid(cal.cursor);
    const pick = (d) => { cal.sel = d; if (d < grid.first || d > grid.last) cal.cursor = d; ctx.redraw(); };
    const month = h('div', { class: 'cal-grid' },
      DOW.map((d) => h('div', { class: 'cal-dow' }, d)),
      grid.days.map((d) => {
        const list = dayList(d);
        const open = list.filter((t) => t.status !== 'done').length;
        const cls = ['cday', d < grid.first || d > grid.last ? 'is-other' : '', d === t0 ? 'is-today' : '', d === cal.sel ? 'is-sel' : '', M.isWorkday(d) ? '' : 'is-weekend'].filter(Boolean).join(' ');
        const cell = h('div', { class: cls, role: 'button', tabindex: '0', dataset: { date: d }, 'aria-label': `${M.fmtDate(d)}: ${open} due`, 'aria-pressed': d === cal.sel ? 'true' : 'false',
          onclick: () => pick(d), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(d); } } },
          h('span', { class: 'cday-n' }, String(M.parseYmd(d).getDate())),
          h('span', { class: 'cday-chips' },
            list.slice(0, list.length > 4 ? 3 : 4).map((t) => draggable(h('span', { class: `cchip${t.status === 'done' ? ' is-done' : ''}${t.status !== 'done' && d < t0 ? ' is-late' : ''}`, dir: 'auto', title: t.title, style: { borderLeftColor: colorOf(t) } }, t.title || 'Untitled'), t)),
            list.length > 4 ? h('span', { class: 'cmore' }, `${list.length - 3} more`) : null),
          h('span', { class: 'cday-dots' }, list.slice(0, list.length > 4 ? 3 : 4).map((t) => h('i', { class: 'cdot', style: { background: colorOf(t) } })), list.length > 4 ? h('small', {}, `+${list.length - 3}`) : null));
        dropTarget(cell, d);
        return cell;
      }));
    const sel = dayList(cal.sel);
    const sd = M.parseYmd(cal.sel);
    const openSel = sel.filter((t) => t.status !== 'done').length;
    const side = h('section', { class: 'cpanel' },
      h('header', { class: `cpanel-h${cal.sel === t0 ? ' is-today' : ''}` },
        h('b', { class: 'day-n', 'aria-hidden': 'true' }, String(sd.getDate())),
        h('div', {}, h('h2', { 'aria-label': `${DAY_NAMES[sd.getDay()]} ${sd.getDate()} ${MONTH_NAMES[sd.getMonth()]}` }, `${DAY_NAMES[sd.getDay()]}${cal.sel === t0 ? ', today' : ''}`),
          h('small', {}, sel.length ? (openSel ? `${plural(openSel, 'task')} due` : 'All done') : 'Nothing due')),
        h('button', { type: 'button', class: 'btn', onclick: () => ctx.newTask({ due: cal.sel }) }, 'Add task')),
      sel.length ? h('div', { class: 'rows' }, sel.map((t) => ctx.row(t, { due: false }))) : null);
    body = h('div', { class: 'cal-wrap' }, month, side);
  } else {
    body = h('div', { class: 'week' }, [0, 1, 2, 3, 4, 5, 6].map((i) => {
      const d = M.addDays(weekStart, i);
      const list = dayList(d);
      const col = h('section', { class: `wday${d === t0 ? ' is-today' : ''}${M.isWorkday(d) ? '' : ' is-weekend'}`, dataset: { date: d }, 'aria-label': `${M.fmtDate(d)}: ${plural(list.length, 'task')}` },
        h('header', { class: 'wday-h' }, h('b', { class: 'day-n' }, String(M.parseYmd(d).getDate())), h('span', {}, DOW[i], d === t0 ? h('small', {}, 'today') : null),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Add a task on ${M.fmtDate(d)}`, onclick: () => ctx.newTask({ due: d }) }, icon('plus', 18))),
        h('div', { class: 'rows' }, list.length ? list.map((t) => draggable(ctx.row(t, { due: false }), t)) : h('p', { class: 'day-none' }, 'No tasks')));
      dropTarget(col, d);
      return col;
    }));
  }

  // Open tasks that have no date yet, so they are not forgotten.
  const noDate = scope.filter((t) => !t.due && t.status !== 'done').sort(M.cmpOpen);
  let nd = null;
  if (noDate.length && !tl) {   // the timeline has its own list of tasks with no dates
    nd = h('details', { class: 'nodate' }, h('summary', {}, 'No date yet', h('small', {}, String(noDate.length))),
      h('div', { class: 'rows' }, noDate.map((t) => draggable(ctx.row(t), t))));
    nd.open = !!cal.nd;
    nd.addEventListener('toggle', () => { cal.nd = nd.open; });
  }
  root.replaceChildren(body, ...(nd ? [nd] : []));
  if (chart) chart.place();
}

/* ---------- the timeline: a Gantt chart of the tasks, as in Asana and monday.com ---------- */

const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (d, t0) => { if (d === t0) return 'Today'; const x = M.parseYmd(d); return `${x.getDate()} ${MON3[x.getMonth()]}`; };
const ZOOMS = [['day', 'Days'], ['week', 'Weeks'], ['month', 'Months'], ['fit', 'Fit']];
const GROUPS = [['account', 'Account'], ['person', 'Person'], ['status', 'Status']];
const STATUS_ORDER = ['doing', 'todo', 'waiting', 'done'];

function gantt(ctx, scope, t0, width) {
  const cal = ctx.ui.cal;
  const zoom = ZOOMS.some(([z]) => z === cal.zoom) ? cal.zoom : 'day';
  const by = GROUPS.some(([g]) => g === cal.group) ? cal.group : 'account';
  const showDone = !!cal.done;
  const phone = window.matchMedia('(max-width: 719px)').matches;
  const dated = scope.filter((t) => M.spanOf(t) && (t.status !== 'done' || showDone));
  const unplanned = scope.filter((t) => t.status !== 'done' && !M.spanOf(t)).sort(M.cmpOpen);
  const R = M.timelineRange(dated, t0, zoom);
  // On a phone there is no room for a name column: each task's name sits above its bar and
  // stays at the left edge while the days scroll.
  const NW = phone ? 0 : 280;
  const DW = zoom === 'week' ? (phone ? 11 : 13) : zoom === 'month' ? (phone ? 4 : 5)
    : zoom === 'fit' ? Math.max(3, Math.min(40, ((width || 960) - NW - 4) / R.days)) : (phone ? 30 : 34);
  const W = Math.ceil(R.days * DW);
  const scaleKind = zoom === 'month' || (zoom === 'fit' && DW < 9) ? 'month' : zoom === 'week' || (zoom === 'fit' && DW < 24) ? 'week' : 'day';
  const x = (d) => M.dayDiff(d, R.from) * DW;
  const clamp = (d) => (d < R.from ? R.from : d > R.to ? R.to : d);
  const spanText = (sp) => (sp.from === sp.to ? short(sp.from, t0) : `${short(sp.from, t0)} to ${short(sp.to, t0)}`);
  const days = Array.from({ length: R.days }, (_, i) => M.addDays(R.from, i));

  // The scale. Each label stays in sight, just right of the task names, while its part is on screen.
  const segs = (startsAt) => { const out = []; for (const d of days) { if (d === R.from || startsAt(d)) out.push({ from: d, n: 0 }); out[out.length - 1].n++; } return out; };
  // A part too narrow for its name (a month that only just starts the range) goes without one.
  const band = (list, label, cls, room) => h('div', { class: `gt-band ${cls}` }, list.map((m) => h('span', { class: 'gt-seg', style: { width: `${m.n * DW}px` } }, m.n * DW >= room ? h('b', {}, label(m.from)) : null)));
  const monthName = (d) => { const x0 = M.parseYmd(d); return `${MONTH_NAMES[x0.getMonth()]} ${x0.getFullYear()}`; };
  let scaleKids;
  if (scaleKind === 'month') {
    scaleKids = [band(segs((d) => d.endsWith('-01-01')), (d) => d.slice(0, 4), 'is-top', 48),
      band(segs((d) => d.endsWith('-01')), (d) => MON3[M.parseYmd(d).getMonth()], 'is-bottom', 34)];
  } else if (scaleKind === 'week') {
    scaleKids = [band(segs((d) => d.endsWith('-01')), monthName, 'is-top', 112),
      band(segs((d) => M.weekday(d) === 0), (d) => short(d, ''), 'is-bottom', 50)];
  } else {
    scaleKids = [band(segs((d) => d.endsWith('-01')), monthName, 'is-top', 112),
      days.map((d) => h('span', { class: `gt-day${M.isWorkday(d) ? '' : ' is-weekend'}${d === t0 ? ' is-today' : ''}`, style: { left: `${x(d)}px` } },
        h('b', {}, String(M.parseYmd(d).getDate())), h('small', {}, DOW[M.weekday(d)].slice(0, 1))))];
  }
  const nowIn = t0 >= R.from && t0 <= R.to;
  if (scaleKind !== 'day' && nowIn) scaleKids.push(h('span', { class: 'gt-tick', style: { left: `${x(t0) + DW / 2}px` } }, 'Today'));
  const head = h('div', { class: 'gt-head' }, h('div', { class: 'gt-corner' }, 'Task'), h('div', { class: 'gt-scale' }, scaleKids));
  const bg = h('div', { class: 'gt-bg', 'aria-hidden': 'true' },
    DW >= 8 ? days.filter((d) => !M.isWorkday(d)).map((d) => h('i', { class: 'gt-we', style: { left: `${x(d)}px` } })) : null,
    nowIn ? h('i', { class: 'gt-now', style: { left: `${x(t0) + DW / 2}px` } }) : null);

  // Groups: by account (in the order of the accounts list), by person (you first) or by status.
  const keyOf = (t) => (by === 'person' ? (t.assignee || '').trim().toLowerCase() : by === 'status' ? t.status : ctx.knownAccount(t));
  const groups = new Map();
  if (by === 'account') { for (const a of ctx.accounts()) groups.set(a.id, []); groups.set('', []); }
  if (by === 'status') for (const st of STATUS_ORDER) groups.set(st, []);
  for (const t of dated) { const k = keyOf(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
  let entries = [...groups].filter(([, list]) => list.length);
  if (by === 'person') entries.sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
  const infoOf = (key, list) => {
    if (by === 'person') {
      const name = key ? (list[0].assignee || '').trim() : '';
      return { label: name || 'Me', lead: null, color: 'var(--head)', pre: name ? { assignee: name } : {} };
    }
    if (by === 'status') return { label: M.STATUS_LABEL[key], lead: statusBox(key, 16), color: STATUS_COLOR[key], pre: key === 'done' ? null : { status: key } };
    const acc = ctx.accountById(key);
    return { label: acc ? acc.name : 'No account', lead: swatch(acc && acc.color), color: acc ? acc.color : NO_ACCOUNT, pre: { account: key } };
  };
  const foldKey = (key) => `tl:${by}:${key}`;
  const fold = (k, now) => { ctx.ui.fold[k] = !now; ctx.saveUi(); ctx.redraw(); };
  const rows = [];
  for (const [key, list] of entries) {
    list.sort((a, b) => { const sa = M.spanOf(a), sb = M.spanOf(b); return sa.from < sb.from ? -1 : sa.from > sb.from ? 1 : M.cmpOpen(a, b); });
    const info = infoOf(key, list);
    const folded = !!ctx.ui.fold[foldKey(key)];
    // A summary bar for the group, from its first date to its last, as in monday.com.
    const spans = list.map((t) => M.spanOf(t));
    const from = spans.reduce((m, sp) => (sp.from < m ? sp.from : m), spans[0].from);
    const to = spans.reduce((m, sp) => (sp.to > m ? sp.to : m), spans[0].to);
    const a = clamp(from), b = clamp(to);
    rows.push(h('div', { class: `gt-grp${folded ? ' is-folded' : ''}`, dataset: { key } },
      h('div', { class: 'gt-name gt-gname' },
        h('button', { type: 'button', class: 'gt-fold', 'aria-expanded': folded ? 'false' : 'true', onclick: () => fold(foldKey(key), folded) },
          icon('down', 14), info.lead, h('span', { class: 'gt-gl', dir: 'auto' }, info.label), h('small', {}, String(list.length))),
        info.pre ? h('button', { type: 'button', class: 'gt-add', title: `New task in ${info.label}`, 'aria-label': `New task in ${info.label}`, onclick: () => ctx.newTask(info.pre) }, icon('plus', 16)) : null),
      h('div', { class: 'gt-track' },
        h('i', { class: 'gt-sum', style: { left: `${x(a) + 2}px`, width: `${Math.max(6, (M.dayDiff(b, a) + 1) * DW - 4)}px`, background: info.color } }),
        h('span', { class: 'gt-tag gt-sumtag', style: { left: `${x(b) + DW + 2}px` } }, h('span', {}, spanText({ from, to }))))));
    if (!folded) for (const t of list) rows.push(ganttRow(t));
  }

  // Open tasks with no dates yet, at the bottom, as in Asana's unscheduled list: a click on
  // a day (a tap on a phone) gives the due date; dragging across days gives start and due.
  if (unplanned.length) {
    const k = 'tl:none';
    const folded = ctx.ui.fold[k] === undefined ? unplanned.length > 8 : !!ctx.ui.fold[k];
    rows.push(h('div', { class: `gt-grp is-none${folded ? ' is-folded' : ''}` },
      h('div', { class: 'gt-name gt-gname' },
        h('button', { type: 'button', class: 'gt-fold', 'aria-expanded': folded ? 'false' : 'true', onclick: () => fold(k, folded) },
          icon('down', 14), icon('calendar', 16), h('span', { class: 'gt-gl' }, 'No dates yet'), h('small', {}, String(unplanned.length)))),
      h('div', { class: 'gt-track' }, folded ? null : h('span', { class: 'gt-hint' }, ctx.canDrag() ? 'Click a day to set the due date, or drag across days for a start and a due date' : 'Tap a day to set the due date'))));
    if (!folded) for (const t of unplanned) rows.push(freeRow(t));
  }

  function nameBtn(t) { return h('button', { type: 'button', class: 'gt-name', onclick: () => ctx.openTask(t.id) }, statusBox(t.status, 18), h('span', { dir: 'auto' }, t.title || 'Untitled')); }

  function ganttRow(t) {
    const sp = M.spanOf(t);
    const done = t.status === 'done';
    const late = !done && !!(t.due && t.due < t0);
    const from = clamp(sp.from), to = clamp(sp.to);
    const pct = done ? 100 : M.progressOf(t);
    const label = `${t.title}: ${spanText(sp)}, ${M.STATUS_LABEL[t.status]}${pct && !done ? `, ${pct}%` : ''}${late ? ', late' : ''}`;
    const one = sp.kind !== 'bar';
    const mark = one
      ? h('button', { type: 'button', class: `gt-pin s-${t.status}${late ? ' is-late' : ''}`, style: { left: `${x(from) + DW / 2 - 7}px` }, 'aria-label': label, title: label, dataset: { id: t.id } })
      : h('button', { type: 'button', class: `gt-bar s-${t.status}${late ? ' is-late' : ''}${sp.odd ? ' is-odd' : ''}`, 'aria-label': label, title: label, dataset: { id: t.id },
        style: { left: `${x(from) + 2}px`, width: `${Math.max(6, (M.dayDiff(to, from) + 1) * DW - 4)}px`, '--pg': `${pct}%` } }, h('i', {}));
    const who = (t.assignee || '').trim();
    const tag = h('span', { class: 'gt-tag', style: { left: `${x(to) + DW + (one ? 0 : 2)}px` } }, h('span', {}, [spanText(sp), who].filter(Boolean).join(', ')), pct && !done ? h('b', {}, `${pct}%`) : null);
    if (ctx.canDrag()) dragBar(mark, t, sp, tag);
    else { pressDrag(mark, t, sp, tag); mark.addEventListener('click', () => { if ((mark.quietUntil || 0) > Date.now()) return; ctx.openTask(t.id); }); }
    return h('div', { class: `gt-row${t.id === ctx.ui.open ? ' is-open' : ''}${done ? ' is-done' : ''}`, dataset: { id: t.id } }, nameBtn(t), h('div', { class: 'gt-track' }, mark, tag));
  }

  // Moving a task by n days keeps the length of its bar.
  function moveBy(t, sp, n) {
    if (sp.kind === 'due') ctx.setDates(t.id, { due: M.addDays(sp.from, n) });
    else if (sp.kind === 'start') ctx.setDates(t.id, { start: M.addDays(sp.from, n) });
    else ctx.setDates(t.id, { start: M.addDays(t.start, n), due: M.addDays(t.due, n) });
  }

  // On a computer: drag a bar to move it, or its ends to change the start or the due date.
  // A click without a move opens the task.
  function dragBar(el, t, sp, tag) {
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const off = e.clientX - r.left;
      const mode = sp.kind !== 'bar' || sp.odd ? 'move' : off < 9 ? 'start' : off > r.width - 9 ? 'end' : 'move';
      const x0 = e.clientX, left0 = parseFloat(el.style.left), width0 = parseFloat(el.style.width || '0');
      let n = 0, moved = false;
      const tip = h('span', { class: 'gt-tip' });
      ctx.hold(true);
      try { el.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
      const dates = () => {
        const f = mode === 'end' ? sp.from : M.addDays(sp.from, n);
        const to = mode === 'start' ? sp.to : M.addDays(sp.to, n);
        return { from: f > to && mode === 'start' ? to : f, to: to < f && mode === 'end' ? f : to };
      };
      const move = (ev) => {
        const k = Math.round((ev.clientX - x0) / DW);
        if (!moved && Math.abs(ev.clientX - x0) < 4) return;
        moved = true;
        el.classList.add('is-drag');
        if (!tip.isConnected) el.parentNode.append(tip);
        n = k;
        const d = dates();
        if (mode === 'move') el.style.left = `${left0 + n * DW}px`;
        else if (mode === 'start') { el.style.left = `${x(d.from) + 2}px`; el.style.width = `${Math.max(6, (M.dayDiff(d.to, d.from) + 1) * DW - 4)}px`; }
        else el.style.width = `${Math.max(6, (M.dayDiff(d.to, d.from) + 1) * DW - 4)}px`;
        tag.style.visibility = 'hidden';
        tip.textContent = spanText(d);
        tip.style.left = `${parseFloat(el.style.left)}px`;
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        tip.remove(); el.classList.remove('is-drag'); tag.style.visibility = '';
        ctx.hold(false);
        if (!moved) { ctx.openTask(t.id); return; }
        if (!n) { el.style.left = `${left0}px`; el.style.width = width0 ? `${width0}px` : ''; return; }
        if (mode === 'move') { moveBy(t, sp, n); return; }
        const d = dates();
        ctx.setDates(t.id, { start: d.from, due: d.to });
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ctx.openTask(t.id); } });
  }

  // On a phone: press and hold a bar until it lifts, then slide it to new dates. A short tap
  // still opens the task, and a swipe that starts on a bar still scrolls the chart.
  function pressDrag(el, t, sp, tag) {
    let timer = 0, st = null;
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) { clearTimeout(timer); st = null; return; }
      const p = e.touches[0];
      st = { x0: p.clientX, y0: p.clientY, on: false, n: 0, left0: parseFloat(el.style.left) };
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!st) return;
        st.on = true;
        ctx.hold(true);
        el.classList.add('is-drag');
        st.tip = h('span', { class: 'gt-tip' }, spanText(sp));
        st.tip.style.left = el.style.left;
        el.parentNode.append(st.tip);
        tag.style.visibility = 'hidden';
        try { if (navigator.vibrate) navigator.vibrate(15); } catch (err) { /* not allowed here */ }
      }, 420);
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (!st) return;
      const p = e.touches[0];
      if (!st.on) {
        if (Math.abs(p.clientX - st.x0) > 8 || Math.abs(p.clientY - st.y0) > 8) { clearTimeout(timer); st = null; }
        return;
      }
      e.preventDefault();                      // the chart stays still while the bar moves
      st.n = Math.round((p.clientX - st.x0) / DW);
      el.style.left = `${st.left0 + st.n * DW}px`;
      st.tip.textContent = spanText({ from: M.addDays(sp.from, st.n), to: M.addDays(sp.to, st.n) });
      st.tip.style.left = el.style.left;
    }, { passive: false });
    const end = (e) => {
      clearTimeout(timer);
      if (!st) return;
      const s0 = st;
      st = null;
      if (!s0.on) return;                      // a short tap: the click opens the task
      el.quietUntil = Date.now() + 700;        // and no click after a hold
      s0.tip.remove(); el.classList.remove('is-drag'); tag.style.visibility = '';
      ctx.hold(false);
      if (!s0.n || e.type === 'touchcancel') { el.style.left = `${s0.left0}px`; return; }
      moveBy(t, sp, s0.n);
    };
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
  }

  function freeRow(t) {
    const track = h('div', { class: 'gt-track is-free' });
    const dayAt = (clientX) => { const r = track.getBoundingClientRect(); const i = Math.floor((clientX - r.left) / DW); return M.addDays(R.from, Math.max(0, Math.min(R.days - 1, i))); };
    if (ctx.canDrag()) {
      track.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        e.preventDefault();
        const d0 = dayAt(e.clientX);
        let d1 = d0;
        const ghost = h('i', { class: 'gt-ghost' }), tip = h('span', { class: 'gt-tip' });
        track.append(ghost, tip);
        ctx.hold(true);
        const draw = () => {
          const a = d0 < d1 ? d0 : d1, b = d0 < d1 ? d1 : d0;
          ghost.style.left = `${x(a) + 2}px`;
          ghost.style.width = `${Math.max(6, (M.dayDiff(b, a) + 1) * DW - 4)}px`;
          tip.textContent = a === b ? `Due ${short(a, t0)}` : `${short(a, t0)} to ${short(b, t0)}`;
          tip.style.left = `${x(a)}px`;
        };
        draw();
        try { track.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
        const move = (ev) => { const d = dayAt(ev.clientX); if (d !== d1) { d1 = d; draw(); } };
        const up = (ev) => {
          track.removeEventListener('pointermove', move);
          track.removeEventListener('pointerup', up);
          track.removeEventListener('pointercancel', up);
          ghost.remove(); tip.remove();
          ctx.hold(false);
          if (ev.type === 'pointercancel') return;
          const a = d0 < d1 ? d0 : d1, b = d0 < d1 ? d1 : d0;
          ctx.setDates(t.id, a === b ? { due: a } : { start: a, due: b });
        };
        track.addEventListener('pointermove', move);
        track.addEventListener('pointerup', up);
        track.addEventListener('pointercancel', up);
      });
    } else {
      track.addEventListener('click', (e) => ctx.setDates(t.id, { due: dayAt(e.clientX) }));
    }
    return h('div', { class: 'gt-row is-free', dataset: { id: t.id } }, nameBtn(t), track);
  }

  // The bar above the chart: zoom, grouping, and whether finished tasks show.
  const seg = (label, opts, cur, attr, pick) => h('div', { class: 'gt-opt' }, h('span', { class: 'gt-opt-l' }, label),
    h('div', { class: 'pick', role: 'group', 'aria-label': label }, opts.map(([v, text]) =>
      h('button', { type: 'button', class: `pick-b${cur === v ? ' is-on' : ''}`, 'aria-pressed': cur === v ? 'true' : 'false', dataset: { [attr]: v }, onclick: () => { if (cur !== v) pick(v); } }, text))));
  const tools = h('div', { class: 'gt-tools' },
    seg('Zoom', ZOOMS, zoom, 'zoom', (v) => { cal.zoom = v; cal.gx = undefined; ctx.saveUi(); ctx.redraw(); }),
    seg('Group by', GROUPS, by, 'group', (v) => { cal.group = v; cal.gy = 0; ctx.saveUi(); ctx.redraw(); }),
    h('label', { class: 'gt-opt gt-done' }, h('input', { type: 'checkbox', checked: showDone, onchange: () => { cal.done = !showDone; ctx.saveUi(); ctx.redraw(); } }), 'Show finished'));

  const inner = h('div', { class: 'gt-in', style: { '--dw': `${DW}px`, '--nw': `${NW}px`, '--w': `${W}px` } }, head, h('div', { class: 'gt-body' }, bg, rows));
  const box = h('div', { class: `gt${phone ? ' is-compact' : ''} is-${scaleKind}`, role: 'region', 'aria-label': 'Timeline of tasks', tabindex: '0' });
  if (!dated.length && !unplanned.length) {
    box.classList.add('is-empty');
    box.append(h('div', { class: 'empty' }, h('p', { class: 'empty-t' }, 'Nothing on the timeline yet'),
      h('p', {}, 'Add a task, then give it a start date or a due date and it shows here as a bar.')));
  } else box.append(inner);
  box.addEventListener('scroll', () => { cal.gx = box.scrollLeft; cal.gy = box.scrollTop; }, { passive: true });
  const toToday = (smooth) => {
    const left = Math.max(0, x(t0) - (box.clientWidth - NW) / 4);
    box.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' });
  };
  return {
    el: h('div', { class: 'gt-wrap' }, tools, box),
    toToday,
    // Keep the place across redraws; the first time, start a little before today.
    place: () => { if (cal.gx === undefined) toToday(false); else { box.scrollLeft = cal.gx; box.scrollTop = cal.gy || 0; } },
  };
}
