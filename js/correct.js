// correct.js: fixes spelling and grammar in a piece of text you wrote.
//
// It uses LanguageTool, a free online checker. The checker finds mistakes by rule
// and the app applies its first suggestion for each one. You see every change
// before anything is used. Only the text you ask to correct is sent, and only
// when you press Correct.

const KEY = 'mytasks.correct';
const TEST_KEY = 'mytasks.correct.api';
export const LIMIT = 6000;                 // characters in one go (the checker takes up to 20 KB)
const FREE_URL = 'https://api.languagetool.org';
const WAIT_MS = 30000;

/* ---------- what this device remembers ---------- */

function load() { try { const j = JSON.parse(localStorage.getItem(KEY)); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } }
function save(j) { try { if (Object.keys(j).length) localStorage.setItem(KEY, JSON.stringify(j)); else localStorage.removeItem(KEY); return true; } catch (e) { return false; } }

// The first time, the app says where the text goes and asks. This remembers the yes.
export const agreed = () => !!load().ok;
export function agree() { save({ ...load(), ok: true }); }
export function forgetAll() { save({}); }

// Tests point the app at a stand-in server on this computer. Nothing else is accepted.
function base(real) {
  let o = null;
  try { o = localStorage.getItem(TEST_KEY); } catch (e) { /* private mode */ }
  return o && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o) ? o : real;
}

/* ---------- which suggestions to use ---------- */

// Curly quotes, long dashes, arrows and the like: the app keeps plain typing.
const FANCY = /[\u2018-\u201F\u2013\u2014\u2026\u2190-\u21FF\u00D7\u2212]/;

function startsSentence(text, off) {
  const before = text.slice(0, off).replace(/[ \t"'(\[]+$/, '');
  return before === '' || /[.!?:\n]$/.test(before);
}

// Words a spelling checker cannot know are left as you typed them: codes with a
// digit, short forms in capitals, names with a capital inside or in mid-sentence,
// and any word on the keep list (your accounts and people).
export function keepAsWritten(text, off, word, rep, match, keep = []) {
  if (FANCY.test(rep) && !FANCY.test(word)) return true;
  const rule = (match && match.rule) || {};
  const spelling = rule.issueType === 'misspelling' || (rule.category && rule.category.id === 'TYPOS');
  if (!spelling) return false;
  if (/\d/.test(word) || /[_@\/\\]/.test(word)) return true;
  if (/[A-Z]/.test(word) && word === word.toUpperCase()) return true;
  if (/[a-z][A-Z]/.test(word)) return true;
  if (/^[A-Z]/.test(word) && !startsSentence(text, off)) return true;
  const low = word.toLowerCase();
  return keep.some((k) => k === low);
}

// The text with the checker's first suggestion applied for each mistake it found.
export function applyMatches(text, matches, keep = []) {
  const picks = [];
  for (const m of Array.isArray(matches) ? matches : []) {
    if (!m || typeof m !== 'object') continue;
    const off = Number(m.offset), len = Number(m.length);
    if (!Number.isInteger(off) || !Number.isInteger(len) || off < 0 || len < 0 || off + len > text.length) continue;
    const first = m.replacements && m.replacements[0];
    if (!first || typeof first.value !== 'string') continue;
    const word = text.slice(off, off + len);
    if (first.value === word || keepAsWritten(text, off, word, first.value, m, keep)) continue;
    picks.push({ off, len, rep: first.value });
  }
  picks.sort((a, b) => a.off - b.off);
  let out = '', pos = 0;
  for (const p of picks) {
    if (p.off < pos) continue;             // two suggestions for the same words: the first one stands
    out += text.slice(pos, p.off) + p.rep;
    pos = p.off + p.len;
  }
  return out + text.slice(pos);
}

// Words to protect, from your own account and people names.
export function keepList(names) {
  const out = new Set();
  for (const n of names || []) for (const w of String(n || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w.length > 1) out.add(w);
  return [...out];
}

// Short notes are checked as English or Arabic by their letters. Longer text lets
// the checker work out the language itself, which it does well from a few lines on.
export function languageOf(text) {
  const arabic = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  if (arabic > latin) return { language: 'ar' };
  if (text.length < 80) return { language: 'en-US' };
  return { language: 'auto', preferredVariants: 'en-US' };
}

/* ---------- asking the checker ---------- */

async function post(url, init) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  try { return await fetch(url, { ...init, signal: stop.signal }); }
  catch (e) {
    if (e && e.name === 'AbortError') throw new Error('The checker took too long to answer. Try again.');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('You are offline. Connect to the internet, then press Correct again.');
    throw new Error('The checker could not be reached. Try again in a minute.');
  } finally { clearTimeout(timer); }
}

// The checker's list of mistakes in one text, by position. Throws an Error with a
// plain message when the check cannot be done.
async function check(t) {
  if (t.length > LIMIT) throw new Error(`This text is too long to check in one go. The limit is ${LIMIT} characters.`);
  const res = await post(`${base(FREE_URL)}/v2/check`, { method: 'POST', body: new URLSearchParams({ text: t, ...languageOf(t) }) });
  if (res.status === 429) throw new Error('The checker is busy. Wait a minute and try again.');
  if (res.status === 413) throw new Error('This text is too long for the checker.');
  if (!res.ok) throw new Error(`The checker did not answer (status ${res.status}). Try again in a minute.`);
  let j;
  try { j = await res.json(); } catch (e) { throw new Error('The checker sent an answer the app could not read.'); }
  return j && Array.isArray(j.matches) ? j.matches : [];
}

// The corrected text.
export async function correct(text, { keep = [] } = {}) {
  const t = String(text || '');
  if (!t.trim()) throw new Error('There is nothing to correct yet.');
  return applyMatches(t, await check(t), keep);
}

// Several short texts, such as the subtasks of a task, go in one request: one
// paragraph each, so the checker reads them apart. A suggestion is used only inside
// the text it was found in; one that runs across two texts is dropped.
export const SEP = '\n\n';
export function splitMatches(texts, matches) {
  const out = texts.map(() => []);
  let start = 0;
  texts.forEach((t, i) => {
    const end = start + t.length;
    for (const m of Array.isArray(matches) ? matches : []) {
      if (!m || typeof m !== 'object') continue;
      const off = Number(m.offset), len = Number(m.length);
      if (!Number.isInteger(off) || !Number.isInteger(len) || len < 0) continue;
      if (off >= start && off + len <= end) out[i].push({ ...m, offset: off - start });
    }
    start = end + SEP.length;
  });
  return out;
}

// The corrected texts, in the same order.
export async function correctMany(texts, { keep = [] } = {}) {
  const list = (texts || []).map((t) => String(t || ''));
  if (!list.some((t) => t.trim())) throw new Error('There is nothing to correct yet.');
  const per = splitMatches(list, await check(list.join(SEP)));
  return list.map((t, i) => applyMatches(t, per[i], keep));
}

/* ---------- what changed, word by word ---------- */

const pieces = (s) => s.match(/\s+|[^\s]+/g) || [];

// Compare your text with the corrected one. The answer is a list of parts:
// { same: 'text' } for what did not change and { from, to, on } for each change.
// A change that is only spacing is applied without being listed.
export function diff(a, b) {
  const A = pieces(a), B = pieces(b);
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0;
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const X = A.slice(s, A.length - e), Y = B.slice(s, B.length - e);
  const n = X.length, m = Y.length;
  const ops = [];
  if (n * m > 4000000) {
    for (const t of X) ops.push(['-', t]);
    for (const t of Y) ops.push(['+', t]);
  } else {
    // Longest run of pieces the two texts share, in order.
    const W = m + 1;
    const L = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * W + j] = X[i] === Y[j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (X[i] === Y[j]) { ops.push(['=', X[i]]); i++; j++; }
      else if (L[(i + 1) * W + j] >= L[i * W + j + 1]) { ops.push(['-', X[i]]); i++; }
      else { ops.push(['+', Y[j]]); j++; }
    }
    while (i < n) ops.push(['-', X[i++]]);
    while (j < m) ops.push(['+', Y[j++]]);
  }
  const parts = [];
  const same = (t) => { const last = parts[parts.length - 1]; if (last && last.same !== undefined) last.same += t; else parts.push({ same: t }); };
  if (s) same(A.slice(0, s).join(''));
  let k = 0;
  while (k < ops.length) {
    if (ops[k][0] === '=') { same(ops[k][1]); k++; continue; }
    let from = '', to = '';
    while (k < ops.length && ops[k][0] !== '=') { if (ops[k][0] === '-') from += ops[k][1]; else to += ops[k][1]; k++; }
    if (!from.trim() && !to.trim()) same(to);
    else parts.push({ from, to, on: true });
  }
  if (e) same(A.slice(A.length - e).join(''));
  return parts;
}

export const joined = (parts) => parts.map((p) => (p.same !== undefined ? p.same : p.on ? p.to : p.from)).join('');
export const changeCount = (parts) => parts.filter((p) => p.same === undefined).length;
