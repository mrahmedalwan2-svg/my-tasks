// mail.js: shows an attached email as readable text, on any device.
// It reads Outlook .msg files and standard .eml files. It is loaded only when
// you open an email, and it shows text only: nothing inside the email can run.
// The reading itself happens in mail-worker.js, away from the page.

import { h, icon, saveBlob, linkify } from './dom.js';

const READ_LIMIT_MS = 12000;

// Turn the HTML of an email into plain lines. The HTML is parsed into a separate,
// inert document, so scripts and pictures in it are never loaded.
function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, head, title').forEach((n) => n.remove());
  doc.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
  doc.querySelectorAll('td, th').forEach((n) => n.append('\t'));
  doc.querySelectorAll('p, div, tr, li, h1, h2, h3, h4, h5, h6, table, blockquote').forEach((n) => n.append('\n'));
  return (doc.body ? doc.body.textContent : '').replace(/\u00a0/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Read the file in a background worker and give up after a few seconds. A damaged file
// can keep the reader busy without end; this way the app never freezes because of one.
function readInWorker(buf, name) {
  return new Promise((resolve, reject) => {
    const fail = (msg) => reject(new Error(msg || 'This email could not be read'));
    let worker;
    try { worker = new Worker(new URL('./mail-worker.js', import.meta.url), { type: 'module' }); }
    catch (e) { fail(); return; }
    const done = (fn, v) => { clearTimeout(timer); worker.terminate(); fn(v); };
    const timer = setTimeout(() => done(fail), READ_LIMIT_MS);
    worker.onmessage = (e) => (e.data && e.data.ok ? done(resolve, e.data.mail) : done(fail, e.data && e.data.error));
    worker.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); done(fail); };
    worker.postMessage({ buf, name }, [buf]);
  });
}

function when(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// Returns the element to show for this email. Throws if the file cannot be read.
export async function render(blob, name) {
  const mail = await readInWorker(await blob.arrayBuffer(), name);
  const body = mail.body || (mail.html ? htmlToText(mail.html) : '');
  const rows = [];
  const row = (label, value) => { if (value) rows.push(h('dt', {}, label), h('dd', { dir: 'auto' }, value)); };
  row('From', mail.from);
  row('To', mail.to.join('; '));
  row('Cc', mail.cc.join('; '));
  row('Date', when(mail.date));
  return h('div', { class: 'mail' },
    h('p', { class: 'mail-subject', dir: 'auto' }, mail.subject || '(no subject)'),
    rows.length ? h('dl', {}, rows) : null,
    h('div', { class: 'mail-body', dir: 'auto' }, body ? linkify(body) : 'This email has no text to show here. Download it to open it in Outlook.'),
    mail.files.length ? h('div', { class: 'files' }, mail.files.map((f) =>
      h('button', { type: 'button', class: 'file', title: `Download ${f.name}`, onclick: () => { try { saveBlob(new Blob([f.bytes], { type: f.type || 'application/octet-stream' }), f.name); } catch (e) { /* unreadable attachment */ } } },
        icon('download', 18), h('span', { class: 'file-n', dir: 'auto' }, f.name)))) : null);
}
