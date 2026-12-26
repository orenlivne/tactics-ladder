import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES, LEVELS, MAX_LEVEL, START_LEVEL, PROMOTE_STREAK, DEMOTE_MISSES, STATE_VERSION, UNTIMED_REVIEWS,
  pauseClock, resumeClock, elapsedSec, isUntimed, planCounts,
  initialState, normalizeState, applyResult, nextStep, maxReviews, dayStreak, localDate, summarizeSession,
} from './ladder.js';

const T0 = new Date(2026, 10, 30, 8, 0, 0).getTime();
const cat0 = () => initialState().cats.oneMove;

test('initial state: every length starts at START_LEVEL', () => {
  const s = initialState();
  assert.deepEqual(Object.keys(s.cats), CATEGORIES.map((c) => c.key));
  for (const c of CATEGORIES) assert.equal(s.cats[c.key].level, START_LEVEL);
  assert.equal(LEVELS.length, 5);
});

test('staircase: two solves in a row promote one level', () => {
  let { cat, change } = applyResult(cat0(), true, 10);
  assert.equal(change, 0);
  assert.equal(cat.streak, 1);
  ({ cat, change } = applyResult(cat, true, 10));
  assert.equal(PROMOTE_STREAK, 2);
  assert.equal(change, 1);
  assert.equal(cat.level, START_LEVEL + 1);
  assert.equal(cat.streak, 0);
  assert.equal(cat.best, START_LEVEL + 1);
});

test('staircase: starts at Normal (your own rating)', () => {
  assert.equal(LEVELS[START_LEVEL], 'normal');
});

test('staircase: one miss resets the streak but keeps the level', () => {
  const { cat } = applyResult(cat0(), true, 10);
  const r = applyResult(cat, false, 10);
  assert.equal(r.change, 0);
  assert.equal(r.cat.level, START_LEVEL);
  assert.equal(r.cat.streak, 0);
  assert.equal(r.cat.misses, 1);
  assert.equal(r.cat.attempts, 2);
  assert.equal(r.cat.solved, 1);
});

test('staircase: two misses in a row demote one level', () => {
  assert.equal(DEMOTE_MISSES, 2);
  let { cat, change } = applyResult(cat0(), false, 10);
  assert.equal(change, 0);
  ({ cat, change } = applyResult(cat, false, 10));
  assert.equal(change, -1);
  assert.equal(cat.level, START_LEVEL - 1);
  assert.equal(cat.misses, 0);
  assert.equal(cat.best, START_LEVEL, 'best never decreases');
});

test('staircase: a solve between two misses cancels the demotion', () => {
  let cat = applyResult(cat0(), false, 10).cat;
  cat = applyResult(cat, true, 10).cat;
  assert.equal(cat.misses, 0);
  const r = applyResult(cat, false, 10);
  assert.equal(r.change, 0);
  assert.equal(r.cat.level, START_LEVEL);
});

test('staircase: is symmetric, so a 50% solver stays put on average', () => {
  // Every pattern of 4 results, equally likely: net level change sums to 0.
  let net = 0;
  for (let m = 0; m < 16; m++) {
    let cat = cat0();
    for (let k = 0; k < 4; k++) cat = applyResult(cat, !!((m >> k) & 1), 10).cat;
    net += cat.level - START_LEVEL;
  }
  assert.equal(net, 0);
});

test('staircase: clamps at easiest and hardest', () => {
  let c = { ...cat0(), level: 0, misses: 1 };
  assert.equal(applyResult(c, false, 5).cat.level, 0);
  assert.equal(applyResult(c, false, 5).change, 0);
  c = { ...cat0(), level: MAX_LEVEL, streak: 1 };
  const r = applyResult(c, true, 5);
  assert.equal(r.cat.level, MAX_LEVEL);
  assert.equal(r.change, 0);
});

test('staircase: old states without a miss count still work', () => {
  const c = cat0();
  delete c.misses;
  assert.equal(applyResult(c, false, 5).cat.misses, 1);
});

test('applyResult does not mutate its input', () => {
  const c = cat0();
  const copy = { ...c };
  applyResult(c, true, 30);
  applyResult(c, false, 30);
  assert.deepEqual(c, copy);
});

test('solve-time estimate moves toward observed times and is clamped', () => {
  let c = cat0();
  const before = c.estSec;
  c = applyResult(c, true, before * 3).cat;
  assert.ok(c.estSec > before);
  c = { ...c, estSec: 6 };
  assert.ok(applyResult(c, true, 0.001).cat.estSec >= 5);
  c = { ...c, estSec: 599 };
  assert.ok(applyResult(c, true, 100000).cat.estSec <= 600);
});

test('normalizeState repairs junk and keeps valid data', () => {
  assert.deepEqual(normalizeState(null), initialState());
  const s = normalizeState({ cats: { short: { level: 99, streak: 1 } }, reviews: 'bad' });
  assert.equal(s.cats.short.level, MAX_LEVEL);
  assert.equal(s.cats.short.streak, 1);
  assert.equal(s.cats.oneMove.level, START_LEVEL);
  assert.deepEqual(s.reviews, []);
});

test('normalizeState: a version-1 state is lifted to Normal once, history kept', () => {
  const v1 = { version: 1, cats: { oneMove: { level: 0, streak: 1, best: 3, attempts: 9, solved: 6 }, long: { level: 4, streak: 1, best: 4 } }, sessions: [{ startedAt: 1 }] };
  const s = normalizeState(v1);
  assert.equal(s.version, STATE_VERSION);
  assert.equal(s.cats.oneMove.level, START_LEVEL);
  assert.equal(s.cats.oneMove.streak, 0);
  assert.equal(s.cats.oneMove.best, 3);
  assert.equal(s.cats.oneMove.attempts, 9);
  assert.equal(s.cats.long.level, 4, 'levels above Normal are untouched');
  assert.equal(s.cats.long.streak, 1);
  assert.equal(s.sessions.length, 1);
  // Once upgraded, a later drop below Normal is respected.
  const again = normalizeState({ ...s, cats: { ...s.cats, oneMove: { ...s.cats.oneMove, level: 1 } } });
  assert.equal(again.cats.oneMove.level, 1);
});

test('clock: pausing freezes elapsed time, resuming gives the time back', () => {
  const s = { startedAt: T0, budgetSec: 300, results: [] };
  assert.equal(elapsedSec(s, T0 + 60000), 60);
  const p = pauseClock(s, T0 + 60000);
  assert.equal(s.pausedAt, undefined, 'input not mutated');
  assert.equal(elapsedSec(p, T0 + 200000), 60);
  assert.equal(pauseClock(p, T0 + 90000), p, 'pausing twice keeps the first pause');
  const r = resumeClock(p, T0 + 200000);
  assert.equal('pausedAt' in r, false);
  assert.equal(elapsedSec(r, T0 + 200000), 60);
  assert.equal(elapsedSec(r, T0 + 230000), 90);
  assert.equal(resumeClock(r, T0 + 999999), r, 'resuming a running clock is a no-op');
});

test('clock: a paused session does not run out of time', () => {
  const s = pauseClock({ startedAt: T0, budgetSec: 300, catIndex: 0, results: [], reviewQueue: [] }, T0 + 290000);
  assert.equal(nextStep(s, initialState(), T0 + 3600000).kind, 'new');
  assert.equal(nextStep(resumeClock(s, T0 + 3600000), initialState(), T0 + 3600000 + 11000).kind, 'done');
});

test('maxReviews scales with session length, 1..4', () => {
  assert.equal(maxReviews(3), 1);
  assert.equal(maxReviews(5), 1);
  assert.equal(maxReviews(12), 2);
  assert.equal(maxReviews(25), 4);
  assert.equal(maxReviews(120), 4);
  assert.equal(maxReviews(0), UNTIMED_REVIEWS, 'untimed');
});

// --- scheduler -------------------------------------------------------------

function session(minutes, results = [], reviewQueue = []) {
  return { startedAt: T0, budgetSec: minutes * 60, minutes, catIndex: 0, results, reviewQueue };
}
const r = (category, secs, solved = true, review = false) => ({ category, secs, solved, review });

test('scheduler: starts with 1-move puzzles at the stored level', () => {
  const st = initialState();
  st.cats.oneMove.level = 3;
  const step = nextStep(session(12), st, T0);
  assert.equal(step.kind, 'new');
  assert.equal(step.category, 'oneMove');
  assert.equal(step.difficulty, 'harder');
});

test('scheduler: due reviews come first, then the ladder', () => {
  const st = initialState();
  const q = [{ id: 'abc', category: 'long' }];
  let step = nextStep(session(12, [], q), st, T0);
  assert.deepEqual(step, { kind: 'review', id: 'abc', category: 'long' });
  step = nextStep(session(12, [r('long', 60, true, true)], q), st, T0 + 60000);
  assert.equal(step.kind, 'new');
  assert.equal(step.category, 'oneMove');
});

test('scheduler: done when the clock runs out', () => {
  const st = initialState();
  assert.equal(nextStep(session(5), st, T0 + 5 * 60000).kind, 'done');
  assert.equal(nextStep(session(5), st, T0 + 6 * 60000).kind, 'done');
});

test('scheduler: never skips a length that has not been tried yet', () => {
  const st = initialState();
  // Way past the 1-move deadline but no 1-mover attempted (e.g. long reviews).
  const step = nextStep(session(12), st, T0 + 400000);
  assert.equal(step.category, 'oneMove');
});

test('scheduler: catIndex never goes backwards and ends on 4+ movers', () => {
  const st = initialState();
  const res = [r('oneMove', 20), r('short', 40), r('long', 70)];
  const s = { ...session(12, res), catIndex: 3 };
  const step = nextStep(s, st, T0 + 700000);
  assert.equal(step.category, 'veryLong');
});

test('scheduler: will not start a puzzle with almost no time left', () => {
  const st = initialState();
  const res = [r('oneMove', 20), r('short', 40), r('long', 70), r('veryLong', 100)];
  const s = { ...session(12, res), catIndex: 3 };
  assert.equal(nextStep(s, st, T0 + 715000).kind, 'done'); // 5s left: not even a 1-mover
  // 20s left: no 4+ (needs ~44s), but a 2-mover (needs ~18s) is behind its share
  assert.equal(nextStep(s, st, T0 + 700000).category, 'short');
  // 12s left: only a 1-mover fits, and 1-movers are already ahead of their
  // share (1 of 1 against 1 of 3 two-movers): stop a few seconds early.
  assert.equal(nextStep(s, st, T0 + 708000).kind, 'done');
  // Once the other lengths have had their share, a 1-mover fills the gap.
  const even = { ...s, results: [...res, r('short', 40), r('short', 40), r('long', 70), r('veryLong', 100)] };
  assert.equal(nextStep(even, st, T0 + 708000).category, 'oneMove');
});

test('simulated sessions: every length is visited and level stays in range', () => {
  // Monte-Carlo: a solver with fixed success probability per level.
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  for (const minutes of [5, 12, 25]) {
    let st = initialState();
    const s = session(minutes);
    let t = T0;
    const seen = new Set();
    for (let guard = 0; guard < 500; guard++) {
      const step = nextStep(s, st, t);
      if (step.kind === 'done') break;
      assert.ok(step.catIndex >= s.catIndex, 'monotone');
      s.catIndex = step.catIndex;
      seen.add(step.category);
      const secs = st.cats[step.category].estSec * (0.5 + rand());
      const solved = rand() < 0.9 - 0.15 * step.level;
      st = { ...st, cats: { ...st.cats, [step.category]: applyResult(st.cats[step.category], solved, secs).cat } };
      s.results.push(r(step.category, secs, solved));
      t += secs * 1000;
      for (const c of CATEGORIES) {
        assert.ok(st.cats[c.key].level >= 0 && st.cats[c.key].level <= MAX_LEVEL);
      }
    }
    assert.equal(seen.size, 4, `all four lengths in a ${minutes}-minute session`);
    const overrun = (t - T0) / 1000 - minutes * 60;
    assert.ok(overrun < 300, `finishes near the budget (overrun ${overrun}s)`);
  }
});

// --- streak / summary ----------------------------------------------------------

test('dayStreak counts consecutive days, alive until end of today', () => {
  const day = 86400000;
  const mk = (ms) => ({ startedAt: ms });
  assert.equal(dayStreak([], T0), 0);
  assert.equal(dayStreak([mk(T0)], T0), 1);
  assert.equal(dayStreak([mk(T0 - day), mk(T0 - 2 * day)], T0), 2, 'yesterday still counts');
  assert.equal(dayStreak([mk(T0), mk(T0 - day), mk(T0 - 3 * day)], T0), 2, 'gap breaks it');
  assert.equal(dayStreak([mk(T0 - 2 * day)], T0), 0);
  assert.equal(dayStreak([mk(T0), mk(T0 + 3600000)], T0), 1, 'two sessions same day');
});

test('localDate formats YYYY-MM-DD in local time', () => {
  assert.equal(localDate(T0), '2026-11-30');
});

test('summarizeSession tallies per length and level changes', () => {
  const s = session(12, [r('x', 30, true, true), r('oneMove', 10), r('oneMove', 10, false), r('short', 40)]);
  const before = { oneMove: 1, short: 1, long: 1, veryLong: 1 };
  const after = { oneMove: 0, short: 1, long: 1, veryLong: 1 };
  const sum = summarizeSession(s, before, after);
  assert.equal(sum.attempts, 4);
  assert.equal(sum.solved, 3);
  assert.equal(sum.reviews, 1);
  assert.deepEqual(sum.byCat.oneMove, { attempts: 2, solved: 1, from: 1, to: 0 });
  assert.equal(sum.byCat.long.attempts, 0);
});

test('untimed: reviews first, then 1, 2, 2, 3, 4+, 2, 3, 4+ and round again, never done', () => {
  const st = initialState();
  st.cats.long.level = 4;
  const s = { startedAt: T0, budgetSec: null, minutes: 0, catIndex: 0, results: [], reviewQueue: [{ id: 'a', category: 'short' }] };
  assert.ok(isUntimed(s));
  assert.ok(!isUntimed(session(5)));
  let step = nextStep(s, st, T0);
  assert.deepEqual([step.kind, step.id], ['review', 'a']);
  s.results.push(r('short', 30, false, true));
  const seen = [];
  for (let k = 0; k < 10; k++) {
    step = nextStep(s, st, T0 + 1e9 * k); // hours later: still going
    assert.equal(step.kind, 'new');
    seen.push(step.category);
    s.results.push(r(step.category, 600, k % 2 === 0));
  }
  assert.deepEqual(seen, ['oneMove', 'short', 'short', 'long', 'veryLong', 'short', 'long', 'veryLong', 'oneMove', 'short']);
  assert.equal(nextStep({ ...s, results: s.results.slice(0, 4) }, st, T0).difficulty, 'hardest');
});

test('untimed sessions are marked in the summary', () => {
  const s = { startedAt: T0, budgetSec: null, minutes: 0, results: [r('oneMove', 10)] };
  const lv = { oneMove: 1, short: 1, long: 1, veryLong: 1 };
  assert.equal(summarizeSession(s, lv, lv).untimed, true);
  assert.equal(summarizeSession(session(5, [r('oneMove', 10)]), lv, lv).untimed, false);
});

// Play a timed session where every puzzle takes exactly its estimate.
function playOut(minutes, st = initialState()) {
  const s = session(minutes);
  let t = T0;
  const order = [];
  for (let guard = 0; guard < 300; guard++) {
    const step = nextStep(s, st, t);
    if (step.kind === 'done') break;
    s.catIndex = step.catIndex;
    order.push(step.category);
    const secs = st.cats[step.category].estSec;
    s.results.push(r(step.category, secs));
    t += secs * 1000;
  }
  const counts = CATEGORIES.map((c) => order.filter((k) => k === c.key).length);
  return { order, counts };
}

test('scheduler: counts are about 1 : 3 : 2 : 2, in blocks 1 -> 2 -> 3 -> 4+', () => {
  for (const minutes of [8, 12, 25, 40]) {
    const { order, counts } = playOut(minutes);
    const [one, two, three, four] = counts;
    assert.ok(two > three && two > four && two >= 2 * one, `${minutes} min: 2-movers are the biggest block (${counts})`);
    assert.ok(one <= three && one <= four, `${minutes} min: 1-movers are the smallest (${counts})`);
    assert.ok(Math.abs(three - four) <= 1, `${minutes} min: ${counts}`);
    // the first pass is in blocks: the length index never goes down until every length has had its turn
    const idx = order.map((k) => CATEGORIES.findIndex((c) => c.key === k));
    const firstLong = idx.indexOf(3);
    assert.ok(firstLong > 0);
    for (let j = 1; j <= firstLong; j++) assert.ok(idx[j] >= idx[j - 1], `${minutes} min: ${order}`);
  }
  assert.deepEqual(playOut(8).counts, [1, 3, 2, 2]);
  assert.deepEqual(playOut(25).counts, [3, 9, 6, 5]);
});

test('scheduler: you are on 2-movers within a couple of puzzles', () => {
  for (const minutes of [5, 12, 25]) {
    const { order } = playOut(minutes);
    assert.ok(order.indexOf('short') <= 3, `${minutes} min: ${order}`);
  }
});

test('scheduler: 4+ movers do not take over a long session', () => {
  const { counts } = playOut(40);
  assert.ok(counts[3] <= counts[2] + 1, String(counts));
});

test('scheduler: a slow start shrinks every later block, not just the last', () => {
  const st = initialState();
  // 12 min, but the 1-movers took 3 minutes: 540s left for 2/3/4+, whose
  // round (3 + 2 + 2 puzzles) is est 505s -> one round: 3 two-movers, not 4.
  const s = session(12, [r('oneMove', 60), r('oneMove', 60), r('oneMove', 60)]);
  s.catIndex = 1;
  const t = T0 + 180000;
  assert.equal(nextStep(s, st, t).category, 'short');
  s.results.push(r('short', 45), r('short', 45));
  assert.equal(nextStep(s, st, t + 90000).category, 'short');
  s.results.push(r('short', 45));
  assert.equal(nextStep(s, st, t + 135000).category, 'long');
});

test('scheduler: spare time after the 4+ block tops up the length furthest behind its share', () => {
  const st = initialState();
  const res = [r('oneMove', 5), r('short', 5), r('long', 5), r('veryLong', 5)];
  const s = { ...session(12, res), catIndex: 3 };
  let step = nextStep(s, st, T0 + 20000);
  assert.equal(step.category, 'short', '1 of a share of 3: furthest behind');
  assert.equal(step.catIndex, 3, 'catIndex stays on the last block');
  s.results.push(r('short', 5));
  assert.equal(nextStep(s, st, T0 + 25000).category, 'long');
});

test('planCounts matches what the scheduler serves', () => {
  const st = initialState();
  for (const m of [5, 12, 25]) assert.deepEqual(planCounts(m, st), playOut(m, st).counts, `${m} min`);
  assert.deepEqual(planCounts(25, st), [3, 9, 6, 5]);
  assert.ok(planCounts(3, st).every((n) => n >= 1), 'every length even in a short session');
});
