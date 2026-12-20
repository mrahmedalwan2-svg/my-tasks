// mail-read.js: takes the bytes of an email file and returns its parts as plain data.
// It runs inside mail-worker.js, away from the page, so it touches nothing on the screen.
//
// Libraries in vendor/: msgreader (Apache-2.0) for .msg, postal-mime (MIT-0) for .eml.

const clean = (s) => String(s === undefined || s === null ? '' : s).replace(/\u0000/g, '').trim();
const person = (name, email) => {
  const n = clean(name), e = clean(email);
  const mail = /^\/o=/i.test(e) ? '' : e;          // internal Exchange addresses are not readable: leave them out
  if (n && mail && n.toLowerCase() !== mail.toLowerCase()) return `${n} <${mail}>`;
  return n || mail;
};

async function readMsg(buf) {
  const { default: MsgReader } = await import('./vendor/msgreader.js');
  const reader = new MsgReader(buf);
  const d = reader.getFileData();
  if (!d || d.error) throw new Error('This is not an Outlook message');
  const body = clean(d.body);
  let html = '';
  if (!body && d.html) {
    html = d.html;
    if (typeof html !== 'string') {
      const cp = Number(d.internetCodepage);
      const label = cp && cp !== 65001 && cp !== 20127 ? `windows-${cp}` : 'utf-8';
      try { html = new TextDecoder(label).decode(d.html); } catch (e) { html = new TextDecoder().decode(d.html); }
    }
  }
  const list = (type) => (d.recipients || []).filter((r) => (r.recipType || 'to') === type).map((r) => person(r.name, r.smtpAddress || r.email)).filter(Boolean);
  const files = [];
  (d.attachments || []).filter((a) => !a.attachmentHidden).forEach((a, i) => {
    const name = clean(a.fileName) || clean(a.name) || (a.innerMsgContent ? `Attached email ${i + 1}.msg` : `Attachment ${i + 1}`);
    try { files.push({ name, type: '', bytes: reader.getAttachment(a).content }); } catch (e) { /* an attachment that cannot be read is left out */ }
  });
  return {
    subject: clean(d.subject),
    from: person(d.senderName, d.senderSmtpAddress || d.senderEmail),
    to: list('to'), cc: list('cc'),
    date: d.messageDeliveryTime || d.clientSubmitTime || d.creationTime || '',
    body, html, files,
  };
}

async function readEml(buf) {
  const { default: PostalMime } = await import('./vendor/postal-mime.js');
  const m = await PostalMime.parse(buf);
  const flat = (arr) => (arr || []).flatMap((a) => (a.group ? a.group : [a])).map((a) => person(a.name, a.address)).filter(Boolean);
  const body = clean(m.text);
  return {
    subject: clean(m.subject),
    from: m.from ? person(m.from.name, m.from.address) : '',
    to: flat(m.to), cc: flat(m.cc),
    date: m.date || '',
    body, html: !body && m.html ? String(m.html) : '',
    files: (m.attachments || []).filter((a) => a.disposition !== 'inline' || !a.contentId).map((a, i) => ({
      name: clean(a.filename) || `Attachment ${i + 1}`, type: a.mimeType || '', bytes: a.content,
    })),
  };
}

export async function readMail(buf, name) {
  const head = new Uint8Array(buf.slice(0, 4));
  const isOle = head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;
  return isOle || /\.msg$/i.test(name || '') ? readMsg(buf) : readEml(buf);
}
