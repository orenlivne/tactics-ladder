import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES, LEVELS, MAX_LEVEL, START_LEVEL, PROMOTE_STREAK, UNTIMED_REVIEWS, isUntimed, passNeeded, planCounts,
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

test('staircase: one miss demotes and resets the streak', () => {
  let { cat } = applyResult(cat0(), true, 10);
  const r = applyResult(cat, false, 10);
  assert.equal(r.change, -1);
  assert.equal(r.cat.level, START_LEVEL - 1);
  assert.equal(r.cat.streak, 0);
  assert.equal(r.cat.attempts, 2);
  assert.equal(r.cat.solved, 1);
  assert.equal(r.cat.best, START_LEVEL, 'best never decreases');
});

test('staircase: clamps at easiest and hardest', () => {
  let c = { ...cat0(), level: 0 };
  assert.equal(applyResult(c, false, 5).cat.level, 0);
  assert.equal(applyResult(c, false, 5).change, 0);
  c = { ...cat0(), level: MAX_LEVEL, streak: 1 };
  const r = applyResult(c, true, 5);
  assert.equal(r.cat.level, MAX_LEVEL);
  assert.equal(r.change, 0);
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

test('scheduler: advances through lengths in order as time passes', () => {
  const st = initialState();
  const res = [r('oneMove', 20)];
  // 12 min = 720s; oneMove share = 720*1/5.5 ~ 131s.
  assert.equal(nextStep(session(12, res), st, T0 + 60000).category, 'oneMove');
  assert.equal(nextStep(session(12, res), st, T0 + 140000).category, 'short');
  const res2 = [...res, r('short', 40)];
  // cumulative share for 'short' = 720*2.25/5.5 ~ 295s
  assert.equal(nextStep(session(12, res2), st, T0 + 300000).category, 'long');
  const res3 = [...res2, r('long', 80)];
  assert.equal(nextStep(session(12, res3), st, T0 + 500000).category, 'veryLong');
});

test('scheduler: never skips a length that has not been tried yet', () => {
  const st = initialState();
  // Way past the 1-move deadline but no 1-mover attempted (e.g. long reviews).
  const step = nextStep(session(12), st, T0 + 400000);
  assert.equal(step.category, 'oneMove');
});

test('scheduler: hurries on when remaining time is needed for longer puzzles', () => {
  const st = initialState();
  // 5 min budget; estimates sum to 20+45+75+110 = 250s. After one quick
  // 1-mover at t=60s, remaining 240 < 230? no -> stay. At t=80, 220 < 230 -> go.
  const res = [r('oneMove', 10, false)]; // a miss: only time moves you on
  assert.equal(nextStep(session(5, res), st, T0 + 30000).category, 'oneMove');
  assert.equal(nextStep(session(5, res), st, T0 + 80000).category, 'short');
});

test('scheduler: reviews do not eat into the length deadlines', () => {
  const st = initialState();
  const q = [{ id: 'x', category: 'short' }];
  const res = [r('short', 100, true, true), r('oneMove', 20, false)];
  // without review time removed, t=140s would be past the ~131s 1-move share.
  assert.equal(nextStep(session(12, res, q), st, T0 + 140000).category, 'oneMove');
});

test('scheduler: catIndex never goes backwards and ends on 4+ movers', () => {
  const st = initialState();
  const res = [r('oneMove', 20), r('short', 40), r('long', 70)];
  const s = { ...session(12, res), catIndex: 3 };
  const step = nextStep(s, st, T0 + 700000);
  assert.equal(step.category, 'veryLong');
});

test('scheduler: will not start a 4+ mover with almost no time left', () => {
  const st = initialState();
  const res = [r('oneMove', 20), r('short', 40), r('long', 70), r('veryLong', 100)];
  const s = { ...session(12, res), catIndex: 3 };
  assert.equal(nextStep(s, st, T0 + 700000).kind, 'done'); // 20s left < 0.4*110
  assert.equal(nextStep(s, st, T0 + 600000).kind, 'new'); // 120s left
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

test('untimed: reviews first, then 1, 2, 3, 4+ in turn, never done', () => {
  const st = initialState();
  st.cats.long.level = 4;
  const s = { startedAt: T0, budgetSec: null, minutes: 0, catIndex: 0, results: [], reviewQueue: [{ id: 'a', category: 'short' }] };
  assert.ok(isUntimed(s));
  assert.ok(!isUntimed(session(5)));
  let step = nextStep(s, st, T0);
  assert.deepEqual([step.kind, step.id], ['review', 'a']);
  s.results.push(r('short', 30, false, true));
  const seen = [];
  for (let k = 0; k < 6; k++) {
    step = nextStep(s, st, T0 + 1e9 * k); // hours later: still going
    assert.equal(step.kind, 'new');
    seen.push(step.category);
    s.results.push(r(step.category, 600, k % 2 === 0));
  }
  assert.deepEqual(seen, ['oneMove', 'short', 'long', 'veryLong', 'oneMove', 'short']);
  assert.equal(nextStep({ ...s, results: s.results.slice(0, 3) }, st, T0).difficulty, 'hardest');
});

test('untimed sessions are marked in the summary', () => {
  const s = { startedAt: T0, budgetSec: null, minutes: 0, results: [r('oneMove', 10)] };
  const lv = { oneMove: 1, short: 1, long: 1, veryLong: 1 };
  assert.equal(summarizeSession(s, lv, lv).untimed, true);
  assert.equal(summarizeSession(session(5, [r('oneMove', 10)]), lv, lv).untimed, false);
});

test('passNeeded scales with the budget', () => {
  assert.deepEqual([3, 5, 12, 18, 25, 60].map(passNeeded), [1, 1, 2, 3, 3, 3]);
});

test('scheduler: enough solves of one length moves you on early', () => {
  const st = initialState();
  // 12 minutes: 2 one-move solves -> on to 2-movers after 40s, long before the 1-move time share runs out
  let s = session(12, [r('oneMove', 20), r('oneMove', 20)]);
  let step = nextStep(s, st, T0 + 40000);
  assert.equal(step.category, 'short');
  // a miss doesn't count: still one-movers
  s = session(12, [r('oneMove', 20), r('oneMove', 20, false)]);
  assert.equal(nextStep(s, st, T0 + 40000).category, 'oneMove');
  // 5 minutes: one solve is enough
  s = session(5, [r('oneMove', 20)]);
  assert.equal(nextStep(s, st, T0 + 20000).category, 'short');
  // and it cascades: 2-movers too
  s = session(12, [r('oneMove', 20), r('oneMove', 20), r('short', 40), r('short', 40)]);
  s.catIndex = 1;
  step = nextStep(s, st, T0 + 120000);
  assert.equal(step.category, 'long');
});

test('planCounts: shorter lengths capped, the rest goes to longer ones', () => {
  const st = initialState();
  const n12 = planCounts(12, st);
  assert.equal(n12.length, 4);
  assert.ok(n12.slice(0, 3).every((n) => n >= 1 && n <= passNeeded(12)), JSON.stringify(n12));
  assert.ok(n12[3] >= 1);
  const n5 = planCounts(5, st);
  assert.deepEqual(n5.slice(0, 3), [1, 1, 1]);
  // more time -> never fewer of the longest
  assert.ok(planCounts(25, st)[3] >= n12[3]);
});
