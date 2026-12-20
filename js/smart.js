// smart.js: reads a quick task line the way the best task apps do (Todoist's Quick Add).
//
//   "Send the report by fri #North field !high @Omar"
//   becomes the title "Send the report", due Friday, account North field, High priority,
//   assigned to Omar.
//
// Dates:    today, tomorrow (tmrw), monday ... sunday (mon ... sun at the end of the line
//           or after on/by/due/next/this), next week, in 3 days, in 2 weeks, 25 dec, dec 25,
//           25/12, 25/12/2027, 2026-12-25, end of month
// Priority: !high (!h, !1, !!), !medium (!m, !2), !low (!l, !3)
// Account:  #name, or the first letters of it (#block)
// Person:   @name or +name (@me is you)
//
// Nothing here touches the page: the screen shows what was found as chips, and a tap on a
// chip's cross keeps those words as plain text (see "ignore").

import * as M from './model.js';

const WD = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };
const MON = { jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11 };
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const LEAD = '(?:(?:on|by|due|before)\\s+)?';
const MONTHS_RE = Object.keys(MON).sort((a, b) => b.length - a.length).join('|');
const WD_RE = Object.keys(WD).sort((a, b) => b.length - a.length).join('|');
const SHORT_WD = new Set(['sun', 'mon', 'tue', 'tues', 'wed', 'weds', 'thu', 'thur', 'thurs', 'fri', 'sat']);
// Words that could be a date or a plain word (sat, 25/12) count when nothing but other smart
// words follow them: the end of the line, a colon, or #account, !priority, @person next.
const DATE_ENDS = (after) => !after.trim() || after.startsWith(':') || /^\s+[#!@+]\S/.test(after);
export const PRIORITY_LABEL = { 1: 'High', 0: 'Medium', '-1': 'Low' };

function ymdOf(y, m, d) {
  const dt = new Date(y, m, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m || dt.getDate() !== d) return '';
  return M.ymd(dt);
}
// A day and month with no year: this year, or next year once the date has passed.
function upcoming(m, d, today) {
  const y = M.parseYmd(today).getFullYear();
  const s = ymdOf(y, m, d);
  if (!s) return '';
  return s < today ? ymdOf(y + 1, m, d) : s;
}
function fullYear(y) { const n = Number(y); return n < 100 ? 2000 + n : n; }
function nextWeekday(today, wd) {
  let d = M.addDays(today, 1);
  while (M.weekday(d) !== wd) d = M.addDays(d, 1);
  return d;
}
function endOfMonth(today) { const d = M.parseYmd(today); return M.ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)); }

// Every date written in the text: [{ start, end, text, value }].
function dates(text, today) {
  const out = [];
  const add = (re, fn) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const value = fn(m);
      if (value) out.push({ start: m.index + (m[0].length - m[0].trimStart().length), end: m.index + m[0].length, text: m[0].trim(), value });
    }
  };
  add(new RegExp(`(?:^|\\s)${LEAD}(\\d{4})-(\\d{2})-(\\d{2})(?=$|[\\s,.;!?])`, 'gi'), (m) => ymdOf(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  // 25/12 counts after on/by/due or where DATE_ENDS says, so "a 1/2 inch valve" stays as it is.
  add(new RegExp(`(?:^|\\s)((?:on|by|due|before)\\s+)?(\\d{1,2})/(\\d{1,2})(?:/(\\d{2}|\\d{4}))?(?=$|[\\s,.;:!?])`, 'gi'), (m) => {
    if (!m[1] && !DATE_ENDS(text.slice(m.index + m[0].length))) return '';
    return m[4] ? ymdOf(fullYear(m[4]), Number(m[3]) - 1, Number(m[2])) : upcoming(Number(m[3]) - 1, Number(m[2]), today);
  });
  add(new RegExp(`(?:^|\\s)${LEAD}(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTHS_RE})(?:\\s+(\\d{4}))?(?=$|[\\s,.;!?])`, 'gi'), (m) => (m[3] ? ymdOf(Number(m[3]), MON[m[2].toLowerCase()], Number(m[1])) : upcoming(MON[m[2].toLowerCase()], Number(m[1]), today)));
  add(new RegExp(`(?:^|\\s)${LEAD}(${MONTHS_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?=$|[\\s,.;!?])`, 'gi'), (m) => (m[3] ? ymdOf(Number(m[3]), MON[m[1].toLowerCase()], Number(m[2])) : upcoming(MON[m[1].toLowerCase()], Number(m[2]), today)));
  add(new RegExp(`(?:^|\\s)${LEAD}(today|tonight)(?=$|[\\s,.;!?])`, 'gi'), () => today);
  add(new RegExp(`(?:^|\\s)${LEAD}(tomorrow|tmrw)(?=$|[\\s,.;!?])`, 'gi'), () => M.addDays(today, 1));
  add(/(?:^|\s)in\s+(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(days?|weeks?)(?=$|[\s,.;!?])/gi, (m) => {
    const n = NUM[m[1].toLowerCase()] || Number(m[1]);
    return M.addDays(today, /week/i.test(m[2]) ? n * 7 : n);
  });
  add(/(?:^|\s)next\s+week(?=$|[\s,.;!?])/gi, () => M.nextWeekStart(today));
  add(new RegExp(`(?:^|\\s)${LEAD}(?:the\\s+)?end\\s+of\\s+(?:the\\s+)?month(?=$|[\\s,.;!?])|(?:^|\\s)eom(?=$|[\\s,.;!?])`, 'gi'), () => endOfMonth(today));
  // Weekdays. A short name (mon, sat, sun...) counts after on/by/due/next/this or where
  // DATE_ENDS says, so "sun shade" or "the sat phone" stay as they are.
  // "fri: send the report" counts too: the colon says it is meant as a date.
  const wd = new RegExp(`(?:^|\\s)((?:on|by|due|before|next|this)\\s+)?(${WD_RE})(?=$|[\\s,.;:!?])`, 'gi');
  let m;
  while ((m = wd.exec(text))) {
    const word = m[2].toLowerCase();
    const lead = (m[1] || '').trim().toLowerCase();
    if (SHORT_WD.has(word) && !lead && !DATE_ENDS(text.slice(m.index + m[0].length))) continue;
    // "next mon" is the Monday of next week (weeks start on Sunday here); "mon" the coming one.
    let value = nextWeekday(lead === 'next' ? M.addDays(M.nextWeekStart(today), -1) : today, WD[word]);
    out.push({ start: m.index + (m[0].length - m[0].trimStart().length), end: m.index + m[0].length, text: m[0].trim(), value });
  }
  // In the order they are written, so "the last date counts" means the last one in the line.
  return out.sort((a, b) => a.start - b.start);
}

function priorities(text) {
  const out = [];
  const re = /(?:^|\s)!(!|high|h|1|medium|med|m|2|low|l|3)(?=$|[\s,.;?])/gi;
  let m;
  while ((m = re.exec(text))) {
    const w = m[1].toLowerCase();
    const value = ['!', 'high', 'h', '1'].includes(w) ? 1 : ['low', 'l', '3'].includes(w) ? -1 : 0;
    out.push({ start: m.index + (m[0].length - m[0].trimStart().length), end: m.index + m[0].length, text: m[0].trim(), value });
  }
  return out;
}

function accountsIn(text, accounts) {
  const out = [];
  const re = /(?:^|\s)#(?=\S)/g;
  let m;
  while ((m = re.exec(text))) {
    const at = m.index + m[0].length;                       // just after the #
    const rest = text.slice(at);
    const low = rest.toLowerCase();
    // The longest account name written out in full...
    let best = null;
    for (const a of accounts) {
      const n = String(a.name || '').toLowerCase();
      if (n && low.startsWith(n) && /^($|[\s,.;!?])/.test(rest.slice(n.length)) && (!best || n.length > best.n.length)) best = { a, n, len: n.length };
    }
    // ...or the first letters of one word of it.
    if (!best) {
      const w = (/^[^\s#@+!,.;?]+/.exec(rest) || [''])[0].toLowerCase();
      if (w) {
        const hit = accounts.find((a) => String(a.name || '').toLowerCase().startsWith(w))
          || accounts.find((a) => String(a.name || '').toLowerCase().split(/\s+/).some((x) => x.startsWith(w)));
        if (hit) best = { a: hit, len: w.length };
      }
    }
    if (best) out.push({ start: at - 1, end: at + best.len, text: text.slice(at - 1, at + best.len), value: best.a.id, label: best.a.name, color: best.a.color });
  }
  return out;
}

function peopleIn(text, people) {
  const out = [];
  const re = /(?:^|\s)[@+]([\p{L}][\p{L}\p{N}.'_-]*)/gu;
  let m;
  while ((m = re.exec(text))) {
    const w = m[1].replace(/[.'_-]+$/, '');
    const low = w.toLowerCase();
    let value;
    if (low === 'me') value = '';
    else {
      const hit = people.find((p) => p.toLowerCase() === low) || people.find((p) => p.toLowerCase().startsWith(low))
        || people.find((p) => p.toLowerCase().split(/\s+/).some((x) => x === low));
      value = hit || w[0].toUpperCase() + w.slice(1);
    }
    const start = m.index + (m[0].length - m[0].trimStart().length);
    out.push({ start, end: start + 1 + w.length, text: text.slice(start, start + 1 + w.length), value, label: value || 'Me' });
  }
  return out;
}

const key = (kind, text) => `${kind}:${String(text).toLowerCase()}`;

// The title and what was found. ignore: keys (see key()) the person chose to keep as text.
export function parseQuickAdd(text, { accounts = [], people = [], today = M.today(), ignore = [] } = {}) {
  const src = String(text || '');
  const skip = new Set(ignore);
  const pick = (kind, list, last) => {
    const ok = list.filter((x) => !skip.has(key(kind, x.text)));
    return ok.length ? { kind, ...(last ? ok[ok.length - 1] : ok[0]) } : null;
  };
  const chosen = [
    pick('date', dates(src, today), true),
    pick('priority', priorities(src), false),
    pick('account', accountsIn(src, accounts), false),
    pick('person', peopleIn(src, people), false),
  ].filter(Boolean).sort((a, b) => a.start - b.start);
  // Two finds over the same words: the first one stands.
  const found = [];
  for (const f of chosen) if (!found.some((g) => f.start < g.end && g.start < f.end)) found.push(f);
  let title = '', pos = 0;
  for (const f of found) { title += src.slice(pos, f.start); pos = f.end; }
  title = (title + src.slice(pos)).replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/^[\s,;:-]+|[\s,;:-]+$/g, '').trim();
  const out = { title, found: found.map((f) => ({ kind: f.kind, text: f.text, key: key(f.kind, f.text), value: f.value, label: f.kind === 'date' ? M.fmtDate(f.value) : f.kind === 'priority' ? PRIORITY_LABEL[f.value] : f.label, color: f.color })) };
  for (const f of found) {
    if (f.kind === 'date') out.due = f.value;
    else if (f.kind === 'priority') out.priority = f.value;
    else if (f.kind === 'account') out.account = f.value;
    else if (f.kind === 'person') out.assignee = f.value;
  }
  return out;
}
