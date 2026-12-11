import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  weekStart, monthStart, performance, weeklyTrend, weeksSpan, levelHistory, familyTrend, slope,
} from './trends.js';

const DAY = 86400000;
// Wednesday 10 June 2026, noon local time
const NOW = new Date(2026, 5, 10, 12).getTime();
const rec = (t, win, extra = {}) => ({ id: `p${Math.random()}`, t, win, rating: 1500, len: 1, tags: [], src: 'app', ...extra });

test('weekStart is local Monday midnight; monthStart the 1st', () => {
  const w = new Date(weekStart(NOW));
  assert.equal(w.getDay(), 1);
  assert.equal(w.getHours(), 0);
  assert.equal(w.getDate(), 8);
  assert.equal(weekStart(new Date(2026, 5, 14, 23).getTime()), w.getTime(), 'Sunday night is the same week');
  assert.equal(weekStart(new Date(2026, 5, 15, 0, 1).getTime()), new Date(2026, 5, 15).getTime(), 'Monday starts the next');
  assert.equal(monthStart(NOW), new Date(2026, 5, 1).getTime());
});

test('performance: mean rating ± 400 × score margin, needs a few attempts', () => {
  const at = (r, win) => ({ rating: r, win });
  assert.equal(performance([at(1500, true), at(1500, false), at(1500, true), at(1500, false)]), 1500);
  assert.equal(performance([at(1400, true), at(1600, true), at(1500, true)]), 1900);
  assert.equal(performance([at(1500, false), at(1500, false), at(1500, false)]), 1100);
  assert.equal(performance([at(1500, true), at(1500, true)]), null);
  assert.equal(performance([at(1500, true), { win: true }, at(1500, true), at(1500, true)]), 1900, 'unrated ignored');
});

test('weeklyTrend buckets by week, newest last, skipping reviews', () => {
  const rs = [
    rec(NOW, true, { secs: 10, len: 2 }),
    rec(NOW - DAY, false, { secs: 30 }),
    rec(NOW - 2 * DAY, true, { secs: 20 }), // Monday 8 June: same week
    rec(NOW - 3 * DAY, true), // Sunday 7 June: previous week
    rec(NOW, true, { review: true }),
    rec(NOW - 400 * DAY, true), // too old
    rec(NOW - 10 * DAY, false), // Sunday 31 May: two weeks back
  ];
  const w = weeklyTrend(rs, NOW, 4);
  assert.equal(w.length, 4);
  assert.equal(w.at(-1).start, weekStart(NOW));
  assert.deepEqual(w.map((x) => x.n), [0, 1, 1, 3]);
  assert.equal(w.at(-1).solved, 2);
  assert.equal(w.at(-1).acc, 2 / 3);
  assert.equal(w.at(-1).medSecs, 20);
  assert.equal(w.at(-1).perf, Math.round(1500 + 400 / 3));
  assert.deepEqual(w.at(-1).byLen.map((x) => x.n), [2, 1, 0, 0]);
  assert.equal(w.at(-1).perf4, 1580, 'pooled with the weeks before: 3 of 5');
  assert.equal(w[0].perf4, null);
  assert.equal(w[0].acc, null);
  assert.equal(w[0].perf, null);
  for (let i = 1; i < w.length; i++) assert.equal(w[i].start - w[i - 1].start > 6 * DAY, true);
});

test('weeksSpan follows the data, within bounds', () => {
  assert.equal(weeksSpan([], NOW), 8);
  assert.equal(weeksSpan([rec(NOW - 20 * 7 * DAY, true)], NOW), 21);
  assert.equal(weeksSpan([rec(NOW - 3 * 365 * DAY, true)], NOW), 52);
  assert.equal(weeksSpan([rec(NOW, true)], NOW), 8);
});

test('levelHistory: starting levels, then after each session; gaps keep the last value', () => {
  const keys = ['oneMove', 'short'];
  const s1 = { startedAt: 1000, byCat: { oneMove: { from: 1, to: 2, attempts: 3 }, short: { from: 1, to: 1, attempts: 1 } } };
  const s2 = { startedAt: 2000, byCat: { oneMove: { from: 2, to: 3, attempts: 2 } } };
  const h = levelHistory([s2, s1], keys);
  assert.deepEqual(h.map((x) => x.levels), [{ oneMove: 1, short: 1 }, { oneMove: 2, short: 1 }, { oneMove: 3, short: 1 }]);
  assert.equal(h[0].start, true);
  assert.deepEqual(levelHistory([], keys), []);
  assert.deepEqual(levelHistory([{ startedAt: 1 }], keys), [], 'summaries without byCat ignored');
});

test('familyTrend: per-month misses vs expected, thin cells blank, worst family first', () => {
  const rs = [];
  let k = 0;
  const add = (monthsAgo, tag, win) => {
    const t = new Date(2026, 5 - monthsAgo, 10).getTime();
    rs.push({ id: `x${k++}`, t, win, rating: 1500, len: 1, tags: [tag] });
  };
  // forks (tactic family): always missed this month, fine before
  for (let i = 0; i < 6; i++) add(0, 'fork', false);
  for (let i = 0; i < 6; i++) add(1, 'fork', true);
  // pins (alignment): half missed throughout
  for (let m = 0; m < 2; m++) for (let i = 0; i < 6; i++) add(m, 'pin', i % 2 === 0);
  add(2, 'backRankMate', false); // king family: too few overall
  const ft = familyTrend(rs, NOW, 3, { minN: 10, minCell: 4 });
  assert.equal(ft.months.length, 3);
  assert.equal(ft.months.at(-1), monthStart(NOW));
  assert.deepEqual(ft.rows.map((r) => r.key).sort(), ['alignment', 'tactic']);
  const tactic = ft.rows.find((r) => r.key === 'tactic');
  assert.equal(tactic.cells[0], null, 'no data that month');
  assert.ok(tactic.cells[2].lift > tactic.cells[1].lift, 'forks got worse this month');
  assert.equal(tactic.cells[1].misses, 0);
  assert.equal(tactic.cells[2].n, 6);
  // only the first attempt at a puzzle counts
  const dup = [...rs, { ...rs[0], t: rs[0].t + 1, win: true }];
  assert.equal(familyTrend(dup, NOW, 3).rows.find((r) => r.key === 'tactic').n, 12);
});

test('slope', () => {
  assert.equal(slope([1, 2, 3, 4]), 1);
  assert.equal(slope([null, 5, null, 5, 5]), 0);
  assert.equal(slope([1, 2]), null);
  assert.ok(slope([1600, null, 1550, 1500]) < 0);
});
