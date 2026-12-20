// app.js: everything you see and tap. It reads the tasks from store.js,
// draws the lists and the task page, and sends every change back to the store.

import * as M from './model.js';
import * as store from './store.js';
import { S } from './store.js';
import { h, icon, ring, openLayer, closeLayer, layerCount, openSheet, ask, popMenu, toast, copyText, saveBlob, linkify, debounce } from './dom.js';

const $ = (id) => document.getElementById(id);
const UI_KEY = 'mytasks.ui';
const wide = () => window.matchMedia('(min-width: 960px)').matches;
const touch = () => window.matchMedia('(pointer: coarse)').matches;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function loadUi() { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch (e) { return {}; } }
const saved = loadUi();
const ui = {
  view: ['today', 'all', 'waiting', 'done'].includes(saved.view) ? saved.view : 'today',
  account: typeof saved.account === 'string' ? saved.account : '',
  lastAccount: typeof saved.lastAccount === 'string' ? saved.lastAccount : '',
  q: '', open: null, arch: null, older: null, flash: null,
};
function saveUi() { try { localStorage.setItem(UI_KEY, JSON.stringify({ view: ui.view, account: ui.account, lastAccount: ui.lastAccount })); } catch (e) { /* private mode */ } }

const drafts = new Map();   // an update you started typing, kept per task while the page is open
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
function people() {
  const set = new Map();
  for (const t of allTasks()) { const n = (t.waitingOn || '').trim(); if (n && !set.has(n.toLowerCase())) set.set(n.toLowerCase(), n); }
  return [...set.values()].sort((a, b) => a.localeCompare(b));
}

/* ---------- top bar and messages ---------- */

function renderHeader() {
  const d = new Date();
  $('today-line').textContent = `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;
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
  return h('div', { class: `banner is-${tone}` }, h('p', {}, text),
    h('div', { class: 'banner-acts' }, actions.map(([label, run]) => h('button', { type: 'button', class: 'link-btn', onclick: run }, label))));
}

/* ---------- the four numbers ---------- */

function renderStats() {
  const c = M.counts(scopeTasks());
  const cell = (key, n, label, run, alert) => h('button', { type: 'button', class: `stat${alert && n ? ' is-alert' : ''}`, onclick: run, 'aria-label': `${label}: ${n}` },
    h('b', { dataset: { stat: key } }, String(n)), h('span', {}, label));
  $('stats').replaceChildren(
    cell('overdue', c.overdue, 'Overdue', () => goSection('overdue'), true),
    cell('today', c.today, 'Due today', () => goSection('today')),
    cell('doing', c.doing, 'In progress', () => goSection('doing')),
    cell('waiting', c.waiting, 'Waiting', () => setView('waiting')));
}
function goSection(key) {
  clearSearch();
  setView('today');
  const el = document.querySelector(`[data-sec="${key}"]`);
  if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

/* ---------- views and the account filter ---------- */

function setView(v) { ui.view = v; saveUi(); renderTabs(); renderList(); }

function renderTabs() {
  const c = M.counts(scopeTasks());
  const tab = (v, label, n) => h('button', { type: 'button', role: 'tab', class: `tab${ui.view === v ? ' is-on' : ''}`, 'aria-selected': ui.view === v ? 'true' : 'false', dataset: { view: v }, onclick: () => { clearSearch(); setView(v); } },
    label, n !== undefined ? h('small', {}, String(n)) : null);
  $('tabs').replaceChildren(tab('today', 'Today'), tab('all', 'All', c.open), tab('waiting', 'Waiting', c.waiting), tab('done', 'Done'));
}

function renderChips() {
  const open = allTasks().filter((t) => t.status !== 'done');
  const chip = (id, label, color, n) => h('button', { type: 'button', class: `chip${ui.account === id ? ' is-on' : ''}`, 'aria-pressed': ui.account === id ? 'true' : 'false', dataset: { account: id },
    onclick: () => { ui.account = id; saveUi(); renderAll(); } },
    color ? h('i', { class: 'sw', style: { background: color } }) : null, label, n ? h('small', {}, String(n)) : null);
  const kids = [chip('', 'All accounts')];
  for (const a of accounts()) kids.push(chip(a.id, a.name, a.color, open.filter((t) => t.account === a.id).length));
  const none = open.filter((t) => !knownAccount(t)).length;
  if (none || ui.account === '__none') kids.push(chip('__none', 'No account', '#BEC4C9', none));
  $('acct-chips').replaceChildren(...kids);
}

/* ---------- the list ---------- */

function sections() {
  const t0 = M.today();
  const tasks = scopeTasks();
  if (ui.q.trim()) {
    const hits = allTasks().filter((t) => M.matches(t, ui.q, accountName(t.account)))
      .sort((a, b) => (a.status === 'done') - (b.status === 'done') || M.cmpOpen(a, b));
    return { secs: [{ key: 'hits', title: `Results for "${ui.q.trim()}"`, items: hits }], empty: ['Nothing matches.', 'Search looks in titles, notes, updates and file names.'], showAccount: true };
  }
  if (ui.view === 'today') {
    const g = M.todayGroups(tasks, t0);
    return {
      secs: [
        { key: 'overdue', title: 'Overdue', late: true, items: g.overdue },
        { key: 'today', title: 'Due today', items: g.dueToday },
        { key: 'doing', title: 'In progress', items: g.doing },
        { key: 'upcoming', title: 'Next 7 days', items: g.upcoming },
      ],
      empty: ['Nothing needs you today.', 'Tasks that are overdue, due today or in progress show here. Everything else is under All.'],
      showAccount: true, offerAll: tasks.filter((x) => x.status !== 'done').length,
    };
  }
  if (ui.view === 'all') {
    const open = tasks.filter((t) => t.status !== 'done');
    const secs = accounts().map((a) => ({ key: `a-${a.id}`, title: a.name, color: a.color, items: open.filter((t) => t.account === a.id).sort(M.cmpOpen) }));
    secs.push({ key: 'a-none', title: 'No account', color: '#BEC4C9', items: open.filter((t) => !knownAccount(t)).sort(M.cmpOpen) });
    return { secs, empty: ['No open tasks.', 'Type in the box above and press Add.'], showAccount: false };
  }
  if (ui.view === 'waiting') {
    const waiting = tasks.filter((t) => t.status === 'waiting');
    const groups = new Map();
    for (const t of waiting) {
      const name = (t.waitingOn || '').trim();
      const k = name.toLowerCase();
      if (!groups.has(k)) groups.set(k, { key: `w-${k}`, title: name || 'Nobody named yet', items: [] });
      groups.get(k).items.push(t);
    }
    const secs = [...groups.values()];
    for (const s of secs) s.items.sort((a, b) => (a.statusAt || 0) - (b.statusAt || 0));
    secs.sort((a, b) => (a.items[0].statusAt || 0) - (b.items[0].statusAt || 0));
    return { secs, empty: ['You are not waiting on anyone.', 'Set a task to Waiting and name the person. It shows here until they come back to you.'], showAccount: true, since: true };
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
    empty: ['Nothing finished yet.', 'Tap the circle next to a task when it is done.'],
    showAccount: true, doneDates: true,
  };
}

function renderList() {
  const { secs, empty, showAccount, since, doneDates, offerAll } = sections();
  const kids = [];
  const shown = secs.filter((s) => s.items.length);
  for (const s of shown) {
    kids.push(h('h2', { class: `sec-h${s.late ? ' is-late' : ''}`, dataset: { sec: s.key } },
      s.color ? h('i', { class: 'sw', style: { background: s.color } }) : null, h('span', { dir: 'auto' }, s.title), h('small', {}, String(s.items.length))));
    for (const t of s.items) kids.push(row(t, { showAccount, since, doneDates }));
  }
  if (!shown.length) kids.push(h('div', { class: 'empty' }, h('p', { class: 'empty-t' }, empty[0]), h('p', {}, empty[1]),
    offerAll ? h('button', { type: 'button', class: 'btn', onclick: () => setView('all') }, `Show all ${offerAll} open ${offerAll === 1 ? 'task' : 'tasks'}`) : null));
  if (ui.view === 'done' && !ui.q.trim()) kids.push(olderBlock());
  $('list').replaceChildren(...kids);
  if (ui.flash) {
    const el = document.querySelector(`.row[data-id="${ui.flash}"]`);
    ui.flash = null;
    if (el) { el.classList.add('is-new'); el.scrollIntoView({ block: 'nearest' }); }
  }
}

function row(t, { showAccount, since, doneDates }) {
  const acc = accountById(t.account);
  const done = t.status === 'done';
  const due = !done ? M.dueInfo(t.due) : null;
  const last = M.lastNote(t);
  const notes = M.noteCount(t);
  const files = M.taskFiles(t).length;
  const meta = [];
  if (showAccount && acc) meta.push(h('span', { class: 'tag' }, h('i', { class: 'sw', style: { background: acc.color } }), acc.name));
  if (due) meta.push(h('span', { class: `due is-${due.tone}` }, due.text));
  if (doneDates && t.doneAt) meta.push(h('span', {}, `Done ${M.fmtDate(M.ymd(new Date(t.doneAt)))}`));
  if (t.status === 'waiting') {
    const who = (t.waitingOn || '').trim();
    const days = t.statusAt ? Math.max(0, Math.floor((Date.now() - t.statusAt) / 86400000)) : 0;
    const label = since ? (days ? `${days} ${days === 1 ? 'day' : 'days'}` : 'Since today') : (who ? `Waiting on ${who}` : 'Waiting');
    meta.push(h('span', { class: 'tag' }, icon('clock', 14), label));
  }
  if (t.repeat && !done) meta.push(h('span', { class: 'tag', title: M.REPEATS[t.repeat] }, icon('repeat', 14), t.repeat === 'workday' ? 'Workdays' : t.repeat === 'weekly' ? 'Weekly' : 'Monthly'));
  if (notes) meta.push(h('span', { class: 'tag', title: 'Updates' }, icon('note', 14), String(notes)));
  if (files) meta.push(h('span', { class: 'tag', title: 'Files' }, icon('clip', 14), String(files)));
  const snippet = last ? (last.text || (last.files || []).map((f) => f.name).join(', ')).replace(/\s+/g, ' ') : '';
  return h('div', { class: `row${ui.open === t.id ? ' is-open' : ''}${done ? ' is-done' : ''}`, dataset: { id: t.id } },
    h('button', { type: 'button', class: 'ring-btn', 'aria-label': done ? `Mark not done: ${t.title}` : `Mark done: ${t.title}`, onclick: () => toggleDone(t.id) }, ring(t.status)),
    h('button', { type: 'button', class: 'row-main', onclick: () => openTask(t.id) },
      h('span', { class: 'row-title', dir: 'auto' }, t.priority && !done ? h('span', { class: 'prio', title: 'High priority' }, icon('flag', 15)) : null, t.title || 'Untitled'),
      meta.length ? h('span', { class: 'row-meta' }, meta) : null,
      snippet ? h('span', { class: 'row-last', dir: 'auto' }, h('time', {}, `${M.ago(last.at)}  `), snippet) : null));
}

function toggleDone(id) {
  const t = S.data.tasks[id];
  if (!t || t.gone) return;
  const prev = t.status;
  const prevDoneAt = t.doneAt || 0;
  let stamp = 0, spawned = null;
  store.mutate((d, now) => {
    stamp = now;
    const x = d.tasks[id];
    if (prev === 'done') M.setStatus(x, 'todo', now);
    else { const next = M.completeTask(d, x, now); spawned = next ? next.id : null; }
  });
  toast(prev === 'done' ? 'Moved back to To do' : spawned ? 'Done. The next one is in your list.' : 'Marked done', {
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

/* ---------- adding and searching ---------- */

function addTask(title) {
  title = title.trim();
  if (!title) return;
  clearSearch();
  if (ui.view === 'done') ui.view = 'all';
  const acct = ui.account && ui.account !== '__none' ? ui.account : (accountById(ui.lastAccount) ? ui.lastAccount : (accounts()[0] || {}).id || '');
  const props = { title, account: ui.account === '__none' ? '' : acct };
  if (ui.view === 'today') props.due = M.today();
  if (ui.view === 'waiting') props.status = 'waiting';
  store.mutate((d, now) => { const t = M.newTask(props, now); d.tasks[t.id] = t; ui.flash = t.id; });
  saveUi();
}

function clearSearch() {
  if (!ui.q && $('search-row').hidden) return;
  ui.q = ''; $('search-input').value = ''; $('search-row').hidden = true;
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
        box.append(h('div', { class: 'row is-done', dataset: { id: t.id } },
          h('span', { class: 'ring-btn' }, ring('done')),
          h('button', { type: 'button', class: 'row-main', onclick: () => openArchived(m, t) },
            h('span', { class: 'row-title', dir: 'auto' }, t.title),
            h('span', { class: 'row-meta' }, h('span', {}, accountName(t.account)), h('span', {}, `Done ${M.fmtDate(M.ymd(new Date(t.doneAt || 0)))}`)))));
      }
    }
  }
  return box;
}

/* ---------- the task page ---------- */

function showDetail() {
  const wasOpen = $('detail-col').classList.contains('is-open');
  $('detail-col').classList.add('is-open');
  if (!wide()) document.body.classList.add('no-scroll');
  if (!wasOpen) openLayer(hideDetail);
}
function hideDetail() {
  if (D) flushFields();
  D = null; ui.open = null; ui.arch = null;
  $('detail-col').classList.remove('is-open');
  document.body.classList.remove('no-scroll');
  renderEmptyDetail();
  renderList();
}
function renderEmptyDetail() {
  $('detail-col').replaceChildren(h('div', { class: 'detail-empty' }, h('p', { class: 'empty-t' }, 'Pick a task'), h('p', {}, 'Its updates and files open here.')));
}

function openTask(id) {
  const t = S.data.tasks[id];
  if (!t || t.gone) return;
  if (D) flushFields();
  ui.open = id; ui.arch = null;
  buildDetail(t);
  showDetail();
  renderList();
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
  D.saveTitle.flush(); D.saveNotes.flush(); D.saveWho.flush();
}

function buildDetail(t) {
  const id = t.id;
  const title = h('textarea', { class: 'd-title', rows: 1, dir: 'auto', 'aria-label': 'Task title', placeholder: 'Task title', enterkeyhint: 'done' });
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Status' }, M.STATUSES.map((s) =>
    h('button', { type: 'button', role: 'radio', class: 'seg-b', dataset: { status: s }, onclick: () => changeStatus(s) }, ring(s, 18), h('span', {}, M.STATUS_LABEL[s]))));
  const account = h('select', { id: 'f-account', onchange: () => { setF('account', account.value); ui.lastAccount = account.value; saveUi(); } });
  const due = h('input', { id: 'f-due', type: 'date', onchange: () => setF('due', due.value || '') });
  const who = h('input', { id: 'f-who', type: 'text', dir: 'auto', list: 'people-list', autocomplete: 'off', placeholder: 'Name' });
  const repeat = h('select', { id: 'f-repeat', onchange: () => setF('repeat', repeat.value) }, Object.entries(M.REPEATS).map(([v, label]) => h('option', { value: v }, label)));
  const prio = h('button', { type: 'button', class: 'prio-btn', 'aria-pressed': 'false', onclick: () => { const cur = S.data.tasks[id]; if (cur && !cur.gone) setF('priority', cur.priority ? 0 : 1); } }, icon('flag', 16), 'High priority');
  const t0 = M.today();
  const quick = [['Today', t0], ['Tomorrow', M.addDays(t0, 1)], [`Thu ${M.parseYmd(M.endOfWorkWeek(t0)).getDate()}`, M.endOfWorkWeek(t0)], [`Sun ${M.parseYmd(M.nextWeekStart(t0)).getDate()}`, M.nextWeekStart(t0)], ['No date', '']];
  const quickRow = h('div', { class: 'quick', 'aria-label': 'Quick due dates' }, quick.map(([label, v]) => h('button', { type: 'button', class: 'chip', dataset: { due: v }, onclick: () => setF('due', v) }, label)));
  const notes = h('textarea', { id: 'f-notes', class: 'd-notes', rows: 2, dir: 'auto', placeholder: 'Background, contract clause, who asked' });
  const comp = h('textarea', { class: 'comp-text', rows: 2, dir: 'auto', 'aria-label': 'New update', placeholder: 'Write an update: what happened, what is next' });
  const pendEl = h('div', { class: 'pending' });
  const postBtn = h('button', { type: 'button', class: 'btn btn-main', onclick: postUpdate }, 'Add update');
  const attachBtn = h('button', { type: 'button', class: 'btn', onclick: () => $('file-input').click() }, icon('clip', 18), 'Attach');
  const timeline = h('div', { class: 'timeline' });
  const count = h('small', {});

  const saveTitle = debounce(() => { const v = title.value.replace(/\s*\n\s*/g, ' ').trim(); if (v) setF('title', v); }, 600);
  const saveNotes = debounce(() => setF('notes', notes.value), 700);
  const saveWho = debounce(() => setF('waitingOn', who.value.trim()), 700);
  title.addEventListener('input', () => { autosize(title); saveTitle(); });
  title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); } });
  title.addEventListener('blur', () => { saveTitle.flush(); const cur = S.data.tasks[id]; if (cur && !cur.gone && !title.value.trim()) { title.value = cur.title; autosize(title); } });
  notes.addEventListener('input', () => { autosize(notes); saveNotes(); });
  notes.addEventListener('blur', () => saveNotes.flush());
  who.addEventListener('input', saveWho);
  who.addEventListener('change', () => saveWho.flush());
  who.addEventListener('blur', () => saveWho.flush());
  comp.addEventListener('input', () => { autosize(comp); drafts.set(id, comp.value); });
  comp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); postUpdate(); } });
  comp.addEventListener('paste', (e) => { const files = e.clipboardData && e.clipboardData.files; if (files && files.length) { e.preventDefault(); addPending(files); } });

  const top = h('div', { class: 'detail-top' },
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Back to the list', onclick: () => closeLayer() }, icon(wide() ? 'close' : 'back', 22)),
    h('span', { class: 'detail-top-t' }, 'Task'),
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Task options', onclick: (e) => taskMenu(e.currentTarget) }, icon('more', 22)));
  const field = (label, control, forId) => h('div', { class: 'field' }, h('label', { for: forId }, label), control);
  const body = h('div', { class: 'detail-scroll' },
    title, seg,
    h('div', { class: 'fields' }, field('Account', account, 'f-account'), field('Due', due, 'f-due'), field('Waiting on', who, 'f-who'), field('Repeat', repeat, 'f-repeat')),
    quickRow, prio,
    h('div', { class: 'field field-notes' }, h('label', { for: 'f-notes' }, 'Notes'), notes),
    h('section', { class: 'updates' },
      h('h2', {}, 'Updates', count),
      h('div', { class: 'composer' }, comp, pendEl, h('div', { class: 'comp-row' }, attachBtn, postBtn)),
      timeline));
  const col = $('detail-col');
  col.replaceChildren(top, body);
  col.ondragover = (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); col.classList.add('is-drop'); } };
  col.ondragleave = () => col.classList.remove('is-drop');
  col.ondrop = (e) => { col.classList.remove('is-drop'); if (e.dataTransfer && e.dataTransfer.files.length) { e.preventDefault(); addPending(e.dataTransfer.files); } };

  D = { id, readOnly: false, title, seg, account, due, who, repeat, prio, quickRow, notes, comp, pendEl, postBtn, attachBtn, timeline, count, pending: [], posting: false, editing: null, saveTitle, saveNotes, saveWho };
  comp.value = drafts.get(id) || '';
  refreshDetail(true);
  body.scrollTop = 0;
}

// Bring the open task page in line with the data, without touching a field you are typing in.
function refreshDetail(first) {
  if (!D || D.readOnly) return;
  const t = S.data.tasks[D.id];
  if (!t || t.gone) {
    const wasArchived = t && t.gone === 'archived';
    $('detail-col').replaceChildren(
      h('div', { class: 'detail-top' }, h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Back to the list', onclick: () => closeLayer() }, icon(wide() ? 'close' : 'back', 22)), h('span', { class: 'detail-top-t' }, 'Task')),
      h('div', { class: 'detail-empty' }, h('p', { class: 'empty-t' }, wasArchived ? 'This task moved to older finished tasks.' : 'This task was deleted.'), h('p', {}, wasArchived ? 'Find it under Done, Show older finished tasks.' : 'It was removed on one of your devices.')));
    D = null;
    return;
  }
  const act = document.activeElement;
  const put = (el, v) => { if (el !== act && el.value !== v) el.value = v; };
  put(D.title, t.title); if (first || D.title !== act) autosize(D.title);
  put(D.notes, t.notes || ''); if (first || D.notes !== act) autosize(D.notes);
  put(D.who, t.waitingOn || '');
  put(D.due, t.due || '');
  put(D.repeat, t.repeat || '');
  if (D.account !== act) {
    const opts = accounts().map((a) => h('option', { value: a.id }, a.name));
    opts.push(h('option', { value: '' }, 'No account'));
    D.account.replaceChildren(...opts);
    D.account.value = knownAccount(t);
  }
  for (const b of D.seg.children) { const on = b.dataset.status === t.status; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); }
  D.prio.classList.toggle('is-on', !!t.priority); D.prio.setAttribute('aria-pressed', t.priority ? 'true' : 'false');
  for (const b of D.quickRow.children) b.classList.toggle('is-on', b.dataset.due === (t.due || '') && !!t.due);
  $('people-list').replaceChildren(...people().map((n) => h('option', { value: n })));
  if (first) autosize(D.comp);
  if (!D.editing) renderTimeline(t);
  if (first) renderPending();
}

function changeStatus(s) {
  if (!D) return;
  const id = D.id;
  const cur = S.data.tasks[id];
  if (!cur || cur.gone || cur.status === s) return;
  let spawned = null;
  store.mutate((d, now) => {
    const x = d.tasks[id];
    if (s === 'done') spawned = M.completeTask(d, x, now); else M.setStatus(x, s, now);
  });
  if (s === 'waiting' && D && !D.who.value) D.who.focus();
  if (spawned) toast('Done. The next one is in your list.');
}

/* ---------- updates and attached files ---------- */

function renderTimeline(t) {
  const ups = M.liveUpdates(t);
  const notes = ups.filter((u) => u.kind !== 'status').length;
  D.count.textContent = notes ? String(notes) : '';
  if (!ups.length) { D.timeline.replaceChildren(h('p', { class: 'muted' }, 'No updates yet. Write the first one above.')); return; }
  D.timeline.replaceChildren(...ups.map((u) => entry(t, u, false)));
}

function entry(t, u, readOnly) {
  if (u.kind === 'status') return h('div', { class: 'tl tl-status' }, ring(u.text, 14), h('span', {}, M.statusLine(u)), h('time', {}, M.fmtStamp(u.at)));
  const files = u.files || [];
  return h('article', { class: 'tl', dataset: { update: u.id } },
    h('div', { class: 'tl-head' }, h('time', {}, M.fmtStamp(u.at), u.edited ? ' (edited)' : ''),
      readOnly ? null : h('button', { type: 'button', class: 'icon-btn is-sm', 'aria-label': 'Update options', onclick: (e) => updateMenu(e.currentTarget, t.id, u.id) }, icon('more', 18))),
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
    D.posting ? null : h('button', { type: 'button', class: 'icon-btn is-sm', 'aria-label': `Remove ${p.file.name}`, onclick: () => { D.pending.splice(i, 1); renderPending(); } }, icon('close', 16)),
    h('i', { class: 'bar-fill', style: { width: `${Math.round((p.state === 'done' ? 1 : p.progress) * 100)}%` } }))));
  D.postBtn.disabled = D.posting;
  D.attachBtn.disabled = D.posting;
  D.postBtn.textContent = D.posting ? 'Sending' : 'Add update';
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
    drafts.delete(id);
    me.pending = [];
    me.comp.value = '';
    if (D === me) autosize(me.comp);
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
  const box = h('div', { class: 'tl-edit' }, ta, h('div', { class: 'comp-row' }, h('button', { type: 'button', class: 'btn', onclick: () => finish(false) }, 'Cancel'), h('button', { type: 'button', class: 'btn btn-main', onclick: () => finish(true) }, 'Save')));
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
    area.replaceChildren(h('p', { class: 'muted' }, 'Reading the email'));
    try { const mail = await import('./mail.js'); area.replaceChildren(await mail.render(blob, f.name)); }
    catch (e) { area.replaceChildren(h('p', { class: 'muted' }, 'This email cannot be shown here. Download it and open it in Outlook.')); }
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
  const top = h('div', { class: 'detail-top' },
    h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Back to the list', onclick: () => closeLayer() }, icon(wide() ? 'close' : 'back', 22)),
    h('span', { class: 'detail-top-t' }, `Finished in ${M.fmtMonth(month)}`));
  const act = async (fn, msg) => {
    try { await fn(); delete ui.older.open[month]; closeLayer(); toast(msg); renderList(); }
    catch (e) { toast(e.message || 'That did not work. Try again.', { tone: 'bad' }); }
  };
  const meta = [accountName(t.account), `Done ${M.fmtDate(M.ymd(new Date(t.doneAt || 0)))}`];
  const body = h('div', { class: 'detail-scroll' },
    h('h2', { class: 'd-title is-static', dir: 'auto' }, t.title),
    h('p', { class: 'muted' }, meta.join(', ')),
    t.notes ? h('p', { class: 'tl-text', dir: 'auto' }, linkify(t.notes)) : null,
    h('div', { class: 'btn-row is-left' },
      h('button', { type: 'button', class: 'btn btn-main', onclick: () => act(() => store.restoreArchived(month, t.id), 'Moved back to your open tasks') }, 'Move back to To do'),
      h('button', { type: 'button', class: 'btn btn-danger', onclick: async () => { if (await ask({ title: 'Delete this task for good?', text: 'The task, its updates and its files are removed.', ok: 'Delete', danger: true })) act(() => store.deleteArchived(month, t.id), 'Task deleted'); } }, 'Delete')),
    h('section', { class: 'updates' }, h('h2', {}, 'Updates'), h('div', { class: 'timeline' }, M.liveUpdates(t).map((u) => entry(t, u, true)))));
  $('detail-col').replaceChildren(top, body);
  D = { id: t.id, readOnly: true };
  showDetail();
}

/* ---------- menu, accounts, exports ---------- */

function openMenu() {
  const item = (ic, label, hint, run) => h('button', { type: 'button', class: 'menu-row', onclick: () => { closeLayer(); setTimeout(run, 60); } }, icon(ic, 20), h('span', {}, h('b', {}, label), h('small', {}, hint)), icon('right', 16));
  const body = h('div', { class: 'menu-list' },
    item('list', 'Accounts', 'Rename, add or reorder your accounts', openAccounts),
    item('copy', 'Copy week summary', 'Done, in progress, waiting and overdue, by account', async () => { if (await copyText(M.weekText(S.data))) toast('Week summary copied. Paste it into an email.'); }),
    item('download', 'Export to Excel', 'All tasks as a .csv file that Excel opens', () => saveBlob(new Blob([M.toCSV(S.data)], { type: 'text/csv' }), `my-tasks-${M.today()}.csv`)),
    item('download', 'Download a backup', 'Everything as one .json file', () => saveBlob(new Blob([store.backupText()], { type: 'application/json' }), `my-tasks-backup-${M.today()}.json`)),
    store.connected() ? item('phone', 'Connect another device', 'Show a code or link for your phone or laptop', openDeviceSheet) : null,
    item('sync', store.connected() ? 'Sync and connection' : 'Connect GitHub', store.connected() ? S.cfg.repo : 'Sync between devices and attach files', store.connected() ? openSyncSheet : () => openSetup()),
    item('note', 'How it works', 'A one-minute guide', openHelp));
  openSheet({ title: 'Menu', body });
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
    } catch (err) { msg.textContent = err.message || 'That did not work. Check the repo name and the token.'; go.disabled = false; go.textContent = 'Connect'; }
  } },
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
  try { await store.connect(p.repo, p.token); toast('Connected. Your tasks are loading.'); }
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
        if (await ask({ title: 'Disconnect this device?', text: 'The token and the copy of your tasks are removed from this browser. Everything stays on GitHub and on your other devices.', ok: 'Disconnect', danger: true })) store.disconnect(true);
      } }, 'Disconnect this device') : null));
  openSheet({ title: 'Sync and connection', body });
}

function openHelp() {
  const li = (b, t) => h('li', {}, h('b', {}, b), ' ', t);
  openSheet({ title: 'How it works', wide: true, body: h('div', { class: 'help' },
    h('ul', {},
      li('Add.', 'Type in the box and press Add. From Today the task is due today.'),
      li('Open.', 'Tap a task to set its account, due date, who you are waiting on, and to write updates.'),
      li('Update.', 'Each update is stamped with the time. Attach emails, Word files, PDFs or photos up to 25 MB each. On a computer you can also drop files on the task or paste a screenshot.'),
      li('Finish.', 'Tap the circle. A repeating task puts its next copy in the list.'),
      li('Track.', 'Today shows overdue, due today and in progress. Waiting groups tasks by the person you are waiting on, oldest first.'),
      li('Report.', 'Menu, Copy week summary gives a text you can paste into an email. Export to Excel gives every task.'),
      li('Sync.', 'Changes save to your private GitHub repo and show on your other devices within about 15 seconds. Without a connection they wait on the device and go up later.'),
      li('Older tasks.', 'Tasks finished more than 30 days ago move to Done, Show older finished tasks.'),
      li('Home Screen.', 'On the phone, use the browser menu to add this page to the Home Screen. It then opens like an app.'))) });
}

/* ---------- drawing everything ---------- */

function renderAll() {
  renderHeader(); renderBanner(); renderStats(); renderTabs(); renderChips(); renderList(); refreshDetail();
}

function wire() {
  $('add-form').addEventListener('submit', (e) => { e.preventDefault(); const inp = $('add-input'); addTask(inp.value); inp.value = ''; if (!touch()) inp.focus(); });
  $('search-btn').addEventListener('click', () => { if ($('search-row').hidden) openSearch(); else { clearSearch(); renderList(); } });
  $('search-close').addEventListener('click', () => { clearSearch(); renderList(); });
  $('search-input').addEventListener('input', debounce(() => { ui.q = $('search-input').value; renderList(); }, 150));
  $('menu-btn').addEventListener('click', openMenu);
  $('sync-btn').addEventListener('click', () => (store.connected() ? openSyncSheet() : openSetup()));
  $('file-input').addEventListener('change', (e) => { addPending(e.target.files); e.target.value = ''; });
  window.matchMedia('(min-width: 960px)').addEventListener('change', () => { document.body.classList.toggle('no-scroll', !wide() && $('detail-col').classList.contains('is-open')); });
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '');
    if (e.key === 'Escape' && !typing && layerCount() && !document.querySelector('.overlay') && !document.querySelector('.menu')) { closeLayer(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.overlay')) return;
    if (e.key === 'n') { e.preventDefault(); $('add-input').focus(); }
    if (e.key === '/') { e.preventDefault(); openSearch(); }
  });
  // A new day: redraw so Today and Overdue are right.
  let day = M.today();
  setInterval(() => { if (M.today() !== day) { day = M.today(); renderAll(); } else renderHeader(); }, 60000);
}

function start() {
  store.on((what) => { if (what === 'status') { renderHeader(); renderBanner(); } else renderAll(); });
  store.init();
  renderEmptyDetail();
  wire();
  renderAll();
  if (S.pendingSetup) handleSetupLink();
  else if (!S.cfg && !M.hasContent(S.data)) openSetup();
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
}

start();
