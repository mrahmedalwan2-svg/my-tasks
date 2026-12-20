// views.js: the dashboard, the board and the calendar.
// Each one is drawn from the tasks it is given and calls back into app.js
// (through "ctx") when you tap something. The list and the task page are in app.js.

import * as M from './model.js';
import { h, icon, ring, popMenu } from './dom.js';
import { donut, clipboardArt, progressRing } from './charts.js';
import { avatar, prioChip, dueBadge, progressBit, faceColor, OWNER } from './parts.js';

// The colours of the four statuses, the same on every screen.
export const STATUS_COLOR = { todo: '#A8AFB5', doing: '#335A89', waiting: '#F7B500', done: '#119E49' };

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function panel(title, note, body, action, ic) {
  return h('section', { class: 'panel' },
    h('header', { class: 'panel-h' }, ic ? h('span', { class: 'panel-ic' }, icon(ic, 16)) : null, h('h2', {}, title), note ? h('small', {}, note) : null,
      action ? h('button', { type: 'button', class: 'link-btn', onclick: action[1] }, action[0]) : null),
    h('div', { class: 'panel-b' }, body));
}

/* ---------- dashboard ---------- */

export function renderHome(root, ctx) {
  if (!ctx.all().length) { root.replaceChildren(welcome(ctx)); return; }
  const tasks = ctx.tasks();
  const t0 = M.today();
  const o = M.overview(tasks, t0);

  // A greeting, what stands out today, and a one-word health check.
  const hour = new Date().getHours();
  const late = o.overdue, due = o.today;
  const said = late && due ? `${plural(late, 'task is', 'tasks are')} late and ${due} ${due === 1 ? 'is' : 'are'} due today.`
    : late ? `${plural(late, 'task is', 'tasks are')} late.`
      : due ? `${plural(due, 'task is', 'tasks are')} due today.` : 'Nothing is late and nothing is due today.';
  const health = M.healthOf(o.open, late);
  // Today's plan: what is due today or late, and what was finished today.
  const doneToday = tasks.filter((x) => x.status === 'done' && x.doneAt && M.ymd(new Date(x.doneAt)) === t0).length;
  const planned = doneToday + late + due;
  const dayLabel = !planned ? ['Nothing due', 'today'] : doneToday >= planned ? ['All done', 'for today'] : [`${doneToday} of ${planned}`, 'done today'];
  const dayRing = h('div', { class: 'day-ring', role: 'img', 'aria-label': `${dayLabel[0]} ${dayLabel[1]}` },
    progressRing(doneToday, planned), h('span', { class: 'day-ring-t' }, h('b', {}, dayLabel[0]), h('small', {}, dayLabel[1])));
  const hero = h('div', { class: 'hero' },
    h('div', { class: 'hero-t' }, h('h2', {}, `${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}, ${OWNER.split(' ')[0]}`), h('p', {}, said)),
    h('div', { class: 'hero-side' }, dayRing,
      h('span', { class: `health is-${health}`, title: 'Based on how many tasks are late' }, h('i', {}), M.HEALTH_LABEL[health]),
      h('span', { class: 'hero-open' }, h('b', {}, String(o.open)), ` open ${o.open === 1 ? 'task' : 'tasks'}`)));

  const kpi = (key, n, label, caption, ic, run, alert) => h('button', { type: 'button', class: `kpi kpi-${key}${alert && n ? ' is-alert' : ''}`, onclick: run, 'aria-label': `${label}: ${n}. ${caption}` },
    h('span', { class: 'kpi-top' }, h('span', { class: 'kpi-l' }, label), h('span', { class: 'kpi-ic' }, icon(ic, 17))),
    h('b', { dataset: { stat: key } }, String(n)), h('span', { class: 'kpi-c' }, caption));
  const waitDays = o.waitingSince ? Math.max(0, Math.floor((Date.now() - o.waitingSince) / 86400000)) : 0;
  const kpis = h('div', { class: 'kpis' },
    kpi('overdue', o.overdue, 'Overdue', o.overdue ? `Oldest: ${M.fmtDate(o.oldestDue, { weekdayName: false })}` : 'Nothing is late', 'alert', () => ctx.goList('today', 'overdue'), true),
    kpi('today', o.today, 'Due today', `${o.open} open in all`, 'calendar', () => ctx.goList('today', 'today')),
    kpi('doing', o.doing, 'In progress', o.todo ? `${o.todo} not started` : 'Nothing left to start', 'play', () => ctx.go('board', { col: 'doing' })),
    kpi('waiting', o.waiting, 'Waiting', o.waiting ? (waitDays ? `Longest: ${plural(waitDays, 'day', 'days')}` : 'Since today') : 'On nobody', 'pause', () => ctx.goList('waiting')),
    kpi('doneweek', o.doneWeek, 'Done this week', 'Since Sunday', 'check', () => ctx.goList('done')));

  // Accounts, like projects: how far each one is and how it is doing. A tap filters by it.
  const byAcc = new Map(M.breakdown(tasks, (x) => ctx.knownAccount(x), t0).map((r) => [r.key, r]));
  const accRows = [...ctx.accounts().map((a) => ({ id: a.id, name: a.name, color: a.color })), { id: '', name: 'No account', color: '#BEC4C9' }]
    .filter((a) => byAcc.has(a.id));
  const accCard = (a) => {
    const r = byAcc.get(a.id);
    const all = r.open + r.done;
    const pct = all ? Math.round((r.done / all) * 100) : 0;
    const hl = M.healthOf(r.open, r.late);
    return h('button', { type: 'button', class: 'acc-card', style: { '--acc': a.color }, 'aria-label': `${a.name}: ${r.open} open, ${r.late} late, ${pct}% done`, onclick: () => ctx.filterAccount(a.id || '__none') },
      h('span', { class: 'acc-top' }, h('i', { class: 'acc-sw' }), h('b', { dir: 'auto' }, a.name)),
      h('span', { class: 'acc-pct' }, h('b', {}, `${pct}%`), h('small', {}, 'done')),
      // Done from the left, then what is in progress and waiting; the grey rest is still to do.
      h('span', { class: 'acc-bar', title: `${r.done} done, ${r.doing} in progress, ${r.waiting} waiting, ${r.todo} to do` },
        ...[['done', r.done], ['doing', r.doing], ['waiting', r.waiting]].map(([k, n]) => (n ? h('i', { class: `is-${k}`, style: { width: `${all ? (n / all) * 100 : 0}%` } }) : null))),
      h('span', { class: 'acc-nums' }, h('span', {}, h('b', {}, String(r.open)), ' open'), r.late ? h('span', { class: 'is-late' }, h('b', {}, String(r.late)), ' late') : null, h('span', {}, h('b', {}, String(r.done)), ' done')),
      h('span', { class: `acc-health is-${hl}` }, h('i', {}), M.HEALTH_LABEL[hl]));
  };
  const accounts = accRows.length ? h('section', { class: 'acc-sec', 'aria-label': 'Accounts' },
    h('header', { class: 'sec-head' }, h('h2', {}, 'Accounts'), h('small', {}, `${accRows.length}`)),
    h('div', { class: 'acc-cards' }, accRows.map(accCard))) : null;

  // What needs you first: late tasks, then today's.
  const g = M.todayGroups(tasks, t0);
  const need = [...g.overdue, ...g.dueToday];
  const attention = panel('Needs attention', need.length ? String(need.length) : '',
    need.length
      ? h('div', { class: 'rows' }, need.slice(0, 6).map((t) => ctx.row(t, { showAccount: true })))
      : h('div', { class: 'calm' }, ring('done', 30), h('p', {}, 'Nothing is late and nothing is due today.')),
    need.length > 6 ? [`See all ${need.length}`, () => ctx.goList('today')] : null, 'alert');

  // The next 7 days as columns. Today is the red one.
  const maxDay = Math.max(1, ...o.days.map((d) => d.count));
  const dueSoon = o.days.reduce((n, d) => n + d.count, 0);
  const week = h('div', { class: 'cols7' }, o.days.map((d, i) => {
    const dt = M.parseYmd(d.date);
    return h('button', { type: 'button', class: `colc${i === 0 ? ' is-today' : ''}${d.weekend ? ' is-weekend' : ''}`, 'aria-label': `${M.fmtDate(d.date)}: ${d.count} due`, onclick: () => ctx.goCalendar(d.date) },
      h('span', { class: 'colc-v' }, d.count ? String(d.count) : ''),
      h('span', { class: 'colc-track' }, h('i', { style: { height: `${Math.round((d.count / maxDay) * 100)}%` } })),
      h('span', { class: 'colc-l' }, i === 0 ? 'Today' : DOW[dt.getDay()]),
      h('span', { class: 'colc-s' }, String(dt.getDate())));
  }));

  // Created and finished per week, side by side.
  const maxW = Math.max(1, ...o.weeks.map((w) => Math.max(w.count, w.created)));
  const trend = o.weeks.some((w) => w.count || w.created)
    ? panel('Created and finished', 'Last 6 weeks', h('div', {},
      h('div', { class: 'cols7 is-weeks' }, o.weeks.map((w, i) => {
        const last = i === o.weeks.length - 1;
        const dt = M.parseYmd(w.from);
        return h('div', { class: `colc${last ? ' is-now' : ''}`, 'aria-label': `Week of ${M.fmtDate(w.from, { weekdayName: false })}: ${w.created} created, ${w.count} finished` },
          h('span', { class: 'pair' },
            h('span', { class: 'pair-col is-new' }, h('small', {}, w.created ? String(w.created) : ''), h('i', { style: { height: `${Math.round((w.created / maxW) * 100)}%` } })),
            h('span', { class: 'pair-col is-done' }, h('small', {}, w.count ? String(w.count) : ''), h('i', { style: { height: `${Math.round((w.count / maxW) * 100)}%` } }))),
          h('span', { class: 'colc-l' }, last ? 'This week' : `${dt.getDate()} ${MONTH_NAMES[dt.getMonth()].slice(0, 3)}`));
      })),
      h('div', { class: 'legend-row' }, h('span', {}, h('i', { class: 'sw is-new' }), 'Created'), h('span', {}, h('i', { class: 'sw is-done' }), 'Finished'))), null, 'check')
    : null;

  // Open tasks by status.
  const parts = [
    { key: 'todo', label: 'To do', value: o.todo, color: STATUS_COLOR.todo },
    { key: 'doing', label: 'In progress', value: o.doing, color: STATUS_COLOR.doing },
    { key: 'waiting', label: 'Waiting', value: o.waiting, color: STATUS_COLOR.waiting },
  ];
  const status = h('div', { class: 'donut-wrap' }, donut(parts, { value: o.open, label: 'open' }),
    h('div', { class: 'legend' }, parts.map((p) => h('button', { type: 'button', class: 'leg', onclick: () => ctx.go('board', { col: p.key }) },
      h('i', { class: 'sw', style: { background: p.color } }), h('span', {}, p.label), h('b', {}, String(p.value)),
      h('small', {}, o.open ? `${Math.round((p.value / o.open) * 100)}%` : '0%')))));

  // Workload: each person's open tasks, split by status. "Me" stands for tasks assigned to nobody else.
  const people = M.breakdown(tasks, (x) => (x.assignee || '').trim(), t0).filter((r) => r.open)
    .sort((a, b) => (b.key === '') - (a.key === '') || b.open - a.open || a.key.localeCompare(b.key));
  const maxP = Math.max(1, ...people.map((r) => r.open));
  const seg = (n, cls) => (n ? h('i', { class: `wl-${cls}`, style: { width: `${(n / maxP) * 100}%` } }) : null);
  const workload = people.length
    ? panel('Workload by person', `${people.length} ${people.length === 1 ? 'person' : 'people'}`, h('div', {},
      h('div', { class: 'hbars' }, people.map((r) => {
        const name = r.key || 'Me';
        return h('button', { type: 'button', class: 'hbar wl-row', onclick: () => (r.key ? ctx.search(r.key) : ctx.goList('all')), 'aria-label': `${name}: ${r.open} open (${r.todo} to do, ${r.doing} in progress, ${r.waiting} waiting)${r.late ? `, ${r.late} late` : ''}` },
          h('span', { class: 'hbar-l', dir: 'auto' }, avatar(name), h('span', { class: 'hbar-name' }, name)),
          h('span', { class: 'hbar-track wl-track' }, seg(r.todo, 'todo'), seg(r.doing, 'doing'), seg(r.waiting, 'waiting')),
          h('span', { class: 'hbar-n' }, String(r.open), r.late ? h('small', {}, `${r.late} late`) : null));
      })),
      h('div', { class: 'legend-row' }, parts.map((p) => h('span', {}, h('i', { class: 'sw', style: { background: p.color } }), p.label)))), null, 'user')
    : null;

  // What happened lately, across all tasks.
  const recent = M.recentActivity(tasks, 6);
  const activity = recent.length ? panel('Recent activity', '', h('div', { class: 'acts' }, recent.map(({ task, u }) => {
    const files = (u.files || []).length;
    const what = u.kind === 'status' ? M.statusLine(u, task)
      : u.text ? u.text.replace(/\s+/g, ' ') : `Attached ${plural(files, 'file', 'files')}`;
    const mark = u.kind === 'status' ? ring(u.text, 18) : icon(files && !u.text ? 'clip' : 'note', 16);
    return h('button', { type: 'button', class: 'act', onclick: () => ctx.openTask(task.id) },
      h('span', { class: `act-ic${u.kind === 'status' ? ' is-status' : ''}` }, mark),
      h('span', { class: 'act-b' }, h('b', { dir: 'auto' }, task.title || 'Untitled'), h('span', { dir: 'auto' }, what)),
      h('time', {}, M.ago(u.at)));
  })), null, 'clock') : null;

  root.replaceChildren(hero, kpis, ...(accounts ? [accounts] : []), h('div', { class: 'home-grid' },
    h('div', { class: 'home-main' }, attention, panel('Next 7 days', dueSoon ? `${dueSoon} due` : 'Nothing due', week, null, 'calendar'), trend),
    h('div', { class: 'home-side' }, panel('Open tasks by status', '', status, null, 'grid'), workload, activity)));
}

function welcome(ctx) {
  const hint = (ic, title, text) => h('li', {}, icon(ic, 22), h('span', {}, h('b', {}, title), text));
  return h('div', { class: 'welcome' },
    clipboardArt(),
    h('h2', {}, 'Your list is empty'),
    h('p', {}, 'Add your first task. Give it a due date, a priority and a person, and it shows here, on the board and in the calendar.'),
    h('button', { type: 'button', class: 'btn btn-red btn-lg', onclick: () => ctx.newTask({}) }, icon('plus', 20), 'New task'),
    h('ul', { class: 'hints' },
      hint('board', 'Board', 'Move a card from To do to Done.'),
      hint('calendar', 'Calendar', 'See what is due each day.'),
      hint('clip', 'Files', 'Attach emails, Word files and photos.')));
}

/* ---------- board ---------- */

const COLS = [['todo', 'To do'], ['doing', 'In progress'], ['waiting', 'Waiting'], ['done', 'Done']];
let boardJump = null;   // the column the switcher is scrolling to, for a short while
const DONE_DAYS = 14;

export function renderBoard(root, ctx) {
  const tasks = ctx.tasks();
  const cutoff = Date.now() - DONE_DAYS * 86400000;
  const items = {
    todo: tasks.filter((t) => t.status === 'todo').sort(M.cmpOpen),
    doing: tasks.filter((t) => t.status === 'doing').sort(M.cmpOpen),
    waiting: tasks.filter((t) => t.status === 'waiting').sort((a, b) => (a.statusAt || 0) - (b.statusAt || 0)),
    done: tasks.filter((t) => t.status === 'done' && (t.doneAt || 0) >= cutoff).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)).slice(0, 30),
  };
  const old = root.querySelector('.board');
  const keepX = old ? old.scrollLeft : null;
  const board = h('div', { class: 'board' }, COLS.map(([key, title]) => column(key, title, items[key], ctx)));
  // A tap on the switcher scrolls smoothly. If a sync redraws the board meanwhile, the
  // new board goes straight to that column instead of stopping halfway.
  const jump = (key, smooth) => {
    const el = board.querySelector(`.bcol[data-status="${key}"]`);
    if (!el) return;
    if (smooth) boardJump = { key, until: Date.now() + 1500 };
    board.scrollTo({ left: el.offsetLeft, behavior: smooth ? 'smooth' : 'auto' });
  };
  const seg = h('div', { class: 'bseg' }, COLS.map(([key, title]) => h('button', { type: 'button', class: 'bseg-b', dataset: { col: key }, onclick: () => jump(key, true) }, title, h('small', {}, String(items[key].length)))));
  const mark = () => {
    let best = COLS[0][0], dist = Infinity;
    for (const col of board.children) { const d = Math.abs(col.offsetLeft - board.scrollLeft); if (d < dist) { dist = d; best = col.dataset.status; } }
    for (const b of seg.children) b.classList.toggle('is-on', b.dataset.col === best);
  };
  board.addEventListener('scroll', mark, { passive: true });
  root.replaceChildren(seg, board);
  if (ctx.ui.boardCol) { jump(ctx.ui.boardCol, false); ctx.ui.boardCol = null; }
  else if (boardJump && Date.now() < boardJump.until) jump(boardJump.key, false);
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
  const col = h('section', { class: 'bcol', dataset: { status: key }, 'aria-label': `${title}: ${items.length}` },
    h('header', { class: 'bcol-h' }, h('i', { class: 'bcol-dot', style: { background: STATUS_COLOR[key] } }), h('h2', {}, title), h('small', {}, String(items.length))), body, foot);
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
  const notes = M.noteCount(t), files = M.taskFiles(t).length;
  const who = (t.assignee || '').trim();
  const waitOn = (t.waitingOn || '').trim();
  const meta = [dueBadge(t), prioChip(t), progressBit(t)].filter(Boolean);
  if (t.status === 'waiting' && waitOn) meta.push(h('span', { class: 'tag', dir: 'auto' }, icon('clock', 14), waitOn));
  if (t.repeat && !done) meta.push(h('span', { class: 'tag', title: M.REPEATS[t.repeat] }, icon('repeat', 14)));
  if (notes) meta.push(h('span', { class: 'tag', title: 'Updates' }, icon('note', 14), String(notes)));
  if (files) meta.push(h('span', { class: 'tag', title: 'Files' }, icon('clip', 14), String(files)));
  if (done && t.doneAt) meta.push(h('span', { class: 'tag' }, `Done ${M.fmtDate(M.ymd(new Date(t.doneAt)), { weekdayName: false })}`));
  const el = h('article', { class: `card${done ? ' is-done' : ''}`, dataset: { id: t.id }, style: { '--acc': acc ? acc.color : '#BEC4C9' } },
    h('div', { class: 'card-top' },
      h('button', { type: 'button', class: 'ring-btn', 'aria-label': done ? `Mark not done: ${t.title}` : `Mark done: ${t.title}`, onclick: (e) => ctx.toggleDone(t.id, e.currentTarget.closest('.card')) }, ring(t.status)),
      h('button', { type: 'button', class: 'card-main', onclick: () => ctx.openTask(t.id) },
        h('span', { class: 'card-title', dir: 'auto' }, t.title || 'Untitled'),
        acc ? h('span', { class: 'card-acc', dir: 'auto' }, h('i', { class: 'sw', style: { background: acc.color } }), acc.name) : null),
      h('button', { type: 'button', class: 'icon-btn is-sm card-more', 'aria-label': `Move: ${t.title}`, onclick: (e) => moveMenu(e.currentTarget, t, ctx) }, icon('more', 20))),
    meta.length || who ? h('div', { class: 'card-meta' }, meta, who ? avatar(who) : null) : null);
  if (ctx.canDrag()) {
    el.draggable = true;
    el.addEventListener('dragstart', (e) => { ctx.drag.id = t.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.title || ''); el.classList.add('is-drag'); });
    el.addEventListener('dragend', () => { ctx.drag.id = null; el.classList.remove('is-drag'); for (const x of document.querySelectorAll('.is-over')) x.classList.remove('is-over'); });
  }
  return el;
}

function moveMenu(anchor, t, ctx) {
  popMenu(anchor, [
    ...COLS.filter(([k]) => k !== t.status).map(([k, label]) => ({ label: `Move to ${label}`, icon: k === 'done' ? 'check' : 'right', run: () => ctx.moveTask(t.id, k) })),
    { label: 'Open task', icon: 'open', run: () => ctx.openTask(t.id) },
  ]);
}

/* ---------- calendar ---------- */

export function renderCalendar(root, ctx) {
  const cal = ctx.ui.cal;
  const t0 = M.today();
  const scope = ctx.tasks();
  const byDay = new Map();
  for (const t of scope) { if (!t.due) continue; if (!byDay.has(t.due)) byDay.set(t.due, []); byDay.get(t.due).push(t); }
  const dayList = (d) => (byDay.get(d) || []).slice().sort((a, b) => (a.status === 'done') - (b.status === 'done') || M.cmpOpen(a, b));
  const colorOf = (t) => (t.status === 'done' ? '#BEC4C9' : (ctx.accountById(t.account) || {}).color || '#7F878D');
  const cur = M.parseYmd(cal.cursor);
  const weekStart = M.startOfWeek(cal.cursor);
  const title = cal.mode === 'month'
    ? `${MONTH_NAMES[cur.getMonth()]} ${cur.getFullYear()}`
    : `${M.fmtDate(weekStart, { weekdayName: false })} to ${M.fmtDate(M.addDays(weekStart, 6), { weekdayName: false })}`;
  const step = (dir) => {
    cal.cursor = cal.mode === 'month' ? M.ymd(new Date(cur.getFullYear(), cur.getMonth() + dir, 1)) : M.addDays(cal.cursor, 7 * dir);
    ctx.redraw();
  };
  const unit = cal.mode === 'month' ? 'month' : 'week';
  const tl = cal.mode === 'timeline';
  let chart = null;
  const bar = h('div', { class: `cal-bar${tl ? ' is-tl' : ''}` },
    tl ? null : h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Previous ${unit}`, onclick: () => step(-1) }, icon('left', 22)),
    h('h2', { class: 'cal-title' }, tl ? 'Timeline' : title),
    tl ? null : h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Next ${unit}`, onclick: () => step(1) }, icon('right', 22)),
    h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { if (tl) { if (chart) chart.toToday(true); return; } cal.cursor = t0; cal.sel = t0; ctx.redraw(); } }, 'Today'),
    h('div', { class: 'seg2', role: 'group', 'aria-label': 'Calendar view' }, [['month', 'Month'], ['week', 'Week'], ['timeline', 'Timeline']].map(([m, label]) =>
      h('button', { type: 'button', class: `seg2-b${cal.mode === m ? ' is-on' : ''}`, 'aria-pressed': cal.mode === m ? 'true' : 'false', dataset: { mode: m },
        onclick: () => { if (cal.mode === m) return; cal.mode = m; cal.cursor = cal.sel; ctx.saveUi(); ctx.redraw(); } }, label))));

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
      DOW.map((d, i) => h('div', { class: `cal-dow${i >= 5 ? ' is-weekend' : ''}` }, d)),
      grid.days.map((d) => {
        const list = dayList(d);
        const open = list.filter((t) => t.status !== 'done').length;
        const cls = ['cday', d < grid.first || d > grid.last ? 'is-other' : '', d === t0 ? 'is-today' : '', d === cal.sel ? 'is-sel' : '', M.isWorkday(d) ? '' : 'is-weekend'].filter(Boolean).join(' ');
        const cell = h('div', { class: cls, role: 'button', tabindex: '0', dataset: { date: d }, 'aria-label': `${M.fmtDate(d)}: ${open} due`, 'aria-pressed': d === cal.sel ? 'true' : 'false',
          onclick: () => pick(d), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(d); } } },
          h('span', { class: 'cday-n' }, String(M.parseYmd(d).getDate())),
          h('span', { class: 'cday-chips' },
            list.slice(0, 3).map((t) => draggable(h('span', { class: `cchip${t.status === 'done' ? ' is-done' : ''}${t.status !== 'done' && d < t0 ? ' is-late' : ''}`, dir: 'auto', title: t.title, style: { borderLeftColor: colorOf(t) } }, t.title || 'Untitled'), t)),
            list.length > 3 ? h('span', { class: 'cmore' }, `+${list.length - 3} more`) : null),
          h('span', { class: 'cday-dots' }, list.slice(0, 4).map((t) => h('i', { class: 'cdot', style: { background: colorOf(t) } })), list.length > 4 ? h('small', {}, `+${list.length - 4}`) : null));
        dropTarget(cell, d);
        return cell;
      }));
    const sel = dayList(cal.sel);
    const sd = M.parseYmd(cal.sel);
    const openSel = sel.filter((t) => t.status !== 'done').length;
    const side = h('section', { class: 'cpanel' },
      h('header', { class: 'cpanel-h' },
        h('div', {}, h('h2', {}, `${DAY_NAMES[sd.getDay()]} ${sd.getDate()} ${MONTH_NAMES[sd.getMonth()]}`), h('small', {}, sel.length ? `${plural(openSel, 'task', 'tasks')} due` : 'Nothing due')),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: () => ctx.newTask({ due: cal.sel }) }, icon('plus', 16), 'Add task')),
      sel.length ? h('div', { class: 'rows' }, sel.map((t) => ctx.row(t, { showAccount: true }))) : h('p', { class: 'muted pad' }, 'Nothing is due on this day. Use Add task to plan something for it.'));
    body = h('div', { class: 'cal-wrap' }, month, side);
  } else {
    body = h('div', { class: 'week' }, [0, 1, 2, 3, 4, 5, 6].map((i) => {
      const d = M.addDays(weekStart, i);
      const list = dayList(d);
      const col = h('section', { class: `wday${d === t0 ? ' is-today' : ''}${M.isWorkday(d) ? '' : ' is-weekend'}`, dataset: { date: d }, 'aria-label': `${M.fmtDate(d)}: ${list.length} tasks` },
        h('header', { class: 'wday-h' }, h('b', {}, d === t0 ? 'Today' : DOW[i]), h('span', {}, String(M.parseYmd(d).getDate())),
          h('button', { type: 'button', class: 'icon-btn is-sm', 'aria-label': `Add a task on ${M.fmtDate(d)}`, onclick: () => ctx.newTask({ due: d }) }, icon('plus', 18))),
        list.length ? h('div', { class: 'rows' }, list.map((t) => draggable(ctx.row(t, { showAccount: true }), t))) : h('p', { class: 'wday-empty' }, 'No tasks'));
      dropTarget(col, d);
      return col;
    }));
  }

  // Open tasks that have no date yet, so they are not forgotten.
  const noDate = scope.filter((t) => !t.due && t.status !== 'done').sort(M.cmpOpen);
  let nd = null;
  if (noDate.length && !tl) {   // the timeline has its own list of tasks with no dates
    nd = h('details', { class: 'nodate' }, h('summary', {}, 'No due date yet', h('small', {}, String(noDate.length))),
      h('div', { class: 'rows' }, noDate.map((t) => draggable(ctx.row(t, { showAccount: true }), t))));
    nd.open = !!cal.nd;
    nd.addEventListener('toggle', () => { cal.nd = nd.open; });
  }
  root.replaceChildren(bar, body, ...(nd ? [nd] : []));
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
  const NW = phone ? 0 : 288;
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
      return { label: name || 'Me', lead: avatar(name || 'Me'), color: name ? faceColor(name) : 'var(--slate)', pre: name ? { assignee: name } : {} };
    }
    if (by === 'status') return { label: M.STATUS_LABEL[key], lead: ring(key, 16), color: STATUS_COLOR[key], pre: key === 'done' ? null : { status: key } };
    const acc = ctx.accountById(key);
    return { label: acc ? acc.name : 'No account', lead: h('i', { class: 'sw', style: { background: acc ? acc.color : '#BEC4C9' } }), color: acc ? acc.color : '#BEC4C9', pre: { account: key } };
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

  function nameBtn(t) { return h('button', { type: 'button', class: 'gt-name', onclick: () => ctx.openTask(t.id) }, ring(t.status, 18), h('span', { dir: 'auto' }, t.title || 'Untitled')); }

  function ganttRow(t) {
    const sp = M.spanOf(t);
    const done = t.status === 'done';
    const late = !done && !!(t.due && t.due < t0);
    const from = clamp(sp.from), to = clamp(sp.to);
    const pct = done ? 100 : M.progressOf(t);
    const label = `${t.title}: ${spanText(sp)}, ${M.STATUS_LABEL[t.status]}${pct && !done ? `, ${pct}%` : ''}${late ? ', late' : ''}`;
    const one = sp.kind !== 'bar';
    const mark = one
      ? h('button', { type: 'button', class: `gt-pin s-${t.status}${late ? ' is-late' : ''}`, style: { left: `${x(from) + DW / 2 - 8}px` }, 'aria-label': label, title: label, dataset: { id: t.id } })
      : h('button', { type: 'button', class: `gt-bar s-${t.status}${late ? ' is-late' : ''}${sp.odd ? ' is-odd' : ''}`, 'aria-label': label, title: label, dataset: { id: t.id },
        style: { left: `${x(from) + 2}px`, width: `${Math.max(6, (M.dayDiff(to, from) + 1) * DW - 4)}px`, '--pg': `${pct}%` } }, h('i', {}));
    const who = (t.assignee || '').trim();
    const tag = h('span', { class: 'gt-tag', style: { left: `${x(to) + DW + (one ? 0 : 2)}px` } }, who ? avatar(who) : null, h('span', {}, spanText(sp)), pct && !done ? h('b', {}, `${pct}%`) : null);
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
    h('div', { class: 'seg2', role: 'group', 'aria-label': label }, opts.map(([v, text]) =>
      h('button', { type: 'button', class: `seg2-b${cur === v ? ' is-on' : ''}`, 'aria-pressed': cur === v ? 'true' : 'false', dataset: { [attr]: v }, onclick: () => { if (cur !== v) pick(v); } }, text))));
  const tools = h('div', { class: 'gt-tools' },
    seg('Zoom', ZOOMS, zoom, 'zoom', (v) => { cal.zoom = v; cal.gx = undefined; ctx.saveUi(); ctx.redraw(); }),
    seg('Group by', GROUPS, by, 'group', (v) => { cal.group = v; cal.gy = 0; ctx.saveUi(); ctx.redraw(); }),
    h('button', { type: 'button', class: `chip gt-done${showDone ? ' is-on' : ''}`, 'aria-pressed': showDone ? 'true' : 'false', onclick: () => { cal.done = !showDone; ctx.saveUi(); ctx.redraw(); } },
      icon('check', 15), 'Finished'));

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
