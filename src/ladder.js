// Adaptive ladder: the pure (DOM-free) training logic.
//
// Four puzzle lengths (Lichess themes) x five difficulty levels (Lichess
// `difficulty` parameter, relative to your puzzle rating when logged in).
//
// Within each length we run a "2-up / 2-down" staircase that persists across
// days: two solves in a row at a level promote you one level, two misses in a
// row demote you one level. It is symmetric, so it settles where you solve
// about half - which is "Normal", your own Lichess puzzle rating, the
// difficulty Lichess itself serves. (The first version was 2-up / 1-down from
// "Easier": that settles near 71% success, and with levels 300 points apart
// it spent most of its time 300 below your rating - too easy.)
//
// A session is a time budget. It walks the lengths in order 1 -> 2 -> 3 -> 4+
// with the puzzle counts in the ratio 1 : 3 : 2 : 2 (each length's `share`):
// a short warm-up of 1-movers, the biggest block on 2-movers, then 3 and 4+.
// (Equal counts gave too many 1-movers, which are easy at any rating.) Time
// left after the 4+ block tops the lengths up in the same ratio.

export const LEVELS = ['easiest', 'easier', 'normal', 'harder', 'hardest'];
export const LEVEL_LABELS = ['Easiest', 'Easier', 'Normal', 'Harder', 'Hardest'];

export const CATEGORIES = [
  { key: 'oneMove', label: '1 move', defaultSec: 20, weight: 1.0, share: 1 },
  { key: 'short', label: '2 moves', defaultSec: 45, weight: 1.25, share: 3 },
  { key: 'long', label: '3 moves', defaultSec: 75, weight: 1.5, share: 2 },
  { key: 'veryLong', label: '4+ moves', defaultSec: 110, weight: 1.75, share: 2 },
];

export const PROMOTE_STREAK = 2; // solves in a row needed to go up a level
export const DEMOTE_MISSES = 2; // misses in a row needed to go down a level
export const START_LEVEL = 2; // "normal": your own puzzle rating
export const STATE_VERSION = 2;
export const MAX_LEVEL = LEVELS.length - 1;
export const EST_ALPHA = 0.25; // EMA weight for per-length solve-time estimates
const EST_MIN = 5;
const EST_MAX = 600;

export const TIME_PRESETS = [
  { key: 'short', label: 'Short', minutes: 5 },
  { key: 'medium', label: 'Medium', minutes: 12 },
  { key: 'long', label: 'Long', minutes: 25 },
  { key: 'untimed', label: 'Untimed', minutes: 0 }, // no clock: stop whenever
];

/** A session with no time budget (minutes 0): runs until you end it. */
export function isUntimed(session) {
  return !(session.budgetSec > 0);
}

/** Untimed order of lengths (indices into CATEGORIES): same 1 : 3 : 2 : 2 mix, rising. */
export const UNTIMED_CYCLE = [0, 1, 1, 2, 3, 1, 2, 3];

/** Reviews served first in an untimed session (it may be only a few puzzles). */
export const UNTIMED_REVIEWS = 2;

export function categoryByKey(key) {
  const c = CATEGORIES.find((x) => x.key === key);
  if (!c) throw new Error(`unknown category ${key}`);
  return c;
}

export function initialCatState(cat) {
  return { level: START_LEVEL, streak: 0, misses: 0, estSec: cat.defaultSec, attempts: 0, solved: 0, best: START_LEVEL };
}

export function initialState() {
  return {
    version: STATE_VERSION,
    cats: Object.fromEntries(CATEGORIES.map((c) => [c.key, initialCatState(c)])),
    reviews: [],
    sessions: [],
  };
}

/**
 * Fill in anything missing from a stored state (forward compatibility).
 * Version 1 states (2-up / 1-down from "Easier") ran too easy: on upgrade,
 * lengths sitting below Normal are lifted to Normal. Counts, best level,
 * history and reviews are kept.
 */
export function normalizeState(s) {
  const base = initialState();
  if (!s || typeof s !== 'object') return base;
  const old = !(s.version >= 2);
  const cats = { ...base.cats };
  for (const c of CATEGORIES) {
    const stored = s.cats && s.cats[c.key];
    if (stored) {
      const merged = { ...cats[c.key], ...stored };
      merged.level = clampInt(merged.level, 0, MAX_LEVEL);
      merged.misses = clampInt(merged.misses, 0, DEMOTE_MISSES - 1);
      if (old && merged.level < START_LEVEL) {
        merged.level = START_LEVEL;
        merged.streak = 0;
      }
      merged.best = Math.max(clampInt(merged.best ?? merged.level, 0, MAX_LEVEL), merged.level);
      cats[c.key] = merged;
    }
  }
  return {
    version: STATE_VERSION,
    cats,
    reviews: Array.isArray(s.reviews) ? s.reviews : [],
    sessions: Array.isArray(s.sessions) ? s.sessions : [],
  };
}

function clampInt(x, lo, hi) {
  const n = Number.isFinite(x) ? Math.round(x) : lo;
  return Math.min(hi, Math.max(lo, n));
}

/**
 * Staircase update for one length. Returns {cat, change} where change is
 * +1 (promoted), -1 (demoted) or 0. Does not mutate the input.
 */
export function applyResult(cat, solved, secs) {
  const next = { ...cat, attempts: cat.attempts + 1, solved: cat.solved + (solved ? 1 : 0) };
  let change = 0;
  if (solved) {
    next.misses = 0;
    next.streak = cat.streak + 1;
    if (next.streak >= PROMOTE_STREAK) {
      next.streak = 0;
      if (cat.level < MAX_LEVEL) {
        next.level = cat.level + 1;
        change = 1;
      }
    }
  } else {
    next.streak = 0;
    next.misses = (cat.misses || 0) + 1;
    if (next.misses >= DEMOTE_MISSES) {
      next.misses = 0;
      if (cat.level > 0) {
        next.level = cat.level - 1;
        change = -1;
      }
    }
  }
  next.best = Math.max(cat.best ?? cat.level, next.level);
  if (Number.isFinite(secs) && secs > 0) {
    const est = (1 - EST_ALPHA) * cat.estSec + EST_ALPHA * secs;
    next.estSec = Math.min(EST_MAX, Math.max(EST_MIN, est));
  }
  return { cat: next, change };
}

// --- session clock -----------------------------------------------------------
// The clock stops while you look at a miss (from the wrong move until Next).
// A paused session carries `pausedAt`; resuming moves `startedAt` forward by
// the time spent paused, so the rest of the code keeps reading
// "elapsed = now - startedAt". None of these mutate the session.

export function pauseClock(session, now) {
  return session.pausedAt ? session : { ...session, pausedAt: now };
}

export function resumeClock(session, now) {
  if (!session.pausedAt) return session;
  const { pausedAt, ...rest } = session;
  return { ...rest, startedAt: rest.startedAt + Math.max(0, now - pausedAt) };
}

/** Seconds on the clock so far (frozen while paused). */
export function elapsedSec(session, now) {
  return ((session.pausedAt || now) - session.startedAt) / 1000;
}

/** How many spaced-repetition reviews to fit into a session of this length. */
export function maxReviews(minutes) {
  if (!(minutes > 0)) return UNTIMED_REVIEWS;
  return Math.max(1, Math.min(4, Math.floor(minutes / 5)));
}

/**
 * Pure scheduler. Given the session so far and the persistent state, decide
 * what comes next:
 *   {kind:'review', id, category}
 *   {kind:'new', catIndex, category, level, difficulty}
 *   {kind:'done', reason}
 *
 * session: {startedAt (ms), budgetSec, reviewQueue:[{id,category}], results:[...] }
 * results entries: {category, review:boolean, solved, secs}
 */
export function nextStep(session, state, now) {
  if (isUntimed(session)) return nextUntimed(session, state);
  const elapsed = elapsedSec(session, now);
  const remaining = session.budgetSec - elapsed;
  if (remaining <= 0) return { kind: 'done', reason: 'time' };

  const results = session.results || [];
  const reviewsDone = results.filter((r) => r.review).length;
  const queue = session.reviewQueue || [];
  if (reviewsDone < queue.length) {
    return { kind: 'review', ...queue[reviewsDone] };
  }

  const est = (i) => state.cats[CATEGORIES[i].key].estSec;
  const attempts = (i) => results.filter((r) => !r.review && r.category === CATEGORIES[i].key).length;
  const last = CATEGORIES.length - 1;
  const pick = (i, catIndex = i) => {
    const category = CATEGORIES[i].key;
    const level = state.cats[category].level;
    return { kind: 'new', catIndex, category, level, difficulty: LEVELS[level] };
  };

  // Block phase: stay on a length until it has its share. With n "rounds"
  // fitting in the time left (one round = share(j) puzzles of this length and
  // of every longer one), this length's target is share * n, counting the ones
  // already done - so a slow start shrinks all later blocks evenly instead of
  // starving the last one.
  const share = (j) => CATEGORIES[j].share;
  let i = session.catIndex || 0;
  while (i < last) {
    let sum = 0;
    for (let j = i; j <= last; j++) sum += share(j) * est(j);
    const target = Math.max(1, Math.round((share(i) * (remaining + attempts(i) * est(i))) / sum));
    if (attempts(i) >= target) i++;
    else break;
  }
  if (i < last) return pick(i);

  // 4+ block: catch up with the shorter lengths, in proportion (at least one
  // - you always get to see a 4+ mover), while one still fits.
  const done = (j) => attempts(j) / share(j);
  let fewest = Infinity;
  for (let j = 0; j < last; j++) fewest = Math.min(fewest, done(j));
  const fits = (j) => remaining >= 0.4 * est(j);
  if (attempts(last) === 0 || (done(last) < fewest && fits(last))) return pick(last);

  // Spare time: top up the length furthest behind its share (shortest first
  // on ties) that still fits.
  // 1-movers are a warm-up, not filler: they only come round again when they
  // are no further along than the other lengths (else the session ends a few
  // seconds early instead).
  let best = -1;
  for (let j = 0; j <= last; j++) {
    if (fits(j) && (best < 0 || done(j) < done(best))) best = j;
  }
  if (best === 0) {
    for (let j = 1; j <= last; j++) if (done(j) < done(0)) best = -1;
  }
  return best < 0 ? { kind: 'done', reason: 'time' } : pick(best, last);
}

/**
 * Untimed: due reviews first, then the lengths in the order of UNTIMED_CYCLE
 * (1, 2, 2, 3, 4+, 2, 3, 4+, then again). Never 'done' - you end it.
 */
function nextUntimed(session, state) {
  const results = session.results || [];
  const reviewsDone = results.filter((r) => r.review).length;
  const queue = session.reviewQueue || [];
  if (reviewsDone < queue.length) return { kind: 'review', ...queue[reviewsDone] };
  const i = UNTIMED_CYCLE[results.filter((r) => !r.review).length % UNTIMED_CYCLE.length];
  const category = CATEGORIES[i].key;
  const level = state.cats[category].level;
  return { kind: 'new', catIndex: i, category, level, difficulty: LEVELS[level] };
}

/**
 * Expected puzzles per length for the home-screen plan: run the scheduler on
 * a session where every puzzle takes exactly its current time estimate.
 */
export function planCounts(minutes, state) {
  const session = { startedAt: 0, budgetSec: minutes * 60, catIndex: 0, results: [], reviewQueue: [] };
  const n = CATEGORIES.map(() => 0);
  let t = 0;
  for (let guard = 0; guard < 200; guard++) {
    const step = nextStep(session, state, t);
    if (step.kind !== 'new') break;
    session.catIndex = step.catIndex;
    const secs = state.cats[step.category].estSec;
    session.results.push({ category: step.category, review: false, solved: true, secs });
    n[CATEGORIES.findIndex((c) => c.key === step.category)]++;
    t += secs * 1000;
  }
  return n;
}

/** Local calendar date (YYYY-MM-DD) for a timestamp. */
export function localDate(ms) {
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Consecutive days (ending today or yesterday) with at least one session. */
export function dayStreak(sessions, now) {
  const days = new Set(sessions.map((s) => localDate(s.startedAt)));
  const dayMs = 86400000;
  let t = now;
  if (!days.has(localDate(t))) t -= dayMs; // streak still alive until tonight
  let n = 0;
  // Step by calendar days; use noon to dodge DST edges.
  const d = new Date(t);
  d.setHours(12, 0, 0, 0);
  while (days.has(localDate(d.getTime()))) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

/** Summarise a finished session for the history list. */
export function summarizeSession(session, levelsBefore, levelsAfter) {
  const res = session.results || [];
  const byCat = {};
  for (const c of CATEGORIES) {
    const rs = res.filter((r) => !r.review && r.category === c.key);
    byCat[c.key] = {
      attempts: rs.length,
      solved: rs.filter((r) => r.solved).length,
      from: levelsBefore[c.key],
      to: levelsAfter[c.key],
    };
  }
  const reviews = res.filter((r) => r.review);
  return {
    startedAt: session.startedAt,
    minutes: session.minutes,
    untimed: isUntimed(session),
    attempts: res.length,
    solved: res.filter((r) => r.solved).length,
    reviews: reviews.length,
    reviewsSolved: reviews.filter((r) => r.solved).length,
    byCat,
  };
}
