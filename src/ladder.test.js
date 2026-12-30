import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES, LEVELS, MAX_LEVEL, START_LEVEL, CLIMB_FROM, CLIMB_MIN, LEVEL_OFFSET, DEFAULT_RATING, STATE_VERSION, UNTIMED_REVIEWS,
  ensureRatings, expectedScore, kFactor, targetRating, nearestDifficulty, startLevel, beginStep, planSession,
  pauseClock, resumeClock, elapsedSec, isUntimed, planCounts,
  initialState, normalizeState, applyResult, nextStep, maxReviews, dayStreak, localDate, summarizeSession,
} from './ladder.js';

const T0 = new Date(2026, 10, 30, 8, 0, 0).getTime();
const cat0 = () => ({ ...initialState().cats.oneMove, rating: 1500 });
const rated = (base = 1500) => ensureRatings(initialState(), base);

test('initial state: every length starts at START_LEVEL', () => {
  const s = initialState();
  assert.deepEqual(Object.keys(s.cats), CATEGORIES.map((c) => c.key));
  for (const c of CATEGORIES) assert.equal(s.cats[c.key].level, START_LEVEL);
  assert.equal(LEVELS.length, 5);
});

test('levels: Normal is your rating, 150 points a level', () => {
  assert.equal(LEVELS[START_LEVEL], 'normal');
  assert.deepEqual(LEVEL_OFFSET, [-300, -150, 0, 150, 300]);
  const c = { ...cat0(), rating: 1640 };
  assert.deepEqual(LEVELS.map((_, l) => targetRating(c, l)), [1340, 1490, 1640, 1790, 1940]);
  assert.equal(targetRating({ ...c, rating: null }, 2), DEFAULT_RATING, 'unseeded falls back');
  assert.equal(targetRating({ ...c, rating: 2950 }, 4), 3000, 'clamped');
});

test('climb: a solve moves up one level, a miss down one', () => {
  let { cat, change } = applyResult(cat0(), true, 10, 1500);
  assert.equal(change, 1);
  assert.equal(cat.level, START_LEVEL + 1);
  assert.equal(cat.best, START_LEVEL + 1);
  ({ cat, change } = applyResult(cat, false, 10, 1650));
  assert.equal(change, -1);
  assert.equal(cat.level, START_LEVEL);
  assert.equal(cat.best, START_LEVEL + 1, 'best never decreases');
  assert.equal(cat.attempts, 2);
  assert.equal(cat.solved, 1);
});

test('climb: clamps at easiest and hardest', () => {
  let r = applyResult({ ...cat0(), level: 0 }, false, 5, 1200);
  assert.equal(r.cat.level, 0);
  assert.equal(r.change, 0);
  r = applyResult({ ...cat0(), level: MAX_LEVEL }, true, 5, 1800);
  assert.equal(r.cat.level, MAX_LEVEL);
  assert.equal(r.change, 0);
});

test('rating: Elo against the puzzle rating', () => {
  assert.equal(expectedScore(1500, 1500), 0.5);
  assert.ok(Math.abs(expectedScore(1500, 1900) - 1 / 11) < 1e-12);
  assert.ok(Math.abs(expectedScore(1500, 1350) + expectedScore(1350, 1500) - 1) < 1e-12);
  assert.equal(kFactor(0), 40);
  assert.equal(kFactor(19), 40);
  assert.equal(kFactor(20), 24);
  // even puzzle: +/- K/2
  let r = applyResult(cat0(), true, 10, 1500);
  assert.equal(r.delta, 20);
  assert.equal(r.cat.rating, 1520);
  assert.equal(r.cat.games, 1);
  r = applyResult(cat0(), false, 10, 1500);
  assert.equal(r.delta, -20);
  // solving an easy puzzle gains little, missing it costs a lot
  const easyWin = applyResult(cat0(), true, 10, 1200).delta;
  const easyLoss = applyResult(cat0(), false, 10, 1200).delta;
  assert.ok(easyWin > 0 && easyWin < 8, String(easyWin));
  assert.ok(easyLoss < -32, String(easyLoss));
  // settled K after 20 games
  assert.equal(applyResult({ ...cat0(), games: 20 }, true, 10, 1500).delta, 12);
});

test('rating: no puzzle rating or no seeded rating -> unchanged', () => {
  let r = applyResult(cat0(), true, 10);
  assert.equal(r.delta, 0);
  assert.equal(r.cat.rating, 1500);
  assert.equal(r.cat.games, 0);
  r = applyResult({ ...cat0(), rating: null }, true, 10, 1500);
  assert.equal(r.delta, 0);
  assert.equal(r.cat.rating, null);
});

test('rating: is clamped to 400..3000', () => {
  assert.equal(applyResult({ ...cat0(), rating: 3000 }, true, 10, 3000).cat.rating, 3000);
  assert.equal(applyResult({ ...cat0(), rating: 400 }, false, 10, 400).cat.rating, 400);
});

test('rating: converges on the rating where you solve half', () => {
  // A solver whose true strength is 1900, starting from 1500.
  let seed = 11;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  let c = cat0();
  for (let k = 0; k < 400; k++) {
    const puzzle = targetRating(c, c.level);
    c = applyResult(c, rand() < expectedScore(1900, puzzle), 30, puzzle).cat;
  }
  assert.ok(Math.abs(c.rating - 1900) < 120, `rating ${c.rating}`);
});

test('ensureRatings seeds unrated lengths from the base, once', () => {
  const s0 = initialState();
  for (const c of CATEGORIES) assert.equal(s0.cats[c.key].rating, null);
  const s1 = ensureRatings(s0, 1820);
  for (const c of CATEGORIES) assert.equal(s1.cats[c.key].rating, 1820);
  assert.equal(s0.cats.short.rating, null, 'input not mutated');
  assert.equal(ensureRatings(s1, 2400), s1, 'already rated: untouched, same object');
  assert.equal(ensureRatings(s0).cats.long.rating, DEFAULT_RATING);
  // a better base arrives (login): only lengths with no rated puzzle take it
  const played = { ...s1, cats: { ...s1.cats, short: { ...s1.cats.short, rating: 1900, games: 3 } } };
  const s2 = ensureRatings(played, 2100, { reseedUnplayed: true });
  assert.equal(s2.cats.short.rating, 1900);
  assert.equal(s2.cats.oneMove.rating, 2100);
});

test('nearestDifficulty maps a target to the Lichess API step', () => {
  assert.equal(nearestDifficulty(1500, 1500), 'normal');
  assert.equal(nearestDifficulty(1640, 1500), 'normal');
  assert.equal(nearestDifficulty(1660, 1500), 'harder');
  assert.equal(nearestDifficulty(1300, 1500), 'easier');
  assert.equal(nearestDifficulty(2600, 1500), 'hardest');
  assert.equal(nearestDifficulty(500, 1500), 'easiest');
});

test('startLevel: long blocks climb from Easier, short ones start at Normal', () => {
  assert.equal(LEVELS[CLIMB_FROM], 'easier');
  assert.equal(startLevel(1), START_LEVEL);
  assert.equal(startLevel(CLIMB_MIN - 1), START_LEVEL);
  assert.equal(startLevel(CLIMB_MIN), CLIMB_FROM);
  assert.equal(startLevel(12), CLIMB_FROM);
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
  const s = normalizeState({ version: 3, cats: { short: { level: 99, rating: 99999, games: -4 } }, reviews: 'bad' });
  assert.equal(s.cats.short.level, MAX_LEVEL);
  assert.equal(s.cats.short.rating, 3000);
  assert.equal(s.cats.short.games, 0);
  assert.equal(s.cats.oneMove.level, START_LEVEL);
  assert.equal(s.cats.oneMove.rating, null);
  assert.deepEqual(s.reviews, []);
});

test('normalizeState: an older state turns its ladder level into a rating head start', () => {
  const v2 = { version: 2, cats: { oneMove: { level: 3, streak: 1, misses: 0, best: 3, attempts: 9, solved: 6 }, long: { level: 1, best: 4 } }, sessions: [{ startedAt: 1 }] };
  const s = normalizeState(v2);
  assert.equal(s.version, STATE_VERSION);
  assert.equal(s.cats.oneMove.level, START_LEVEL);
  assert.equal(s.cats.oneMove.rating, null);
  assert.equal('streak' in s.cats.oneMove, false);
  assert.equal(s.cats.oneMove.attempts, 9);
  assert.equal(s.sessions.length, 1);
  const r = ensureRatings(s, 1700);
  assert.equal(r.cats.oneMove.rating, 1850, 'was at Harder');
  assert.equal(r.cats.long.rating, 1550, 'was at Easier');
  assert.equal(r.cats.short.rating, 1700);
  assert.equal('seed' in r.cats.oneMove, false);
  // saved and loaded again: nothing moves
  assert.deepEqual(normalizeState(JSON.parse(JSON.stringify(r))), r);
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

test('scheduler: starts with 1-move puzzles; a short block starts at Normal', () => {
  const st = rated();
  st.cats.oneMove.level = 4; // left over from an earlier session: ignored for a fresh block
  const step = nextStep(session(12), st, T0);
  assert.equal(step.kind, 'new');
  assert.equal(step.category, 'oneMove');
  assert.equal(step.fresh, true);
  assert.equal(step.level, START_LEVEL);
  assert.equal(step.difficulty, 'normal');
});

test('scheduler: a block long enough to climb starts at Easier and follows your results', () => {
  let st = rated();
  // 25 min: nine 2-movers planned
  let s = { ...session(25, [r('oneMove', 20), r('oneMove', 20), r('oneMove', 20)]), catIndex: 1, started: ['oneMove'] };
  let step = nextStep(s, st, T0 + 60000);
  assert.deepEqual([step.category, step.fresh, step.level], ['short', true, CLIMB_FROM]);
  ({ session: s, state: st } = beginStep(s, st, step));
  assert.deepEqual(s.started, ['oneMove', 'short']);
  assert.equal(st.cats.short.level, CLIMB_FROM);
  // solve -> up, solve -> up, miss -> down
  const seen = [step.level];
  for (const solved of [true, true, false]) {
    st = { ...st, cats: { ...st.cats, short: applyResult(st.cats.short, solved, 45, 1500).cat } };
    s = { ...s, results: [...s.results, r('short', 45, solved)] };
    step = nextStep(s, st, T0 + 60000 + 45000 * (seen.length));
    assert.equal(step.category, 'short');
    assert.equal(step.fresh, false);
    seen.push(step.level);
    ({ session: s, state: st } = beginStep(s, st, step));
  }
  assert.deepEqual(seen, [1, 2, 3, 2]);
});

test('beginStep: only the first puzzle of a length resets its level; nothing is mutated', () => {
  const st = rated();
  st.cats.long.level = 4;
  const s = session(12);
  const fresh = { kind: 'new', catIndex: 2, category: 'long', level: 1, fresh: true };
  const a = beginStep(s, st, fresh);
  assert.equal(a.state.cats.long.level, 1);
  assert.equal(a.session.catIndex, 2);
  assert.equal(st.cats.long.level, 4);
  assert.equal(s.started, undefined);
  const b = beginStep(a.session, { ...a.state, cats: { ...a.state.cats, long: { ...a.state.cats.long, level: 3 } } }, { ...fresh, fresh: false, level: 3 });
  assert.equal(b.state.cats.long.level, 3);
  assert.deepEqual(b.session.started, ['long']);
  const rv = { kind: 'review', id: 'x', category: 'long' };
  assert.deepEqual(beginStep(s, st, rv), { session: s, state: st });
});

test('planSession: the climb per length fits the time budget', () => {
  const st = rated(1700);
  const show = (m) => planSession(m, st).map((p) => `${p.count}:${p.levels.join('')}`);
  // 5 min: too few puzzles to climb from Easier - every block starts at Normal
  assert.deepEqual(show(5), ['1:2', '2:23', '1:2', '1:2']);
  // 12 min: the 2-mover block is long enough to go Easier -> Hardest
  assert.deepEqual(show(12), ['2:23', '4:1234', '3:234', '3:234']);
  // 25 min: 2, 3 and 4+ movers all climb through four levels
  assert.deepEqual(show(25), ['3:234', '9:1234', '6:1234', '5:1234']);
  for (const p of planSession(25, st)) assert.equal(p.start, p.levels[0]);
  assert.equal(st.cats.short.level, START_LEVEL, 'state not mutated');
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
    let st = rated();
    let s = session(minutes);
    let t = T0;
    const seen = new Set();
    for (let guard = 0; guard < 500; guard++) {
      const step = nextStep(s, st, t);
      if (step.kind === 'done') break;
      assert.ok(step.catIndex >= s.catIndex, 'monotone');
      ({ session: s, state: st } = beginStep(s, st, step));
      seen.add(step.category);
      const secs = st.cats[step.category].estSec * (0.5 + rand());
      const puzzle = targetRating(st.cats[step.category], step.level);
      const solved = rand() < 0.9 - 0.15 * step.level;
      st = { ...st, cats: { ...st.cats, [step.category]: applyResult(st.cats[step.category], solved, secs, puzzle).cat } };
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

test('summarizeSession: top level solved and rating move per length', () => {
  const res = [{ ...r('short', 30), level: 1 }, { ...r('short', 30), level: 2 }, { ...r('short', 30, false), level: 3 }, { ...r('long', 60, false), level: 2 }];
  const lv = { oneMove: 2, short: 2, long: 2, veryLong: 2 };
  const before = { oneMove: 1500, short: 1500.4, long: 1500, veryLong: null };
  const after = { oneMove: 1500, short: 1531.6, long: 1482, veryLong: null };
  const sum = summarizeSession(session(12, res), lv, lv, before, after);
  assert.equal(sum.byCat.short.peak, 2, 'highest level with a solve');
  assert.equal('peak' in sum.byCat.long, false, 'no solve, no peak');
  assert.deepEqual([sum.byCat.short.rFrom, sum.byCat.short.rTo], [1500, 1532]);
  assert.deepEqual([sum.byCat.long.rFrom, sum.byCat.long.rTo], [1500, 1482]);
  assert.equal('rTo' in sum.byCat.veryLong, false);
});

test('untimed: reviews first, then 1, 2, 2, 3, 4+, 2, 3, 4+ and round again, never done', () => {
  let st = rated();
  let s = { startedAt: T0, budgetSec: null, minutes: 0, catIndex: 0, results: [], reviewQueue: [{ id: 'a', category: 'short' }] };
  assert.ok(isUntimed(s));
  assert.ok(!isUntimed(session(5)));
  let step = nextStep(s, st, T0);
  assert.deepEqual([step.kind, step.id], ['review', 'a']);
  s.results.push(r('short', 30, false, true));
  const seen = [];
  const levels = [];
  for (let k = 0; k < 10; k++) {
    step = nextStep(s, st, T0 + 1e9 * k); // hours later: still going
    assert.equal(step.kind, 'new');
    seen.push(step.category);
    levels.push(step.level);
    ({ session: s, state: st } = beginStep(s, st, step));
    st = { ...st, cats: { ...st.cats, [step.category]: applyResult(st.cats[step.category], true, 600, 1500).cat } };
    s.results.push(r(step.category, 600, true));
  }
  assert.deepEqual(seen, ['oneMove', 'short', 'short', 'long', 'veryLong', 'short', 'long', 'veryLong', 'oneMove', 'short']);
  // 1-movers start at Normal, the rest climb from Easier, one level per solve
  assert.deepEqual(levels, [2, 1, 2, 1, 1, 3, 2, 2, 3, 4]);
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
