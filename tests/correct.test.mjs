// Checks for the text-correction rules (js/correct.js) and the reminder time reader (js/reminders.js).
// Run: node tests/correct.test.mjs
process.env.TZ = 'Asia/Tokyo';   // a fixed clock zone for the time checks: nine hours ahead of UTC, no summer time

import assert from 'node:assert/strict';

const C = await import('../js/correct.js');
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

test('changes are listed word by word, and the parts join back to the corrected text', () => {
  const a = 'Send teh reprot to clinet', b = 'Send the report to client';
  const parts = C.diff(a, b);
  assert.deepEqual(parts, [{ same: 'Send ' }, { from: 'teh', to: 'the', on: true }, { same: ' ' }, { from: 'reprot', to: 'report', on: true }, { same: ' to ' }, { from: 'clinet', to: 'client', on: true }]);
  assert.equal(C.changeCount(parts), 3);
  assert.equal(C.joined(parts), b);
  parts[3].on = false;                                   // keep my own word for the second change
  assert.equal(C.joined(parts), 'Send the reprot to client');
  for (const p of parts) if (p.same === undefined) p.on = false;
  assert.equal(C.joined(parts), a);
});

test('a removed word, an added word and a joined mark each show as one change', () => {
  assert.deepEqual(C.diff('I has went home', 'I went home'), [{ same: 'I ' }, { from: 'has ', to: '', on: true }, { same: 'went home' }]);
  assert.deepEqual(C.diff('Send report', 'Send the report'), [{ same: 'Send ' }, { from: '', to: 'the ', on: true }, { same: 'report' }]);
  assert.deepEqual(C.diff('is it possible ?', 'is it possible?'), [{ same: 'is it ' }, { from: 'possible ?', to: 'possible?', on: true }]);
});

test('nothing to change gives no changes; a change in spacing alone is applied without being listed', () => {
  const same = C.diff('All good here.', 'All good here.');
  assert.deepEqual(same, [{ same: 'All good here.' }]);
  assert.equal(C.changeCount(same), 0);
  const spaced = C.diff('two  spaces here', 'two spaces here');
  assert.equal(C.changeCount(spaced), 0);
  assert.equal(C.joined(spaced), 'two spaces here');
});

test('line breaks and Arabic survive the comparison', () => {
  const a = 'first lien\nsecond line\n\nتم ارسال التقرير', b = 'first line\nsecond line\n\nتم إرسال التقرير';
  const parts = C.diff(a, b);
  assert.equal(C.changeCount(parts), 2);
  assert.equal(C.joined(parts), b);
});

test('any two texts: all changes on gives the corrected text, all off gives back your own words (500 random pairs)', () => {
  let seed = 20261220;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const words = ['send', 'the', 'report', 'to', 'client', 'today', 'pump', 'check', 'is', 'late', 'تقرير', 'اليوم', '12', 'kg,', 'done.'];
  const gaps = [' ', ' ', ' ', '  ', '\n', ' \n'];
  const make = (n) => { let s = ''; for (let i = 0; i < n; i++) s += (i ? gaps[rnd(gaps.length)] : '') + words[rnd(words.length)]; return s; };
  for (let k = 0; k < 500; k++) {
    const a = make(1 + rnd(14));
    let b = a;
    for (let e = rnd(5); e > 0; e--) {
      const t = b.match(/\s+|[^\s]+/g) || [];
      const i = rnd(t.length);
      const kind = rnd(4);
      if (kind === 0) t[i] = words[rnd(words.length)];
      else if (kind === 1) t.splice(i, 1);
      else if (kind === 2) t.splice(i, 0, words[rnd(words.length)], ' ');
      else t[i] = /\s/.test(t[i]) ? ' ' : `${t[i]}x`;
      b = t.join('');
    }
    if (!b.trim()) b = 'x';
    const parts = C.diff(a, b);
    assert.equal(C.joined(parts), b, `on: ${JSON.stringify([a, b])}`);
    for (const p of parts) if (p.same === undefined) p.on = false;
    const mine = (s) => s.split(/\s+/).filter(Boolean);
    assert.deepEqual(mine(C.joined(parts)), mine(a), `off: ${JSON.stringify([a, b])}`);
  }
});

test('a long text is compared without running out of memory', () => {
  const a = Array.from({ length: 1200 }, (_, i) => `word${i % 37}`).join(' ');
  const b = a.replace(/word5\b/g, 'WORD5').replace('word1 ', '');
  const t0 = Date.now();
  const parts = C.diff(a, b);
  assert.equal(C.joined(parts), b);
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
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
function answer(build, status = 200) {
  globalThis.fetch = async (url, init) => {
    const form = new URLSearchParams(String(init.body));
    sent.push({ url: String(url), method: init.method, text: form.get('text'), language: form.get('language'), fields: [...form.keys()].sort() });
    return new Response(status === 200 ? JSON.stringify({ matches: build(form.get('text')) }) : 'busy', { status, headers: { 'content-type': status === 200 ? 'application/json' : 'text/plain' } });
  };
}
const typo = (all, word, value) => ({ offset: all.indexOf(word), length: word.length, replacements: [{ value }], rule: { issueType: 'misspelling', category: { id: 'TYPOS' } } });

await atest('several subtasks are checked in one request and each comes back corrected on its own', async () => {
  sent.length = 0;
  answer((all) => [typo(all, 'sampels', 'samples'), typo(all, 'teh', 'the'), typo(all, 'reprot', 'report'), typo(all, 'Ali', 'All')]);
  const out = await C.correctMany(['Get the sampels', 'Send teh reprot to Ali', 'Call the lab'], { keep: C.keepList(['Ali']) });
  assert.deepEqual(out, ['Get the samples', 'Send the report to Ali', 'Call the lab']);
  assert.equal(sent.length, 1, 'one request for all of them');
  assert.equal(sent[0].url, 'https://api.languagetool.org/v2/check');
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].text, 'Get the sampels\n\nSend teh reprot to Ali\n\nCall the lab');
  assert.deepEqual(sent[0].fields, ['language', 'text'], 'only the text and its language are sent');
});

await atest('one text on its own goes the same way', async () => {
  sent.length = 0;
  answer((all) => [typo(all, 'teh', 'the')]);
  assert.equal(await C.correct('Send teh report'), 'Send the report');
  assert.equal(sent[0].text, 'Send teh report');
});

await atest('nothing to check, too long, or a busy checker each give a plain message and send nothing more', async () => {
  sent.length = 0;
  answer(() => []);
  await assert.rejects(C.correctMany(['', '   ']), /nothing to correct/);
  await assert.rejects(C.correctMany([]), /nothing to correct/);
  await assert.rejects(C.correctMany(['x'.repeat(C.LIMIT), 'y']), /too long/);
  assert.equal(sent.length, 0, 'none of these reached the checker');
  answer(() => [], 429);
  await assert.rejects(C.correctMany(['Send teh report']), /checker is busy/);
});

console.log(`\n${passed} correction and reminder-time checks passed${process.exitCode ? ', SOME FAILED' : ''}`);
