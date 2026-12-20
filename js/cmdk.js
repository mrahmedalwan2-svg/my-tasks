// cmdk.js: the command menu, as in Linear. Ctrl+K (Cmd+K on a Mac) opens it: type to find a
// task, a screen or an action, move with the arrow keys and press Enter to run it.
// What it lists comes from app.js (build), so this file only draws and steers.

import { h, icon, openLayer, closeLayer } from './dom.js';

// build(query) returns sections: [{ title, items: [{ label, hint, ic, lead, kbd, run }] }].
export function openPalette({ placeholder = 'Type a command or search tasks', build }) {
  const prev = document.activeElement;
  const input = h('input', { type: 'text', class: 'cmdk-input', placeholder, 'aria-label': placeholder, autocomplete: 'off', spellcheck: 'false', dir: 'auto',
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cmdk-list', 'aria-autocomplete': 'list', enterkeyhint: 'go' });
  const list = h('div', { class: 'cmdk-list', id: 'cmdk-list', role: 'listbox', 'aria-label': 'Results' });
  const box = h('div', { class: 'cmdk', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command menu' },
    h('div', { class: 'cmdk-top' }, icon('search', 20), input, h('kbd', { class: 'cmdk-esc' }, 'Esc')),
    list,
    h('div', { class: 'cmdk-foot', 'aria-hidden': 'true' },
      h('span', {}, h('kbd', {}, '\u2191'), h('kbd', {}, '\u2193'), 'to move'), h('span', {}, h('kbd', {}, 'Enter'), 'to open'), h('span', {}, h('kbd', {}, 'Esc'), 'to close')));
  const overlay = h('div', { class: 'overlay is-cmdk', onmousedown: (e) => { if (e.target === overlay) closeLayer(); } }, box);
  let items = [], active = 0;

  function draw() {
    items = [];
    const kids = [];
    for (const sec of build(input.value.trim())) {
      if (!sec.items.length) continue;
      kids.push(h('div', { class: 'cmdk-sec', role: 'presentation' }, sec.title));
      for (const it of sec.items) {
        const i = items.length;
        items.push(it);
        kids.push(h('div', { class: 'cmdk-item', role: 'option', id: `cmdk-${i}`, 'aria-selected': 'false', dataset: { i: String(i) },
          onmousemove: () => { if (active !== i) setActive(i, false); }, onclick: () => run(i) },
          h('span', { class: 'cmdk-ic' }, it.lead || (it.ic ? icon(it.ic, 18) : null)),
          h('span', { class: 'cmdk-l', dir: 'auto' }, it.label),
          it.hint ? h('span', { class: 'cmdk-h', dir: 'auto' }, it.hint) : null,
          it.kbd ? h('kbd', {}, it.kbd) : null));
      }
    }
    if (!items.length) kids.push(h('p', { class: 'cmdk-empty' }, 'Nothing matches. Try other words.'));
    list.replaceChildren(...kids);
    list.scrollTop = 0;
    setActive(0, false);
  }
  function setActive(i, scroll) {
    if (!items.length) { input.removeAttribute('aria-activedescendant'); return; }
    active = (i + items.length) % items.length;
    for (const el of list.querySelectorAll('.cmdk-item')) {
      const on = Number(el.dataset.i) === active;
      el.classList.toggle('is-on', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && scroll) el.scrollIntoView({ block: 'nearest' });
    }
    input.setAttribute('aria-activedescendant', `cmdk-${active}`);
  }
  function run(i) {
    const it = items[i];
    if (!it) return;
    closeLayer();
    setTimeout(() => it.run(), 60);   // once the menu has closed and its Back step is gone
  }
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1, true); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1, true); }
    else if (e.key === 'Enter') { e.preventDefault(); run(active); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLayer(); }
  });
  document.getElementById('sheet-root').append(overlay);
  openLayer(() => { overlay.remove(); if (prev && prev.focus && document.contains(prev)) prev.focus({ preventScroll: true }); });
  draw();
  input.focus();
}
