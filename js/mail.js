// mail.js: shows an attached email as readable text, on any device.
// It reads Outlook .msg files and standard .eml files. It is loaded only when
// you open an email, and it shows text only: nothing inside the email can run.
//
// Libraries in vendor/: msgreader (Apache-2.0) for .msg, postal-mime (MIT-0) for .eml.

import { h, icon, saveBlob, linkify } from './dom.js';

const clean = (s) => String(s === undefined || s === null ? '' : s).replace(/\u0000/g, '').trim();
const person = (name, email) => {
  const n = clean(name), e = clean(email);
  const mail = /^\/o=/i.test(e) ? '' : e;          // internal Exchange addresses are not readable: leave them out
  if (n && mail && n.toLowerCase() !== mail.toLowerCase()) return `${n} <${mail}>`;
  return n || mail;
};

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

async function readMsg(buf) {
  const { default: MsgReader } = await import('./vendor/msgreader.js');
  const reader = new MsgReader(buf);
  const d = reader.getFileData();
  if (!d || d.error) throw new Error('This is not an Outlook message');
  let body = clean(d.body);
  if (!body && d.html) {
    let html = d.html;
    if (typeof html !== 'string') {
      const cp = Number(d.internetCodepage);
      const label = cp && cp !== 65001 && cp !== 20127 ? `windows-${cp}` : 'utf-8';
      try { html = new TextDecoder(label).decode(d.html); } catch (e) { html = new TextDecoder().decode(d.html); }
    }
    body = htmlToText(html);
  }
  const list = (type) => (d.recipients || []).filter((r) => (r.recipType || 'to') === type).map((r) => person(r.name, r.smtpAddress || r.email)).filter(Boolean);
  return {
    subject: clean(d.subject),
    from: person(d.senderName, d.senderSmtpAddress || d.senderEmail),
    to: list('to'), cc: list('cc'),
    date: d.messageDeliveryTime || d.clientSubmitTime || d.creationTime || '',
    body,
    files: (d.attachments || []).filter((a) => !a.attachmentHidden).map((a, i) => ({
      name: clean(a.fileName) || clean(a.name) || (a.innerMsgContent ? `Attached email ${i + 1}.msg` : `Attachment ${i + 1}`),
      get: () => new Blob([reader.getAttachment(a).content]),
    })),
  };
}

async function readEml(buf) {
  const { default: PostalMime } = await import('./vendor/postal-mime.js');
  const m = await PostalMime.parse(buf);
  const flat = (arr) => (arr || []).flatMap((a) => (a.group ? a.group : [a])).map((a) => person(a.name, a.address)).filter(Boolean);
  return {
    subject: clean(m.subject),
    from: m.from ? person(m.from.name, m.from.address) : '',
    to: flat(m.to), cc: flat(m.cc),
    date: m.date || '',
    body: clean(m.text) || (m.html ? htmlToText(m.html) : ''),
    files: (m.attachments || []).filter((a) => a.disposition !== 'inline' || !a.contentId).map((a, i) => ({
      name: clean(a.filename) || `Attachment ${i + 1}`,
      get: () => new Blob([a.content], { type: a.mimeType || 'application/octet-stream' }),
    })),
  };
}

function when(value) {
  const d = new Date(value);
  if (!value || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// Returns the element to show for this email. Throws if the file cannot be read.
export async function render(blob, name) {
  const buf = await blob.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 4));
  const isOle = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;
  const mail = isOle || /\.msg$/i.test(name) ? await readMsg(buf) : await readEml(buf);
  const rows = [];
  const row = (label, value) => { if (value) rows.push(h('dt', {}, label), h('dd', { dir: 'auto' }, value)); };
  row('From', mail.from);
  row('To', mail.to.join('; '));
  row('Cc', mail.cc.join('; '));
  row('Date', when(mail.date));
  return h('div', { class: 'mail' },
    h('p', { class: 'mail-subject', dir: 'auto' }, mail.subject || '(no subject)'),
    rows.length ? h('dl', {}, rows) : null,
    h('div', { class: 'mail-body', dir: 'auto' }, mail.body ? linkify(mail.body) : 'This email has no text to show here. Download it to open it in Outlook.'),
    mail.files.length ? h('div', { class: 'files' }, mail.files.map((f) =>
      h('button', { type: 'button', class: 'file', title: `Download ${f.name}`, onclick: () => { try { saveBlob(f.get(), f.name); } catch (e) { /* unreadable attachment */ } } },
        icon('download', 18), h('span', { class: 'file-n', dir: 'auto' }, f.name)))) : null);
}
