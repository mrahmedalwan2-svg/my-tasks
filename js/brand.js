// brand.js: the logo in the top bar. It is not part of this public app: the owner keeps his
// company's logo in his own private data repo, and each connected device reads it from there
// with its token and keeps a copy, so it shows at once and without a connection. A device
// that is not connected shows the app's name in plain type.
//
// In the data repo:  brand/brand.json      { "v": 1, "name": "The name read out for the picture" }
//                    brand/logo.png        for the white bar of the light look
//                    brand/logo-dark.png   for the black bar of the dark look
// Raise v when a picture changes: devices then fetch it again.

import * as store from './store.js';
import { h } from './dom.js';

const KEY = 'mytasks.brand';
const DAY = 86400000;
const MAX = 200 * 1024;

const kept = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } };
const keep = (b) => { try { localStorage.setItem(KEY, JSON.stringify(b)); } catch (e) { /* no room: it is read again next time */ } };
export function forget() { try { localStorage.removeItem(KEY); } catch (e) { /* private mode */ } }

const isPng = (u) => typeof u === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(u);

// Draw the logo from the copy on this device, or the app's name when there is none.
export function show() {
  const el = document.getElementById('brand');
  const b = kept();
  document.documentElement.removeAttribute('data-logo');   // set in the page head: see theme.js
  if (!b || !isPng(b.logo) || !isPng(b.dark)) {
    el.replaceChildren(h('span', { class: 'brand-app' }, 'My Tasks'));
    el.setAttribute('aria-label', 'My Tasks. Go to Today');
    return;
  }
  const name = typeof b.name === 'string' ? b.name.slice(0, 60) : '';
  el.replaceChildren(h('img', { class: 'brand-light', src: b.logo, alt: '' }), h('img', { class: 'brand-dark', src: b.dark, alt: '' }));
  el.setAttribute('aria-label', `${name ? `${name}, ` : ''}My Tasks. Go to Today`);
}

async function png(path) {
  const blob = await store.fileBlob({ path, name: path, type: 'image/png' });
  const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  if (blob.size > MAX || head[0] !== 0x89 || head[1] !== 0x50 || head[2] !== 0x4e || head[3] !== 0x47) throw new Error('Not a small PNG picture');
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, 'data:image/png;base64,'));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

// Look for the logo in the data repo: once a day, and straight after connecting (now).
// Any trouble leaves the bar as it is; the tasks never wait for this.
export async function refresh(now = false) {
  if (!store.connected()) return;
  const have = kept();
  if (!now && have && Date.now() - (have.at || 0) < DAY) return;
  try {
    const file = await store.readText('brand/brand.json');
    if (!file) { forget(); show(); return; }
    if (have && have.sha === file.sha && isPng(have.logo)) { keep({ ...have, at: Date.now() }); return; }
    const info = JSON.parse(file.text);
    const [logo, dark] = await Promise.all([png('brand/logo.png'), png('brand/logo-dark.png')]);
    keep({ sha: file.sha, name: String(info.name || ''), logo, dark, at: Date.now() });
    show();
  } catch (e) { /* no connection, or a picture that cannot be read */ }
}
