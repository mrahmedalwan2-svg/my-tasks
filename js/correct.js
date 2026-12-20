// correct.js: fixes spelling and grammar in a piece of text you wrote.
//
// Two free checkers work together, and no AI:
//   LanguageTool, an online checker, finds mistakes by rule: spelling, grammar, spacing.
//   The word list on this device (js/spell.js) catches typing slips the online checker
//   cannot read, such as a digit typed for a letter or a badly mangled word, and picks the
//   likeliest word when there are several. When the online checker cannot be reached,
//   it checks the spelling on its own.
// You see every change before anything is used, and can pick another word for each one.
// Only the text you ask to correct is sent, and only when you press Correct.

import * as SP from './spell.js';

const KEY = 'mytasks.correct';
const TEST_KEY = 'mytasks.correct.api';
export const LIMIT = 6000;                 // characters in one go (the checker takes up to 20 KB)
const FREE_URL = 'https://api.languagetool.org';
const WAIT_MS = 30000;
// How long to wait for the word list once the online checker has answered (or failed): on a
// slow connection the check goes ahead without it, and the list keeps loading for next time.
const WORDS_WAIT_MS = 4000, WORDS_ALONE_MS = 12000;
function within(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(false), ms); })]).finally(() => clearTimeout(timer));
}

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

const isSpelling = (m) => { const r = (m && m.rule) || {}; return r.issueType === 'misspelling' || (r.category && r.category.id === 'TYPOS'); };
// The checker's dictionary rule, which only says "this word is not in my list".
const isSpeller = (m) => /^MORFOLOGIK_RULE/.test(((m && m.rule) || {}).id || '');

// Words a spelling checker cannot know are left as you typed them: codes with a
// digit, short forms in capitals, names with a capital inside or in mid-sentence,
// and any word on the keep list (your accounts and people).
export function keepAsWritten(text, off, word, rep, match, keep = []) {
  if (FANCY.test(rep) && !FANCY.test(word)) return true;
  if (!isSpelling(match)) return false;
  if (/\d/.test(word) || /[_@\/\\]/.test(word)) return true;
  if (/[A-Z]/.test(word) && word === word.toUpperCase()) return true;
  if (/[a-z][A-Z]/.test(word)) return true;
  if (/^[A-Z]/.test(word) && !SP.startsSentence(text, off)) return true;
  const low = word.toLowerCase();
  return keep.some((k) => k === low);
}

// Words to protect, from your own account and people names.
export function keepList(names) {
  const out = new Set();
  for (const n of names || []) for (const w of String(n || '').toLowerCase().split(/[^\p{L}\p{N}]+/u)) if (w.length > 1) out.add(w);
  return [...out];
}

// Your own words, kept with "Always keep": a clean, sorted list of lower-case words.
export function cleanWords(list) {
  const out = new Set();
  for (const w of Array.isArray(list) ? list : []) {
    const x = String(w || '').trim().toLowerCase();
    if (x && x.length <= 40 && /^[\p{L}\p{N}][\p{L}\p{N}'\u2019-]*$/u.test(x)) out.add(x);
  }
  return [...out].sort();
}

// How often each word appears in your own text, to favour the words you use.
export function wordCounts(texts) {
  const out = new Map();
  for (const t of texts || []) for (const w of String(t || '').toLowerCase().match(/[a-z]{3,}/g) || []) out.set(w, (out.get(w) || 0) + 1);
  return out;
}

const ROOM = 0.3;            // how far past a word's usual allowance a pick may go and still be used
const LT_STEP = 0.08;        // each place lower in the online checker's own list
const LOCAL_ONLY = 0.15;     // a word the online checker did not offer
const UNKNOWN_CLASS = 11;    // a word the online checker offered that this device does not know
const CASE_COST = 0.5;       // the same word with other capitals ("english" -> "English", "moe" -> "MOE")
const MAX_ALTS = 4;

// The choice for one misspelt word: { to, alts, on }, or null when there is nothing to offer.
// offered: the online checker's suggestions, best first; cands: this device's, best first.
// capital: the word starts a sentence and the checker offers capitals, so this device's do too.
export function choose(word, offered, cands, { mine, often, online = true, capital = false } = {}) {
  const seen = new Set([word]);
  const opts = [];
  // score: for ranking the choices; fit: how well the word itself fits what was typed.
  const add = (to, fit, extra = 0) => {
    if (!to || seen.has(to)) return;
    seen.add(to);
    opts.push({ to, fit, score: fit === null ? null : fit + extra });
  };
  offered.forEach((r, i) => {
    if (!/^[A-Za-z]+$/.test(r) || !SP.ready()) { add(r, null); return; }
    if (r.toLowerCase() === word.toLowerCase()) { add(r, CASE_COST + SP.priorFor(r, { mine, often, unknown: UNKNOWN_CLASS }), LT_STEP * i); return; }
    const rt = SP.rate(word, r, { mine, often, unknown: UNKNOWN_CLASS });
    add(r, rt ? rt.score : null, LT_STEP * i);
  });
  const up = (w) => (capital && /^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w);
  for (const c of cands || []) add(up(SP.likeCase(word, c.word)), c.score, online && offered.length ? LOCAL_ONLY : 0);
  if (!opts.length) return null;
  // The online checker's first choice stands when it is not a plain word: a short form with
  // an apostrophe ("don't") or two words ("a lot").
  const first = offered.length ? opts.find((o) => o.to === offered[0]) : null;
  let best;
  if (first && first.score === null) best = first;
  else best = opts.filter((o) => o.score !== null).sort((a, b) => a.score - b.score)[0] || opts[0];
  // The other choices, best first; the online checker's own first choice is always among them.
  const rest = opts.filter((o) => o !== best).sort((a, b) => (a.score ?? 9) - (b.score ?? 9));
  const theirs = offered.length ? rest.findIndex((o) => o.to === offered[0]) : -1;
  if (theirs >= MAX_ALTS) rest.splice(MAX_ALTS - 1, 0, rest.splice(theirs, 1)[0]);
  const n = word.replace(/[^A-Za-z0-9]/g, '').length;
  const sure = best.fit === null || best.fit <= SP.maxFor(n) + ROOM;
  return { to: best.to, alts: rest.slice(0, MAX_ALTS).map((o) => o.to), on: sure };
}

// The changes for one text: [{ off, len, from, to, alts, on, spell }], sorted, none overlapping.
// matches: the online checker's findings for this text, or null when it could not be asked.
export function editsFor(text, matches, { keep = [], mine, often } = {}) {
  const online = Array.isArray(matches);
  const list = [];
  const flagged = new Map();          // misspelt words the online checker found, by position
  for (const m of online ? matches : []) {
    if (!m || typeof m !== 'object') continue;
    const off = Number(m.offset), len = Number(m.length);
    if (!Number.isInteger(off) || !Number.isInteger(len) || off < 0 || len < 0 || off + len > text.length) continue;
    const word = text.slice(off, off + len);
    const reps = (Array.isArray(m.replacements) ? m.replacements : []).map((r) => r && r.value).filter((v) => typeof v === 'string' && v !== word).slice(0, 8);
    if (isSpelling(m)) {
      if (keepAsWritten(text, off, word, reps[0] || '', m, keep)) continue;
      if (mine && mine.has(word.toLowerCase())) continue;
      // A British spelling, or a rare real word, is left alone; a capital the checker asks for is not.
      const caseOnly = reps[0] && reps[0].toLowerCase() === word.toLowerCase();
      if (isSpeller(m) && !caseOnly && SP.ready() && SP.trusted(word, mine)) continue;
      flagged.set(off, { len, word, reps });
      continue;
    }
    if (!reps.length || keepAsWritten(text, off, word, reps[0], m, keep)) continue;
    list.push({ off, len, from: word, to: reps[0], alts: reps.slice(1).filter((r) => !FANCY.test(r) || FANCY.test(word)).slice(0, MAX_ALTS - 1), on: true, spell: false });
  }
  const local = SP.ready() ? SP.scan(text, { keep, mine, often, suggest: false }) : [];
  const here = new Map(local.map((f) => [f.off, f]));
  const candsOf = (f) => f.cands || SP.suggestFor(f.from, { mine, often });
  for (const [off, f] of flagged) {
    const mineToo = here.get(off);
    const cands = mineToo && mineToo.len === f.len ? candsOf(mineToo) : SP.ready() && /^[A-Za-z]+$/.test(f.word) ? SP.suggestFor(f.word, { mine, often }) : [];
    const capital = /^[a-z]/.test(f.word) && /^[A-Z]/.test(f.reps[0] || '') && SP.startsSentence(text, off);
    const pick = choose(f.word, f.reps, cands, { mine, often, online, capital });
    if (!pick) continue;
    // A capital asked for on the same word (the start of a sentence) goes on the corrected word.
    const asked = list.findIndex((e) => e.off === off && e.len === f.len && e.to.toLowerCase() === f.word.toLowerCase() && /^[A-Z]/.test(e.to));
    const up = (w) => (asked >= 0 && /^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w);
    if (asked >= 0) list.splice(asked, 1);
    // Without the word list, the checker's first suggestion is used as it is.
    list.push({ off, len: f.len, from: f.word, to: up(pick.to), alts: pick.alts.map(up), on: SP.ready() ? pick.on : true, spell: true });
  }
  for (const f of local) {
    if (flagged.has(f.off)) continue;
    // The online checker knows more words than this device: a word it passed is left alone.
    // It passes over words with a digit, though, and short forms are this device's own.
    if (online && f.kind === 'word') continue;
    const pick = choose(f.from, [], candsOf(f), { mine, often, online });
    if (pick) list.push({ off: f.off, len: f.len, from: f.from, to: pick.to, alts: pick.alts, on: pick.on, spell: true });
  }
  list.sort((a, b) => a.off - b.off);
  const out = [];
  let end = 0;
  for (const e of list) {
    if (e.off < end || e.to === e.from) continue;   // two suggestions for the same words: the first one stands
    out.push(e);
    end = e.off + e.len;
  }
  return out;
}

// The text with each change that is switched on.
export function applyEdits(text, edits) {
  let out = '', pos = 0;
  for (const e of edits) {
    if (e.off < pos) continue;
    out += text.slice(pos, e.off) + (e.on ? e.to : e.from);
    pos = e.off + e.len;
  }
  return out + text.slice(pos);
}

// The text with the online checker's suggestion applied for each mistake it found
// (used when the word list is not loaded: its first suggestion each time).
export function applyMatches(text, matches, keep = []) {
  const edits = editsFor(text, Array.isArray(matches) ? matches : [], { keep });
  return applyEdits(text, edits.map((e) => ({ ...e, on: true })));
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
    if (e && e.name === 'AbortError') throw new Error('The online checker took too long to answer.');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('You are offline.');
    throw new Error('The online checker could not be reached.');
  } finally { clearTimeout(timer); }
}

// The checker's list of mistakes in one text, by position. Throws an Error with a
// plain message when the check cannot be done.
async function check(t) {
  if (t.length > LIMIT) throw new Error(`The text is too long for the online checker (the limit is ${LIMIT} characters).`);
  const res = await post(`${base(FREE_URL)}/v2/check`, { method: 'POST', body: new URLSearchParams({ text: t, ...languageOf(t) }) });
  if (res.status === 429) throw new Error('The online checker is busy.');
  if (res.status === 413) throw new Error('The text is too long for the online checker.');
  if (!res.ok) throw new Error(`The online checker did not answer (status ${res.status}).`);
  let j;
  try { j = await res.json(); } catch (e) { throw new Error('The online checker sent an answer the app could not read.'); }
  return j && Array.isArray(j.matches) ? j.matches : [];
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

// The changes for one or more texts, in the same order: { lists, online, note }.
// online: whether LanguageTool checked them. note: why it did not, when it did not
// (then only the spelling was checked, on this device). Throws an Error with a plain
// message when neither checker could do anything.
export async function suggestMany(texts, { keep = [], mine, often, wait = WORDS_WAIT_MS, waitAlone = WORDS_ALONE_MS } = {}) {
  const list = (texts || []).map((t) => String(t || ''));
  if (!list.some((t) => t.trim())) throw new Error('There is nothing to correct yet.');
  const words = SP.load();                   // the first time: fetched while the online check runs
  let matches = null, problem = null;
  try { matches = await check(list.join(SEP)); } catch (e) { problem = e; }
  const haveWords = await within(words, problem ? waitAlone : wait);
  if (problem && !haveWords) throw new Error(`${problem.message} Try again in a minute.`);
  const per = matches ? splitMatches(list, matches) : list.map(() => null);
  return {
    lists: list.map((t, i) => editsFor(t, per[i], { keep, mine, often })),
    online: !!matches,
    note: problem ? `${problem.message} Only the spelling was checked, on this device.` : '',
  };
}

export async function suggest(text, opts) {
  const r = await suggestMany([text], opts);
  return { edits: r.lists[0], online: r.online, note: r.note };
}

/* ---------- the changes, shown in the text ---------- */

// The text cut into parts: { same: 'text' } for what stays and, for each change,
// { from, to, on, alts, spell, guess }. guess: a word that may be misspelt, offered but
// not switched on. The parts join back to the text with joined().
export function partsOf(text, edits) {
  const parts = [];
  let pos = 0;
  for (const e of edits) {
    if (e.off < pos) continue;
    if (e.off > pos) parts.push({ same: text.slice(pos, e.off) });
    parts.push({ from: e.from, to: e.to, on: !!e.on, alts: e.alts || [], spell: !!e.spell, guess: !e.on });
    pos = e.off + e.len;
  }
  if (pos < text.length) parts.push({ same: text.slice(pos) });
  return parts;
}

export const joined = (parts) => parts.map((p) => (p.same !== undefined ? p.same : p.on ? p.to : p.from)).join('');
export const changeCount = (parts) => parts.filter((p) => p.same === undefined).length;
