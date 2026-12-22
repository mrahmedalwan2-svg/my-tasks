// A stand-in for the parts of api.github.com that the app uses, for testing on
// this computer. It follows GitHub's documented behaviour for the "contents"
// endpoints: base64 bodies, a version id (sha) per file, 409 when the sha is
// stale, ETag and 304, and the cross-origin (CORS) rules a browser enforces.
//
// It also serves the app itself, from a different port, so the browser treats
// the API as another site, the way it does with the real GitHub.

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };

const blobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

// The header lists GitHub documents for cross-origin requests.
const ALLOW_HEADERS = 'Authorization, Content-Type, If-Match, If-Modified-Since, If-None-Match, If-Unmodified-Since, X-GitHub-OTP, X-Requested-With';
const EXPOSE_HEADERS = 'ETag, Link, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, X-OAuth-Scopes, X-Accepted-OAuth-Scopes, X-Poll-Interval';

export async function startMock({ repo = 'tester/my-tasks-data', token = 'github_pat_TESTTOKEN', isPrivate = true } = {}) {
  const state = {
    files: new Map(),          // path -> Buffer
    commits: 0,
    log: [],                   // every API request: {method, path, status}
    mode: { down: false, auth401: false, failSeq: [], readOnly: false, delay: 0, rate: false, missingShaStatus: 422, rawDown: false, refuseBig: false },   // refuseBig: 403 for a file over 1 MB even in object form   // failSeq: statuses to answer the next PUTs with
    repo, token, isPrivate,
    swNote: '',                // text put at the end of sw.js, so the browser sees a new version of the app
  };

  function cors(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Expose-Headers', EXPOSE_HEADERS);
  }
  function send(res, status, body, headers = {}) {
    cors(res);
    res.setHeader('x-ratelimit-limit', '5000');
    res.setHeader('x-ratelimit-remaining', state.mode.rate ? '0' : '4990');
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    if (body === undefined || body === null) { res.writeHead(status); res.end(); return; }
    if (Buffer.isBuffer(body)) { res.writeHead(status); res.end(body); return; }
    const text = JSON.stringify(body);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.writeHead(status); res.end(text);
  }
  const readBody = (req) => new Promise((resolve) => { const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => resolve(Buffer.concat(chunks))); });

  function fileJson(p, buf) {
    const b64 = buf.toString('base64').replace(/(.{60})/g, '$1\n');
    const big = buf.length > 1024 * 1024;
    return { type: 'file', encoding: big ? 'none' : 'base64', size: buf.length, name: path.posix.basename(p), path: p, content: big ? '' : b64 + '\n', sha: blobSha(buf) };
  }

  const api = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const record = (status) => state.log.push({ method: req.method, path: url.pathname, status, accept: req.headers.accept || '' });

    // Test controls (called from the test script, not from the page).
    if (url.pathname.startsWith('/__admin/')) {
      const body = await readBody(req);
      const j = body.length ? JSON.parse(body.toString()) : {};
      if (url.pathname === '/__admin/mode') { Object.assign(state.mode, j); return send(res, 200, state.mode); }
      if (url.pathname === '/__admin/write') { state.files.set(j.path, Buffer.from(j.content, j.encoding || 'utf8')); state.commits++; return send(res, 200, { sha: blobSha(state.files.get(j.path)) }); }
      if (url.pathname === '/__admin/read') { const b = state.files.get(url.searchParams.get('path')); return b ? send(res, 200, { content: b.toString('base64'), sha: blobSha(b) }) : send(res, 404, {}); }
      if (url.pathname === '/__admin/state') return send(res, 200, { files: [...state.files.keys()].sort(), commits: state.commits, log: state.log });
      if (url.pathname === '/__admin/clearlog') { state.log.length = 0; return send(res, 200, {}); }
      return send(res, 404, {});
    }

    if (state.mode.down) { req.socket.destroy(); return; }
    if (state.mode.delay) await new Promise((r) => setTimeout(r, state.mode.delay));

    // Preflight: the browser asks which headers and methods it may use.
    if (req.method === 'OPTIONS') {
      cors(res);
      res.setHeader('Access-Control-Allow-Headers', ALLOW_HEADERS);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE');
      res.setHeader('Access-Control-Max-Age', '86400');
      res.writeHead(204); res.end(); return;
    }

    const auth = req.headers.authorization || '';
    if (state.mode.auth401 || auth !== `Bearer ${state.token}`) { record(401); return send(res, 401, { message: 'Bad credentials' }); }
    if (state.mode.rate) { record(403); return send(res, 403, { message: 'API rate limit exceeded' }); }

    const base = `/repos/${state.repo}`;
    if (!url.pathname.startsWith(base)) { record(404); return send(res, 404, { message: 'Not Found' }); }
    const rest = url.pathname.slice(base.length);

    if (rest === '' && req.method === 'GET') { record(200); return send(res, 200, { full_name: state.repo, private: state.isPrivate, default_branch: 'main', permissions: { admin: true, push: true, pull: true } }); }

    // Git blobs: the same bytes, asked for by version id.
    if (rest.startsWith('/git/blobs/') && req.method === 'GET') {
      const want = rest.slice('/git/blobs/'.length);
      const hit = [...state.files.values()].find((b) => blobSha(b) === want);
      if (!hit) { record(404); return send(res, 404, { message: 'Not Found' }); }
      if ((req.headers.accept || '').includes('raw')) { record(200); return send(res, 200, hit, { 'Content-Type': 'application/vnd.github.raw+json; charset=utf-8' }); }
      record(200); return send(res, 200, { sha: want, size: hit.length, encoding: 'base64', content: hit.toString('base64') });
    }
    if (!rest.startsWith('/contents/')) { record(404); return send(res, 404, { message: 'Not Found' }); }
    const p = rest.slice('/contents/'.length).split('/').map(decodeURIComponent).join('/');

    if (req.method === 'GET') {
      const buf = state.files.get(p);
      if (buf) {
        const accept = req.headers.accept || '';
        const big = buf.length > 1024 * 1024;
        if (accept.includes('raw')) {
          if (state.mode.rawDown) { req.socket.destroy(); return; }
          const etag = `"raw-${blobSha(buf)}"`;
          if (req.headers['if-none-match'] === etag) { record(304); return send(res, 304, null, { ETag: etag }); }
          record(200); return send(res, 200, buf, { 'Content-Type': 'application/vnd.github.raw+json; charset=utf-8', ETag: etag });
        }
        // Over 1 MB only the "raw" and "object" forms are supported; the plain form is refused.
        if (big && (!accept.includes('object') || state.mode.refuseBig)) {
          record(403);
          return send(res, 403, { message: 'This API returns blobs up to 1 MB in size. The requested blob is too large to fetch via the API, but you can use the Git Data API to request blobs up to 100 MB in size.', errors: [{ resource: 'Blob', field: 'data', code: 'too_large' }] });
        }
        const j = fileJson(p, buf);
        const etag = `W/"${accept.includes('object') ? 'o' : 'j'}-${sha1(JSON.stringify(j))}"`;
        if (req.headers['if-none-match'] === etag) { record(304); return send(res, 304, null, { ETag: etag }); }
        record(200); return send(res, 200, j, { ETag: etag });
      }
      const prefix = p.replace(/\/+$/, '') + '/';
      const kids = [...state.files.keys()].filter((k) => k.startsWith(prefix));
      if (kids.length) {
        const names = new Map();
        for (const k of kids) { const name = k.slice(prefix.length).split('/')[0]; const full = prefix + name; if (!names.has(name)) names.set(name, state.files.has(full) ? { name, path: full, type: 'file', size: state.files.get(full).length, sha: blobSha(state.files.get(full)) } : { name, path: full, type: 'dir', size: 0, sha: sha1(full) }); }
        record(200); return send(res, 200, [...names.values()]);
      }
      record(404); return send(res, 404, { message: state.files.size ? 'Not Found' : 'This repository is empty.' });
    }

    if (req.method === 'PUT') {
      const body = JSON.parse((await readBody(req)).toString());
      if (state.mode.readOnly) { record(403); return send(res, 403, { message: 'Resource not accessible by personal access token' }); }
      if (state.mode.failSeq.length) { const st = state.mode.failSeq.shift(); record(st); return send(res, st, { message: 'simulated failure' }); }
      if (typeof body.message !== 'string' || typeof body.content !== 'string') { record(422); return send(res, 422, { message: 'Invalid request.' }); }
      const cur = state.files.get(p);
      if (cur && !body.sha) { record(422); return send(res, 422, { message: 'Invalid request.\n\n"sha" wasn\'t supplied.' }); }
      if (cur && body.sha !== blobSha(cur)) { record(409); return send(res, 409, { message: `${p} does not match ${body.sha}` }); }
      if (!cur && body.sha) { record(state.mode.missingShaStatus); return send(res, state.mode.missingShaStatus, { message: 'Not Found' }); }
      const buf = Buffer.from(body.content, 'base64');
      state.files.set(p, buf); state.commits++;
      record(cur ? 200 : 201);
      return send(res, cur ? 200 : 201, { content: { name: path.posix.basename(p), path: p, sha: blobSha(buf), size: buf.length }, commit: { sha: sha1(String(state.commits)), message: body.message } });
    }

    if (req.method === 'DELETE') {
      const body = JSON.parse((await readBody(req)).toString() || '{}');
      const cur = state.files.get(p);
      if (!cur) { record(404); return send(res, 404, { message: 'Not Found' }); }
      if (body.sha !== blobSha(cur)) { record(409); return send(res, 409, { message: `${p} does not match ${body.sha}` }); }
      state.files.delete(p); state.commits++;
      record(200); return send(res, 200, { content: null, commit: { sha: sha1(String(state.commits)) } });
    }

    record(405); send(res, 405, { message: 'Method Not Allowed' });
  });

  // The app's own files, as GitHub Pages would serve them under /my-tasks/.
  const site = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let rel = decodeURIComponent(url.pathname);
    if (!rel.startsWith('/my-tasks/')) { res.writeHead(rel === '/my-tasks' ? 301 : 404, rel === '/my-tasks' ? { Location: '/my-tasks/' } : {}); res.end(); return; }
    rel = rel.slice('/my-tasks/'.length) || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(rel === 'sw.js' ? fs.readFileSync(file, 'utf8') + state.swNote : fs.readFileSync(file));
  });

  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  const apiUrl = `http://127.0.0.1:${api.address().port}`;
  const siteUrl = `http://localhost:${site.address().port}/my-tasks/`;
  return {
    state, apiUrl, siteUrl,
    text: (p) => (state.files.has(p) ? state.files.get(p).toString('utf8') : null),
    json: (p) => (state.files.has(p) ? JSON.parse(state.files.get(p).toString('utf8')) : null),
    write: (p, content) => { state.files.set(p, Buffer.isBuffer(content) ? content : Buffer.from(content)); state.commits++; },
    close: () => { api.closeAllConnections(); site.closeAllConnections(); api.close(); site.close(); },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const m = await startMock();
  console.log('app:', m.siteUrl, '\napi:', m.apiUrl, '\nrepo: tester/my-tasks-data  token: github_pat_TESTTOKEN');
}
