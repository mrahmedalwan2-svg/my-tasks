// Checks for smart add (js/smart.js): a quick line read the way Todoist reads it.
// Run: node tests/smart.test.mjs
import assert from 'node:assert/strict';
const S = await import('../js/smart.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`  ok  ${name}`); }
  catch (e) { process.exitCode = 1; console.log(`FAIL  ${name}\n      ${String(e.stack || e).split('\n').slice(0, 4).join('\n      ')}`); }
}

const T = '2026-12-20';   // a Sunday
const accounts = [{ id: 'nf', name: 'North field', color: '#335A89' }, { id: 'ey', name: 'East yard & stores', color: '#117072' }, { id: 'bo', name: 'Bids & offers', color: '#CA5728' }];
const people = ['Omar', 'Ali Hassan', 'Sara'];
const read = (text, more = {}) => S.parseQuickAdd(text, { accounts, people, today: T, ...more });
const pick = (r) => ({ title: r.title, due: r.due, priority: r.priority, account: r.account, assignee: r.assignee });

test('one line gives the title, date, account, priority and person', () => {
  const r = read('Send the report by fri #North field !high @Omar');
  assert.deepEqual(pick(r), { title: 'Send the report', due: '2026-12-25', priority: 1, account: 'nf', assignee: 'Omar' });
  assert.deepEqual(r.found.map((f) => [f.kind, f.text, f.label]), [['date', 'by fri', 'Fri 25 Dec'], ['account', '#North field', 'North field'], ['priority', '!high', 'High'], ['person', '@Omar', 'Omar']]);
});

test('today, tomorrow and the days of the week', () => {
  assert.equal(read('Call the lab tomorrow').due, '2026-12-21');
  assert.equal(read('Call the lab tomorrow').title, 'Call the lab');
  assert.equal(read('Send it by today').title, 'Send it');
  assert.equal(read('Send it tmrw').due, '2026-12-21');
  assert.equal(read('Board meeting on thursday').due, '2026-12-24');
  assert.equal(read('Board meeting thursday prep').due, '2026-12-24', 'a full weekday name counts anywhere');
  assert.equal(read('Pay the rent sun').due, '2026-12-27', 'the same weekday as today means next week');
  assert.equal(read('Review contract next mon').due, '2026-12-28');
  assert.equal(read('Review contract next mon', { today: '2026-12-26' }).due, '2026-12-28', 'on a Saturday, next week has started by Monday');
  assert.equal(read('Review contract next sun').due, '2026-12-27');
  assert.equal(read('Review contract this thu').due, '2026-12-24');
  assert.equal(read("Send today's report").due, undefined, "today's is not a date");
});

test('a short weekday counts only at the end of the line or after on/by/due/next/this', () => {
  assert.equal(read('Fix the sun shade').due, undefined);
  assert.equal(read('Charge the sat phone').due, undefined);
  assert.equal(read('Check the pumps sat').due, '2026-12-26');
  assert.equal(read('Check the pumps on sat please').due, '2026-12-26');
  assert.equal(read('Send the pump report fri #north !high @om').due, '2026-12-25', 'followed by other smart words');
  assert.equal(read('Send the pump report fri #north !high @om').title, 'Send the pump report');
  assert.equal(read('Fix the sun shade #north').due, undefined);
  assert.equal(read('Pay invoice 25/12 #north').due, '2026-12-25');
  assert.equal(read('Pay invoice 25/12 cash').due, undefined);
});

test('written dates: day and month either way round, slashes, full dates, a year when given', () => {
  assert.equal(read('Pay invoice 25 dec').due, '2026-12-25');
  assert.equal(read('Pay invoice dec 25').due, '2026-12-25');
  assert.equal(read('Pay invoice 3rd january').due, '2027-01-03');
  assert.equal(read('Pay invoice 5 dec').due, '2027-12-05', 'a date already past this year means next year');
  assert.equal(read('Pay invoice 25/12').due, '2026-12-25');
  assert.equal(read('Pay invoice 5/1/2027').due, '2027-01-05');
  assert.equal(read('Pay invoice 2027-02-14').due, '2027-02-14');
  assert.equal(read('Pay invoice 2027-02-30').due, undefined, 'no such day');
  assert.equal(read('Pay invoice 31/2').due, undefined, 'no such day');
  assert.equal(read('Pay invoice 25 dec 2027').due, '2027-12-25');
});

test('slashes in the middle of a line stay as written: sizes and ratios are not dates', () => {
  assert.equal(read('Replace the 1/2 inch valve').due, undefined);
  assert.equal(read('Order 10/12 drums tomorrow').due, '2026-12-21');
  assert.equal(read('Order 10/12 drums tomorrow').title, 'Order 10/12 drums');
  assert.equal(read('Send by 3/1 to the lab').due, '2027-01-03', 'after "by" it counts');
});

test('in N days or weeks, next week, end of month', () => {
  assert.equal(read('Plan in 3 days').due, '2026-12-23');
  assert.equal(read('Plan in a week').due, '2026-12-27');
  assert.equal(read('Plan in 2 weeks').due, '2027-01-03');
  assert.equal(read('Report next week').due, '2026-12-27', 'next week starts on Sunday');
  assert.equal(read('Close the books end of month').due, '2026-12-31');
  assert.equal(read('Close the books eom').title, 'Close the books');
});

test('when two dates are written, the last one counts and the other stays in the title', () => {
  const r = read('Prepare for friday meeting tomorrow');
  assert.equal(r.due, '2026-12-21');
  assert.equal(r.title, 'Prepare for friday meeting');
});

test('priority marks', () => {
  assert.equal(read('Do it !low').priority, -1);
  assert.equal(read('Do it !!').priority, 1);
  assert.equal(read('Do it !m').priority, 0);
  assert.equal(read('Do it !3').priority, -1);
  assert.equal(read('Great work!').priority, undefined, 'an exclamation at the end of a word is just punctuation');
  assert.equal(read('Great work!').title, 'Great work!');
});

test('accounts by full name or by the first letters of a word', () => {
  assert.equal(read('Bid review #bids').account, 'bo');
  assert.equal(read('Bid review #off').account, 'bo', 'the start of any word of the name');
  assert.equal(read('Count stock #East yard & stores tomorrow').account, 'ey');
  assert.equal(read('Count stock #East yard & stores tomorrow').title, 'Count stock');
  assert.equal(read('Count stock #e').account, 'ey', 'the first account whose name starts that way');
  const r = read('Tag it #xyz');
  assert.equal(r.account, undefined);
  assert.equal(r.title, 'Tag it #xyz', 'an unknown account stays as text');
});

test('people: a known name, the first letters of one, a new name, and me; e-mail addresses are left alone', () => {
  assert.equal(read('Ask @om about it').assignee, 'Omar');
  assert.equal(read('Ask +ali').assignee, 'Ali Hassan');
  assert.equal(read('Ask @hassan').assignee, 'Ali Hassan');
  assert.equal(read('Ask @khalid').assignee, 'Khalid');
  assert.equal(read('Do it @me').assignee, '');
  assert.equal(read('Do it @me').found[0].label, 'Me');
  assert.equal(read('Send to ali@example.com').assignee, undefined);
  assert.equal(read('Send to ali@example.com').title, 'Send to ali@example.com');
});

test('a find the person turned off stays in the title as written', () => {
  const r = read('Call Tom tomorrow', { ignore: ['date:tomorrow'] });
  assert.equal(r.due, undefined);
  assert.equal(r.title, 'Call Tom tomorrow');
  assert.equal(read('Call Tom tomorrow').found[0].key, 'date:tomorrow');
});

test('the title keeps its own words and punctuation, and loses stray separators', () => {
  assert.equal(read('Send report, fri').title, 'Send report');
  assert.equal(read('fri: send the report').title, 'send the report');
  assert.equal(read('إرسال التقرير tomorrow').title, 'إرسال التقرير');
  assert.equal(read('   ').title, '');
  assert.deepEqual(read('Just a plain task').found, []);
});
console.log(`\n${passed} smart add checks passed${process.exitCode ? ', SOME FAILED' : ''}`);
