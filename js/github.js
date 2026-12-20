// github.js: a small client for the GitHub REST API "contents" endpoints.
// The app keeps its data as files in a private repo; this file reads, writes
// and deletes those files. Nothing here knows about tasks.

const API = 'https://api.github.com';

export class GhError extends Error {
  // kind: network | auth | forbidden | notfound | conflict | rate | server | other
  constructor(kind, status, message) { super(message); this.name = 'GhError'; this.kind = kind; this.status = status; }
}

/* ---------- base64 helpers (GitHub sends and takes file content as base64) ---------- */

function b64FromBytes(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(s);
}
export const b64FromText = (text) => b64FromBytes(new TextEncoder().encode(text));
export function textFromB64(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
export function b64FromBlob(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error || new Error('Could not read the file'));
    r.readAsDataURL(blob);
  });
}

// The version id git gives to a file's bytes (sha-1 over "blob <length>\0" plus the bytes).
async function gitSha(buf) {
  if (!(globalThis.crypto && crypto.subtle)) return null;
  const head = new TextEncoder().encode(`blob ${buf.byteLength}\0`);
  const all = new Uint8Array(head.length + buf.byteLength);
  all.set(head, 0); all.set(new Uint8Array(buf), head.length);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', all));
  return [...hash].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const RAW = 'application/vnd.github.raw+json';
const OBJECT = 'application/vnd.github.object+json';

function kindOf(status, message, remaining) {
  if (status === 401) return 'auth';
  if (status === 429) return 'rate';
  if (status === 403) return remaining === '0' || /rate limit|abuse|secondary/i.test(message) ? 'rate' : 'forbidden';
  if (status === 404) return 'notfound';
  if (status === 409 || status === 422) return 'conflict';
  if (status >= 500) return 'server';
  return 'other';
}

export function createClient({ repo, token, apiBase = API }) {
  const base = `${apiBase}/repos/${repo}`;
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  const fileUrl = (p) => `${base}/contents/${enc(p)}`;

  async function call(method, url, { accept, etag, body } = {}) {
    const headers = { Authorization: `Bearer ${token}`, Accept: accept || 'application/vnd.github+json' };
    if (etag) headers['If-None-Match'] = etag;
    if (body) headers['Content-Type'] = 'application/json';
    try {
      return await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    } catch (e) {
      throw new GhError('network', 0, 'No connection to GitHub');
    }
  }

  async function fail(res) {
    let message = '';
    try { message = (await res.json()).message || ''; } catch (e) { /* no body */ }
    throw new GhError(kindOf(res.status, message, res.headers.get('x-ratelimit-remaining')), res.status, message || `GitHub answered ${res.status}`);
  }

  // PUT with upload progress (fetch cannot report it, XMLHttpRequest can).
  function xhrPut(url, body, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', url);
      x.setRequestHeader('Authorization', `Bearer ${token}`);
      x.setRequestHeader('Accept', 'application/vnd.github+json');
      x.setRequestHeader('Content-Type', 'application/json');
      x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
      x.onerror = () => reject(new GhError('network', 0, 'No connection to GitHub'));
      x.onabort = () => reject(new GhError('network', 0, 'Upload stopped'));
      x.onload = () => {
        let j = {};
        try { j = JSON.parse(x.responseText); } catch (e) { /* not json */ }
        if (x.status >= 200 && x.status < 300) resolve(j);
        else reject(new GhError(kindOf(x.status, j.message || '', x.getResponseHeader('x-ratelimit-remaining')), x.status, j.message || `GitHub answered ${x.status}`));
      };
      x.send(body);
    });
  }

  return {
    repo,

    // Is the repo there, and can this token see it?
    async getRepo() {
      const res = await call('GET', base);
      if (!res.ok) await fail(res);
      return res.json();
    },

    // Read a text file. Pass the etag (and mode) from last time to get a cheap "nothing
    // changed" answer. GitHub sends files up to 1 MB inside a small description (mode
    // "object"). Bigger files come without content, so their bytes are fetched as well.
    // If GitHub refuses to describe a big file at all, the bytes are asked for directly
    // from then on (mode "raw") and the version id is worked out here.
    // knownSha: the version this device already holds. If GitHub describes that same
    // version, the answer is "nothing changed" without downloading the content again.
    async getFile(path, etag, mode = 'object', knownSha = null) {
      if (mode !== 'raw') {
        const res = await call('GET', fileUrl(path), { etag, accept: OBJECT });
        if (res.status === 304) return { status: 304, mode: 'object' };
        if (res.status === 404) return { status: 404, mode: 'object' };
        let j = null;
        if (res.status === 403) {
          let body = {};
          try { body = await res.json(); } catch (e) { /* no body */ }
          if (!/too.?large|up to 1 MB/i.test(JSON.stringify(body))) throw new GhError(kindOf(403, body.message || '', res.headers.get('x-ratelimit-remaining')), 403, body.message || 'GitHub answered 403');
        } else if (!res.ok) await fail(res);
        else j = await res.json();
        if (j) {
          if (Array.isArray(j) || j.type !== 'file') throw new GhError('other', 200, `${path} is not a file`);
          if (knownSha && j.sha === knownSha) return { status: 304, etag: res.headers.get('etag'), mode: 'object' };
          if (j.encoding === 'base64' && (j.content || j.size === 0)) return { status: 200, text: j.content ? textFromB64(j.content) : '', sha: j.sha, etag: res.headers.get('etag'), mode: 'object' };
          const raw = await call('GET', fileUrl(path), { accept: RAW });
          if (!raw.ok) await fail(raw);
          const buf = await raw.arrayBuffer();
          const sha = (await gitSha(buf)) || j.sha;
          // If the file changed between the two requests, the bytes are newer than the description: forget its etag.
          return { status: 200, text: new TextDecoder().decode(buf), sha, etag: sha === j.sha ? res.headers.get('etag') : null, mode: 'object' };
        }
      }
      const raw = await call('GET', fileUrl(path), { etag: mode === 'raw' ? etag : undefined, accept: RAW });
      if (raw.status === 304) return { status: 304, mode: 'raw' };
      if (raw.status === 404) return { status: 404, mode: 'raw' };
      if (!raw.ok) await fail(raw);
      const buf = await raw.arrayBuffer();
      return { status: 200, text: new TextDecoder().decode(buf), sha: await gitSha(buf), etag: raw.headers.get('etag'), mode: 'raw' };
    },

    // Create a file (sha empty) or replace one (sha = the version being replaced).
    async putFile(path, contentB64, sha, message, onProgress) {
      const body = { message, content: contentB64 };
      if (sha) body.sha = sha;
      let j;
      if (onProgress) j = await xhrPut(fileUrl(path), JSON.stringify(body), onProgress);
      else {
        const res = await call('PUT', fileUrl(path), { body });
        if (!res.ok) await fail(res);
        j = await res.json();
      }
      return { sha: j.content && j.content.sha };
    },

    async deleteFile(path, sha, message) {
      const res = await call('DELETE', fileUrl(path), { body: { message, sha } });
      if (!res.ok && res.status !== 404) await fail(res);
    },

    // Download any file as bytes (works up to 100 MB). If the usual address does not
    // answer and the file's version id is known, ask for the same bytes by that id.
    async getBlob(path, sha) {
      try {
        const res = await call('GET', fileUrl(path), { accept: RAW });
        if (!res.ok) await fail(res);
        return await res.blob();
      } catch (e) {
        const hopeless = e instanceof GhError && (e.kind === 'auth' || e.kind === 'rate');
        if (!sha || hopeless) throw e;
        const res = await call('GET', `${base}/git/blobs/${encodeURIComponent(sha)}`, { accept: RAW });
        if (!res.ok) await fail(res);
        return res.blob();
      }
    },

    async listDir(path) {
      const res = await call('GET', fileUrl(path));
      if (res.status === 404) return [];
      if (!res.ok) await fail(res);
      const j = await res.json();
      return Array.isArray(j) ? j : [];
    },
  };
}
