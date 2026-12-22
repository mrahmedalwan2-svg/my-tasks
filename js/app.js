// app.js: everything you see and tap. It reads the tasks from store.js, draws the frame
// (the top bar, the dark band, the account filter), the list and the task page, and sends
// every change back to the store. The Today screen is drawn in today.js, and the board, the
// calendar and the timeline in views.js.

import * as M from './model.js';
import * as store from './store.js';
import { S } from './store.js';
import { h, icon, dayIcon, statusBox, openLayer, closeLayer, layerCount, openSheet, ask, popMenu, toast, copyText, saveBlob, linkify, debounce } from './dom.js';
import { renderAgenda, renderSummary, loadChart, welcome, longDate, shortDate } from './today.js';
import { lineOf } from './agenda.js';
import { renderBoard, renderCalendar, calendarBand, boardItems, showColumn, COLS, DONE_DAYS } from './views.js';
import { prioMark, dueMark, progressText, progressMark, lateText, swatch, plural, OWNER, STATUS_COLOR, NO_ACCOUNT } from './parts.js';
import * as fix from './correct.js';
import * as remind from './reminders.js';
import * as brand from './brand.js';
import * as Q from './smart.js';
import { openPalette } from './cmdk.js';
import { dateBox, accountBox, dueTag } from './fields.js';

const VERSION = '5.0';
const $ = (id) => document.getElementById(id);
const UI_KEY = 'mytasks.ui';
const WIDE = window.matchMedia('(min-width: 960px)');   // a computer: tabs in the band, accounts in a row
const wide = () => WIDE.matches;
const touch = () => window.matchMedia('(pointer: coarse)').matches;

function loadUi() { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch (e) { return {}; } }
const saved = loadUi();
// The four screens: key, name, icon (Today's icon carries the date).
const NAVS = [['home', 'Today', ''], ['board', 'Board', 'board'], ['calendar', 'Calendar', 'calendar'], ['list', 'List', 'list']];
const ui = {
  nav: NAVS.some((n) => n[0] === saved.nav) ? saved.nav : 'home',
  view: ['all', 'waiting', 'done'].includes(saved.view) ? saved.view : 'all',
  pane: 'tasks',            // the Today screen on a phone: its tasks, or the summary
  account: typeof saved.account === 'string' ? saved.account : '',
  lastAccount: typeof saved.lastAccount === 'string' ? saved.lastAccount : '',
  cal: { mode: ['week', 'timeline'].includes(saved.calMode) ? saved.calMode : 'month', cursor: M.today(), sel: M.today(), nd: false,
    zoom: typeof saved.tlZoom === 'string' ? saved.tlZoom : 'day', group: typeof saved.tlGroup === 'string' ? saved.tlGroup : 'account', done: saved.tlDone === true },
  boardCol: null, navBack: null,
  groupBy: ['account', 'status', 'priority', 'due'].includes(saved.groupBy) ? saved.groupBy : 'account',
  fold: saved.fold && typeof saved.fold === 'object' ? saved.fold : {},
  q: '', open: null, arch: null, older: null, flash: null,
};
function saveUi() { try { localStorage.setItem(UI_KEY, JSON.stringify({ nav: ui.nav, view: ui.view, account: ui.account, lastAccount: ui.lastAccount, calMode: ui.cal.mode, tlZoom: ui.cal.zoom, tlGroup: ui.cal.group, tlDone: ui.cal.done, groupBy: ui.groupBy, fold: ui.fold })); } catch (e) { /* private mode */ } }

// A phone can close the page while you look something up in another app, and an update of the app
// loads it again. So the update you were typing stays on this device until you add it, per task,
// and the task that was open is opened again.
const DRAFTS = 'mytasks.drafts', OPEN = 'mytasks.open';
const drafts = {
  all() { try { const x = JSON.parse(localStorage.getItem(DRAFTS)); return x && typeof x === 'object' ? x : {}; } catch (e) { return {}; } },
  get(id) { const v = this.all()[id]; return typeof v === 'string' ? v : ''; },
  set(id, text) {
    const x = this.all();
    x[id] = text;
    for (const k of Object.keys(x)) { const t = S.data.tasks[k]; if (!x[k] || !t || t.gone) delete x[k]; }
    try { if (Object.keys(x).length) localStorage.setItem(DRAFTS, JSON.stringify(x)); else localStorage.removeItem(DRAFTS); } catch (e) { /* private mode */ }
  },
};
const lastOpen = {
  get() { try { return sessionStorage.getItem(OPEN) || ''; } catch (e) { return ''; } },
  set(id) { try { if (id) sessionStorage.setItem(OPEN, id); else sessionStorage.removeItem(OPEN); } catch (e) { /* private mode */ } },
};
let D = null;               // the task page that is open: its fields and state

/* ---------- small lookups ---------- */

const accounts = () => S.data.settings.accounts;
const accountById = (id) => accounts().find((a) => a.id === id) || null;
const accountName = (id) => (accountById(id) || {}).name || 'No account';
const knownAccount = (t) => (accountById(t.account) ? t.account : '');
const allTasks = () => M.liveTasks(S.data);
function scopeTasks() {
  const all = allTasks();
  if (!ui.account) return all;
  return all.filter((t) => knownAccount(t) === (ui.account === '__none' ? '' : ui.account));
}
const searchHits = () => allTasks().filter((t) => M.matches(t, ui.q, accountName(t.account)));
function people() {
  const set = new Map();
  for (const t of allTasks()) for (const raw of [t.waitingOn, t.assignee]) { const n = (raw || '').trim(); if (n && !set.has(n.toLowerCase())) set.set(n.toLowerCase(), n); }
  return [...set.values()].sort((a, b) => a.localeCompare(b));
}

/* ---------- the top bar ---------- */

function renderSync() {
  const labels = {
    local: ['This device only', 'is-local'], syncing: [S.lastSync ? 'Synced' : 'Loading', S.lastSync ? 'is-ok' : 'is-busy'], idle: ['Synced', 'is-ok'],
    saving: ['Saving', 'is-busy'], offline: ['Offline', 'is-warn'], auth: ['Sign in again', 'is-bad'], error: ['Sync problem', 'is-bad'],
  };
  const [text, cls] = labels[S.state] || labels.idle;
  const btn = $('sync-btn');
  btn.className = `sync ${cls}`;
  btn.querySelector('.sync-text').textContent = text;
  btn.setAttribute('aria-label', `Sync status: ${text}`);
}

function renderNav() {
  const btn = ([key, label, ic], n) => h('button', { type: 'button', class: `nav-b${ui.nav === key ? ' is-on' : ''}`, 'aria-current': ui.nav === key ? 'page' : null, dataset: { nav: key }, onclick: () => go(key) },
    n ? (ic ? icon(ic, 24) : dayIcon(new Date().getDate(), 24)) : null, h('span', {}, label));
  $('top-nav').replaceChildren(...NAVS.map((n) => btn(n, 0)));
  const tabs = NAVS.map((n) => btn(n, 1));
  tabs.splice(2, 0, $('fab'));
  $('tabbar').replaceChildren(...tabs);
  for (const [key] of NAVS) $(`view-${key}`).hidden = ui.nav !== key;
}

/* ---------- the dark band: the screen's name, where things stand, its tabs and buttons ---------- */

const words = (list) => list.map(([n, text]) => (n ? `${n} ${text}` : '')).filter(Boolean).join(', ');

function bandOf() {
  const tasks = scopeTasks();
  if (ui.q.trim()) { const n = searchHits().length; return { title: 'Search', line: `${n ? plural(n, 'task') : 'No task'} for "${ui.q.trim()}".` }; }
  if (ui.nav === 'home') {
    const t0 = M.today();
    const title = [h('span', { class: 'd-long' }, longDate(t0)), h('span', { class: 'd-short' }, shortDate(t0))];
    if (!allTasks().length) return { title, line: 'Nothing here yet.' };
    const l = lineOf(tasks, t0);
    return {
      title, line: [l.due, ' ', l.late ? h('b', { class: 'late' }, l.late) : l.calm, l.done ? [' ', h('span', { class: 'nw' }, l.done)] : null].flat(),
      tabs: wide() ? [] : [['tasks', 'Tasks'], ['summary', 'Summary']].map(([v, label]) => ({ attr: 'pane', value: v, label, on: ui.pane === v, run: () => { ui.pane = v; renderBand(); renderView(); } })),
      chart: loadChart(ctx, wide() ? 14 : 7),
    };
  }
  if (ui.nav === 'board') {
    const items = boardItems(tasks);
    return {
      title: 'Board', line: `${words([[items.todo.length, 'to do'], [items.doing.length, 'in progress'], [items.waiting.length, 'waiting'], [items.done.length, wide() ? `done in the last ${DONE_DAYS} days` : 'done']]) || 'No tasks'}.`,
      tabs: wide() ? [] : COLS.map(([key, label]) => ({ attr: 'col', value: key, label, n: items[key].length, on: false, run: () => showColumn(key) })),
    };
  }
  if (ui.nav === 'calendar') {
    return { ...calendarBand(ctx), tabs: [['month', 'Month'], ['week', 'Week'], ['timeline', 'Timeline']].map(([m, label]) => ({ attr: 'mode', value: m, label, on: ui.cal.mode === m, run: () => { ui.cal.mode = m; ui.cal.cursor = ui.cal.sel; saveUi(); renderBand(); renderView(); } })) };
  }
  const c = M.counts(tasks);
  const done = tasks.length - c.open;
  return {
    title: 'All tasks', line: `${words([[c.open, 'open'], [done, 'done']]) || 'No tasks'}.`,
    tabs: [['all', 'Open', c.open], ['waiting', 'Waiting', c.waiting], ['done', 'Done', done]].map(([v, label, n]) => ({ attr: 'view', value: v, label, n, on: ui.view === v, run: () => { ui.navBack = null; clearSearch(); ui.view = v; saveUi(); renderAll(); } })),
  };
}

function renderBand() {
  const b = bandOf();
  const big = wide();
  const parts = (x) => (Array.isArray(x) ? x : [x]);
  $('view-title').replaceChildren(...parts(b.title));
  $('today-line').replaceChildren(...parts(b.line).filter(Boolean));
  const tabs = (b.tabs || []).map((t) => h('button', { type: 'button', role: 'tab', class: `tab${t.on ? ' is-on' : ''}`, 'aria-selected': t.on ? 'true' : 'false', dataset: { [t.attr]: t.value }, onclick: t.run },
    t.label, t.n ? h('small', {}, String(t.n)) : null));
  $('band-x').replaceChildren(...[b.chart, big ? b.tools : null, big && tabs.length ? h('div', { class: 'stabs is-band', role: 'tablist' }, tabs) : null].filter(Boolean));
  $('screen-tabs').replaceChildren(...(big ? [] : tabs));
  $('tab-x').replaceChildren(...(!big && b.tools ? [b.tools] : []));
  $('band').classList.toggle('has-chart', !!b.chart);
  $('tabrow').hidden = !!ui.q.trim() || (!big && !tabs.length);
}

/* ---------- the account filter: a row of names on a computer, a small menu on a phone ---------- */

function pickAccount(id) { ui.account = id; saveUi(); renderAll(); }

function accountRows() {
  const open = allTasks().filter((t) => t.status !== 'done');
  const rows = [{ id: '', name: 'All accounts', n: open.length }];
  for (const a of accounts()) rows.push({ id: a.id, name: a.name, color: a.color, n: open.filter((t) => t.account === a.id).length });
  const none = open.filter((t) => !knownAccount(t)).length;
  if (none || ui.account === '__none') rows.push({ id: '__none', name: 'No account', color: NO_ACCOUNT, n: none });
  return rows;
}

function renderAccounts() {
  const rows = accountRows();
  $('acct-chips').replaceChildren(...rows.map((r) => h('button', { type: 'button', class: `atab${ui.account === r.id ? ' is-on' : ''}`, 'aria-pressed': ui.account === r.id ? 'true' : 'false', dataset: { account: r.id }, onclick: () => pickAccount(r.id) },
    h('span', { dir: 'auto' }, r.name), r.n ? h('small', {}, String(r.n)) : null)));
  const cur = rows.find((r) => r.id === ui.account) || rows[0];
  const btn = $('acct-pick');
  btn.classList.toggle('is-on', !!cur.id);
  btn.hidden = !!ui.q.trim();
  btn.setAttribute('aria-label', `Account: ${cur.name}`);
  btn.replaceChildren(...(cur.id ? [swatch(cur.color), h('span', { dir: 'auto' }, cur.name)] : [h('span', { class: 'ap-long' }, 'All accounts'), h('span', { class: 'ap-short' }, 'Accounts')]), icon('down', 16));
}
function openAccountPick() {
  popMenu($('acct-pick'), accountRows().map((r) => ({ label: r.name, note: r.n ? String(r.n) : '', lead: r.id ? swatch(r.color) : null, on: r.id === ui.account, run: () => pickAccount(r.id) })));
}

/* ---------- messages under the band ---------- */

function renderBanner() {
  const root = $('banner');
  let node = null;
  const starters = allTasks().filter((t) => t.starter);
  if (S.state === 'auth') {
    node = banner('bad', 'GitHub needs a new token for this device. Your changes are safe here and will be sent once you reconnect.', [['Reconnect', () => openSetup()]]);
  } else if (S.state === 'error' && S.error) {
    node = banner('bad', S.error, [['Details', openSyncSheet]]);
  } else if (S.state === 'local') {
    node = banner('info', 'Tasks are saved on this device only. Connect GitHub to see them on your other devices and to attach files.', [['Connect', () => openSetup()]]);
  } else if (starters.length) {
    node = banner('info', `${starters.length} starter ${starters.length === 1 ? 'task was' : 'tasks were'} loaded from your recent work. Tick off or delete what no longer applies.`, [
      ['Keep them', () => store.mutate((d, now) => { for (const t of starters) { const x = d.tasks[t.id]; if (x && !x.gone) M.setField(x, 'starter', 0, now); } })],
      ['Remove all', async () => {
        if (await ask({ title: 'Remove the starter tasks?', text: `This deletes the ${starters.length} tasks that were loaded for you. Tasks you added yourself stay.`, ok: 'Remove', danger: true })) {
          for (const t of starters) store.deleteTask(t.id);
        }
      }],
    ]);
  }
  root.replaceChildren(...(node ? [node] : []));
}
function banner(tone, text, actions) {
  return h('div', { class: `wrap banner is-${tone}` }, h('p', {}, text),
    h('div', { class: 'banner-acts' }, actions.map(([label, run]) => h('button', { type: 'button', class: 'link-btn', onclick: run }, label))));
}

/* ---------- moving between the four screens ---------- */

function scrollTop() { window.scrollTo(0, 0); }

function go(nav, opts = {}) {
  clearSearch();
  // Pressing Calendar again comes back to today.
  if (nav === 'calendar' && ui.nav === 'calendar') { ui.cal.cursor = M.today(); ui.cal.sel = M.today(); }
  ui.nav = nav; ui.navBack = null; ui.pane = 'tasks';
  if (opts.col) ui.boardCol = opts.col;
  saveUi();
  renderAll();
  scrollTop();
}
function goList(view) {
  clearSearch();
  ui.nav = 'list'; ui.navBack = null; ui.view = view;
  saveUi();
  renderAll();
  scrollTop();
}
// Where a reminder leads: the Today screen, for every account.
function showDue() { ui.account = ''; go('home'); }
function goCalendar(date) {
  clearSearch();
  if (ui.cal.mode === 'timeline') ui.cal.mode = 'month';
  ui.nav = 'calendar'; ui.navBack = null; ui.cal.cursor = date; ui.cal.sel = date;
  saveUi();
  renderAll();
  scrollTop();
}
// A press on a day of the chart: its tasks on the Today screen, or the calendar when it has none.
function jumpTo(day) {
  if (ui.pane !== 'tasks') { ui.pane = 'tasks'; renderBand(); renderView(); }
  const el = document.querySelector(`.day[data-day="${day}"]`);
  if (!el) { goCalendar(day); return; }
  el.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
}
function filterAccount(id) {
  clearSearch();
  ui.account = id; ui.nav = 'list'; ui.navBack = null; ui.view = 'all';
  saveUi();
  renderAll();
  scrollTop();
}
function searchFor(text) {
  $('search-row').hidden = false;
  $('search-input').value = text;
  setQuery(text);
  scrollTop();
}
// Search results show in the list, whichever screen you were on. Closing the search takes you back.
function setQuery(text) {
  ui.q = text;
  if (ui.q.trim() && ui.nav !== 'list') { ui.navBack = ui.nav; ui.nav = 'list'; }
  if (!ui.q.trim() && ui.navBack) { ui.nav = ui.navBack; ui.navBack = null; }
  renderAll();
}

// What the other screens may ask of this file.
const drag = { id: null };   // the task being dragged on the board or the calendar
const ctx = {
  ui, drag,
  tasks: () => scopeTasks(), all: () => allTasks(), accounts: () => accounts(), accountById: (id) => accountById(id), knownAccount: (t) => knownAccount(t),
  row: (t, opts) => row(t, opts || {}),
  openTask: (id) => openTask(id), toggleDone: (id, el) => toggleDone(id, el), moveTask: (id, status) => setStatusOf(id, status), setDue: (id, date) => setDue(id, date),
  newTask: (pre) => openNewTask(pre), go, goList, goCalendar, filterAccount, jumpTo, search: searchFor,
  redraw: () => { renderBand(); renderView(); }, saveUi: () => saveUi(), canDrag: () => !touch(),
  setDates: (id, patch) => setDates(id, patch), hold: (on) => { if (on) holdDraw = true; else releaseDraw(); },
};

function renderView() {
  // Only the screen you are on is kept in the page.
  if (ui.nav !== 'home') { $('agenda').replaceChildren(); $('summary').replaceChildren(); }
  if (ui.nav !== 'board') $('view-board').replaceChildren();
  if (ui.nav !== 'calendar') $('view-calendar').replaceChildren();
  if (ui.nav !== 'list') $('list').replaceChildren();
  // The quick line is on the list, and on a computer on the Today screen too.
  const spot = ui.nav === 'home' && wide() ? $('add-home') : $('add-list');
  if ($('add-box').parentNode !== spot) spot.append($('add-box'));
  $('add-input').placeholder = spot === $('add-home') ? 'Add a task for today' : 'Add a task';
  $('add-list').hidden = !!ui.q.trim();
  if (ui.nav === 'home') renderToday();
  else if (ui.nav === 'board') renderBoard($('view-board'), ctx);
  else if (ui.nav === 'calendar') renderCalendar($('view-calendar'), ctx);
  else renderList();
  // A task that was just added is brought into view and marked for a moment.
  if (ui.flash) {
    const el = document.querySelector(`.view:not([hidden]) :is(.row, .card)[data-id="${CSS.escape(ui.flash)}"]`);
    ui.flash = null;
    if (el) { el.classList.add('is-new'); el.scrollIntoView({ block: 'nearest' }); }
  }
}

function renderToday() {
  const none = !allTasks().length;
  const summary = !wide() && ui.pane === 'summary';
  $('add-home').hidden = none;
  $('home').classList.toggle('is-summary', summary && !none);
  if (none) { $('agenda').replaceChildren(welcome(ctx)); $('summary').replaceChildren(); return; }
  if (summary) $('agenda').replaceChildren(); else renderAgenda($('agenda'), ctx);
  if (summary || wide()) renderSummary($('summary'), ctx); else $('summary').replaceChildren();
}

/* ---------- the list ---------- */

function sections() {
  const t0 = M.today();
  const tasks = scopeTasks();
  if (ui.q.trim()) {
    const hits = searchHits().sort((a, b) => (a.status === 'done') - (b.status === 'done') || M.cmpOpen(a, b));
    return { secs: [{ key: 'hits', title: '', items: hits }], empty: ['Nothing matches.', 'Search looks in titles, people, notes, updates and file names.'], flat: true };
  }
  if (ui.view === 'all') {
    const open = tasks.filter((t) => t.status !== 'done');
    let secs;
    if (ui.groupBy === 'status') {
      secs = [['doing', 'In progress'], ['waiting', 'Waiting'], ['todo', 'To do']].map(([k, title]) => ({ key: `s-${k}`, title, color: STATUS_COLOR[k], items: open.filter((t) => t.status === k).sort(M.cmpOpen) }));
    } else if (ui.groupBy === 'priority') {
      secs = [[1, 'High priority'], [0, 'Medium priority'], [-1, 'Low priority']].map(([p, title]) => ({ key: `p-${p}`, title, items: open.filter((t) => M.prioOf(t) === p).sort(M.cmpOpen) }));
    } else if (ui.groupBy === 'due') {
      const tom = M.addDays(t0, 1), wk = M.addDays(t0, 7);
      const byDue = (a, b) => ((a.due || '') < (b.due || '') ? -1 : (a.due || '') > (b.due || '') ? 1 : M.cmpOpen(a, b));
      secs = [
        { key: 'd-late', title: 'Late', late: true, items: open.filter((t) => t.due && t.due < t0) },
        { key: 'd-today', title: 'Today', items: open.filter((t) => t.due === t0) },
        { key: 'd-tom', title: 'Tomorrow', items: open.filter((t) => t.due === tom) },
        { key: 'd-week', title: 'Next 7 days', items: open.filter((t) => t.due > tom && t.due <= wk) },
        { key: 'd-later', title: 'Later', items: open.filter((t) => t.due > wk) },
        { key: 'd-none', title: 'No date', items: open.filter((t) => !t.due) },
      ];
      for (const sec of secs) sec.items.sort(byDue);
    } else {
      secs = accounts().map((a) => ({ key: `a-${a.id}`, title: a.name, color: a.color, items: open.filter((t) => t.account === a.id).sort(M.cmpOpen) }));
      secs.push({ key: 'a-none', title: 'No account', color: NO_ACCOUNT, items: open.filter((t) => !knownAccount(t)).sort(M.cmpOpen) });
    }
    return { secs, empty: ['No open tasks.', 'Type a name in the box above and press Add.'], grouping: true };
  }
  if (ui.view === 'waiting') {
    const groups = new Map();
    for (const t of tasks.filter((x) => x.status === 'waiting')) {
      const name = (t.waitingOn || '').trim();
      const k = name.toLowerCase();
      if (!groups.has(k)) groups.set(k, { key: `w-${k}`, title: name || 'Nobody named yet', items: [] });
      groups.get(k).items.push(t);
    }
    const secs = [...groups.values()];
    for (const s of secs) s.items.sort((a, b) => (a.statusAt || 0) - (b.statusAt || 0));
    secs.sort((a, b) => (a.items[0].statusAt || 0) - (b.items[0].statusAt || 0));
    return { secs, empty: ['You are not waiting on anyone.', 'Set a task to Waiting and name the person. It shows here until they come back to you.'], since: true };
  }
  const done = tasks.filter((t) => t.status === 'done').sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0));
  const startToday = M.parseYmd(t0).getTime();
  const weekAgo = startToday - 6 * 86400000;
  return {
    secs: [
      { key: 'd-today', title: 'Today', items: done.filter((t) => t.doneAt >= startToday) },
      { key: 'd-week', title: 'Last 7 days', items: done.filter((t) => t.doneAt < startToday && t.doneAt >= weekAgo) },
      { key: 'd-old', title: 'Earlier', items: done.filter((t) => t.doneAt < weekAgo) },
    ],
    empty: ['Nothing finished yet.', 'Tick the box beside a task when it is done.'],
  };
}

const GROUPS = [['account', 'Account'], ['status', 'Status'], ['priority', 'Priority'], ['due', 'Due']];

function renderList() {
  const { secs, empty, since, grouping, flat } = sections();
  const kids = [];
  const shown = secs.filter((s) => s.items.length);
  if (grouping && shown.length) {
    kids.push(h('div', { class: 'list-tools' }, h('span', { class: 'pick-l' }, 'Group by'),
      h('div', { class: 'pick grp', role: 'group', 'aria-label': 'Group by' }, GROUPS.map(([k, label]) =>
        h('button', { type: 'button', class: `pick-b${ui.groupBy === k ? ' is-on' : ''}`, 'aria-pressed': ui.groupBy === k ? 'true' : 'false', dataset: { group: k },
          onclick: () => { if (ui.groupBy === k) return; ui.groupBy = k; saveUi(); renderList(); } }, label)))));
  }
  // On a wide screen the list is a table. The head names its columns.
  if (shown.length) kids.push(h('div', { class: 'thead', 'aria-hidden': 'true' }, ['Task', 'Account', ui.view === 'done' && !flat ? 'Finished' : 'Due', 'Priority', 'Status', 'Assigned to', 'Progress'].map((x) => h('span', {}, x))));
  const byAccount = !!grouping && ui.groupBy === 'account';
  $('list').classList.toggle('by-account', byAccount);
  for (const s of shown) {
    const key = `${ui.view}:${s.key}`;
    const folded = !flat && !!ui.fold[key];
    if (!flat) {
      kids.push(h('h2', { class: `sec-h${s.late ? ' is-late' : ''}${folded ? ' is-folded' : ''}`, dataset: { sec: s.key } },
        h('button', { type: 'button', class: 'sec-fold', 'aria-expanded': folded ? 'false' : 'true', title: folded ? 'Show these tasks' : 'Hide these tasks',
          onclick: () => { if (ui.fold[key]) delete ui.fold[key]; else ui.fold[key] = true; saveUi(); renderList(); } },
        icon('down', 14), s.color ? swatch(s.color) : null, h('span', { dir: 'auto' }, s.title), h('small', {}, String(s.items.length)))));
    }
    // In the table every second row of a group is grey.
    if (!folded) s.items.forEach((t, i) => { const el = row(t, { last: true, since, account: !byAccount }); if (i % 2) el.classList.add('is-alt'); kids.push(el); });
  }
  if (!shown.length) kids.push(h('div', { class: 'empty' }, h('p', { class: 'empty-t' }, empty[0]), h('p', {}, empty[1])));
  if (ui.view === 'done' && !flat) kids.push(olderBlock());
  $('list').replaceChildren(...kids);
}

// One task as a row: on the Today screen, in the list, in a day of the calendar and in search
// results. On a phone the details sit in one grey line under the title; where the rows are
// wide enough they get columns of their own (see "rows" in css/app.css).
// due: show the date (a day of the Today screen says it already). account: name the account.
// last: show the latest update. since: say how long you have been waiting.
function row(t, { due = true, account = true, last = false, since = false } = {}) {
  const acc = account ? accountById(t.account) : null;
  const done = t.status === 'done';
  const who = (t.assignee || '').trim();
  const waitOn = (t.waitingOn || '').trim();
  const files = M.taskFiles(t).length;
  const note = last ? M.lastNote(t) : null;
  const span = (text, cls) => h('span', { class: cls || null, dir: 'auto' }, text);
  // First what has a column of its own on a wide screen, then the rest.
  const cols = [acc ? h('span', { class: 's-acc', dir: 'auto' }, swatch(acc.color), acc.name) : null, who ? span(who) : null, progressText(t) ? span(progressText(t), 'nw') : null].filter(Boolean);
  const days = t.statusAt ? Math.max(0, Math.floor((Date.now() - t.statusAt) / 86400000)) : 0;
  const rest = [
    t.status === 'waiting' ? span(since ? (days ? `waiting ${plural(days, 'day')}` : 'waiting since today') : waitOn ? `waiting on ${waitOn}` : 'waiting') : null,
    t.repeat && !done ? span(M.REPEATS[t.repeat].toLowerCase()) : null,
    files ? span(plural(files, 'file'), 'nw') : null,
  ].filter(Boolean);
  const finished = done && t.doneAt ? M.fmtDate(M.ymd(new Date(t.doneAt)), { weekdayName: false }) : '';
  const text = note ? (note.text || (note.files || []).map((f) => f.name).join(', ')).replace(/\s+/g, ' ') : '';
  const late = !done && !!lateText(t.due);
  return h('div', { class: `row${ui.open === t.id ? ' is-open' : ''}${done ? ' is-done' : ''}`, dataset: { id: t.id } },
    h('button', { type: 'button', class: 'tick', 'aria-label': done ? `Mark not done: ${t.title}` : `Mark done: ${t.title}`, onclick: (e) => toggleDone(t.id, e.currentTarget.closest('.row')) }, statusBox(t.status)),
    h('button', { type: 'button', class: 'row-main', onclick: () => openTask(t.id) },
      h('span', { class: 'row-t' },
        h('span', { class: 'row-title', dir: 'auto' }, t.title || 'Untitled'),
        cols.length || rest.length ? h('span', { class: 'row-sub' }, cols.length ? h('span', { class: 's-cols' }, cols) : null, rest.length ? h('span', { class: 's-rest' }, rest) : null) : null,
        text ? h('span', { class: 'row-last', dir: 'auto' }, h('time', {}, M.ago(note.at)), text) : null),
      h('span', { class: 'c c-acc', dir: 'auto' }, acc ? [swatch(acc.color), h('span', {}, acc.name)] : null),
      h('span', { class: 'row-flag' },
        h('span', { class: 'c-due' }, done ? (due ? finished : null) : due || late ? dueMark(t) : null),
        h('span', { class: 'c-pr' }, done ? null : prioMark(t))),
      h('span', { class: 'c c-st' }, M.STATUS_LABEL[t.status]),
      h('span', { class: 'c c-who', dir: 'auto' }, who || h('span', { class: 'is-me' }, 'Me')),
      h('span', { class: 'c c-pg' }, progressMark(t))));
}

// A repeating task that is ticked before its date asks first. Its next copy lands where the
// finished one was, so without this a second tap would finish next week's copy as well.
async function okToFinish(t) {
  if (!t.repeat || !t.due || t.due <= M.today()) return true;
  return ask({ title: 'Not due yet', text: `This one is due ${M.fmtDate(t.due)}. Mark it done now?`, ok: 'Mark done', cancel: 'Not yet' });
}

// Change a task's status, say what happened, and offer Undo.
async function setStatusOf(id, status, { asked = false } = {}) {
  let t = S.data.tasks[id];
  if (!t || t.gone || t.status === status) return;
  const prev = t.status;
  if (status === 'done' && !asked && !(await okToFinish(t))) return;
  t = S.data.tasks[id];
  if (!t || t.gone || t.status !== prev) return;      // it changed while the question was open
  const prevDoneAt = t.doneAt || 0;
  let stamp = 0, spawned = null, nextDue = '';
  store.mutate((d, now) => {
    stamp = now;
    const x = d.tasks[id];
    if (status === 'done') { const next = M.completeTask(d, x, now); if (next) { spawned = next.id; nextDue = next.due; } }
    else M.setStatus(x, status, now);
  });
  const text = status === 'done' ? (spawned ? `Done. The next one is due ${M.fmtDate(nextDue)}.` : 'Marked done')
    : status === 'todo' && prev === 'done' ? 'Moved back to To do' : `Moved to ${M.STATUS_LABEL[status]}`;
  toast(text, {
    action: 'Undo',
    onAction: () => store.mutate((d, now) => {
      const x = d.tasks[id];
      if (!x || x.gone) return;
      M.setStatus(x, prev, now, false);
      if (prev === 'done') M.setField(x, 'doneAt', prevDoneAt, now);
      for (const u of Object.values(x.updates)) if (!u.gone && u.kind === 'status' && u.at === stamp) M.removeUpdate(x, u.id, now);
      if (spawned && d.tasks[spawned] && !d.tasks[spawned].gone) { d.tasks[spawned] = M.tombstone(d.tasks[spawned], 'deleted', now); M.setField(x, 'spawned', 0, now); }
    }),
  });
}
// Ticking a task off: the box turns green and the title is struck through first, so you see
// it happen before the task moves to Done. el: the row or card that was tapped.
const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finishing = new Set();
function celebrate(el) {
  const old = el.querySelector('.sbox');
  if (old) old.replaceWith(statusBox('done', Number(old.getAttribute('width')) || 22));
  el.classList.add('is-pop');
  try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) { /* not allowed here */ }
}
async function toggleDone(id, el) {
  const t = S.data.tasks[id];
  if (!t || t.gone || finishing.has(id)) return;
  if (t.status === 'done') { await setStatusOf(id, 'todo'); return; }
  if (!(await okToFinish(t))) return;
  finishing.add(id);
  try {
    el = el && el.isConnected ? el : document.querySelector(`.row[data-id="${CSS.escape(id)}"], .card[data-id="${CSS.escape(id)}"]`);
    if (el && !calm()) { celebrate(el); await new Promise((r) => setTimeout(r, 420)); }
    await setStatusOf(id, 'done', { asked: true });
  } finally { finishing.delete(id); }
}

// On a phone, swipe a row right to finish it (or to reopen a finished one) and left to move
// it to tomorrow. The buttons on the row still do the same. list: the element the rows are in,
// at any depth (on the Today screen each day has its own group of rows).
function swipeRows(list) {
  let s = null, swallowUntil = 0;
  const putBack = (row, bg) => {
    row.style.transition = 'transform .2s ease';
    row.style.transform = '';
    setTimeout(() => { row.classList.remove('is-swiping'); row.style.transition = ''; bg.remove(); releaseDraw(); }, 210);
  };
  const drop = () => { if (s && s.on) { s.row.style.transform = ''; s.row.classList.remove('is-swiping'); if (s.bg) s.bg.remove(); releaseDraw(); } s = null; };
  list.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || s || layerCount()) return;
    const row = e.target.closest('.row[data-id]');
    // Not from the very edge of the screen, where the phone's own back gesture lives.
    if (!row || e.clientX < 24 || e.clientX > window.innerWidth - 24) return;
    s = { row, host: row.parentElement, id: row.dataset.id, x0: e.clientX, y0: e.clientY, pid: e.pointerId, on: false, dx: 0, armed: false, bg: null };
  });
  list.addEventListener('pointermove', (e) => {
    if (!s || e.pointerId !== s.pid) return;
    const dx = e.clientX - s.x0, dy = e.clientY - s.y0;
    if (!s.on) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { s = null; return; }
      if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      const t = S.data.tasks[s.id];
      if (!t || t.gone) { s = null; return; }
      s.on = true;
      holdDraw = true;
      const mine = s;
      setTimeout(() => { if (s === mine) drop(); }, 8000);   // never hold the screen for long
      s.done = t.status === 'done';
      const box = s.host.getBoundingClientRect(), r = s.row.getBoundingClientRect();
      s.bg = h('div', { class: 'swipe-bg', 'aria-hidden': 'true', style: { top: `${r.top - box.top}px`, height: `${r.height}px` } },
        h('span', { class: 'sw-done' }, icon(s.done ? 'back' : 'check', 20), s.done ? 'Not done' : 'Done'),
        s.done ? null : h('span', { class: 'sw-later' }, 'Tomorrow', icon('calendar', 20)));
      s.host.append(s.bg);
      s.row.classList.add('is-swiping');
    }
    if (!s.row.isConnected) { drop(); return; }
    let x = dx;
    if (s.done && x < 0) x /= 4;                      // nothing on the left for a finished task
    const th = Math.min(110, s.host.clientWidth * 0.3);
    s.dx = x;
    s.row.style.transform = `translateX(${x}px)`;
    s.bg.classList.toggle('to-done', x > 0);
    s.bg.classList.toggle('to-later', x < 0);
    const armed = x >= th || (!s.done && x <= -th);
    if (armed !== s.armed) {
      s.armed = armed;
      s.bg.classList.toggle('is-armed', armed);
      try { if (armed && navigator.vibrate) navigator.vibrate(10); } catch (err) { /* not allowed here */ }
    }
  });
  const end = async (e) => {
    if (!s || e.pointerId !== s.pid) return;
    const { row, bg, id, on, armed, dx, done } = s;
    s = null;
    if (!on) return;
    swallowUntil = Date.now() + 500;                   // the tap that ends a swipe opens nothing
    if (!row.isConnected) { bg.remove(); releaseDraw(); return; }
    if (!armed || e.type === 'pointercancel') { putBack(row, bg); return; }
    row.style.transition = 'transform .18s ease-in';
    row.style.transform = `translateX(${dx > 0 ? '' : '-'}${row.offsetWidth + 24}px)`;
    await new Promise((r) => setTimeout(r, 170));
    releaseDraw();
    if (dx > 0) await setStatusOf(id, done ? 'todo' : 'done');
    else setDue(id, M.addDays(M.today(), 1));
    // Nothing changed (a question was answered No, or it was already due tomorrow): put it back.
    if (row.isConnected) putBack(row, bg); else bg.remove();
  };
  list.addEventListener('pointerup', end);
  list.addEventListener('pointercancel', end);
  list.addEventListener('click', (e) => { if (Date.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); } }, true);
}

function setDue(id, date) {
  const t = S.data.tasks[id];
  if (!t || t.gone || (t.due || '') === date) return;
  const prev = t.due || '';
  store.mutate((d, now) => { M.setField(d.tasks[id], 'due', date, now); });
  toast(`Due ${M.fmtDate(date)}`, { action: 'Undo', onAction: () => store.mutate((d, now) => { const x = d.tasks[id]; if (x && !x.gone) M.setField(x, 'due', prev, now); }) });
}

// Change the start and the due date together (from the timeline), with Undo.
function setDates(id, patch) {
  const t = S.data.tasks[id];
  if (!t || t.gone) return;
  const prev = { start: t.start || '', due: t.due || '' };
  const next = { ...prev, ...patch };
  if (next.start === prev.start && next.due === prev.due) return;
  const put = (x, v, now) => { for (const k of ['start', 'due']) if ((x[k] || '') !== v[k]) M.setField(x, k, v[k], now); };
  store.mutate((d, now) => put(d.tasks[id], next, now));
  const said = next.start && next.due && next.start !== next.due ? `${M.fmtDate(next.start)} to ${M.fmtDate(next.due)}`
    : next.due ? `Due ${M.fmtDate(next.due)}` : `Starts ${M.fmtDate(next.start)}`;
  toast(said, { action: 'Undo', onAction: () => store.mutate((d, now) => { const x = d.tasks[id]; if (x && !x.gone) put(x, prev, now); }) });
}

/* ---------- adding and searching ---------- */

// read: a reading from smart add (see smartReader), so the date, account, priority and person
// written in the line are used. Without a date, a task typed on the Today screen is for today.
function addTask(read) {
  const title = (read.title || '').trim();
  if (!title) { if (read.found.length) toast('Add a name for the task as well.'); return false; }
  clearSearch();
  if (ui.view === 'done') ui.view = 'all';
  const acct = ui.account && ui.account !== '__none' ? ui.account : (accountById(ui.lastAccount) ? ui.lastAccount : (accounts()[0] || {}).id || '');
  const props = { title, account: ui.account === '__none' ? '' : acct };
  if (ui.nav === 'home') props.due = M.today();
  if (ui.nav === 'list' && ui.view === 'waiting') props.status = 'waiting';
  for (const k of ['account', 'due', 'priority', 'assignee']) if (read[k] !== undefined) props[k] = read[k];
  let id = null;
  store.mutate((d, now) => { const t = M.newTask(props, now); d.tasks[t.id] = t; id = t.id; ui.flash = t.id; });
  saveUi();
  // Say where it went: a date or an account written in the line can take it off this screen.
  if (read.found.length) toast(`Task added: ${smartSummary(read)}`, { action: 'Open', onAction: () => openTask(id), ms: 6000 });
  return true;
}

function clearSearch() {
  if (!ui.q && $('search-row').hidden) return;
  ui.q = ''; $('search-input').value = ''; $('search-row').hidden = true;
  if (ui.navBack) { ui.nav = ui.navBack; ui.navBack = null; }
}
function openSearch() { $('search-row').hidden = false; $('search-input').focus(); }

/* ---------- finished tasks older than 30 days (kept in monthly files) ---------- */

function olderBlock() {
  const box = h('div', { class: 'older' });
  if (!store.connected()) return box;
  if (!ui.older) {
    box.append(h('button', { type: 'button', class: 'btn', onclick: async () => {
      ui.older = { months: null, open: {}, error: '' };
      renderList();
      try { ui.older.months = await store.archiveMonths(); } catch (e) { ui.older.error = e.message || 'Could not load'; ui.older.months = []; }
      renderList();
    } }, 'Show older finished tasks'));
    return box;
  }
  if (!ui.older.months) { box.append(h('p', { class: 'muted' }, 'Loading')); return box; }
  if (ui.older.error) box.append(h('p', { class: 'muted' }, ui.older.error));
  if (!ui.older.months.length && !ui.older.error) box.append(h('p', { class: 'muted' }, 'No older tasks yet. Finished tasks move here after 30 days.'));
  for (const m of ui.older.months) {
    const st = ui.older.open[m];
    box.append(h('button', { type: 'button', class: 'sec-h is-btn', 'aria-expanded': st ? 'true' : 'false', onclick: async () => {
      if (ui.older.open[m]) { delete ui.older.open[m]; renderList(); return; }
      ui.older.open[m] = { tasks: null };
      renderList();
      try { ui.older.open[m].tasks = await store.archiveTasks(m); } catch (e) { ui.older.open[m].tasks = []; toast(e.message || 'Could not load that month', { tone: 'bad' }); }
      renderList();
    } }, h('span', {}, M.fmtMonth(m)), icon(st ? 'up' : 'right', 16)));
    if (st && !st.tasks) box.append(h('p', { class: 'muted pad' }, 'Loading'));
    if (st && st.tasks) {
      if (!st.tasks.length) box.append(h('p', { class: 'muted pad' }, 'Nothing left in this month.'));
      for (const t of st.tasks) {
        box.append(h('div', { class: 'row is-done is-old', dataset: { id: t.id } },
          h('span', { class: 'tick' }, statusBox('done')),
          h('button', { type: 'button', class: 'row-main', onclick: () => openArchived(m, t) },
            h('span', { class: 'row-t' }, h('span', { class: 'row-title', dir: 'auto' }, t.title),
              h('span', { class: 'row-sub' }, h('span', { class: 's-rest' }, h('span', { dir: 'auto' }, accountName(t.account)), h('span', {}, `done ${M.fmtDate(M.ymd(new Date(t.doneAt || 0)))}`)))))));
      }
    }
  }
  return box;
}

/* ---------- a new task ---------- */

const field = (label, control, forId, action) => h('div', { class: 'field' }, action ? h('div', { class: 'field-top' }, h('label', { for: forId }, label), action) : h('label', { for: forId }, label), control);

// Three buttons: High, Medium, Low.
function prioSeg(onPick) {
  const seg = h('div', { class: 'seg seg-3', role: 'radiogroup', 'aria-label': 'Priority' }, [[1, 'High'], [0, 'Medium'], [-1, 'Low']].map(([v, label]) =>
    h('button', { type: 'button', role: 'radio', class: 'seg-b', dataset: { prio: String(v) }, onclick: () => onPick(v) }, label)));
  const set = (v) => { for (const b of seg.children) { const on = Number(b.dataset.prio) === v; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); } };
  return { seg, set };
}

// The due dates picked most, as buttons under a date box: today, tomorrow, the end of this work
// week and the start of the next. A day that has a name already is not offered twice. No date
// shows once there is a date to take away.
function dueButtons(pick) {
  const t0 = M.today(), day = (ymd) => M.parseYmd(ymd).getDate();
  const thu = M.endOfWorkWeek(t0), sun = M.nextWeekStart(t0);
  const all = [['Today', t0], ['Tomorrow', M.addDays(t0, 1)], [`Thu ${day(thu)}`, thu], [`Sun ${day(sun)}`, sun], ['No date', '']];
  const btns = all.filter(([, v], i) => all.findIndex(([, x]) => x === v) === i).map(([label, v]) =>
    h('button', { type: 'button', class: 'chip', dataset: { due: v }, onclick: () => pick(v) }, label));
  const none = btns[btns.length - 1];
  const set = (due) => {
    for (const b of btns) b.classList.toggle('is-on', !!due && b.dataset.due === due);
    if (!due && document.activeElement === none) btns[0].focus();
    none.hidden = !due;
  };
  return { row: h('div', { class: 'quick', 'aria-label': 'Quick due dates' }, btns), set };
}

/* ---------- smart add: a date, #account, !priority and @person typed in the title ---------- */

const SMART_ICON = { date: 'calendar', priority: 'flag', person: 'user' };
const smartHintText = () => ['You can type ', h('b', {}, 'fri'), ', ', h('b', {}, 'tomorrow'), ' or ', h('b', {}, '25 dec'), ', ',
  h('b', {}, '#'), 'account, ', h('b', {}, '!high'), ' and ', h('b', {}, '@'), 'name in the task itself.'];

// Reads a title box as you type and shows what it found as chips under it. The cross on a
// chip keeps those words in the title. onRead gets every new reading.
function smartReader(input, row, onRead, { hint = false } = {}) {
  const ignore = new Set();
  let last = { title: '', found: [] };
  const read = () => Q.parseQuickAdd(input.value, { accounts: accounts(), people: people(), today: M.today(), ignore: [...ignore] });
  const chip = (f) => h('span', { class: `qa-chip is-${f.kind}` },
    f.kind === 'account' ? swatch(f.color) : icon(SMART_ICON[f.kind], 15),
    h('span', { class: 'qa-l', dir: 'auto' }, f.kind === 'priority' ? `${f.label} priority` : f.kind === 'person' && !f.value ? 'Me' : f.label),
    h('button', { type: 'button', class: 'qa-x', title: `Keep "${f.text}" in the title`, 'aria-label': `Keep "${f.text}" in the title`,
      onmousedown: (e) => e.preventDefault(), onclick: () => { ignore.add(f.key); draw(); } }, icon('close', 13)));
  function draw() {
    last = read();
    if (last.found.length) { row.className = 'qa-row'; row.replaceChildren(...last.found.map(chip)); row.hidden = false; }
    else if (hint && !input.value.trim() && document.activeElement === input) { row.className = 'qa-row is-hint'; row.replaceChildren(h('span', { class: 'qa-hint' }, smartHintText())); row.hidden = false; }
    else { row.replaceChildren(); row.hidden = true; }
    if (onRead) onRead(last);
  }
  input.addEventListener('input', draw);
  if (hint) { input.addEventListener('focus', draw); input.addEventListener('blur', () => setTimeout(draw, 150)); }
  return {
    now: () => { last = read(); return last; },
    clear: () => { ignore.clear(); draw(); },
    skip: (kind) => { const f = last.found.find((x) => x.kind === kind); if (f) { ignore.add(f.key); draw(); } },
  };
}

// "due Fri 25 Dec, North field, High priority, for Omar"
function smartSummary(read) {
  const bits = [];
  for (const f of read.found) {
    if (f.kind === 'date') bits.push(`due ${f.label}`);
    else if (f.kind === 'account') bits.push(f.label);
    else if (f.kind === 'priority') bits.push(`${f.label} priority`);
    else if (f.kind === 'person') bits.push(f.value ? `for ${f.value}` : 'for you');
  }
  return bits.join(', ');
}

function openNewTask(pre = {}) {
  const title = h('input', { id: 'nt-title', type: 'text', dir: 'auto', maxlength: '300', placeholder: 'What needs to be done?', enterkeyhint: 'done', autocomplete: 'off' });
  const account = h('select', { id: 'nt-account' }, accounts().map((a) => h('option', { value: a.id }, a.name)), h('option', { value: '' }, 'No account'));
  account.value = pre.account !== undefined ? pre.account
    : ui.account === '__none' ? ''
      : ui.account ? ui.account
        : accountById(ui.lastAccount) ? ui.lastAccount : (accounts()[0] || {}).id || '';
  const due = h('input', { id: 'nt-due', type: 'date' });
  due.value = pre.due || '';
  const quick = dueButtons((v) => { due.value = v; mark(); byHand('date'); });
  const mark = () => quick.set(due.value);
  let prio = pre.priority || 0;
  const pseg = prioSeg((v) => { prio = v; pseg.set(v); byHand('priority'); });
  const who = h('input', { id: 'nt-who', type: 'text', dir: 'auto', list: 'people-list', autocomplete: 'off', placeholder: 'Me' });
  if (pre.assignee) who.value = pre.assignee;

  // Smart add fills the fields from the title as you type ("fri", "#account", "!high",
  // "@name"). Take the words out again and the field goes back to what it was. Change a
  // field by hand and the field wins: the words then stay in the title as written.
  const fields = {
    date: { get: () => due.value, put: (v) => { due.value = v; mark(); } },
    account: { get: () => account.value, put: (v) => { account.value = v; } },
    priority: { get: () => prio, put: (v) => { prio = v; pseg.set(v); } },
    person: { get: () => who.value, put: (v) => { who.value = v; } },
  };
  const before = {}, given = {};
  const chips = h('div', { class: 'qa-row', hidden: true });
  const reader = smartReader(title, chips, (r) => {
    const now = {};
    for (const f of r.found) now[f.kind] = f.value;
    for (const [kind, F] of Object.entries(fields)) {
      if (kind in now) {
        if (!(kind in given)) before[kind] = F.get();
        if (F.get() !== now[kind]) F.put(now[kind]);
        given[kind] = now[kind];
      } else if (kind in given) {
        if (F.get() === given[kind]) F.put(before[kind]);
        delete given[kind]; delete before[kind];
      }
    }
  });
  function byHand(kind) {
    if (!(kind in given) || fields[kind].get() === given[kind]) return;
    delete given[kind]; delete before[kind];
    reader.skip(kind);
  }
  due.addEventListener('change', () => { mark(); byHand('date'); });
  account.addEventListener('change', () => byHand('account'));
  who.addEventListener('input', () => byHand('person'));

  const msg = h('p', { class: 'form-msg', role: 'alert' });
  const form = h('form', { class: 'nt', autocomplete: 'off', onsubmit: (e) => {
    e.preventDefault();
    const r = reader.now();
    const name = r.title.replace(/\s+/g, ' ').trim();
    if (!name) { msg.textContent = r.found.length ? 'Add a name for the task as well.' : 'Give the task a name.'; title.focus(); return; }
    const props = { title: name, account: account.value, due: due.value || '', priority: prio, assignee: who.value.trim() };
    if (pre.status && pre.status !== 'todo') props.status = pre.status;
    let id = null;
    store.mutate((d, now) => { const t = M.newTask(props, now); d.tasks[t.id] = t; id = t.id; ui.flash = t.id; });
    ui.lastAccount = account.value;
    saveUi();
    closeLayer();
    toast('Task added', { action: 'Open', onAction: () => openTask(id) });
  } },
    field('Task', title, 'nt-title', correctBtn(() => title, { kind: 'link' })), chips,
    h('p', { class: 'nt-tip' }, smartHintText()),
    h('div', {}, field('Due', dateBox(due, { empty: 'No date', tagOf: dueTag }), 'nt-due'), quick.row),
    h('div', { class: 'field field-prio' }, h('span', { class: 'lbl' }, 'Priority'), pseg.seg),
    h('div', { class: 'fields' }, field('Account', accountBox(account, (aid) => (accountById(aid) || {}).color), 'nt-account'), field('Assigned to', who, 'nt-who')),
    msg,
    h('div', { class: 'btn-row is-foot' }, h('button', { type: 'button', class: 'btn', onclick: () => closeLayer() }, 'Cancel'), h('button', { type: 'submit', class: 'btn btn-main' }, 'Add task')));
  pseg.set(prio);
  mark();
  $('people-list').replaceChildren(...people().map((n) => h('option', { value: n })));
  openSheet({ title: pre.status && pre.status !== 'todo' ? `New task in ${M.STATUS_LABEL[pre.status]}` : 'New task', body: form });
  title.focus();
}

/* ---------- correct the text in a box ---------- */

// Words the checker leaves alone: the names of your accounts and people.
const keepWords = () => fix.keepList([...accounts().map((a) => a.name), ...people()]);
// Your own words, kept with "Always keep". They are saved with the tasks, so every device has them.
const myWords = () => fix.cleanWords(S.data.settings.words);
// What Correct needs to know: words to leave alone, your words, and how often you use each word.
function spellOpts() {
  const texts = [];
  for (const t of Object.values(S.data.tasks)) {
    if (t.gone) continue;
    texts.push(t.title, t.notes);
    for (const x of M.liveSubs(t)) texts.push(x.text);
    for (const u of M.liveUpdates(t)) texts.push(u.text);
  }
  return { keep: keepWords(), mine: new Set(myWords()), often: fix.wordCounts(texts) };
}
function keepAlways(word) {
  const w = fix.cleanWords([word])[0];
  if (!w) return;
  store.mutate((d, now) => { d.settings.words = fix.cleanWords([...(d.settings.words || []), w]); d.settings.updatedAt = now; });
  toast(`"${word}" is kept from now on. Menu, My words to change this.`);
}

// A Correct button for one text box. kind: 'button' (with a label), 'link' (small, beside a field label) or 'icon'.
function correctBtn(getEl, { kind = 'button', label = 'Correct', after } = {}) {
  const text = kind === 'icon' ? null : h('span', {}, label);
  const btn = h('button', { type: 'button', class: `${kind === 'icon' ? 'icon-btn' : kind === 'link' ? 'link-btn' : 'btn'} fix-btn`, title: 'Correct spelling and grammar', 'aria-label': kind === 'icon' ? label : null },
    kind === 'link' ? null : icon('spell', kind === 'icon' ? 22 : 18), text);
  btn.addEventListener('click', async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    if (text) text.textContent = 'Checking';
    try { await correctField(getEl(), after); }
    finally { btn.disabled = false; if (text) text.textContent = label; }
  });
  return btn;
}

function putText(el, value, after) {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  if (after) after();
}

// The first time, say where the text goes and ask.
async function okToSend(what) {
  if (fix.agreed()) return true;
  const yes = await ask({ title: 'Check this text online?', text: `Correct sends ${what} to LanguageTool, a free online checker for spelling and grammar. You see every change before it is used. Nothing else is sent.`, ok: 'Check the text' });
  if (yes) fix.agree();
  return yes;
}

// Nothing to change: said plainly, with the reason when only the spelling could be checked.
const nothingFound = (r) => toast(r.online ? 'The checker found nothing to correct.' : `No spelling mistakes found. ${r.note}`, { ms: r.online ? 4500 : 8000 });

async function correctField(el, after) {
  const original = el.value;
  if (!original.trim()) { toast('Write something first, then press Correct.'); return; }
  if (!(await okToSend('the text of this box'))) return;
  let r;
  try { r = await fix.suggest(original, spellOpts()); }
  catch (e) { toast(e.message || 'The text could not be checked.', { tone: 'bad', ms: 8000 }); return; }
  if (!el.isConnected) return;
  if (el.value !== original) { toast('The text changed while it was being checked. Press Correct again.'); return; }
  const parts = fix.partsOf(original, r.edits);
  if (!fix.changeCount(parts)) { nothingFound(r); return; }
  openCorrection(el, original, parts, after, r);
}

// One box: put the chosen text back, and offer Undo.
function openCorrection(el, original, parts, after, info) {
  openCorrections([{ parts }], ([out]) => {
    if (!el.isConnected) return;
    if (el.value !== original) { toast('The text changed meanwhile. Press Correct again.'); return; }
    if (out === original) return;
    putText(el, out, after);
    toast('Text corrected', { action: 'Undo', onAction: () => { if (el.isConnected && el.value === out) putText(el, original, after); } });
  }, 'Corrected text', info);
}

// Shows corrected text with every change marked. A tap on a change offers the other
// words that fit, your own words, and Always keep for a word the checkers do not know.
// items: [{ caption, parts }], one per text. onUse gets the chosen text of each, in order.
// info: { online, note } from the check.
function openCorrections(items, onUse, title = 'Corrected text', info = { online: true, note: '' }) {
  const hint = h('p', { class: 'muted fix-hint' });
  const all = items.flatMap((x) => x.parts.filter((p) => p.same === undefined));
  const total = all.length;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const say = (p) => {
    const from = p.from.trim(), to = p.to.trim();
    if (!p.on && p.guess) return `Possible spelling mistake: ${from}. Press to choose a word.`;
    if (!p.on) return `Your own words are kept: ${from || 'nothing here'}. Press to choose.`;
    if (!to) return `Removed: ${from}. Press to keep it.`;
    if (!from) return `Added: ${to}. Press to leave it out.`;
    return `Changed ${from} to ${to}. Press to pick another word or keep yours.`;
  };
  const count = () => {
    const used = all.filter((p) => p.on).length;
    const guesses = all.filter((p) => !p.on && p.guess).length;
    const changes = total - guesses;
    if (guesses && !used) hint.textContent = `${plural(guesses, 'word', 'words')} may be misspelt. Tap one to choose a word.`;
    else if (guesses) hint.textContent = `${plural(used, 'change', 'changes')} marked, and ${plural(guesses, 'word', 'words')} to check. Tap one to choose.`;
    else if (used === changes) hint.textContent = `${plural(changes, 'change', 'changes')}, marked in the text. Tap one to pick another word or keep yours.`;
    else hint.textContent = `${used} of ${plural(changes, 'change', 'changes')} will be used. Tap a marked word to change it.`;
  };
  const boxes = items.map((x) => {
    const box = h('div', { class: 'fix-box', dir: 'auto' });
    const draw = (focusAt = -1) => {
      box.replaceChildren(...x.parts.map((p, i) => {
        if (p.same !== undefined) return document.createTextNode(p.same);
        const shown = p.on ? (p.to.trim() ? p.to : p.from) : (p.from.trim() ? p.from : p.to);
        const cut = p.on ? !p.to.trim() : !p.from.trim();
        const pick = (el) => chooseWord(el, p, () => { draw(i); count(); });
        return h('span', { class: `fix-ch ${p.on ? 'is-on' : 'is-off'}${cut ? ' is-cut' : ''}${!p.on && p.guess ? ' is-guess' : ''}`, role: 'button', tabindex: '0', 'aria-haspopup': 'menu', 'aria-label': say(p), dataset: { i: String(i) },
          onclick: (e) => pick(e.currentTarget), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(e.currentTarget); } } }, shown);
      }));
      const again = focusAt >= 0 && box.querySelector(`[data-i="${focusAt}"]`);
      if (again) again.focus();
    };
    draw();
    return items.length > 1 ? h('div', { class: 'fix-item' }, h('p', { class: 'fix-cap', dir: 'auto' }, x.caption || ''), box) : box;
  });
  count();
  const use = () => { const outs = items.map((x) => fix.joined(x.parts)); closeLayer(); onUse(outs); };
  const by = info.online
    ? h('p', { class: 'muted fix-by' }, 'Checked by ', h('a', { href: 'https://languagetool.org', target: '_blank', rel: 'noopener' }, 'LanguageTool'), ', a free online checker, and the word list on this device.')
    : h('p', { class: 'fix-by fix-note' }, icon('alert', 16), h('span', {}, info.note));
  const body = h('div', { class: 'fix' }, items.length > 1 ? h('div', { class: 'fix-list' }, boxes) : boxes[0], hint, by,
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', id: 'fix-keep', onclick: () => closeLayer() }, 'Keep mine'), h('button', { type: 'button', class: 'btn btn-main', id: 'fix-use', onclick: use }, 'Use this text')));
  openSheet({ title, body });
}

// The choices for one marked change: the words that fit, best first, then your own.
function chooseWord(el, p, redraw) {
  const from = p.from.trim();
  const options = [p.to, ...(p.alts || [])].filter((v, k, list) => v !== undefined && v !== p.from && list.indexOf(v) === k);
  const items = options.map((v) => ({ label: v.trim() || 'Leave it out', icon: p.on && p.to === v ? 'check' : null, run: () => { p.to = v; p.on = true; redraw(); } }));
  items.push({ label: from ? `Keep "${from}"` : 'Leave it as it was', icon: p.on ? null : 'check', run: () => { p.on = false; p.guess = false; redraw(); } });
  if (p.spell && from && !/\s/.test(from) && !myWords().includes(from.toLowerCase())) {
    items.push({ label: `Always keep "${from}"`, icon: 'keep', run: () => { p.on = false; p.guess = false; redraw(); keepAlways(from); } });
  }
  popMenu(el, items);
}

// The subtasks of a task, and the one being typed in the Add a subtask box, in one check.
async function correctSubtasks(id, input) {
  const t = S.data.tasks[id];
  if (!t || t.gone) return;
  const items = M.liveSubs(t).map((x, i) => ({ sub: x.id, original: x.text, caption: `Subtask ${i + 1}` }));
  if (input.value.trim()) items.push({ sub: null, original: input.value, caption: 'New subtask, not added yet' });
  if (!items.length) { toast('Add a subtask first, then press Correct.'); return; }
  if (!(await okToSend('the text of your subtasks'))) return;
  let r;
  try { r = await fix.suggestMany(items.map((x) => x.original), spellOpts()); }
  catch (e) { toast(e.message || 'The subtasks could not be checked.', { tone: 'bad', ms: 8000 }); return; }
  if (!D || D.id !== id) return;
  items.forEach((x, i) => { x.parts = fix.partsOf(x.original, r.lists[i]); });
  const changed = items.filter((x) => fix.changeCount(x.parts));
  if (!changed.length) { nothingFound(r); return; }
  openCorrections(changed, (outs) => {
    const edits = [];
    let typed = null, skipped = 0;
    changed.forEach((x, i) => {
      const out = x.sub ? outs[i].replace(/\s+/g, ' ').trim() : outs[i];
      if (!out.trim() || out === x.original) return;
      if (x.sub) edits.push({ sub: x.sub, from: x.original, to: out });
      else if (input.isConnected && input.value === x.original) { input.value = out; typed = { from: x.original, to: out }; }
      else skipped++;
    });
    const done = [];
    if (edits.length) store.mutate((d, now) => {
      const y = d.tasks[id];
      if (!y || y.gone) { skipped += edits.length; return; }
      for (const e of edits) {
        const cur = y.subs && y.subs[e.sub];
        if (cur && !cur.gone && cur.text === e.from) { M.setSub(y, e.sub, { text: e.to }, now); done.push(e); } else skipped++;
      }
    });
    if (!done.length && !typed) { if (skipped) toast('The subtasks changed meanwhile. Press Correct again.'); return; }
    const undo = () => {
      if (done.length) store.mutate((d, now) => {
        const y = d.tasks[id];
        if (!y || y.gone) return;
        for (const e of done) { const cur = y.subs && y.subs[e.sub]; if (cur && !cur.gone && cur.text === e.to) M.setSub(y, e.sub, { text: e.from }, now); }
      });
      if (typed && input.isConnected && input.value === typed.to) input.value = typed.from;
    };
    const n = done.length + (typed ? 1 : 0);
    toast(`${n === 1 ? 'Subtask' : `${n} subtasks`} corrected${skipped ? `. ${skipped} changed meanwhile and ${skipped === 1 ? 'was' : 'were'} left as ${skipped === 1 ? 'it is' : 'they are'}` : ''}`, { action: 'Undo', onAction: undo });
  }, 'Corrected subtasks', r);
}

/* ---------- the task page ---------- */

function showDetail(again) {
  const wasOpen = $('detail-col').classList.contains('is-open');
  $('detail-col').classList.add('is-open');
  $('app').classList.add('has-detail');
  document.body.classList.add('no-scroll');
  if (!wasOpen) openLayer(hideDetail, again);
}
function hideDetail() {
  if (D) flushFields();
  D = null; ui.open = null; ui.arch = null;
  lastOpen.set('');
  $('detail-col').classList.remove('is-open');
  $('app').classList.remove('has-detail');
  document.body.classList.remove('no-scroll');
  $('detail-col').replaceChildren();
  renderView();
}

function openTask(id, again = false) {
  const t = S.data.tasks[id];
  if (!t || t.gone) return;
  if (D) flushFields();
  ui.open = id; ui.arch = null;
  lastOpen.set(id);
  showDetail(again);     // shown first, so the title and notes can be sized to their text
  buildDetail(t);
  renderView();
}

// The bar on top of a task: back on a phone, a cross on a computer, where the task is a panel
// beside the list. label: what stands in it. menu: what the three dots open.
function detailTop(label, menu) {
  const close = h('button', { type: 'button', class: 'icon-btn d-close', 'aria-label': wide() ? 'Close' : 'Back', onclick: () => closeLayer() }, icon(wide() ? 'close' : 'back', 22));
  const more = menu ? h('button', { type: 'button', class: 'icon-btn d-more', 'aria-label': 'Task options', onclick: (e) => menu(e.currentTarget) }, icon('more', 22)) : null;
  const name = h('span', { class: 'd-crumb' }, label);
  return h('div', { class: 'd-top' }, wide() ? [name, more, close] : [close, name, more]);
}

function autosize(el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 2}px`; }

function setF(k, v) {
  if (!D) return;
  const id = D.id;
  const cur = S.data.tasks[id];
  if (!cur || cur.gone || cur[k] === v) return;
  store.mutate((d, now) => { M.setField(d.tasks[id], k, v, now); });
}
function flushFields() {
  if (!D || D.readOnly) return;
  D.saveTitle.flush(); D.saveNotes.flush(); D.saveWho.flush(); D.saveAssignee.flush();
}

function buildDetail(t) {
  const id = t.id;
  const title = h('textarea', { class: 'd-title', rows: 1, dir: 'auto', 'aria-label': 'Task title', placeholder: 'Task title', enterkeyhint: 'done' });
  const seg = h('div', { class: 'seg is-band', role: 'radiogroup', 'aria-label': 'Status' }, M.STATUSES.map((s) =>
    h('button', { type: 'button', role: 'radio', class: 'seg-b', dataset: { status: s }, onclick: () => changeStatus(s) }, M.STATUS_LABEL[s])));
  const account = h('select', { id: 'f-account', onchange: () => { setF('account', account.value); ui.lastAccount = account.value; saveUi(); } });
  const due = h('input', { id: 'f-due', type: 'date', onchange: () => setF('due', due.value || '') });
  const start = h('input', { id: 'f-start', type: 'date', onchange: () => setF('start', start.value || '') });
  const startNote = h('p', { class: 'prop-note', hidden: true }, 'This is after the due date.');
  const who = h('input', { id: 'f-who', type: 'text', dir: 'auto', list: 'people-list', autocomplete: 'off', placeholder: 'Name' });
  const repeat = h('select', { id: 'f-repeat', onchange: () => setF('repeat', repeat.value) }, Object.entries(M.REPEATS).map(([v, label]) => h('option', { value: v }, label)));
  const pseg = prioSeg((v) => setF('priority', v));
  const assignee = h('input', { id: 'f-assignee', type: 'text', dir: 'auto', list: 'people-list', autocomplete: 'off', placeholder: 'Me' });
  const quick = dueButtons((v) => setF('due', v));
  // Progress: worked out from the subtasks, or set by hand with the slider when there are none.
  const progBar = h('i', {});
  const progText = h('b', {});
  const range = h('input', { id: 'f-progress', type: 'range', min: '0', max: '100', step: '10', 'aria-label': 'Progress in percent' });
  range.addEventListener('input', () => { progText.textContent = `${range.value}%`; });
  range.addEventListener('change', () => setProgress(id, Number(range.value)));
  const progTrack = h('span', { class: 'prog-bar' }, progBar);
  const subsEl = h('div', { class: 'subs' });
  const subsCount = h('small', {});
  const subInput = h('input', { id: 'sub-input', type: 'text', dir: 'auto', maxlength: '200', placeholder: 'Add a subtask', 'aria-label': 'Add a subtask', enterkeyhint: 'done', autocomplete: 'off' });
  const fixSubs = h('button', { type: 'button', class: 'link-btn fix-btn sub-fix', title: 'Correct spelling and grammar in the subtasks' }, 'Correct');
  fixSubs.addEventListener('click', async () => {
    if (fixSubs.disabled) return;
    fixSubs.disabled = true; fixSubs.textContent = 'Checking';
    try { await correctSubtasks(id, subInput); } finally { fixSubs.disabled = false; fixSubs.textContent = 'Correct'; }
  });
  const subForm = h('form', { class: 'sub-add', autocomplete: 'off', onsubmit: (e) => {
    e.preventDefault();
    const v = subInput.value.replace(/\s+/g, ' ').trim();
    if (!v) return;
    subInput.value = '';
    store.mutate((d, now) => { const x = d.tasks[id]; if (x && !x.gone) M.addSub(x, v, now); });
    subInput.focus();
  } }, subInput, h('button', { type: 'submit', class: 'btn' }, 'Add'));
  const notes = h('textarea', { id: 'f-notes', class: 'd-notes', rows: 1, dir: 'auto', placeholder: 'Background, contract clause, who asked' });
  // The update box stays at the bottom of the screen, always in reach. Correct shows once there is text.
  const comp = h('textarea', { class: 'comp-text', rows: 1, dir: 'auto', 'aria-label': 'New update', placeholder: 'Write an update' });
  const pendEl = h('div', { class: 'pending' });
  const postBtn = h('button', { type: 'button', class: 'btn btn-main', 'aria-label': 'Add update', onclick: postUpdate }, 'Add');
  const attachBtn = h('button', { type: 'button', class: 'icon-btn btn-attach', 'aria-label': 'Attach a file', title: 'Attach a file', onclick: () => $('file-input').click() }, icon('clip', 22));
  const timeline = h('div', { class: 'timeline' });
  const count = h('small', {});

  const saveTitle = debounce(() => { const v = title.value.replace(/\s*\n\s*/g, ' ').trim(); if (v) setF('title', v); }, 600);
  const saveNotes = debounce(() => setF('notes', notes.value), 700);
  const saveWho = debounce(() => setF('waitingOn', who.value.trim()), 700);
  const saveAssignee = debounce(() => setF('assignee', assignee.value.trim()), 700);
  title.addEventListener('input', () => { autosize(title); saveTitle(); });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); } });
  title.addEventListener('blur', () => { saveTitle.flush(); const cur = S.data.tasks[id]; if (cur && !cur.gone && !title.value.trim()) { title.value = cur.title; autosize(title); } });
  notes.addEventListener('input', () => { autosize(notes); saveNotes(); });
  notes.addEventListener('blur', () => saveNotes.flush());
  who.addEventListener('input', saveWho);
  who.addEventListener('change', () => saveWho.flush());
  who.addEventListener('blur', () => saveWho.flush());
  assignee.addEventListener('input', saveAssignee);
  assignee.addEventListener('change', () => saveAssignee.flush());
  assignee.addEventListener('blur', () => saveAssignee.flush());
  const fixComp = correctBtn(() => comp, { kind: 'link', after: () => { sizeComp(); drafts.set(id, comp.value); } });
  const compMore = h('div', { class: 'comp-more', hidden: true }, h('span', { class: 'note' }, touch() ? '' : `${MOD}+Enter adds it`), fixComp);
  const sizeComp = () => { autosize(comp); compMore.hidden = !comp.value; };
  comp.addEventListener('input', () => { sizeComp(); drafts.set(id, comp.value); });
  comp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); postUpdate(); } });
  comp.addEventListener('paste', (e) => { const files = e.clipboardData && e.clipboardData.files; if (files && files.length) { e.preventDefault(); addPending(files); } });
  // Correct: for the title and the notes. Each one saves straight after a correction.
  const fixTitle = correctBtn(() => title, { kind: 'icon', label: 'Correct the title', after: () => { autosize(title); saveTitle.flush(); } });
  const fixNotes = correctBtn(() => notes, { kind: 'link', after: () => { autosize(notes); saveNotes.flush(); } });

  const crumb = h('span', { dir: 'auto' });
  const top = detailTop(crumb, taskMenu);
  const meta = h('p', { class: 'd-meta' });
  // The boxes read like the rest of the app: dates in words, the account with its colour.
  const dueBox = dateBox(due, { empty: 'No date', tagOf: (v) => { const cur = S.data.tasks[id], tag = dueTag(v); return cur && cur.status !== 'done' && tag && !['today', 'soon'].includes(tag.tone) ? tag : null; } });
  const startBox = dateBox(start, { empty: 'No start date' });
  const prop = (label, control, forId, extra) => h('div', { class: 'prop' },
    h(forId ? 'label' : 'span', { class: 'prop-l', for: forId || null }, label), h('div', { class: 'prop-v' }, control, extra || null));
  // Three details that most tasks do not use. Each shows once it has a value; the rest wait behind one button.
  const opts = [
    { el: prop('Waiting on', who, 'f-who'), used: (x) => !!x.waitingOn || x.status === 'waiting' },
    { el: prop('Start', startBox, 'f-start', startNote), used: (x) => !!x.start },
    { el: prop('Repeat', repeat, 'f-repeat'), used: (x) => !!x.repeat },
  ];
  const moreBtn = h('button', { type: 'button', class: 'link-btn d-opts', id: 'f-more', onclick: () => { D.more = true; showOptions(S.data.tasks[id]); } }, 'Start date, repeat, waiting on');
  const body = h('div', { class: 'd-scroll' },
    h('div', { class: 'd-band' }, h('div', { class: 'd-title-row' }, title, fixTitle), meta, seg),
    h('div', { class: 'd-body' },
      h('div', { class: 'props' },
        prop('Due', dueBox, 'f-due', quick.row),
        prop('Priority', pseg.seg),
        prop('Account', accountBox(account, (aid) => (accountById(aid) || {}).color), 'f-account'),
        prop('Assigned to', assignee, 'f-assignee'),
        prop('Progress', h('div', { class: 'prog' }, progTrack, range, progText)),
        opts.map((o) => o.el), moreBtn),
      h('section', { class: 'd-sec subsec' }, h('div', { class: 'd-sec-h' }, h('h2', {}, 'Subtasks'), subsCount, fixSubs), subsEl, subForm),
      h('section', { class: 'd-sec field-notes' }, h('div', { class: 'd-sec-h' }, h('h2', {}, h('label', { for: 'f-notes' }, 'Notes')), fixNotes), notes),
      h('section', { class: 'd-sec updates' }, h('div', { class: 'd-sec-h' }, h('h2', {}, 'Updates'), count), timeline)));
  const composer = h('div', { class: 'composer' }, pendEl, h('div', { class: 'comp-row' }, attachBtn, comp, postBtn), compMore);
  const col = $('detail-col');
  col.replaceChildren(top, body, composer);
  col.ondragover = (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); col.classList.add('is-drop'); } };
  col.ondragleave = () => col.classList.remove('is-drop');
  col.ondrop = (e) => { col.classList.remove('is-drop'); if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addPending(e.dataTransfer.files); } };

  D = { id, readOnly: false, crumb, meta, title, seg, account, due, dueBox, start, startNote, who, repeat, pseg, assignee, progBar, progTrack, progText, range, subsEl, subsCount, saveAssignee, quick, notes, comp, sizeComp, pendEl, postBtn, attachBtn, timeline, count, opts, moreBtn, more: false, pending: [], posting: false, editing: null, saveTitle, saveNotes, saveWho };
  comp.value = drafts.get(id);
  refreshDetail(true);
  body.scrollTop = 0;
}

function showOptions(t) {
  for (const o of D.opts) o.el.hidden = !(D.more || o.used(t));
  const left = [['Start date', D.opts[1]], ['repeat', D.opts[2]], ['waiting on', D.opts[0]]].filter(([, o]) => o.el.hidden).map(([label]) => label);
  D.moreBtn.hidden = !left.length;
  if (left.length) { const s = left.join(', '); D.moreBtn.textContent = `Add ${s[0].toLowerCase()}${s.slice(1)}`; }
}

// Bring the open task page in line with the data, without touching a field you are typing in.
function refreshDetail(first) {
  if (!D || D.readOnly) return;
  const t = S.data.tasks[D.id];
  if (!t || t.gone) {
    const wasArchived = t && t.gone === 'archived';
    $('detail-col').replaceChildren(detailTop('Task'),
      h('div', { class: 'empty' }, h('p', { class: 'empty-t' }, wasArchived ? 'This task moved to older finished tasks.' : 'This task was deleted.'), h('p', {}, wasArchived ? 'Find it in the list under Done, Show older finished tasks.' : 'It was removed on one of your devices.')));
    D = null;
    return;
  }
  const act = document.activeElement;
  const put = (el, v) => { if (el !== act && el.value !== v) el.value = v; };
  put(D.title, t.title); if (first || D.title !== act) autosize(D.title);
  put(D.notes, t.notes || ''); if (first || D.notes !== act) autosize(D.notes);
  put(D.who, t.waitingOn || '');
  put(D.assignee, t.assignee || '');
  put(D.due, t.due || '');
  put(D.start, t.start || '');
  D.dueBox.refresh();            // a finished task's date is no longer late
  D.startNote.hidden = !(t.start && t.due && t.start > t.due);
  put(D.repeat, t.repeat || '');
  if (D.account !== act) {
    const opts = accounts().map((a) => h('option', { value: a.id }, a.name));
    opts.push(h('option', { value: '' }, 'No account'));
    D.account.replaceChildren(...opts);
    D.account.value = knownAccount(t);
  }
  for (const b of D.seg.children) { const on = b.dataset.status === t.status; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); }
  const made = t.createdAt ? `Added ${M.fmtDate(M.ymd(new Date(t.createdAt)), { weekdayName: false })}` : '';
  const ago = M.ago(M.activity(t));
  D.meta.textContent = [made, `last change ${ago === 'now' ? 'just now' : `${ago} ago`}`].filter(Boolean).join(', ');
  D.crumb.textContent = accountName(t.account);
  D.pseg.set(M.prioOf(t));
  const sc = M.subCount(t), pct = M.progressOf(t);
  D.progText.textContent = `${pct}%`;
  D.progBar.style.width = `${pct}%`;
  const manual = !sc.total && t.status !== 'done';
  D.range.hidden = !manual;
  D.progTrack.hidden = manual;
  if (manual && D.range !== act) D.range.value = String(pct);
  showOptions(t);
  renderSubs(t);
  D.quick.set(t.due || '');
  $('people-list').replaceChildren(...people().map((n) => h('option', { value: n })));
  if (first) D.sizeComp();
  if (!D.editing) renderTimeline(t);
  if (first) renderPending();
}

async function changeStatus(s) {
  if (!D) return;
  const id = D.id;
  await setStatusOf(id, s);
  const cur = S.data.tasks[id];
  if (s === 'waiting' && D && D.id === id && cur && cur.status === 'waiting' && !D.who.value) D.who.focus();
}

// Setting progress by hand. The first step starts the task; 100% offers to finish it.
function setProgress(id, value) {
  const cur = S.data.tasks[id];
  if (!cur || cur.gone) return;
  let started = false;
  store.mutate((d, now) => {
    const x = d.tasks[id];
    M.setField(x, 'progress', value, now);
    if (value > 0 && x.status === 'todo') { M.setStatus(x, 'doing', now); started = true; }
  });
  if (value >= 100) toast('At 100%.', { action: 'Mark task done', onAction: () => setStatusOf(id, 'done') });
  else if (started) toast('Moved to In progress');
}

function tickSub(id, subId, done) {
  let allDone = false, started = false;
  store.mutate((d, now) => {
    const x = d.tasks[id];
    if (!x || x.gone) return;
    M.setSub(x, subId, { done: done ? 1 : 0 }, now);
    const sc = M.subCount(x);
    allDone = done && sc.total > 0 && sc.done === sc.total && x.status !== 'done';
    if (done && x.status === 'todo') { M.setStatus(x, 'doing', now); started = true; }
  });
  if (allDone) toast('All subtasks done.', { action: 'Mark task done', onAction: () => setStatusOf(id, 'done') });
  else if (started) toast('Moved to In progress');
}

// The checklist on the task page. A subtask you are renaming is left alone while you type.
function renderSubs(t) {
  const id = t.id;
  const list = M.liveSubs(t);
  const sc = M.subCount(t);
  D.subsCount.textContent = sc.total ? `${sc.done} of ${sc.total}` : '';
  const act = document.activeElement;
  if (act && act.tagName === 'INPUT' && D.subsEl.contains(act)) return;
  const hadFocus = act && D.subsEl.contains(act) ? (act.closest('.sub') || {}).dataset : null;
  D.subsEl.replaceChildren(...list.map((x) => {
    const text = h('input', { type: 'text', dir: 'auto', class: 'sub-t', maxlength: '200', 'aria-label': 'Subtask' });
    text.value = x.text;
    text.addEventListener('change', () => {
      const v = text.value.replace(/\s+/g, ' ').trim();
      if (!v) { text.value = x.text; return; }
      if (v !== x.text) store.mutate((d, now) => { const y = d.tasks[id]; if (y && !y.gone) M.setSub(y, x.id, { text: v }, now); });
    });
    text.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); text.blur(); } });
    return h('div', { class: `sub${x.done ? ' is-done' : ''}`, dataset: { sub: x.id } },
      h('button', { type: 'button', class: 'sub-tick', role: 'checkbox', 'aria-checked': x.done ? 'true' : 'false', 'aria-label': `${x.done ? 'Untick' : 'Tick'}: ${x.text}`, onclick: () => tickSub(id, x.id, !x.done) }, statusBox(x.done ? 'done' : 'todo', 20)),
      text,
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove subtask: ${x.text}`, onclick: () => store.mutate((d, now) => { const y = d.tasks[id]; if (y && !y.gone) M.removeSub(y, x.id, now); }) }, icon('close', 16)));
  }));
  if (hadFocus && hadFocus.sub) { const again = D.subsEl.querySelector(`.sub[data-sub="${hadFocus.sub}"] .sub-tick`); if (again) again.focus({ preventScroll: true }); }
}

/* ---------- updates and attached files ---------- */

function renderTimeline(t) {
  const ups = M.liveUpdates(t);
  const notes = ups.filter((u) => u.kind !== 'status').length;
  D.count.textContent = notes ? String(notes) : '';
  if (!ups.length) { D.timeline.replaceChildren(h('p', { class: 'note' }, 'No updates yet. Write the first one in the box below.')); return; }
  D.timeline.replaceChildren(...ups.map((u) => entry(t, u, false)));
}

// One entry in a task's history, newest first: an update with its files, or a change of status.
function entry(t, u, readOnly) {
  if (u.kind === 'status') return h('div', { class: 'tl tl-status' }, statusBox(u.text, 16), h('span', {}, M.statusLine(u)), h('time', {}, M.fmtStamp(u.at)));
  const files = u.files || [];
  return h('article', { class: 'tl', dataset: { update: u.id } },
    h('div', { class: 'tl-head' }, h('time', {}, M.fmtStamp(u.at), u.edited ? ' (edited)' : ''),
      readOnly ? null : h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Update options', onclick: (e) => updateMenu(e.currentTarget, t.id, u.id) }, icon('more', 18))),
    u.text ? h('p', { class: 'tl-text', dir: 'auto' }, linkify(u.text)) : null,
    files.length ? h('div', { class: 'files' }, files.map((f) => fileChip(f))) : null);
}

function fileKind(f) {
  const ext = store.extOf(f.name);
  if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) return 'image';
  if (ext === 'msg' || ext === 'eml') return 'mail';
  return 'file';
}
function fileChip(f) {
  return h('button', { type: 'button', class: 'file', onclick: () => openFile(f), title: f.name },
    icon(fileKind(f), 18), h('span', { class: 'file-n', dir: 'auto' }, f.name), h('small', {}, M.fmtSize(f.size || 0)));
}

function addPending(fileList) {
  if (!D || D.readOnly) return;
  for (const file of fileList) {
    if (file.size > store.MAX_FILE) { toast(`${file.name} is ${M.fmtSize(file.size)}. The limit is 25 MB a file.`, { tone: 'bad', ms: 7000 }); continue; }
    if (!file.size) { toast(`${file.name} is empty.`, { tone: 'bad' }); continue; }
    D.pending.push({ file, rec: null, progress: 0, state: 'wait' });
  }
  renderPending();
}

function renderPending() {
  if (!D || D.readOnly) return;
  D.pendEl.replaceChildren(...D.pending.map((p, i) => h('div', { class: `pend is-${p.state}` },
    icon('file', 16), h('span', { class: 'file-n', dir: 'auto' }, p.file.name || 'Pasted image'), h('small', {}, p.state === 'up' ? `${Math.round(p.progress * 100)}%` : p.state === 'done' ? 'Sent' : M.fmtSize(p.file.size)),
    D.posting ? null : h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove ${p.file.name}`, onclick: () => { D.pending.splice(i, 1); renderPending(); } }, icon('close', 16)),
    h('i', { class: 'bar-fill', style: { width: `${Math.round((p.state === 'done' ? 1 : p.progress) * 100)}%` } }))));
  D.postBtn.disabled = D.posting;
  D.attachBtn.disabled = D.posting;
  D.postBtn.textContent = D.posting ? 'Sending' : 'Add';
}

async function postUpdate() {
  if (!D || D.posting || D.readOnly) return;
  const me = D;
  const id = me.id;
  const text = me.comp.value.trim();
  const pend = me.pending;
  if (!text && !pend.length) { me.comp.focus(); return; }
  if (pend.length && !store.connected()) { toast('Connect GitHub first to attach files.', { action: 'Connect', onAction: () => openSetup(), ms: 7000 }); return; }
  me.posting = true;
  if (D === me) renderPending();
  try {
    for (const p of pend) {
      if (p.rec) continue;
      p.state = 'up'; p.progress = 0;
      if (D === me) renderPending();
      p.rec = await store.uploadFile(id, p.file, (f) => { p.progress = f; if (D === me) renderPending(); });
      p.state = 'done';
      if (D === me) renderPending();
    }
    store.mutate((d, now) => { const x = d.tasks[id]; if (x && !x.gone) M.addUpdate(x, { text, files: pend.map((p) => p.rec) }, now); });
    drafts.set(id, '');
    me.pending = [];
    me.comp.value = '';
    // Show it where it went: on top of the updates, which can be further down the page.
    if (D === me) {
      me.sizeComp();
      const el = me.timeline.querySelector('.tl');
      if (el) { el.classList.add('is-new'); el.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }); }
    }
  } catch (e) {
    for (const p of pend) if (p.state === 'up') p.state = 'wait';
    toast(e.message || 'The file could not be sent. Try again.', { tone: 'bad', ms: 8000 });
  } finally {
    me.posting = false;
    if (D === me) renderPending();
  }
}

function updateMenu(anchor, taskId, updateId) {
  popMenu(anchor, [
    { label: 'Edit text', icon: 'edit', run: () => editUpdate(taskId, updateId) },
    { label: 'Copy text', icon: 'copy', run: async () => { const u = S.data.tasks[taskId] && S.data.tasks[taskId].updates[updateId]; if (u && await copyText(u.text || '')) toast('Copied'); } },
    { label: 'Delete update', icon: 'trash', danger: true, run: async () => {
      const u = S.data.tasks[taskId] && S.data.tasks[taskId].updates[updateId];
      if (!u || u.gone) return;
      const n = (u.files || []).length;
      if (await ask({ title: 'Delete this update?', text: n ? `Its ${n} attached ${n === 1 ? 'file is' : 'files are'} deleted too.` : 'This removes it from all your devices.', ok: 'Delete', danger: true })) store.deleteUpdate(taskId, updateId);
    } },
  ]);
}

function editUpdate(taskId, updateId) {
  if (!D || D.id !== taskId) return;
  const u = S.data.tasks[taskId].updates[updateId];
  const art = D.timeline.querySelector(`[data-update="${updateId}"]`);
  if (!u || !art) return;
  D.editing = updateId;
  const ta = h('textarea', { class: 'comp-text', dir: 'auto', 'aria-label': 'Edit update' });
  ta.value = u.text || '';
  const finish = (save) => {
    const v = ta.value.trim();
    D.editing = null;
    if (save && v !== (u.text || '')) store.mutate((d, now) => { M.editUpdate(d.tasks[taskId], updateId, v, now); });
    else refreshDetail();
  };
  ta.addEventListener('input', () => autosize(ta));
  const box = h('div', { class: 'tl-edit' }, ta, h('div', { class: 'btn-row' }, correctBtn(() => ta, { kind: 'link', after: () => autosize(ta) }),
    h('button', { type: 'button', class: 'btn', onclick: () => finish(false) }, 'Cancel'),
    h('button', { type: 'button', class: 'btn btn-main', onclick: () => finish(true) }, 'Save')));
  const old = art.querySelector('.tl-text');
  if (old) old.replaceWith(box); else art.querySelector('.tl-head').after(box);
  autosize(ta); ta.focus();
}

function taskMenu(anchor) {
  if (!D) return;
  const id = D.id;
  popMenu(anchor, [
    { label: 'Copy as text', icon: 'copy', run: async () => { const t = S.data.tasks[id]; if (t && await copyText(M.taskText(S.data, t))) toast('Copied. Paste it into an email or chat.'); } },
    { label: 'Delete task', icon: 'trash', danger: true, run: async () => {
      const t = S.data.tasks[id];
      if (!t || t.gone) return;
      const n = M.taskFiles(t).length;
      if (!(await ask({ title: 'Delete this task?', text: `"${t.title}" and its updates${n ? ` and ${n} attached ${n === 1 ? 'file' : 'files'}` : ''} will be removed from all your devices.`, ok: 'Delete', danger: true }))) return;
      D = null; ui.open = null;
      store.deleteTask(id);
      closeLayer();
      toast('Task deleted');
    } },
  ]);
}

/* ---------- opening an attached file ---------- */

const viewable = (f) => ['pdf', 'txt', 'csv', 'json', 'md', 'png', 'jpg', 'jpeg', 'gif', 'webp'].includes(store.extOf(f.name));

async function openFile(f) {
  const area = h('div', { class: 'file-view' }, h('p', { class: 'muted' }, 'Loading the file'));
  const acts = h('div', { class: 'btn-row is-left' });
  const body = h('div', {}, area, acts, h('p', { class: 'muted file-meta' }, `${M.fmtSize(f.size || 0)}`));
  let url = '', openUrl = '';
  openSheet({ title: f.name, body, wide: true, onClose: () => { setTimeout(() => { if (url) URL.revokeObjectURL(url); if (openUrl) URL.revokeObjectURL(openUrl); }, 60000); } });
  let blob;
  try { blob = await store.fileBlob(f); }
  catch (e) { area.replaceChildren(h('p', { class: 'muted' }, e.message || 'The file could not be loaded.')); return; }
  url = URL.createObjectURL(blob);
  const kind = fileKind(f);
  if (kind === 'image') area.replaceChildren(h('img', { src: url, alt: f.name }));
  else if (kind === 'mail') {
    // The buttons below do not wait for the preview: a damaged email can take a while to give up.
    area.replaceChildren(h('p', { class: 'muted' }, 'Reading the email'));
    import('./mail.js').then((mail) => mail.render(blob, f.name)).then((el) => area.replaceChildren(el))
      .catch(() => area.replaceChildren(h('p', { class: 'muted' }, 'This email cannot be shown here. Download it and open it in Outlook.')));
  } else area.replaceChildren(h('div', { class: 'file-big' }, icon('file', 40), h('p', {}, viewable(f) ? 'Ready to open.' : 'Ready. Download it, or share it to open in another app.')));
  const file = new File([blob], f.name, { type: store.typeOf(f) });
  if (viewable(f)) {
    // Opened in a tab with a fixed, harmless type: a picture, a PDF or plain text. Never as a web page.
    const safe = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[store.extOf(f.name)] || 'text/plain;charset=utf-8';
    openUrl = URL.createObjectURL(new Blob([blob], { type: safe }));
    acts.append(h('a', { class: 'btn btn-main', href: openUrl, target: '_blank', rel: 'noopener' }, icon('open', 18), 'Open'));
  }
  acts.append(h('button', { type: 'button', class: `btn${viewable(f) ? '' : ' btn-main'}`, onclick: () => saveBlob(blob, f.name) }, icon('download', 18), 'Download'));
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    acts.append(h('button', { type: 'button', class: 'btn', onclick: async () => { try { await navigator.share({ files: [file], title: f.name }); } catch (e) { /* closed by the user */ } } }, icon('share', 18), touch() ? 'Open in another app' : 'Share'));
  }
}

/* ---------- an older finished task (read only) ---------- */

function openArchived(month, t) {
  if (D) flushFields();
  ui.open = null; ui.arch = { month, id: t.id };
  const top = detailTop(`Finished in ${M.fmtMonth(month)}`);
  const act = async (fn, msg) => {
    try { await fn(); delete ui.older.open[month]; closeLayer(); toast(msg); renderList(); }
    catch (e) { toast(e.message || 'That did not work. Try again.', { tone: 'bad' }); }
  };
  const meta = [accountName(t.account), `Done ${M.fmtDate(M.ymd(new Date(t.doneAt || 0)))}`];
  const body = h('div', { class: 'd-scroll' },
    h('div', { class: 'd-band' }, h('h2', { class: 'd-title is-static', dir: 'auto' }, t.title), h('p', { class: 'd-meta' }, meta.join(', '))),
    h('div', { class: 'd-body' },
    t.notes ? h('p', { class: 'tl-text', dir: 'auto' }, linkify(t.notes)) : null,
    h('div', { class: 'btn-row is-left' },
      h('button', { type: 'button', class: 'btn btn-main', onclick: () => act(() => store.restoreArchived(month, t.id), 'Moved back to your open tasks') }, 'Move back to To do'),
      h('button', { type: 'button', class: 'btn btn-danger', onclick: async () => { if (await ask({ title: 'Delete this task for good?', text: 'The task, its updates and its files are removed.', ok: 'Delete', danger: true })) act(() => store.deleteArchived(month, t.id), 'Task deleted'); } }, 'Delete')),
    h('section', { class: 'd-sec updates' }, h('div', { class: 'd-sec-h' }, h('h2', {}, 'Updates')), h('div', { class: 'timeline' }, M.liveUpdates(t).map((u) => entry(t, u, true))))));
  $('detail-col').replaceChildren(top, body);
  D = { id: t.id, readOnly: true };
  showDetail();
}

/* ---------- menu, accounts, exports ---------- */

function openMenu() {
  const item = (label, hint, run) => h('button', { type: 'button', class: 'menu-row', onclick: () => { closeLayer(); setTimeout(run, 60); } }, h('span', {}, h('b', {}, label), h('small', {}, hint)), icon('right', 16));
  const group = (title, ...rows) => h('section', { class: 'menu-sec' }, h('h3', {}, title), rows);
  const on = store.connected();
  const n = myWords().length;
  const body = h('div', { class: 'menu-list' },
    group('Reports',
      item('Copy week summary', 'Done, in progress, waiting and late, by account. Paste it into an email', copyWeek),
      item('Export to Excel', 'All tasks as a .csv file that Excel opens', exportCsv)),
    group('Settings',
      item('Accounts', 'Rename, add or reorder your accounts', openAccounts),
      item('Reminders', remind.isOn() ? `On for this ${store.device()}` : 'A notification when tasks are due or late', openReminders),
      item('Appearance', `${LOOKS[lookNow()][0]} now. Choose light, dark or automatic`, openAppearance),
      item('My words', n ? `${n} ${n === 1 ? 'word' : 'words'} Correct leaves as you typed` : 'Names and terms Correct should leave as you typed', openMyWords)),
    group('Devices and data',
      on ? item('Connect another device', 'Show a code or link for your phone or laptop', openDeviceSheet) : null,
      item(on ? 'Sync and connection' : 'Connect GitHub', on ? S.cfg.repo : 'Sync between devices and attach files', on ? openSyncSheet : () => openSetup()),
      item('Download a backup', 'Everything as one .json file', () => saveBlob(new Blob([store.backupText()], { type: 'application/json' }), `my-tasks-backup-${M.today()}.json`))),
    group('Help',
      item('How it works', 'A one-minute guide', openHelp),
      touch() ? null : item('Command menu', `${MOD}+K: jump to any task, screen or action`, openCommandMenu)),
    h('p', { class: 'menu-ver' }, `My Tasks ${VERSION}. Created by `, h('b', {}, OWNER), '.'));
  openSheet({ title: 'Menu', body });
}

async function copyWeek() {
  if (await copyText(M.weekText(S.data))) toast('Week summary copied. Paste it into an email.');
}
function exportCsv() { saveBlob(new Blob([M.toCSV(S.data)], { type: 'text/csv' }), `my-tasks-${M.today()}.csv`); }

/* ---------- my words: names and terms Correct leaves alone ---------- */

function openMyWords() {
  const list = h('div', { class: 'words-list' });
  const input = h('input', { type: 'text', class: 'input', id: 'word-new', placeholder: 'A name or a term', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '40', 'aria-label': 'Word to keep' });
  const save = (words) => store.mutate((d, now) => { d.settings.words = fix.cleanWords(words); d.settings.updatedAt = now; });
  const draw = () => {
    const words = myWords();
    list.replaceChildren(...(words.length ? words.map((w) => h('span', { class: 'word-chip', dir: 'auto' }, h('span', {}, w),
      h('button', { type: 'button', class: 'word-x', 'aria-label': `Remove ${w}`, onclick: () => { save(myWords().filter((x) => x !== w)); draw(); toast(`"${w}" removed`, { action: 'Undo', onAction: () => { save([...myWords(), w]); } }); } }, icon('close', 14))))
      : [h('p', { class: 'muted words-empty' }, 'No words yet. When Correct marks a name or a term you meant, tap it and choose Always keep, or add it here.')]));
  };
  const add = (e) => {
    e.preventDefault();
    const w = fix.cleanWords([input.value])[0];
    if (!w) { toast('Type one word: letters, digits, a hyphen or an apostrophe.'); return; }
    if (!myWords().includes(w)) save([...myWords(), w]);
    input.value = '';
    draw();
    input.focus();
  };
  draw();
  openSheet({ title: 'My words', body: h('div', { class: 'words' },
    h('p', { class: 'muted' }, 'Correct leaves these words as you typed them and can suggest them. They are saved with your tasks, so all your devices use them. The names of your accounts and people are left alone too.'),
    h('form', { class: 'words-add', onsubmit: add }, input, h('button', { type: 'submit', class: 'btn btn-main' }, 'Add')),
    list) });
}

/* ---------- appearance: light, dark or automatic ---------- */

const LOOKS = { light: ['Light', 'A white page'], dark: ['Dark', 'A dark grey page, easier on the eyes at night'], auto: ['Automatic', 'The same as this device, and it changes with it'] };
const lookNow = () => (window.myTheme ? window.myTheme.get() : 'light');
function setLook(v) {
  if (!window.myTheme) return;
  window.myTheme.set(v);
  toast(`${LOOKS[v][0]} look on this ${store.device()}`);
}
function openAppearance() {
  const now = lookNow();
  const opt = (v) => h('button', { type: 'button', role: 'radio', class: `look-opt${now === v ? ' is-on' : ''}`, 'aria-checked': now === v ? 'true' : 'false', dataset: { look: v },
    onclick: () => { closeLayer(); setLook(v); } },
    h('span', { class: `look-pic is-${v}`, 'aria-hidden': 'true' }, h('i', {}), h('i', {}), h('i', {})),
    h('span', { class: 'look-t' }, h('b', {}, LOOKS[v][0]), h('small', {}, LOOKS[v][1])),
    now === v ? icon('check', 20) : null);
  openSheet({ title: 'Appearance', body: h('div', {},
    h('div', { class: 'look-list', role: 'radiogroup', 'aria-label': 'Appearance' }, opt('light'), opt('dark'), opt('auto')),
    h('p', { class: 'muted look-note' }, 'Each device keeps its own choice.')) });
}

/* ---------- the command menu (Ctrl+K), as in Linear ---------- */

const MOD = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '\u2318' : 'Ctrl';
function openCommandMenu() {
  if (document.querySelector('.overlay')) return;
  openPalette({ build: commands });
}
// Adds a task typed in the command menu, reading a date, #account, !priority and @person.
function addFromMenu(read) {
  const title = (read.title || '').trim();
  if (!title) { toast('Add a name for the task as well.'); return; }
  const props = { title, account: ui.account && ui.account !== '__none' ? ui.account : (accountById(ui.lastAccount) ? ui.lastAccount : (accounts()[0] || {}).id || '') };
  for (const k of ['account', 'due', 'priority', 'assignee']) if (read[k] !== undefined) props[k] = read[k];
  let id = null;
  store.mutate((d, now) => { const t = M.newTask(props, now); d.tasks[t.id] = t; id = t.id; ui.flash = t.id; });
  toast(read.found.length ? `Task added: ${smartSummary(read)}` : 'Task added', { action: 'Open', onAction: () => openTask(id), ms: 6000 });
}
function commands(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (text) => words.every((w) => text.toLowerCase().includes(w));
  const keep = (list) => (words.length ? list.filter((x) => hit(`${x.label} ${x.keys || ''}`)) : list);
  const actions = keep([
    { label: 'New task', ic: 'plus', kbd: 'N', keys: 'add create', run: () => openNewTask({}) },
    { label: 'Search tasks', ic: 'search', kbd: '/', keys: 'find', run: () => openSearch() },
    { label: 'Copy week summary', ic: 'copy', keys: 'report email', run: copyWeek },
    { label: 'Export to Excel', ic: 'download', keys: 'csv download', run: exportCsv },
    { label: 'Reminders', ic: 'bell', keys: 'notification alert', run: openReminders },
    { label: 'Accounts', ic: 'list', hint: 'Rename, add or reorder', keys: 'projects clients', run: openAccounts },
    { label: 'Sync now', ic: 'sync', keys: 'github save refresh', run: () => store.syncNow() },
    ...Object.entries(LOOKS).filter(([v]) => v !== lookNow()).map(([v, [name]]) => ({ label: `Appearance: ${name}`, ic: 'grid', keys: `theme look ${v === 'dark' ? 'night' : ''}`, run: () => setLook(v) })),
    { label: 'How it works', ic: 'note', keys: 'help guide keyboard shortcuts', run: openHelp },
  ]);
  const screens = keep([
    { label: 'Today', ic: 'calendar', kbd: '1', keys: 'go home dashboard due late overdue', run: () => go('home') },
    { label: 'Board', ic: 'board', kbd: '2', keys: 'go columns kanban', run: () => go('board') },
    { label: 'Calendar', ic: 'calendar', kbd: '3', keys: 'go month week', run: () => { if (ui.cal.mode === 'timeline') { ui.cal.mode = 'month'; saveUi(); } go('calendar'); } },
    { label: 'Timeline', ic: 'calendar', keys: 'go gantt', run: () => { ui.cal.mode = 'timeline'; saveUi(); go('calendar'); } },
    { label: 'List', ic: 'list', kbd: '4', keys: 'go tasks', run: () => go('list') },
    { label: 'Waiting on others', ic: 'pause', keys: 'go waiting', run: () => goList('waiting') },
    { label: 'Finished tasks', ic: 'check', keys: 'go done', run: () => goList('done') },
  ]);
  const accts = keep(accounts().map((a) => ({ label: a.name, lead: swatch(a.color), hint: 'Show only this account', keys: 'account filter', run: () => filterAccount(a.id) })));
  if (!words.length) return [{ title: 'Actions', items: actions }, { title: 'Go to', items: screens }, { title: 'Accounts', items: accts }];
  // Tasks: names that hold every word typed, open ones first, then the closest match.
  // A match in the name ranks above a match on the account or the person only.
  const ql = q.toLowerCase();
  const rank = (t) => { const n = (t.title || '').toLowerCase(); return n.startsWith(ql) ? 2 : hit(n) ? 1 : 0; };
  const found = allTasks().filter((t) => hit(`${t.title} ${accountName(t.account)} ${t.assignee || ''}`))
    .sort((a, b) => rank(b) - rank(a) || (a.status === 'done') - (b.status === 'done') || M.cmpOpen(a, b))
    .slice(0, 8)
    .map((t) => ({ label: t.title || 'Untitled', lead: statusBox(t.status, 18), hint: [accountName(t.account), t.due ? M.fmtDate(t.due, { weekdayName: false }) : ''].filter(Boolean).join(', '), run: () => openTask(t.id) }));
  const read = Q.parseQuickAdd(q, { accounts: accounts(), people: people(), today: M.today() });
  const add = read.title ? [{ label: `Add task: ${read.title}`, ic: 'plus', hint: read.found.length ? smartSummary(read) : '', run: () => addFromMenu(read) }] : [];
  return [{ title: 'Tasks', items: found }, { title: 'Actions', items: actions }, { title: 'Go to', items: screens }, { title: 'Accounts', items: accts }, { title: 'New', items: add }];
}

function openAccounts() {
  const listEl = h('div', { class: 'acc-list' });
  const change = (fn) => store.mutate((d, now) => { fn(d.settings.accounts); d.settings.updatedAt = now; });
  const draw = () => {
    const list = accounts();
    listEl.replaceChildren(...list.map((a, i) => {
      const name = h('input', { type: 'text', dir: 'auto', 'aria-label': 'Account name', maxlength: 40 });
      name.value = a.name;
      name.addEventListener('change', () => { const v = name.value.trim(); if (v && v !== a.name) change((arr) => { const x = arr.find((y) => y.id === a.id); if (x) x.name = v; }); else name.value = a.name; });
      return h('div', { class: 'acc-row' },
        h('button', { type: 'button', class: 'sw-btn', 'aria-label': `Change colour of ${a.name}`, style: { background: a.color }, onclick: () => { change((arr) => { const x = arr.find((y) => y.id === a.id); if (x) x.color = M.ACCOUNT_COLORS[(M.ACCOUNT_COLORS.indexOf(x.color) + 1) % M.ACCOUNT_COLORS.length]; }); draw(); } }),
        name,
        h('button', { type: 'button', class: 'icon-btn', disabled: i === 0, 'aria-label': `Move ${a.name} up`, onclick: () => { change((arr) => { const j = arr.findIndex((y) => y.id === a.id); if (j > 0) [arr[j - 1], arr[j]] = [arr[j], arr[j - 1]]; }); draw(); } }, icon('up', 18)),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Delete ${a.name}`, onclick: async () => {
          const n = allTasks().filter((t) => t.account === a.id).length;
          if (n && !(await ask({ title: `Delete ${a.name}?`, text: `${n} ${n === 1 ? 'task uses' : 'tasks use'} this account. They stay, and show under No account.`, ok: 'Delete', danger: true }))) return;
          change((arr) => { const j = arr.findIndex((y) => y.id === a.id); if (j >= 0) arr.splice(j, 1); });
          if (ui.account === a.id) { ui.account = ''; saveUi(); }
          draw();
        } }, icon('trash', 18)));
    }));
  };
  draw();
  const body = h('div', {}, h('p', { class: 'muted' }, 'Accounts group your tasks: a client, a contract, a tender, your team.'), listEl,
    h('button', { type: 'button', class: 'btn', onclick: () => {
      change((arr) => arr.push({ id: M.uid('a'), name: 'New account', color: M.ACCOUNT_COLORS[arr.length % M.ACCOUNT_COLORS.length] }));
      draw();
      const inputs = listEl.querySelectorAll('input'); const last = inputs[inputs.length - 1]; if (last) { last.focus(); last.select(); }
    } }, icon('plus', 18), 'Add account'));
  openSheet({ title: 'Accounts', body });
}

/* ---------- connecting to GitHub ---------- */

function tokenUrl(repo) {
  const dev = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'phone' : 'computer';
  const p = new URLSearchParams({ name: `My Tasks ${dev}`, description: `Lets the My Tasks app save to ${repo || 'my private data repo'}`, expires_in: '366', contents: 'write' });
  return `https://github.com/settings/personal-access-tokens/new?${p.toString()}`;
}

function openSetup(prefill) {
  const repo = h('input', { id: 's-repo', type: 'text', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', placeholder: 'yourname/my-tasks-data' });
  repo.value = (prefill && prefill.repo) || (S.cfg && S.cfg.repo) || store.guessRepo();
  const token = h('input', { id: 's-token', type: 'password', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'github_pat_...' });
  const msg = h('p', { class: 'form-msg', role: 'alert' });
  const link = h('a', { class: 'btn', href: tokenUrl(repo.value), target: '_blank', rel: 'noopener' }, icon('open', 18), 'Create the token on GitHub');
  repo.addEventListener('input', () => { link.href = tokenUrl(store.cleanRepoName(repo.value)); });
  const go = h('button', { type: 'submit', class: 'btn btn-main' }, 'Connect');
  const form = h('form', { class: 'setup', onsubmit: async (e) => {
    e.preventDefault();
    msg.textContent = ''; go.disabled = true; go.textContent = 'Checking';
    try {
      await store.connect(repo.value, token.value);
      closeLayer();
      toast('Connected. Your tasks now sync through GitHub.');
      brand.refresh(true);
    } catch (err) { msg.textContent = err.message || 'That did not work. Check the repo name and the token.'; go.disabled = false; go.textContent = 'Connect'; }
  } },
    h('p', { class: 'setup-by' }, h('b', {}, 'My Tasks'), `, created by ${OWNER}`),
    h('p', {}, 'Your tasks and files are kept in a private GitHub repo of yours. Each device needs a token, which is a key that lets it read and save there.'),
    h('ol', { class: 'steps' },
      h('li', {}, h('b', {}, 'Create the token.'), ' The button opens GitHub with the form filled in.', h('div', { class: 'step-act' }, link)),
      h('li', {}, h('b', {}, 'On that page, '), 'under Repository access choose ', h('b', {}, 'Only select repositories'), ' and pick your data repo. Under Permissions, Contents must say ', h('b', {}, 'Read and write'), '. Then press Generate token and copy it.'),
      h('li', {}, h('b', {}, 'Paste it here.'),
        h('div', { class: 'field' }, h('label', { for: 's-repo' }, 'Data repo'), repo),
        h('div', { class: 'field' }, h('label', { for: 's-token' }, 'Token'), token))),
    msg,
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', onclick: () => closeLayer() }, store.connected() ? 'Cancel' : 'Not now'), go),
    h('p', { class: 'muted' }, 'The token is saved in this browser only. It can open that one repo and nothing else in your account. Already connected on another device? Paste its link from Menu, Connect another device, into the token box.'));
  openSheet({ title: store.connected() ? 'Reconnect to GitHub' : 'Connect to GitHub', body: form, wide: true });
  if (!touch()) (repo.value ? token : repo).focus();
}

async function handleSetupLink() {
  const p = S.pendingSetup;
  S.pendingSetup = null;
  if (!p) return;
  if (S.cfg && S.cfg.repo === p.repo && S.cfg.token === p.token) return;
  const yes = await ask({ title: 'Connect this device?', text: `This link connects this device to ${p.repo}. Go on only if you made the link yourself on your other device.`, ok: 'Connect' });
  if (!yes) return;
  try { await store.connect(p.repo, p.token); toast('Connected. Your tasks are loading.'); brand.refresh(true); }
  catch (e) { toast(e.message || 'The link did not work.', { tone: 'bad', ms: 8000 }); openSetup({ repo: p.repo }); }
}

async function openDeviceSheet() {
  const link = store.setupLink();
  const qrBox = h('div', { class: 'qr' });
  const body = h('div', {},
    h('p', {}, 'On your phone, open the camera and point it at this code. On another computer, copy the link and open it there.'),
    qrBox,
    h('div', { class: 'btn-row is-left' }, h('button', { type: 'button', class: 'btn btn-main', onclick: async () => { if (await copyText(link)) toast('Link copied'); } }, icon('copy', 18), 'Copy the link')),
    h('p', { class: 'muted' }, 'The code and the link contain your token. Use them yourself and do not send them to anyone.'));
  openSheet({ title: 'Connect another device', body });
  try {
    const { makeQr } = await import('./qr.js');
    qrBox.append(await makeQr(link));
  } catch (e) { qrBox.append(h('p', { class: 'muted' }, 'The code could not be drawn. Use the link instead.')); }
}

function openSyncSheet() {
  const when = S.lastSync ? M.fmtStamp(S.lastSync) : 'not yet';
  const states = { local: 'Not connected', syncing: 'Checking GitHub', saving: 'Sending your changes', idle: 'Everything is saved on GitHub', offline: 'No connection. Changes are kept here and sent when you are back online.', auth: 'GitHub needs a new token for this device', error: 'Something stopped the sync' };
  const body = h('div', {},
    h('dl', { class: 'facts' },
      h('dt', {}, 'Status'), h('dd', {}, states[S.state] || ''),
      h('dt', {}, 'Data repo'), h('dd', {}, S.cfg ? S.cfg.repo : 'none'),
      h('dt', {}, 'Last sync'), h('dd', {}, when),
      S.error ? h('dt', {}, 'Message') : null, S.error ? h('dd', {}, S.error) : null),
    h('div', { class: 'btn-row is-left' },
      store.connected() ? h('button', { type: 'button', class: 'btn btn-main', onclick: async () => { await store.syncNow(); closeLayer(); toast(S.state === 'idle' ? 'Synced' : 'Could not sync yet'); } }, icon('sync', 18), 'Sync now') : null,
      h('button', { type: 'button', class: 'btn', onclick: () => { closeLayer(); setTimeout(() => openSetup(), 60); } }, store.connected() ? 'Use a new token' : 'Connect'),
      store.connected() ? h('button', { type: 'button', class: 'btn btn-danger', onclick: async () => {
        if (!(await ask({ title: 'Disconnect this device?', text: 'The token and the copy of your tasks are removed from this browser, and reminders stop on this device. Everything stays on GitHub and on your other devices.', ok: 'Disconnect', danger: true }))) return;
        try { await remind.turnOff(); } catch (e) { /* the device is disconnected all the same */ }
        fix.forgetAll();
        brand.forget();
        try { localStorage.removeItem(DRAFTS); } catch (e) { /* private mode */ }
        lastOpen.set('');
        store.disconnect(true);
      } }, 'Disconnect this device') : null));
  openSheet({ title: 'Sync and connection', body });
}

/* ---------- reminders ---------- */

function openReminders() {
  const kind = store.device();
  const state = h('p', { class: 'rem-state' });
  const what = h('p', {});
  const done = h('p', { class: 'rem-ok', role: 'status' });
  const msg = h('p', { class: 'form-msg', role: 'alert' });
  const btn = h('button', { type: 'button', class: 'btn btn-main', id: 'rem-btn' });
  const more = h('p', { class: 'muted' });
  let time = remind.knownTime();
  const draw = () => {
    const on = remind.isOn();
    state.className = `rem-state${on ? ' is-on' : ''}`;
    btn.hidden = false;
    if (!remind.supported()) {
      state.replaceChildren(icon('bell', 20), 'This browser cannot receive notifications.');
      what.textContent = 'On an iPhone or iPad, add this page to the Home Screen and open it from there. On a computer, use Chrome, Edge or Firefox.';
      more.textContent = '';
      btn.hidden = true;
      return;
    }
    if (!store.connected()) {
      state.replaceChildren(icon('bell', 20), 'Connect GitHub first.');
      what.textContent = 'Reminders are sent from your private data repo, so this device has to be connected to it.';
      more.textContent = '';
      btn.textContent = 'Connect';
      return;
    }
    state.replaceChildren(icon(on ? 'check' : 'bell', 20), on ? `Reminders are on for this ${kind}.` : `Reminders are off on this ${kind}.`);
    what.textContent = `Every morning${time ? ` at ${time}` : ''}, this ${kind} gets a notification with what is due today and what is late. A day with nothing due stays quiet.`;
    more.textContent = 'Turn reminders on once on every device that should get them. They are sent from your data repo, so the app does not have to be open.';
    btn.textContent = on ? 'Turn off on this device' : 'Turn on reminders';
    btn.className = on ? 'btn' : 'btn btn-main';
  };
  btn.addEventListener('click', async () => {
    if (!store.connected()) { closeLayer(); setTimeout(() => openSetup(), 60); return; }
    const turningOn = !remind.isOn();
    msg.textContent = ''; done.textContent = '';
    btn.disabled = true;
    btn.textContent = turningOn ? 'Turning on' : 'Turning off';
    try {
      if (turningOn) { await remind.turnOn(); done.textContent = `Done. A test notification should reach this ${kind} within a minute or two.`; }
      else { await remind.turnOff(); done.textContent = `This ${kind} gets no more reminders.`; }
    } catch (e) { msg.textContent = e.message || 'That did not work. Try again.'; }
    btn.disabled = false;
    draw();
  });
  openSheet({ title: 'Reminders', body: h('div', { class: 'rem' }, state, what, done, msg, h('div', { class: 'btn-row is-left' }, btn), more) });
  draw();
  if (store.connected()) remind.dailyTime().then((t) => { if (t && t !== time) { time = t; draw(); } });
}

function openHelp() {
  const li = (b, t) => h('li', {}, h('b', {}, b), ' ', t);
  openSheet({ title: 'How it works', wide: true, body: h('div', { class: 'help' },
    h('ul', {},
      li('Add a task.', 'Press + (New task on a computer). Give it a name, a due date, a priority, an account and a person.'),
      li('Type the details in the name.', 'A date such as fri, tomorrow, next week or 25 dec, #account, !high or !low, and @name fill themselves in. Labels under the box show what was understood; the cross on one keeps those words in the name.'),
      li('Today.', 'Late tasks first, then each day with what is due on it. The chart on top shows how many tasks are due on each day: press a day to go to it. The summary shows your open tasks by status, account and person, and what was added and finished each week.'),
      li('Board.', 'Four columns: To do, In progress, Waiting, Done. Use the three dots on a card to move it. On a computer you can also drag the card.'),
      li('Calendar.', 'Month or week. Tap a day to see what is due and to add a task for it. On a computer, drag a task to another day to change its date.'),
      li('Timeline.', 'Calendar, Timeline shows tasks as bars from their start date to their due date. Zoom to days, weeks, months or Fit; group by account, person or status; tap a group to fold it, or its + to add a task to it.'),
      li('Plan on the timeline.', 'On a computer, drag a bar to move it, or drag its ends to change the dates. On a phone, press and hold a bar until it lifts, then slide it. Tasks with no dates sit under No dates yet: click (or tap) a day on a task\'s row to give it that due date.'),
      li('List.', 'Every task: open, waiting or done. Group the open ones by account, status, priority or due date, and tap a group heading to fold it away.'),
      li('One account.', 'Pick an account under the dark band (at its top right on a phone) and every screen shows only that account.'),
      li('Task page.', 'Tap a task to open it. The box at the bottom adds an update, with emails, Word files, PDFs or photos up to 25 MB each. Subtasks fill the progress by themselves.'),
      li('Finish.', 'Tick the box beside the task. A repeating task then adds its next copy, and asks first if you tick a copy before its date.'),
      li('Swipe.', 'On a phone, swipe a task to the right to finish it, or to the left to move it to tomorrow. Each one can be undone.'),
      li('Correct.', 'Fixes spelling and grammar in the title, the notes, the subtasks or an update. Every change is marked: tap one to pick another word, keep yours, or Always keep a name or term. The spelling is also checked with a word list on your device, which catches badly mangled words and works offline.'),
      li('Reminders.', 'Menu, Reminders turns on a morning notification on this device with what is due today and what is late. Turn it on once on each device.'),
      li('Report.', 'Menu, Copy week summary gives a text you can paste into an email. Export to Excel gives every task.'),
      li('Keyboard.', `On a computer, ${MOD}+K opens the command menu: type part of a task's name, a screen or an action and press Enter. N adds a task, / searches, 1 to 4 switch screens.`),
      li('Sync.', 'Changes save to your private GitHub repo and show on your other devices within about 15 seconds. Without a connection they wait on the device and go up later.'),
      li('Older tasks.', 'Tasks finished more than 30 days ago move to List, Done, Show older finished tasks.'),
      li('Home Screen.', 'On the phone, use the browser menu to add this page to the Home Screen. It then opens like an app.')),
    h('p', { class: 'help-by' }, `My Tasks ${VERSION}, created by `, h('b', {}, OWNER), '.')) });
}

/* ---------- drawing everything ---------- */

// While a row is being swiped, a redraw (say, from a sync) waits until the finger lifts, so
// the row under the finger is not swapped for a new one halfway through the gesture.
let holdDraw = false, drawWanted = false;
function renderAll() {
  if (holdDraw) { drawWanted = true; return; }
  renderSync(); renderNav(); renderBand(); renderAccounts(); renderBanner(); renderView(); refreshDetail();
}
function releaseDraw() {
  holdDraw = false;
  if (drawWanted) { drawWanted = false; renderAll(); }
}

function wire() {
  const addReader = smartReader($('add-input'), $('add-chips'), null, { hint: true });
  $('add-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('add-input');
    if (addTask(addReader.now())) { inp.value = ''; addReader.clear(); }
    if (!touch()) inp.focus();
  });
  $('search-btn').addEventListener('click', () => { if ($('search-row').hidden) openSearch(); else { clearSearch(); renderAll(); } });
  $('search-close').addEventListener('click', () => { clearSearch(); renderAll(); });
  $('search-input').addEventListener('input', debounce(() => setQuery($('search-input').value), 150));
  $('fab').addEventListener('click', () => openNewTask({}));
  swipeRows($('list'));
  swipeRows($('agenda'));
  $('side-new').addEventListener('click', () => openNewTask({}));
  $('menu-btn').addEventListener('click', openMenu);
  $('acct-pick').addEventListener('click', openAccountPick);
  $('brand').addEventListener('click', () => go('home'));
  $('sync-btn').addEventListener('click', () => (store.connected() ? openSyncSheet() : openSetup()));
  $('file-input').addEventListener('change', (e) => { addPending(e.target.files); e.target.value = ''; });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); openCommandMenu(); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '');
    if (e.key === 'Escape' && !typing && layerCount() && !document.querySelector('.overlay') && !document.querySelector('.menu')) { closeLayer(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.overlay')) return;
    if (e.key === 'n') { e.preventDefault(); openNewTask({}); }
    if (/^[1-4]$/.test(e.key)) { e.preventDefault(); go(NAVS[Number(e.key) - 1][0]); }
    if (e.key === '/') { e.preventDefault(); openSearch(); }
  });
  // A window that becomes wide or narrow changes between the computer and the phone layout.
  // An open task is drawn again for it, with the update and the files you were adding.
  WIDE.addEventListener('change', () => {
    renderAll();
    const t = D && !D.readOnly && !D.posting ? S.data.tasks[D.id] : null;
    if (!t || t.gone) return;
    const { pending, more } = D;
    flushFields();
    buildDetail(t);
    Object.assign(D, { pending, more });
    renderPending(); showOptions(t);
  });
  // The on-screen keyboard. An iPhone lays it over the page, so --kb lifts the update box and the
  // sheets above it. Android makes the page shorter instead. On both, the bar at the bottom makes
  // way while the keyboard is open, and only then: a box can stay in use after its keyboard was closed.
  const vv = window.visualViewport;
  if (vv && touch()) {
    const typing = () => { const el = document.activeElement; return !!el && el.matches('input, textarea'); };
    let full = vv.height, width = vv.width;
    const fit = (e) => {
      const kb = window.innerHeight - vv.height - vv.offsetTop;
      document.documentElement.style.setProperty('--kb', kb > 80 && vv.scale === 1 ? `${Math.round(kb)}px` : '0px');
      if (e && e.type === 'resize') { full = typing() && vv.width === width ? Math.max(full, vv.height) : vv.height; width = vv.width; }
      document.body.classList.toggle('kb-open', typing() && vv.scale === 1 && full - vv.height > 120);
    };
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    document.addEventListener('focusin', fit);
    document.addEventListener('focusout', () => setTimeout(fit, 0));
  }
  // A new day: redraw so the days and the late tasks are right.
  let day = M.today();
  setInterval(() => { if (M.today() !== day) { day = M.today(); renderAll(); } }, 60000);
}

function start() {
  store.on((what) => { if (what === 'status') { renderSync(); renderBanner(); } else renderAll(); });
  store.init();
  brand.show();
  $('foot').replaceChildren(`My Tasks ${VERSION}. Created by `, h('b', {}, OWNER), '.');
  wire();
  renderAll();
  // Opened from a reminder: start on what is due.
  const fromReminder = () => { if (location.hash !== '#today') return false; try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* stays in the address */ } showDue(); return true; };
  const reminded = fromReminder();
  // The same two kinds of link, opened in a tab where the app is already running.
  window.addEventListener('hashchange', () => {
    if (/[#&]setup=/.test(location.hash)) { if (store.takeSetupLink()) handleSetupLink(); } else fromReminder();
  });
  if (S.pendingSetup) handleSetupLink();
  else if (!S.cfg && !M.hasContent(S.data)) openSetup();
  else if (!reminded) openTask(lastOpen.get(), true);
  if (store.connected()) { setTimeout(() => brand.refresh(), 1200); setTimeout(() => remind.refresh(), 5000); }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    // The service worker asks which version this page runs, so it can reload pages left on an older one.
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data && e.data.type === 'version?' && e.ports && e.ports[0]) e.ports[0].postMessage({ v: 11 });
      // A tap on a reminder while the app is open: show what is due.
      if (e.data && e.data.type === 'show' && e.data.view === 'today') showDue();
    });
    navigator.serviceWorker.register('sw.js').then((reg) => {
      // A page that stays open for days looks for a new version when you leave it, once an hour at
      // most, so the new one is there when you come back. Not while something is half done.
      let looked = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden || Date.now() - looked < 3600000 || document.querySelector('.overlay') || (D && D.pending && D.pending.length)) return;
        looked = Date.now();
        reg.update().catch(() => { /* no connection: next time */ });
      });
    }).catch(() => { /* the app works without it */ });
  }
}

start();
