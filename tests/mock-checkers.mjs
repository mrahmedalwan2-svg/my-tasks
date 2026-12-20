// A stand-in for the free text checker the Correct button uses, for testing on this computer:
//   POST /v2/check   the form-encoded check, answering with mistakes by position
// It answers the cross-origin (CORS) rules a browser enforces, and keeps a log of
// what the page sent, so a test can prove that only the text left the app.

import http from 'node:http';

// A few typing mistakes and what the checker would offer for each, best first.
const TYPOS = {
  teh: ['the', 'ten'], reprot: ['report', 'repot'], clinet: ['client', 'cline'], recieved: ['received'], wating: ['waiting', 'eating'],
  tommorow: ['tomorrow'], befor: ['before', 'beford'], sampels: ['samples'], pumpp: ['pump'],
  sara: ['Sarah', 'Sera'], harbor: ['harbour'], qatrana: ['Qatar', 'Katana'],
};

export function findMistakes(text) {
  const matches = [];
  const re = /[\p{L}\p{N}'-]+/gu;
  let m;
  while ((m = re.exec(text))) {
    const fixes = TYPOS[m[0].toLowerCase()];
    if (!fixes) continue;
    const cap = /^\p{Lu}/u.test(m[0]);
    matches.push({ message: 'Possible spelling mistake found.', offset: m.index, length: m[0].length, replacements: fixes.map((v) => ({ value: cap ? v[0].toUpperCase() + v.slice(1) : v })), rule: { id: 'MORFOLOGIK_RULE_EN_US', issueType: 'misspelling', category: { id: 'TYPOS', name: 'Possible Typo' } } });
  }
  const sp = / +([?!,.])/g;
  while ((m = sp.exec(text))) matches.push({ message: 'Do not put a space before this mark.', offset: m.index, length: m[0].length, replacements: [{ value: m[1] }], rule: { id: 'COMMA_PARENTHESIS_WHITESPACE', issueType: 'whitespace', category: { id: 'TYPOGRAPHY', name: 'Typography' } } });
  const q = /"([^"]+)"/g;
  while ((m = q.exec(text))) matches.push({ message: 'Use smart quotes.', offset: m.index, length: m[0].length, replacements: [{ value: `\u201C${m[1]}\u201D` }], rule: { id: 'EN_QUOTES', issueType: 'typographical', category: { id: 'TYPOGRAPHY', name: 'Typography' } } });
  return matches;
}

export async function startCheckers() {
  const state = { log: [], mode: { busy: false, down: false, slow: 0, broke: false } };
  const readBody = (req) => new Promise((resolve) => { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8'))); });
  const send = (res, status, body, type = 'application/json') => { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Content-Type', type); res.writeHead(status); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (state.mode.down) { req.socket.destroy(); return; }
    if (state.mode.slow) await new Promise((r) => setTimeout(r, state.mode.slow));

    // A form post needs no preflight. If one comes anyway, it is logged so a test can see it.
    if (req.method === 'OPTIONS') {
      state.log.push({ path: url.pathname, preflight: true, asks: req.headers['access-control-request-headers'] || '' });
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.writeHead(204); res.end(); return;
    }

    if (url.pathname === '/v2/check' && req.method === 'POST') {
      const raw = await readBody(req);
      const form = new URLSearchParams(raw);
      const entry = { path: '/v2/check', type: req.headers['content-type'] || '', fields: [...form.keys()].sort(), text: form.get('text'), language: form.get('language'), variants: form.get('preferredVariants'), auth: req.headers.authorization || '', cookie: req.headers.cookie || '' };
      state.log.push(entry);
      if (state.mode.busy) return send(res, 429, 'Error: Access denied: Request limit of this instance reached', 'text/plain');
      if (state.mode.broke) return send(res, 200, '<html>not json</html>', 'text/html');
      if (!form.get('text') || !form.get('language')) return send(res, 400, 'Error: Missing "text" or "language" parameter', 'text/plain');
      return send(res, 200, { software: { name: 'LanguageTool', apiVersion: 1 }, language: { name: 'English (US)', code: 'en-US' }, matches: findMistakes(form.get('text')) });
    }

    send(res, 404, { message: 'Not Found' });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { state, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}
