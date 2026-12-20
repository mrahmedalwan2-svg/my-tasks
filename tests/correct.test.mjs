// Checks for the text-correction rules (js/correct.js) and the reminder time reader (js/reminders.js).
// Run: node tests/correct.test.mjs
process.env.TZ = 'Asia/Tokyo';   // a fixed clock zone for the time checks: nine hours ahead of UTC, no summer time

import assert from 'node:assert/strict';
import fs from 'node:fs';

const C = await import('../js/correct.js');
const S = await import('../js/spell.js');
const R = await import('../js/reminders.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`FAIL  ${name}\n      ${String(e.stack || e).split('\n').slice(0, 4).join('\n      ')}`); }
}

// A mistake as the free checker reports it.
const spell = (text, word, value, from = 0) => ({ offset: text.indexOf(word, from), length: word.length, replacements: [{ value }, { value: `${value}x` }], rule: { id: 'MORFOLOGIK_RULE_EN_US', issueType: 'misspelling', category: { id: 'TYPOS' } } });
const grammar = (text, word, value) => ({ offset: text.indexOf(word), length: word.length, replacements: [{ value }], rule: { id: 'SOME_RULE', issueType: 'grammar', category: { id: 'GRAMMAR' } } });

test('the first suggestion is applied for each mistake, wherever it sits in the list', () => {
  const t = 'Send teh reprot to the clinet befor Friday.';
  const out = C.applyMatches(t, [spell(t, 'clinet', 'client'), spell(t, 'teh', 'the'), spell(t, 'befor', 'before'), spell(t, 'reprot', 'report')]);
  assert.equal(out, 'Send the report to the client before Friday.');
});

test('grammar and spacing suggestions are applied too', () => {
  const t = 'This is an test , is it possible ?';
  const out = C.applyMatches(t, [grammar(t, 'an', 'a'), grammar(t, ' ,', ','), grammar(t, ' ?', '?')]);
  assert.equal(out, 'This is a test, is it possible?');
});

test('codes, short forms in capitals and names are left as typed', () => {
  const t = 'Ask Sara about batch AB-1200x and the KPI for iPadz. the pumpp is fine.';
  const out = C.applyMatches(t, [spell(t, 'Sara', 'Sarah'), spell(t, 'AB-1200x', 'AB-1200'), spell(t, 'KPI', 'KPIs'), spell(t, 'iPadz', 'iPads'), spell(t, 'pumpp', 'pump')]);
  assert.equal(out, 'Ask Sara about batch AB-1200x and the KPI for iPadz. the pump is fine.');
});

test('a misspelt first word of a sentence is corrected, also after a full stop or a new line', () => {
  const t = 'Recieved the samples. Wating for the lab.\nSendd the result today.';
  const out = C.applyMatches(t, [spell(t, 'Recieved', 'Received'), spell(t, 'Wating', 'Waiting'), spell(t, 'Sendd', 'Send')]);
  assert.equal(out, 'Received the samples. Waiting for the lab.\nSend the result today.');
});

test('words from your own account and people names are protected', () => {
  const keep = C.keepList(['Harbor Works', 'Ali', 'north-yard 2', '', null]);
  assert.deepEqual(keep.sort(), ['ali', 'harbor', 'north', 'works', 'yard']);
  const t = 'the harbor team and ali will chek the yard';
  const out = C.applyMatches(t, [spell(t, 'harbor', 'harbour'), spell(t, 'ali', 'all'), spell(t, 'chek', 'check')], keep);
  assert.equal(out, 'the harbor team and ali will check the yard');
});

test('plain typing is kept: no curly quotes, long dashes or arrows are put in', () => {
  const t = 'He said "ok" - then left... a -> b';
  const out = C.applyMatches(t, [grammar(t, '"ok"', '\u201Cok\u201D'), grammar(t, '-', '\u2013'), grammar(t, '...', '\u2026'), grammar(t, '->', '\u2192')]);
  assert.equal(out, t);
});

test('suggestions that overlap, point outside the text or offer nothing are ignored', () => {
  const t = 'I has went home';
  const out = C.applyMatches(t, [grammar(t, 'has went', 'went'), grammar(t, 'went', 'gone'),
    { offset: 99, length: 3, replacements: [{ value: 'x' }] }, { offset: -1, length: 2, replacements: [{ value: 'x' }] }, { offset: 2, length: 3, replacements: [] }, { offset: 2, length: 3 }, null,
    { offset: 0, length: 1, replacements: [{ value: 'I' }] }]);
  assert.equal(out, 'I went home');
  assert.equal(C.applyMatches(t, undefined), t);
  assert.equal(C.applyMatches(t, 'nonsense'), t);
});

test('Arabic text is corrected by position as well', () => {
  const t = 'تم ارسال التقرير الى العميل';
  const out = C.applyMatches(t, [spell(t, 'ارسال', 'إرسال'), spell(t, 'الى', 'إلى')]);
  assert.equal(out, 'تم إرسال التقرير إلى العميل');
});

test('the language is told from the letters for short notes and left to the checker for long ones', () => {
  assert.deepEqual(C.languageOf('Send the report'), { language: 'en-US' });
  assert.deepEqual(C.languageOf('تم إرسال التقرير إلى العميل اليوم'), { language: 'ar' });
  assert.deepEqual(C.languageOf('إرسال COA للعميل قبل نهاية اليوم'), { language: 'ar' });
  assert.deepEqual(C.languageOf('The report was sent to the client this morning and we are waiting for the comments on section three.'), { language: 'auto', preferredVariants: 'en-US' });
});

// The changes as the review sheet shows them: one part per change, at its place.
const edit = (text, from, to, extra = {}) => ({ off: text.indexOf(from), len: from.length, from, to, alts: [], on: true, spell: true, ...extra });

test('each change is a part at its place, and the parts join back to the corrected text', () => {
  const a = 'Send teh reprot to clinet';
  const parts = C.partsOf(a, [edit(a, 'teh', 'the'), edit(a, 'reprot', 'report', { alts: ['repot'] }), edit(a, 'clinet', 'client')]);
  assert.deepEqual(parts, [{ same: 'Send ' }, { from: 'teh', to: 'the', on: true, alts: [], spell: true, guess: false }, { same: ' ' },
    { from: 'reprot', to: 'report', on: true, alts: ['repot'], spell: true, guess: false }, { same: ' to ' }, { from: 'clinet', to: 'client', on: true, alts: [], spell: true, guess: false }]);
  assert.equal(C.changeCount(parts), 3);
  assert.equal(C.joined(parts), 'Send the report to client');
  parts[3].on = false;                                   // keep my own word for the second change
  assert.equal(C.joined(parts), 'Send the reprot to client');
  parts[3].on = true; parts[3].to = 'repot';             // or pick another word
  assert.equal(C.joined(parts), 'Send the repot to client');
  for (const p of parts) if (p.same === undefined) p.on = false;
  assert.equal(C.joined(parts), a);
});

test('a removed word, a joined mark and a guess that is not switched on', () => {
  const a = 'I has went home ?';
  const parts = C.partsOf(a, [edit(a, 'has ', ''), edit(a, ' ?', '?'), { ...edit(a, 'home', 'hime'), on: false }].sort((x, y) => x.off - y.off));
  assert.equal(C.joined(parts), 'I went home?');
  assert.equal(parts.filter((p) => p.guess).length, 1);
  assert.equal(C.changeCount(C.partsOf('All good here.', [])), 0);
  assert.deepEqual(C.partsOf('All good here.', []), [{ same: 'All good here.' }]);
});

test('line breaks and Arabic survive', () => {
  const a = 'first lien\nsecond line\n\nتم ارسال التقرير';
  const parts = C.partsOf(a, [edit(a, 'lien', 'line'), edit(a, 'ارسال', 'إرسال')]);
  assert.equal(C.joined(parts), 'first line\nsecond line\n\nتم إرسال التقرير');
});

test('any text and changes: all on gives the corrected text, all off gives back your own words (500 random cases)', () => {
  let seed = 20261220;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const words = ['send', 'the', 'report', 'to', 'client', 'today', 'pump', 'check', 'is', 'late', 'تقرير', 'اليوم', '12', 'kg,', 'done.'];
  const gaps = [' ', ' ', ' ', '  ', '\n', ' \n'];
  for (let k = 0; k < 500; k++) {
    let a = '';
    const n = 1 + rnd(14);
    for (let i = 0; i < n; i++) a += (i ? gaps[rnd(gaps.length)] : '') + words[rnd(words.length)];
    const edits = [];
    let pos = 0;
    while (pos < a.length && edits.length < 5) {
      const off = pos + rnd(Math.max(1, Math.min(8, a.length - pos)));
      const len = rnd(Math.min(6, a.length - off) + 1);
      if (off > a.length) break;
      edits.push({ off, len, from: a.slice(off, off + len), to: words[rnd(words.length)], alts: [], on: true });
      pos = off + len + 1 + rnd(4);
    }
    const parts = C.partsOf(a, edits);
    assert.equal(C.joined(parts), C.applyEdits(a, edits), `on: ${JSON.stringify([a, edits])}`);
    for (const p of parts) if (p.same === undefined) p.on = false;
    assert.equal(C.joined(parts), a, `off: ${JSON.stringify([a, edits])}`);
  }
});

test('your kept words: lower case, no duplicates, sorted, nothing odd', () => {
  assert.deepEqual(C.cleanWords(['Qatrana', 'qatrana', ' Alwan ', '', null, 'two words', 'x'.repeat(41), "o'neil", 'north-yard', 'تقرير', 7]), ["alwan", "north-yard", "o'neil", 'qatrana', 'تقرير', '7'].sort());
  assert.deepEqual(C.cleanWords('nope'), []);
});

test('word counts from your own text, for the words you use most', () => {
  const m = C.wordCounts(['Send the report', 'Report sent to the client', null, 'تقرير', 'ok']);
  assert.equal(m.get('report'), 2);
  assert.equal(m.get('the'), 2);
  assert.equal(m.has('ok'), false, 'words under three letters are not counted');
});

// Several subtasks in one check: each suggestion stays inside its own subtask.
test('suggestions are split back to the text they were found in; one that runs across two texts is dropped', () => {
  const texts = ['Get the sampels', 'Send teh reprot', 'Call the lab'];
  const all = texts.join(C.SEP);
  const at = (word) => all.indexOf(word);
  const m = (word, value) => ({ offset: at(word), length: word.length, replacements: [{ value }], rule: { issueType: 'misspelling', category: { id: 'TYPOS' } } });
  const across = { offset: all.indexOf('sampels'), length: 'sampels\n\nSend'.length, replacements: [{ value: 'samples. Send' }], rule: { issueType: 'grammar' } };
  const per = C.splitMatches(texts, [m('reprot', 'report'), m('sampels', 'samples'), across, m('teh', 'the'), null, { offset: 'x' }]);
  assert.deepEqual(per.map((list) => list.map((x) => [x.offset, x.length])), [[[8, 7]], [[9, 6], [5, 3]], []]);
  assert.deepEqual(texts.map((t, i) => C.applyMatches(t, per[i])), ['Get the samples', 'Send the report', 'Call the lab']);
  assert.equal(C.SEP, '\n\n', 'a blank line between texts, so the checker reads each one as its own paragraph');
});

test('the length limit is well inside what the checker takes', () => {
  assert.equal(C.LIMIT, 6000);
  assert.ok(new TextEncoder().encode('\u0645'.repeat(C.LIMIT)).length < 20 * 1024, 'even Arabic text at the limit is under 20 KB');
});

test('the reminder time is read from the job file and shown on this device\'s clock', () => {
  const job = "name: Due reminders\non:\n  schedule:\n    - cron: '30 4 * * *'\n  push:\n    branches: [main]\n";
  assert.deepEqual(R.cronClock(job), { hour: 4, min: 30, everyDay: true });
  assert.equal(R.localClock(R.cronClock(job)), '13:30');                 // 04:30 UTC, nine hours ahead
  assert.equal(R.localClock({ hour: 22, min: 5 }), '7:05');               // rolls over midnight
  assert.deepEqual(R.cronClock('    - cron: "0 6 * * 1-5"   # weekdays'), { hour: 6, min: 0, everyDay: false });
  assert.equal(R.cronClock("    - cron: '*/15 * * * *'"), null);
  assert.equal(R.cronClock("    - cron: '75 4 * * *'"), null);
  assert.equal(R.cronClock('# no schedule here'), null);
  assert.equal(R.cronClock(null), null);
  assert.equal(R.supported(), false);                                     // not in a browser
  assert.equal(R.isOn(), false);
});

// The checker itself is stood in for: what is sent, and how its answer is used.
async function atest(name, fn) {
  try { await fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`FAIL  ${name}\n      ${String(e.stack || e).split('\n').slice(0, 4).join('\n      ')}`); }
}
const sent = [];
let wordsServed = false;
const WORDS_FILE = new URL('../js/vendor/words-en.txt', import.meta.url);
// LanguageTool's answer for each text (or an HTTP status, or 'down'), and whether this device's word list can be fetched.
function answer(build, status = 200, { words = false } = {}) {
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith('/vendor/words-en.txt')) {
      if (!words) return new Response('missing', { status: 404 });
      wordsServed = true;
      return new Response(fs.readFileSync(WORDS_FILE, 'utf8'), { status: 200 });
    }
    const form = new URLSearchParams(String(init.body));
    sent.push({ url: String(url), method: init.method, text: form.get('text'), language: form.get('language'), fields: [...form.keys()].sort() });
    if (status === 'down') throw new TypeError('Failed to fetch');
    return new Response(status === 200 ? JSON.stringify({ matches: build(form.get('text')) }) : 'busy', { status, headers: { 'content-type': status === 200 ? 'application/json' : 'text/plain' } });
  };
}
const typo = (all, word, ...values) => ({ offset: all.indexOf(word), length: word.length, replacements: values.map((value) => ({ value })), rule: { id: 'MORFOLOGIK_RULE_EN_US', issueType: 'misspelling', category: { id: 'TYPOS' } } });
const fixedText = (text, edits) => C.applyEdits(text, edits);

await atest('without the word list: several subtasks go in one request and the checker\'s first suggestion is used', async () => {
  sent.length = 0;
  answer((all) => [typo(all, 'sampels', 'samples'), typo(all, 'teh', 'the'), typo(all, 'reprot', 'report'), typo(all, 'Ali', 'All')]);
  const texts = ['Get the sampels', 'Send teh reprot to Ali', 'Call the lab'];
  const r = await C.suggestMany(texts, { keep: C.keepList(['Ali']) });
  assert.equal(r.online, true);
  assert.equal(r.note, '');
  assert.deepEqual(texts.map((t, i) => fixedText(t, r.lists[i])), ['Get the samples', 'Send the report to Ali', 'Call the lab']);
  assert.equal(sent.length, 1, 'one request for all of them');
  assert.equal(sent[0].url, 'https://api.languagetool.org/v2/check');
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].text, 'Get the sampels\n\nSend teh reprot to Ali\n\nCall the lab');
  assert.deepEqual(sent[0].fields, ['language', 'text'], 'only the text and its language are sent');
  assert.equal(S.ready(), false, 'the word list could not be had, and that is fine');
});

await atest('a word list that is slow to arrive does not hold up the check', async () => {
  answer((all) => [typo(all, 'teh', 'the')]);
  const slow = globalThis.fetch;
  globalThis.fetch = (url, init) => (String(url).endsWith('/vendor/words-en.txt') ? new Promise((resolve) => setTimeout(() => resolve(new Response('slow', { status: 404 })), 300)) : slow(url, init));
  const t0 = Date.now();
  const r = await C.suggest('Send teh report', { wait: 50, waitAlone: 50 });
  assert.ok(Date.now() - t0 < 250, `went ahead after ${Date.now() - t0} ms`);
  assert.equal(fixedText('Send teh report', r.edits), 'Send the report');
  globalThis.fetch = (url, init) => (String(url).endsWith('/vendor/words-en.txt') ? new Promise((resolve) => setTimeout(() => resolve(new Response('slow', { status: 404 })), 300)) : Promise.reject(new TypeError('Failed to fetch')));
  await assert.rejects(C.suggest('Send teh report', { wait: 50, waitAlone: 50 }), /could not be reached/);
  await new Promise((r) => setTimeout(r, 400));                       // the slow download ends (and failed)
  assert.equal(S.ready(), false);
});

await atest('nothing to check, or no checker and no word list, each give a plain message', async () => {
  sent.length = 0;
  answer(() => []);
  await assert.rejects(C.suggestMany(['', '   ']), /nothing to correct/);
  await assert.rejects(C.suggestMany([]), /nothing to correct/);
  assert.equal(sent.length, 0, 'nothing reached the checker');
  answer(() => [], 429);
  await assert.rejects(C.suggestMany(['Send teh report']), /online checker is busy\. Try again in a minute/);
  answer(() => [], 'down');
  await assert.rejects(C.suggest('Send teh report'), /could not be reached\. Try again in a minute/);
  sent.length = 0;
  await assert.rejects(C.suggestMany(['x'.repeat(C.LIMIT), 'y']), /too long/);
  assert.equal(sent.length, 0, 'a text over the limit is not sent');
});

await atest('with the word list: the likeliest word is picked, a mangled word is caught, other words are offered', async () => {
  sent.length = 0;
  answer((all) => [typo(all, 'wating', 'eating', 'waiting'), typo(all, 'imoroveimg'), typo(all, 'teh', 'the', 'ten'), typo(all, 'colour', 'color')], 200, { words: true });
  const t = 'wating to imoroveimg teh colour of the d3sign';
  const r = await C.suggest(t);
  assert.ok(wordsServed && S.ready(), 'the word list was fetched the first time');
  assert.equal(fixedText(t, r.edits), 'waiting to improving the colour of the design');
  const byWord = Object.fromEntries(r.edits.map((e) => [e.from, e]));
  assert.ok(byWord.wating.alts.includes('eating'), 'the other word is offered');
  assert.equal(byWord.colour, undefined, 'a British spelling is left alone');
  assert.equal(byWord.d3sign.to, 'design', 'a digit for a letter, which the online checker passes over');
  assert.ok(r.edits.every((e) => e.on));
});

await atest('the online checker knows more words: a word it passed is not changed by this device', async () => {
  answer(() => [], 200, { words: true });
  const r = await C.suggest('the qatrana station and the zibrax unit');
  assert.deepEqual(r.edits, []);
});

await atest('when the online checker cannot be reached, the spelling is checked on this device and the reason is given', async () => {
  for (const [status, says] of [[429, /busy/], ['down', /could not be reached/], [500, /did not answer \(status 500\)/]]) {
    answer(() => [], status, { words: true });
    const r = await C.suggestMany(['teh pumpp is late', 'Recieved the sampels'], { keep: [] });
    assert.equal(r.online, false);
    assert.match(r.note, says);
    assert.match(r.note, /Only the spelling was checked, on this device\./);
    assert.deepEqual(['teh pumpp is late', 'Recieved the sampels'].map((t, i) => fixedText(t, r.lists[i])), ['the pump is late', 'Received the samples']);
  }
  answer(() => [], 'down', { words: true });
  const long = await C.suggest(`${'word '.repeat(1300)}teh end`);
  assert.match(long.note, /too long for the online checker/);
  assert.equal(long.edits.length, 1, 'a long text still gets its spelling checked here');
});

await atest('a far guess is offered but not switched on; your own words and kept words are left alone', async () => {
  answer(() => [], 'down', { words: true });
  const r = await C.suggest('scuffulr and qatrna and ahmd', { mine: new Set(['ahmd']), keep: [] });
  const by = Object.fromEntries(r.edits.map((e) => [e.from, e]));
  assert.equal(by.scuffulr && by.scuffulr.on, false, `scuffulr: ${JSON.stringify(by.scuffulr)}`);
  assert.equal(by.ahmd, undefined);
  answer(() => [], 'down', { words: true });
  const mine = await C.suggest('the qatrna visit', { mine: new Set(['qatrana']) });
  assert.equal(fixedText('the qatrna visit', mine.edits), 'the qatrana visit');
});

await atest('a misspelt first word that also needs a capital gets both; a capital asked for on a known word is used', async () => {
  const cap = (all, word, value) => ({ offset: all.indexOf(word), length: word.length, replacements: [{ value }], rule: { id: 'UPPERCASE_SENTENCE_START', issueType: 'typographical', category: { id: 'CASING' } } });
  for (const order of ['casing first', 'spelling first']) {
    answer((all) => { const a = [cap(all, 'teh', 'Teh'), typo(all, 'teh', 'the', 'ten'), typo(all, 'english', 'English')]; return order === 'casing first' ? a : a.reverse(); }, 200, { words: true });
    const t = 'teh report is in english';
    const r = await C.suggest(t);
    assert.equal(fixedText(t, r.edits), 'The report is in English', order);
    assert.ok(r.edits[0].alts.includes('Ten'), 'the other choices get the capital too');
  }
});

// LanguageTool's real answer for this text (checked on 20 Dec 2026), as positions, rules and its first suggestions.
const REAL_TEXT = 'teh reprot is imoroveimg the colour in english, i dont know wating d3sign silling moe ghis';
const REAL = [[0, 3, 'MORFOLOGIK_RULE_EN_US', ['The', 'Ten', 'Tea', 'Tech', 'Ted', 'TeX']], [4, 6, 'MORFOLOGIK_RULE_EN_US', ['report', 'repot', 'rep rot']],
  [14, 10, 'MORFOLOGIK_RULE_EN_US', ['improving']], [29, 6, 'MORFOLOGIK_RULE_EN_US', ['color']], [39, 7, 'MORFOLOGIK_RULE_EN_US', ['English']],
  [50, 4, 'EN_CONTRACTION_SPELLING', ["don't"]], [60, 6, 'MORFOLOGIK_RULE_EN_US', ['dating', 'eating', 'rating', 'waiting', 'wanting', 'mating']],
  [67, 6, 'NUMBERS_IN_WORDS', ['design', 'sign', 'deign', 'GSIGN']], [74, 7, 'MORFOLOGIK_RULE_EN_US', ['killing', 'selling', 'willing', 'filling', 'billing', 'milling']],
  [82, 3, 'MORFOLOGIK_RULE_EN_US', ['MOE', 'Moe', 'me', 'more', 'move', 'mode']], [86, 4, 'MORFOLOGIK_RULE_EN_US', ['this', 'his', 'fish', 'fit', 'fix', 'fins']]]
  .map(([offset, length, id, reps]) => ({ offset, length, replacements: reps.map((value) => ({ value })), rule: { id, issueType: 'misspelling', category: { id: 'TYPOS' } } }));

await atest('with LanguageTool\'s real answer: the likeliest word wins over the checker\'s first guess, and British spelling stays', async () => {
  assert.deepEqual(REAL.map((m) => REAL_TEXT.slice(m.offset, m.offset + m.length)), ['teh', 'reprot', 'imoroveimg', 'colour', 'english', 'dont', 'wating', 'd3sign', 'silling', 'moe', 'ghis'], 'the positions fit the text');
  answer(() => REAL, 200, { words: true });
  const r = await C.suggest(REAL_TEXT);
  assert.equal(fixedText(REAL_TEXT, r.edits), "The report is improving the colour in English, i don't know waiting design selling more this");
  const at = Object.fromEntries(r.edits.map((e) => [e.from, e]));
  assert.ok(at.wating.alts.includes('dating') && at.moe.alts.includes('MOE'), 'the checker\'s first guesses are still offered');
  assert.ok(!at.teh.alts.includes('the') && at.teh.alts.includes('Ten'), 'at the start of a sentence every choice has its capital');
  assert.ok(r.edits.every((e) => e.on), 'all are used');
});

await atest('the online checker\'s own first choice stands when it is not a plain word', async () => {
  answer((all) => [typo(all, 'dont', "don't", 'done'), typo(all, 'alot', 'a lot', 'allot'), typo(all, 'monday', 'Monday', 'mounday')], 200, { words: true });
  const t = 'I dont have alot on monday';
  const r = await C.suggest(t);
  assert.equal(fixedText(t, r.edits), "I don't have a lot on Monday");
});

console.log(`\n${passed} correction and reminder-time checks passed${process.exitCode ? ', SOME FAILED' : ''}`);
