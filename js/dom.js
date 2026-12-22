// dom.js: small building blocks for the screen: make elements, icons,
// pop-up sheets, menus and short messages. All text goes in as text, never
// as HTML, so nothing typed into a task can run as code.

/* ---------- elements ---------- */

const PROPS = new Set(['value', 'checked', 'disabled', 'selected', 'hidden']);

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'style') { for (const [prop, val] of Object.entries(v)) { if (prop.startsWith('--')) el.style.setProperty(prop, val); else el.style[prop] = val; } }
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (PROPS.has(k)) el[k] = v;
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, String(v));
    }
  }
  add(el, kids);
  return el;
}
function add(el, kids) {
  for (const kid of kids) {
    if (kid === null || kid === undefined || kid === false) continue;
    if (Array.isArray(kid)) add(el, kid);
    else el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
}

/* ---------- icons (drawn here, 24 by 24, straight lines with square ends) ---------- */

const NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  search: ['M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14z', 'M16.2 16.2L21 21'],
  menu: ['M4 6.5h16', 'M4 12h16', 'M4 17.5h16'],
  back: ['M19 12H5', 'M11 6l-6 6 6 6'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  clip: ['M20 11.5l-8.3 8.3a5 5 0 0 1-7.1-7.1l8.7-8.7a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9'],
  note: ['M4 5h16v11H10l-5 4v-4H4z'],
  flag: ['M5 21V4', 'M5 4.5h12l-2.5 4 2.5 4H5'],
  repeat: ['M17 3l4 4-4 4', 'M3 11v-1a3 3 0 0 1 3-3h15', 'M7 21l-4-4 4-4', 'M21 13v1a3 3 0 0 1-3 3H3'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  plus: ['M12 5v14', 'M5 12h14'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6.5 7l1 13h9l1-13'],
  copy: ['M9 9h11v11H9z', 'M5 15V5a1 1 0 0 1 1-1h9'],
  download: ['M12 4v11', 'M7 11l5 5 5-5', 'M5 20h14'],
  share: ['M12 15V4', 'M8 8l4-4 4 4', 'M5 12v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7'],
  file: ['M7 3h7l5 5v13H7z', 'M14 3v5h5'],
  image: ['M3 5h18v14H3z', 'M8.5 8.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z', 'M21 16l-5-5-9 8'],
  mail: ['M3 5h18v14H3z', 'M3 7l9 6 9-6'],
  more: ['M5.5 12h.01', 'M12 12h.01', 'M18.5 12h.01'],
  right: ['M9 6l6 6-6 6'],
  up: ['M6 15l6-6 6 6'],
  alert: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17v.5'],
  edit: ['M4 20h4l10-10-4-4L4 16z', 'M13.5 6.5l4 4'],
  open: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  phone: ['M8 3h8a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M11 18h2'],
  list: ['M8 6h12', 'M8 12h12', 'M8 18h12', 'M4 6h.01', 'M4 12h.01', 'M4 18h.01'],
  sync: ['M20 5v5h-5', 'M4 19v-5h5', 'M19.5 10A8 8 0 0 0 5.6 7.6L4 9', 'M4.5 14a8 8 0 0 0 13.9 2.4L20 15'],
  board: ['M4 5h4.6v14H4z', 'M9.7 5h4.6v9H9.7z', 'M15.4 5H20v11.5h-4.6z'],
  calendar: ['M4 6h16v14H4z', 'M4 10.5h16', 'M8.5 3.7v3.6', 'M15.5 3.7v3.6'],
  user: ['M12 4.5a3.7 3.7 0 1 0 0 7.4a3.7 3.7 0 0 0 0-7.4z', 'M5 20a7 7 0 0 1 14 0'],
  left: ['M15 6l-6 6 6 6'],
  down: ['M6 9l6 6 6-6'],
  bell: ['M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z', 'M10 20.5a2 2 0 0 0 4 0'],
  pause: ['M9 5.5v13', 'M15 5.5v13'],
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  spell: ['M3.5 16.5l4.2-11 4.2 11', 'M5.1 12.5h5.2', 'M13.6 15.4l2.6 2.6 4.6-6'],
  keep: ['M7 4h10v16l-5-4-5 4z'],
};

export function icon(name, size = 20) {
  const svg = document.createElementNS(NS, 'svg');
  const set = { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': name === 'more' ? 3 : 1.7, 'stroke-linecap': 'square', 'stroke-linejoin': 'miter', 'aria-hidden': 'true', class: 'ic' };
  for (const [k, v] of Object.entries(set)) svg.setAttribute(k, v);
  for (const d of ICONS[name] || []) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); }
  return svg;
}

// The Today icon: a small page with today's date on it.
export function dayIcon(day, size = 22) {
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', class: 'ic ic-day' })) svg.setAttribute(k, v);
  const el = (tag, attrs, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text) e.textContent = text; svg.append(e); };
  el('path', { d: 'M4 4.5h16V20H4z', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7 });
  el('path', { d: 'M4 4.5h16v3.2H4z', fill: 'currentColor' });
  el('text', { x: 12, y: 17.1, 'text-anchor': 'middle' }, String(day));
  return svg;
}

// The square at the start of every task. Its shape says the status, so it still reads
// without colour: empty (to do), half filled (in progress), two bars (waiting), ticked (done).
export function statusBox(status, size = 22) {
  const svg = document.createElementNS(NS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', class: `sbox sbox-${status}` })) svg.setAttribute(k, v);
  const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); svg.append(e); };
  if (status === 'done') {
    el('rect', { x: 3, y: 3, width: 18, height: 18, rx: 1, class: 'bx-fill' });
    el('path', { d: 'M7.2 12.3l3.4 3.4 6.4-7.2', class: 'bx-mark' });
  } else if (status === 'waiting') {
    el('rect', { x: 3, y: 3, width: 18, height: 18, rx: 1, class: 'bx-fill' });
    el('path', { d: 'M9.5 8.2v7.6M14.5 8.2v7.6', class: 'bx-mark' });
  } else {
    el('rect', { x: 3.8, y: 3.8, width: 16.4, height: 16.4, rx: 1, class: 'bx-line' });
    if (status === 'doing') el('path', { d: 'M4 4h8v16H4z', class: 'bx-half' });
  }
  return svg;
}

/* ---------- layers: sheets and the task page close with the Back button ---------- */

const layers = [];
// again: the page was loaded again while this layer was open, so its step is in the history already.
export function openLayer(close, again = false) {
  layers.push(close);
  if (again && history.state && history.state.layer) return;
  try { history.pushState({ layer: layers.length }, ''); } catch (e) { /* ignore */ }
}
// Ask the top layer to close. The browser's Back does the same thing.
export function closeLayer() {
  if (!layers.length) return;
  try { history.back(); } catch (e) { const fn = layers.pop(); if (fn) fn(); }
}
export const layerCount = () => layers.length;
window.addEventListener('popstate', () => { const fn = layers.pop(); if (fn) fn(); });

/* ---------- sheet (a panel over the page) ---------- */

export function openSheet({ title, body, wide = false, onClose }) {
  const prev = document.activeElement;
  const closeBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => closeLayer() }, icon('close', 22));
  const sheet = h('div', { class: `sheet${wide ? ' is-wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheet-h' }, h('h2', {}, title), closeBtn),
    h('div', { class: 'sheet-b' }, body));
  const overlay = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === overlay) closeLayer(); } }, sheet);
  document.getElementById('sheet-root').append(overlay);
  // Escape closes the top sheet, unless a small menu is open over it: then only the menu closes.
  const onKey = (e) => { if (e.key === 'Escape' && !menuEl && overlay === document.getElementById('sheet-root').lastElementChild) { e.stopPropagation(); closeLayer(); } };
  document.addEventListener('keydown', onKey, true);
  openLayer(() => {
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    if (onClose) onClose();
    if (prev && prev.focus && document.contains(prev)) prev.focus({ preventScroll: true });
  });
  // On a computer, start in the first field. On a phone that would pop the keyboard
  // over the sheet before you have read it, so focus stays on the sheet itself.
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const first = coarse ? null : sheet.querySelector('.sheet-b input, .sheet-b button, .sheet-b select, .sheet-b textarea, .sheet-b a');
  sheet.tabIndex = -1;
  (first || sheet).focus({ preventScroll: true });
  return { sheet, close: closeLayer };
}

// A yes/no question. Resolves true only when the main button is pressed.
export function ask({ title, text, ok = 'OK', danger = false, cancel = 'Cancel' }) {
  return new Promise((resolve) => {
    let answer = false;
    const okBtn = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-main'}`, type: 'button', onclick: () => { answer = true; closeLayer(); } }, ok);
    const body = h('div', {},
      h('p', { class: 'ask-text' }, text),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn', type: 'button', onclick: () => closeLayer() }, cancel), okBtn));
    openSheet({ title, body, onClose: () => resolve(answer) });
    okBtn.focus();
  });
}

/* ---------- a small menu that drops from a button ---------- */

let menuEl = null;
export function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', menuKey, true); } }
function outside(e) { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }
function menuKey(e) { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); } }
export function popMenu(anchor, items) {
  closeMenu();
  const list = items.filter(Boolean);
  const anyIcon = list.some((it) => it.icon || it.lead);      // labels line up when only some items have an icon
  menuEl = h('div', { class: 'menu', role: 'menu' }, list.map((it) =>
    h('button', { class: `menu-item${it.danger ? ' is-danger' : ''}${it.on ? ' is-on' : ''}`, type: 'button', role: 'menuitem', onclick: () => { closeMenu(); it.run(); } },
      it.lead || (it.icon ? icon(it.icon, 18) : anyIcon ? h('span', { class: 'ic-gap', 'aria-hidden': 'true' }) : null), h('span', { dir: 'auto' }, it.label), it.note ? h('small', {}, it.note) : null)));
  document.body.append(menuEl);
  const r = anchor.getBoundingClientRect();
  const w = menuEl.offsetWidth, hgt = menuEl.offsetHeight;
  let left = Math.min(r.right - w, window.innerWidth - w - 8);
  left = Math.max(8, left);
  let top = r.bottom + 4;
  if (top + hgt > window.innerHeight - 8) top = Math.max(8, r.top - hgt - 4);
  menuEl.style.left = `${left}px`;
  menuEl.style.top = `${top}px`;
  setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', menuKey, true); }, 0);
  const first = menuEl.querySelector('button');
  if (first) first.focus();
}

/* ---------- short message at the bottom ---------- */

let toastTimer = 0;
export function toast(text, { action, onAction, ms = 4500, tone = '' } = {}) {
  const root = document.getElementById('toast-root');
  root.replaceChildren();
  clearTimeout(toastTimer);
  const el = h('div', { class: `toast${tone ? ' is-' + tone : ''}`, role: 'status' }, h('span', {}, text),
    action ? h('button', { type: 'button', onclick: () => { root.replaceChildren(); onAction(); } }, action) : null);
  root.append(el);
  toastTimer = setTimeout(() => { if (el.parentNode) el.remove(); }, ms);
}

/* ---------- copy and save ---------- */

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0', top: '0' } });
    ta.value = text; document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
    ta.remove();
    return ok;
  }
}

export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name, style: { display: 'none' } });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// Turn plain text into text with clickable web links.
export function linkify(text) {
  const out = [];
  const re = /https:\/\/[^\s<>"')\]]+/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const url = m[0].replace(/[.,;:!?]+$/, '');
    out.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
    last = m.index + url.length;
    re.lastIndex = last;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function debounce(fn, ms) {
  let t = 0;
  const run = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  run.flush = (...a) => { clearTimeout(t); fn(...a); };
  return run;
}
