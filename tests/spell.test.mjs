// Checks for the spelling checker that works on this device (js/spell.js).
// Run: node tests/spell.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';

const S = await import('../js/spell.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`FAIL  ${name}\n      ${String(e.stack || e).split('\n').slice(0, 4).join('\n      ')}`); }
}

test('before the word list is loaded nothing is flagged and nothing is suggested', () => {
  assert.equal(S.ready(), false);
  assert.equal(S.known('qwzx'), true);
  assert.deepEqual(S.scan('teh reprot'), []);
  assert.deepEqual(S.suggestFor('teh'), []);
});

const raw = fs.readFileSync(new URL('../js/vendor/words-en.txt', import.meta.url), 'utf8');
const t0 = Date.now();
const map = S.parseWords(raw);
S.useWords(map);
const loadMs = Date.now() - t0;
const first = (w, opts) => (S.suggestFor(w, opts)[0] || {}).word;

test('the word list reads back: about 128,000 words, British and American, with work words and months', () => {
  assert.ok(map.size > 125000 && map.size < 135000, `words: ${map.size}`);
  assert.ok(loadMs < 2000, `load took ${loadMs} ms`);
  for (const w of ['the', 'colour', 'color', 'organise', 'organize', 'travelling', 'traveling', 'centre', 'aluminium', 'sulphate', 'sulfate',
    'biocide', 'demulsifier', 'flocculant', 'coagulant', 'wellhead', 'downhole', 'offloading', 'mobilisation', 'email', 'offline', 'laptop', 'wifi',
    'monday', 'february', 'covid', 'okay', 'judgement', 'cheque', 'programme']) assert.ok(S.known(w), `${w} is known`);
  assert.equal(S.known('teh'), false);
  assert.equal(S.known('Recieved'), false);
  assert.ok(S.known('north-yard') && S.known("pump's") && !S.known('north-yrad'), 'hyphens and \'s');
});

test('names and short forms from the frequency list are known but not trusted over the online checker', () => {
  assert.equal(S.known('monday'), true);
  assert.equal(S.trusted('monday'), false);
  assert.equal(S.trusted('colour'), true);
  assert.equal(S.trusted('biocide'), true);
  assert.equal(S.trusted('qwzx', new Set(['qwzx'])), true, 'your own words are trusted');
});

test('the keyboard: neighbouring keys, the number row, and the cost of common slips', () => {
  assert.ok(S.near('g', 't') && S.near('e', '3') && S.near('m', 'n') && S.near('o', 'p'));
  assert.ok(!S.near('q', 'p') && !S.near('a', 'l') && !S.near('x', 'x'));
  assert.equal(S.distance('teh', 'the'), 0.55, 'two letters swapped');
  assert.equal(S.distance('pumpp', 'pump'), 0.5, 'a double tap');
  assert.equal(S.distance('ghis', 'this'), 0.6, 'a neighbouring key');
  assert.equal(S.distance('recieve', 'receive'), 0.4, 'i and e swapped');
  assert.equal(S.distance('tomorow', 'tomorrow'), 0.45, 'one of a double letter left out');
  assert.equal(S.distance('labtop', 'laptop'), 0.5, 'b for p');
  assert.equal(S.distance('develope', 'develop'), 0.5, 'an e added at the end');
  assert.equal(S.distance('same', 'same'), 0);
  assert.equal(S.distance('abc', 'xyz', 0.5), Infinity, 'stops early past the limit');
});

test('common typing slips get the meant word first', () => {
  const cases = { teh: 'the', reprot: 'report', recieved: 'received', tommorow: 'tomorrow', imoroveimg: 'improving', ghis: 'this', moe: 'more',
    imporve: 'improve', labtop: 'laptop', notifcation: 'notification', chemcial: 'chemical', sampels: 'samples', wating: 'waiting', pumpp: 'pump',
    develope: 'develop', demulsfier: 'demulsifier', biocid: 'biocide', clinet: 'client', befor: 'before', accomodate: 'accommodate',
    seperate: 'separate', definately: 'definitely', wich: 'which', becuase: 'because', alos: 'also', professtional: 'professional', visial: 'visual',
    apllication: 'application', frindly: 'friendly', reqly: 'really', wendsday: 'Wednesday', febuary: 'February' };
  for (const [typo, want] of Object.entries(cases)) assert.equal(first(typo), want, `${typo} -> ${want}, got ${JSON.stringify(S.suggestFor(typo).slice(0, 3))}`);
});

test('words you use in your own tasks count a little more', () => {
  assert.equal(first('taks'), 'take');
  assert.equal(first('taks', { often: new Map([['task', 6]]) }), 'task');
  assert.equal(first('moe', { often: new Map([['mod', 1]]) }), 'more', 'a small count does not outweigh a common word');
});

test('your own words are known and can be suggested', () => {
  const mine = new Set(['alwan', 'qatrana']);
  assert.ok(S.known('qatrana', mine) && !S.known('qatrana'));
  assert.equal(first('qatrna', { mine }), 'qatrana');
});

test('a word written in capitals keeps its capitals', () => {
  assert.equal(S.likeCase('Recieved', 'received'), 'Received');
  assert.equal(S.likeCase('TEH', 'the'), 'THE');
  assert.equal(S.likeCase('teh', 'the'), 'the');
  assert.equal(S.likeCase('dont', "I'm"), "I'm");
  assert.equal(S.likeCase('wendsday', 'Wednesday'), 'Wednesday');
});

test('reading a text: typos are found with their place; codes, names, links and task words are left alone', () => {
  const t = 'Recieved teh reprot from Sara for batch AB-1200x and KD PX 3-2750. Mail ali@example.com or see https://example.com/repot or plan.docx. Add #noth @omr !hgh to the KPI list';
  const found = S.scan(t, { keep: ['sara'] });
  assert.deepEqual(found.map((f) => [f.from, t.slice(f.off, f.off + f.len), f.kind, f.cands[0].word]), [['Recieved', 'Recieved', 'word', 'received'], ['teh', 'teh', 'word', 'the'], ['reprot', 'reprot', 'word', 'report']]);
  assert.ok(S.scan(t, { keep: ['sara'], suggest: false }).every((f) => f.cands === null), 'suggestions can be left for later');
});

test('a digit typed for a letter is found; codes with digits are not', () => {
  const found = S.scan('the d3sign of pump2 and rev3, h2s, the 2nd co2 line and xk47');
  assert.deepEqual(found.map((f) => [f.from, f.kind, f.cands[0] && f.cands[0].word]), [['d3sign', 'digit', 'design']]);
});

test('short forms without the apostrophe are offered with it', () => {
  const found = S.scan('I dont know, im late and it isnt ready. My cant, wont and lets stay.');
  assert.deepEqual(found.map((f) => [f.from, f.kind, f.cands[0].word]), [['dont', 'short', "don't"], ['im', 'short', "I'm"], ['isnt', 'short', "isn't"]]);
});

test('a day or month written small is offered with its capital; may and march are ordinary words', () => {
  const found = S.scan('see you on monday or in february, may be in march');
  assert.deepEqual(found.map((f) => [f.from, f.kind, f.cands[0].word]), [['monday', 'case', 'Monday'], ['february', 'case', 'February']]);
});

test('a name or a typo at the start of a sentence or a bullet is read; your own words and the keep list are skipped', () => {
  const t = 'Wating for the lab.\n- Sendd the result\n* Qatrana visit. Alwan called';
  const found = S.scan(t, { keep: ['alwan'], mine: new Set(['qatrana']) });
  assert.deepEqual(found.map((f) => f.from), ['Wating', 'Sendd']);
});

test('ordinary work notes give no false alarms', () => {
  const t = `Collected two samples from the wellhead this morning. The biocide and demulsifier doses are on track; corrosion
coupons go to the lab on Monday. Ali's report isn't ready yet, so I'll chase it tomorrow and update the dashboard.
Please organise the offloading of 12 totes at 07:30, check the flocculant pump (it's at 45% stroke) and email the
summary to the client before the weekly review. Travelling to the field on 3rd December; colour-coded checklist attached.
The analyser's reading was 2.5 ppm, within the agreed range. Programme approved, cheque received, judgement call made.`;
  const found = S.scan(t);
  assert.deepEqual(found.map((f) => f.from), []);
});

test('fast enough for a phone: a paragraph with ten typos is read in well under a second here', () => {
  const t = 'Teh reprot from teh clinet was recieved befor the meeitng. Pleaes chek the sampels and the pumpp, then updtae the dashbord and the chemcial invnetory tommorow.';
  const t1 = Date.now();
  const found = S.scan(t);
  const ms = Date.now() - t1;
  assert.ok(found.length >= 10, `found ${found.length}`);
  assert.ok(ms < 800, `took ${ms} ms`);
});

console.log(`\n${passed} spelling checks passed${process.exitCode ? ', SOME FAILED' : ''}`);
