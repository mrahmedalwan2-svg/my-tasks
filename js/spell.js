// spell.js: a spelling checker that works on this device, with no internet and no AI.
//
// It knows about 128,000 English words, in British and American spelling, from the SCOWL
// word lists, and how often each one is used, from the SymSpell frequency list
// (js/vendor/words-en.txt; licences in js/vendor/licenses). It also knows work words that
// those lists lack and the words you chose to keep. A word it does not know is compared
// with the words it knows, counting the slips that phone and laptop keyboards cause: a
// neighbouring key, a letter missing or typed twice, two letters the wrong way round.
// Among words that are equally close, the more common one comes first.
// Correct uses it beside LanguageTool, and on its own when that checker cannot be reached.

const CODE = '0123456789abcdefghijklmnopqrstuvwxyz';
const SUGGEST_TO = 50;        // words of levels 10 to 50 are suggested; 55 to 80 are only known
const TRUST_TO = 70;          // level 80: names, months and short forms from the frequency list
const STEP = 0.1;             // how much one frequency class (half a decade of use) counts
const FIRST = 0.3;            // a different first letter: people seldom mistype the first one
const NO_FREQ = { 10: 12, 20: 12, 35: 11, 40: 10, 50: 9 };   // class for words the frequency list lacks
const TOP = 20;               // the class of the most used words ("the", "of", "and")

// Words of production chemistry, oilfield work and office life that the lists lack or rank low.
export const WORK_WORDS = ('biocide biocides biofilm biofilms demulsifier demulsifiers defoamer defoamers antifoam antiscalant antiscalants ' +
  'flocculant flocculants coagulant coagulants polyelectrolyte polyelectrolytes surfactant surfactants scavenger scavengers ' +
  'asphaltene asphaltenes paraffin paraffins dosing overdosing underdosing downhole wellhead wellheads wellbore wellbores ' +
  'flowline flowlines workover workovers wellsite wellsites desalter desalters dehydrator dehydrators separator separators ' +
  'sessile planktonic sulfate sulfates sulphate sulphates sulfide sulfides sulphide sulphides microbial ppm ppb bbl bbls ' +
  'bopd bwpd mmscfd psi psig psia permeate softener softeners condensate condensates brine brines turbidity titration titrations ' +
  'skid skids tote totes offload offloaded offloading mobilization mobilisation demobilization demobilisation ' +
  'mobilize mobilise demobilize demobilise handover handovers subcontractor subcontractors invoicing timesheet timesheets ' +
  'toolbox walkthrough onboarding stakeholder stakeholders deliverable deliverables kickoff ' +
  'offline online email emails emailed emailing inbox app apps login logout laptop laptops smartphone dashboard dashboards ' +
  'website websites webpage upload uploads uploaded uploading download downloads downloaded downloading sync synced syncing ' +
  'wifi screenshot screenshots whatsapp spreadsheet spreadsheets checklist checklists workflow workflows ' +
  'subtask subtasks todo teammate teammates').split(' ');

// Written with a capital when suggested. (May, March and August are ordinary words too.)
const PROPER = 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February April June July September October November December'.split(' ');
const DISPLAY = new Map(PROPER.map((w) => [w.toLowerCase(), w]));

// Short forms typed without the apostrophe. Words that are real without it (cant, wont,
// ill, its, lets, were, wed, hell, shell) are left out.
export const CONTRACTIONS = new Map(Object.entries({
  dont: "don't", doesnt: "doesn't", didnt: "didn't", isnt: "isn't", arent: "aren't", wasnt: "wasn't", werent: "weren't",
  hasnt: "hasn't", havent: "haven't", hadnt: "hadn't", couldnt: "couldn't", shouldnt: "shouldn't", wouldnt: "wouldn't",
  mustnt: "mustn't", neednt: "needn't", im: "I'm", ive: "I've", youre: "you're", youve: "you've", youll: "you'll", youd: "you'd",
  theyre: "they're", theyve: "they've", theyll: "they'll", theyd: "they'd", weve: "we've", thats: "that's", whats: "what's",
  theres: "there's", heres: "here's", wheres: "where's", whos: "who's", hes: "he's", shes: "she's", itll: "it'll",
  wouldve: "would've", couldve: "could've", shouldve: "should've", aint: "ain't",
}));

/* ---------- the words ---------- */

let WORDS = null;      // word -> level * 64 + frequency class
let BUCKETS = null;    // length -> { words, masks, prior } for the suggested words
let pending = null;

// The list is sorted and front-coded: each line starts with how many letters it shares
// with the line before (0-9, then a-z); in sections 10 to 50 the next character is the
// word's frequency class. "#35" starts the words of level 35.
export function parseWords(text) {
  const map = new Map();
  let level = 10, prev = '';
  for (const line of String(text).split('\n')) {
    if (!line) continue;
    if (line[0] === '#') { level = Number(line.slice(1)) || 80; prev = ''; continue; }
    const k = CODE.indexOf(line[0]);
    const withClass = level <= SUGGEST_TO;
    const cls = withClass ? Math.max(0, CODE.indexOf(line[1])) : 0;
    const word = prev.slice(0, Math.max(0, k)) + line.slice(withClass ? 2 : 1);
    prev = word;
    if (!map.has(word)) map.set(word, level * 64 + cls);
  }
  return map;
}

const levelOf = (v) => v >> 6;
const classOf = (v) => (v & 63) || NO_FREQ[v >> 6] || 8;
const priorOf = (cls) => STEP * Math.max(0, TOP - cls);

const BIT = (ch) => { const c = ch.charCodeAt(0); return c >= 97 && c <= 122 ? 1 << (c - 97) : 1 << 26; };
const maskOf = (w) => { let m = 0; for (const ch of w) m |= BIT(ch); return m; };
function bits(x) { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; }

export function useWords(map) {
  WORDS = map;
  for (const w of WORK_WORDS) {
    const v = WORDS.get(w);
    const cls = v === undefined ? 14 : Math.max(classOf(v), 14);
    WORDS.set(w, Math.min(v === undefined ? 35 : levelOf(v), 35) * 64 + cls);
  }
  const lists = [];
  for (const [w, v] of WORDS) {
    if (levelOf(v) > SUGGEST_TO) continue;
    (lists[w.length] || (lists[w.length] = [])).push([w, priorOf(classOf(v))]);
  }
  BUCKETS = Array.from(lists, (list) => list && {
    words: list.map((x) => x[0]),
    masks: Int32Array.from(list, (x) => maskOf(x[0])),
    prior: Float32Array.from(list, (x) => x[1]),
    first: Uint8Array.from(list, (x) => x[0].charCodeAt(0)),
    second: Uint8Array.from(list, (x) => x[0].charCodeAt(1) || 0),
  });
}

export const ready = () => !!WORDS;

// Fetched once, when Correct is first used, and kept for the visit. Answers false if it
// cannot be had; the online checker then works alone.
export function load(url) {
  if (WORDS) return Promise.resolve(true);
  if (!pending) {
    pending = fetch(url || new URL('./vendor/words-en.txt', import.meta.url))
      .then((r) => { if (!r.ok) throw new Error('word list'); return r.text(); })
      .then((t) => { useWords(parseWords(t)); return true; })
      .catch(() => { pending = null; return false; });
  }
  return pending;
}

const norm = (word) => String(word).toLowerCase().replace(/\u2019/g, "'");

// Known: in any of the lists, or one of your words. Trusted: a real dictionary word (not
// only a name or short form from the frequency list, and not a day or month written
// small), a work word or one of your words.
// A word with a hyphen is known when each part is; "'s" on the end is fine.
function lookup(word, mine, trust) {
  if (!WORDS) return true;
  const w = norm(word);
  if (mine && mine.has(w)) return true;
  const v = WORDS.get(w);
  if (v !== undefined) return !trust || (levelOf(v) <= TRUST_TO && !DISPLAY.has(w));
  if (w.includes('-')) return w.split('-').every((x) => !x || lookup(x, mine, trust));
  if (/'s$/.test(w)) return lookup(w.slice(0, -2), mine, trust);
  return false;
}
export const known = (word, mine) => lookup(word, mine, false);
export const trusted = (word, mine) => lookup(word, mine, true);

/* ---------- how far a typed word is from a real one ---------- */

// Where each key sits: rows shift to the right going down, as on a real keyboard.
const POS = new Map();
[['1234567890', 0], ['qwertyuiop', 0.5], ['asdfghjkl', 0.75], ['zxcvbnm', 1.25]]
  .forEach(([keys, shift], row) => [...keys].forEach((k, i) => POS.set(k, [i + shift, row])));
export function near(x, y) {
  const a = POS.get(x), b = POS.get(y);
  if (!a || !b || x === y) return false;
  const dx = a[0] - b[0], dy = a[1] - b[1];
  return dx * dx + dy * dy <= 1.7;
}
// Letters that sound alike and are often swapped, for instance by Arabic speakers (b and p).
const SOUND = new Map([['bp', 0.5], ['fv', 0.6], ['ck', 0.6], ['cs', 0.7], ['sz', 0.65], ['gj', 0.7], ['kq', 0.7]]);
const VOWEL = new Set('aeiouy');
function sub(x, y) {
  const s = SOUND.get(x < y ? x + y : y + x);
  if (s !== undefined) return s;
  return near(x, y) ? 0.6 : VOWEL.has(x) && VOWEL.has(y) ? 0.75 : 1.1;
}
// A letter typed that does not belong: a double tap, an "e" added at the end, or a
// neighbouring key caught on the way.
const extra = (a, i) => (a[i] === a[i - 1] || a[i] === a[i + 1] || (a[i] === 'e' && i === a.length - 1) ? 0.5
  : near(a[i], a[i - 1] || '') || near(a[i], a[i + 1] || '') ? 0.7 : 0.9);
// A letter left out: the second of a double letter goes missing most easily, then a vowel.
const miss = (b, j) => (b[j] === b[j - 1] || b[j] === b[j + 1] ? 0.45 : VOWEL.has(b[j]) ? 0.6 : 0.7);
const LEAST = 0.45;   // no single slip costs less

const R0 = new Float64Array(64), R1 = new Float64Array(64), R2 = new Float64Array(64);
// The cost of turning what was typed into the word: the cheapest set of slips. Stops early,
// answering Infinity, once it cannot come in under max.
export function distance(typed, word, max = Infinity) {
  const a = typed, b = word, n = a.length, m = b.length;
  if (n > 60 || m > 60) return Infinity;
  let p2 = R0, p = R1, c = R2;
  p[0] = 0;
  for (let j = 1; j <= m; j++) p[j] = p[j - 1] + miss(b, j - 1);
  for (let i = 1; i <= n; i++) {
    const x = a[i - 1], ex = extra(a, i - 1);
    c[0] = p[0] + ex;
    let best = c[0];
    for (let j = 1; j <= m; j++) {
      const y = b[j - 1];
      let v = p[j - 1] + (x === y ? 0 : sub(x, y));
      const e = p[j] + ex; if (e < v) v = e;
      const d = c[j - 1] + miss(b, j - 1); if (d < v) v = d;
      if (i > 1 && j > 1 && x === b[j - 2] && a[i - 2] === y && x !== y) { const t = p2[j - 2] + (VOWEL.has(x) && VOWEL.has(y) ? 0.4 : 0.55); if (t < v) v = t; }
      c[j] = v;
      if (v < best) best = v;
    }
    if (best > max) return Infinity;
    const t = p2; p2 = p; p = c; c = t;
  }
  return p[m];
}

// How many slips a word of this length may hold and still be read as a typo.
export const maxFor = (n) => (n < 3 ? 0 : n === 3 ? 0.75 : n === 4 ? 1.05 : n === 5 ? 1.3 : n <= 7 ? 1.65 : n <= 9 ? 2.1 : 2.6);
const SCORE_ROOM = 0.6;   // how far a rarer word's frequency may add to that

const firstCost = (a, b) => (a[0] === b[0] || (a[0] === b[1] && a[1] === b[0]) ? 0 : FIRST);

// Words you have used in your own tasks count as a little more likely: up to OFTEN.
const OFTEN = 0.3;
const oftenBonus = (often, w) => { const k = often && often.get(w); return k ? Math.min(OFTEN, 0.1 * Math.log2(1 + k)) : 0; };

// How likely a word is meant, as a cost to add to its slips (0 for the most used words).
// unknown: the class to use for a word this device does not know.
export function priorFor(word, { mine, often, unknown = 8 } = {}) {
  const w = norm(word);
  if (mine && mine.has(w)) return priorOf(15);
  const v = WORDS && WORDS.get(w);
  return Math.max(0, priorOf(v === undefined ? unknown : classOf(v)) - oftenBonus(often, w));
}

// How well a suggestion from elsewhere (the online checker) fits what was typed:
// { cost, score }, or null when it is not a plain word that can be compared.
export function rate(typed, word, opts = {}) {
  const a = norm(typed), b = norm(word);
  if (!/^[a-z0-9]+$/.test(a) || !/^[a-z]+$/.test(b) || a === b) return null;
  const cost = distance(a, b);
  return { cost, score: cost + firstCost(a, b) + priorFor(b, opts) };
}

// The likeliest words for what was typed, best first: { word, cost, score }.
// mine: your own words (a Set); often: how often you used each word (a Map).
export function suggestFor(word, { mine, often, limit = 8 } = {}) {
  if (!BUCKETS) return [];
  const w = norm(word);
  const n = w.length, max = maxFor(n);
  if (!max || !/^[a-z0-9]+$/.test(w)) return [];
  const room = max + SCORE_ROOM;
  const tmask = maskOf(w);
  // Words are only looked at when they could start the way this one does: the same first
  // letter, a neighbouring key, a letter that sounds alike, or the second letter (an extra
  // or a swapped first letter). A missing first letter is allowed too.
  const starts = new Uint8Array(128);
  const t0 = w.charCodeAt(0);
  starts[t0] = 1;
  if (n > 1) starts[w.charCodeAt(1)] = 1;
  for (const ch of 'abcdefghijklmnopqrstuvwxyz') {
    if (near(w[0], ch) || SOUND.has(w[0] < ch ? w[0] + ch : ch + w[0])) starts[ch.charCodeAt(0)] = 1;
  }
  const found = new Map();
  const most = often && often.size ? OFTEN : 0;
  const consider = (cand, base, cmask) => {
    const fc = firstCost(w, cand);
    const lower = LEAST * Math.max(Math.abs(cand.length - n), bits(tmask & ~cmask), bits(cmask & ~tmask));
    if (lower > max || lower + base - most + fc > room) return;
    const prior = most ? Math.max(0, base - oftenBonus(often, cand)) : base;
    const c = distance(w, cand, Math.min(max, room - prior - fc));
    if (c > max) return;
    const s = c + fc + prior;
    if (s > room) return;
    const had = found.get(cand);
    if (!had || s < had.score) found.set(cand, { word: DISPLAY.get(cand) || cand, cost: c, score: s });
  };
  const slack = Math.floor(max / LEAST);
  for (let L = Math.max(1, n - slack); L <= n + slack; L++) {
    const b = BUCKETS[L];
    if (!b) continue;
    for (let i = 0; i < b.words.length; i++) if (starts[b.first[i]] || b.second[i] === t0) consider(b.words[i], b.prior[i], b.masks[i]);
  }
  if (mine) for (const cand of mine) if (/^[a-z]+$/.test(cand) && Math.abs(cand.length - n) <= slack) consider(cand, priorOf(15), maskOf(cand));
  return [...found.values()].sort((x, y) => x.score - y.score || (x.word < y.word ? -1 : 1)).slice(0, limit);
}

// The suggestion written the way the typed word was: Capital, or ALL CAPITALS.
export function likeCase(model, word) {
  if (/^[A-Z]/.test(word)) return word;                          // Monday, I'm
  if (model.length > 1 && /[A-Z]/.test(model) && model === model.toUpperCase()) return word.toUpperCase();
  if (/^[A-Z]/.test(model)) return word[0].toUpperCase() + word.slice(1);
  return word;
}

/* ---------- reading a text ---------- */

export function startsSentence(text, off) {
  const before = text.slice(0, off).replace(/[ \t"'(\[]+$/, '');
  return before === '' || /[.!?:\n]$/.test(before) || /(^|\n)[ \t]*[-*\u2022>]$/.test(before);
}

const WORD_RE = /[A-Za-z0-9]+(?:['\u2019][A-Za-z]+)*/g;

// The words this device reads as possibly misspelt: { off, len, from, kind, cands }.
// kind: 'word' (not in the lists), 'digit' (a digit typed for a letter, as in "d3sign"),
// 'short' (a short form missing its apostrophe, as in "dont") or 'case' (a day or month
// written small, as in "monday"). Left alone: codes and short
// forms in capitals, names (a capital in mid-sentence), e-mail addresses, links, file names,
// the smart words of a new task (#account, @name, !high), and words on the keep list.
// suggest: false leaves cands null for 'word' and 'digit', to be looked up only when needed.
export function scan(text, { keep = [], mine, often, suggest = true } = {}) {
  const out = [];
  if (!WORDS) return out;
  const keepSet = new Set(keep);
  WORD_RE.lastIndex = 0;
  let m;
  while ((m = WORD_RE.exec(text))) {
    const tok = m[0], off = m.index, end = off + tok.length;
    const before = text[off - 1] || '', after = text[end] || '';
    if (/[#@!+/\\_.:=&%$]/.test(before) || /[@/\\_]/.test(after)) continue;
    if (after === '.' && /[A-Za-z0-9]/.test(text[end + 1] || '')) continue;      // file.ext, a.b.c
    if (after === ':' && text[end + 1] === '/') continue;                         // https://
    if (/['\u2019]/.test(tok)) continue;
    if (/[A-Z]/.test(tok.slice(1))) continue;                                     // KPI, iPad, MCmx
    if (/^[A-Z]/.test(tok) && !startsSentence(text, off)) continue;               // names
    const low = tok.toLowerCase();
    if (keepSet.has(low) || (mine && mine.has(low))) continue;
    const short = CONTRACTIONS.get(low);
    if (short) { out.push({ off, len: tok.length, from: tok, kind: 'short', cands: [{ word: short, cost: 0.3, score: 0.3 }] }); continue; }
    const proper = DISPLAY.get(tok);
    if (proper) { out.push({ off, len: tok.length, from: tok, kind: 'case', cands: [{ word: proper, cost: 0.1, score: 0.1 }] }); continue; }
    if (tok.length < 3) continue;
    let kind = 'word';
    if (/\d/.test(tok)) {
      if (!/^[a-z]+\d[a-z]+$/i.test(tok) || tok.length < 4) continue;              // codes such as AB12, rev3, 2nd
      kind = 'digit';
    } else if (known(low, mine)) continue;
    out.push({ off, len: tok.length, from: tok, kind, cands: suggest ? suggestFor(low, { mine, often }) : null });
  }
  return out;
}
