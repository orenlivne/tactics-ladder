// Adaptive ladder: the pure (DOM-free) training logic.
//
// Four puzzle lengths (Lichess themes) x five difficulty levels (Lichess
// `difficulty` parameter, relative to your puzzle rating when logged in).
//
// Within each length we run a "2-up / 1-down" staircase that persists across
// days: two solves in a row at a level promote you one level, a single miss
// demotes you one level. (This converges to ~71% success - the edge of your
// ability, where training is most efficient.)
//
// A session is a time budget. It walks the lengths in order 1 -> 2 -> 3 -> 4+,
// giving longer puzzles a larger share of the clock, so every session ends on
// the long calculations instead of drowning in one-movers.

export const LEVELS = ['easiest', 'easier', 'normal', 'harder', 'hardest'];
export const LEVEL_LABELS = ['Easiest', 'Easier', 'Normal', 'Harder', 'Hardest'];

export const CATEGORIES = [
  { key: 'oneMove', label: '1 move', defaultSec: 20, weight: 1.0 },
  { key: 'short', label: '2 moves', defaultSec: 45, weight: 1.25 },
  { key: 'long', label: '3 moves', defaultSec: 75, weight: 1.5 },
  { key: 'veryLong', label: '4+ moves', defaultSec: 110, weight: 1.75 },
];

export const PROMOTE_STREAK = 2; // solves in a row needed to go up a level
export const START_LEVEL = 1; // "easier"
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

/**
 * Solve this many puzzles of a length in a session and you move on to the
 * next length straight away (the time left flows to the longer ones). Scales
 * with the budget: 1 in a 5-minute session, 2 in 12 minutes, 3 from 18.
 */
export function passNeeded(minutes) {
  return Math.max(1, Math.min(3, Math.round(minutes / 6)));
}

/** Reviews served first in an untimed session (it may be only a few puzzles). */
export const UNTIMED_REVIEWS = 2;

export function categoryByKey(key) {
  const c = CATEGORIES.find((x) => x.key === key);
  if (!c) throw new Error(`unknown category ${key}`);
  return c;
}

export function initialCatState(cat) {
  return { level: START_LEVEL, streak: 0, estSec: cat.defaultSec, attempts: 0, solved: 0, best: START_LEVEL };
}

export function initialState() {
  return {
    version: 1,
    cats: Object.fromEntries(CATEGORIES.map((c) => [c.key, initialCatState(c)])),
    reviews: [],
    sessions: [],
  };
}

/** Fill in anything missing from a stored state (forward compatibility). */
export function normalizeState(s) {
  const base = initialState();
  if (!s || typeof s !== 'object') return base;
  const cats = { ...base.cats };
  for (const c of CATEGORIES) {
    const stored = s.cats && s.cats[c.key];
    if (stored) {
      const merged = { ...cats[c.key], ...stored };
      merged.level = clampInt(merged.level, 0, MAX_LEVEL);
      merged.best = Math.max(clampInt(merged.best ?? merged.level, 0, MAX_LEVEL), merged.level);
      cats[c.key] = merged;
    }
  }
  return {
    version: 1,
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
    if (cat.level > 0) {
      next.level = cat.level - 1;
      change = -1;
    }
  }
  next.best = Math.max(cat.best ?? cat.level, next.level);
  if (Number.isFinite(secs) && secs > 0) {
    const est = (1 - EST_ALPHA) * cat.estSec + EST_ALPHA * secs;
    next.estSec = Math.min(EST_MAX, Math.max(EST_MIN, est));
  }
  return { cat: next, change };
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
  const elapsed = (now - session.startedAt) / 1000;
  const remaining = session.budgetSec - elapsed;
  if (remaining <= 0) return { kind: 'done', reason: 'time' };

  const results = session.results || [];
  const reviewsDone = results.filter((r) => r.review).length;
  const queue = session.reviewQueue || [];
  if (reviewsDone < queue.length) {
    return { kind: 'review', ...queue[reviewsDone] };
  }

  // Time already spent on reviews comes off the top; split the rest by weight.
  const reviewSec = results.filter((r) => r.review).reduce((a, r) => a + (r.secs || 0), 0);
  const catBudget = Math.max(0, session.budgetSec - reviewSec);
  const catElapsed = Math.max(0, elapsed - reviewSec);
  const totalW = CATEGORIES.reduce((a, c) => a + c.weight, 0);
  const est = (i) => state.cats[CATEGORIES[i].key].estSec;
  const attempts = (i) => results.filter((r) => !r.review && r.category === CATEGORIES[i].key).length;
  const solves = (i) => results.filter((r) => !r.review && r.solved && r.category === CATEGORIES[i].key).length;
  const pass = passNeeded(session.budgetSec / 60);

  const last = CATEGORIES.length - 1;
  let i = session.catIndex || 0;
  while (i < last) {
    let cum = 0;
    for (let j = 0; j <= i; j++) cum += CATEGORIES[j].weight;
    const deadline = (catBudget * cum) / totalW;
    let laterNeed = 0;
    for (let j = i + 1; j <= last; j++) laterNeed += est(j);
    const tried = attempts(i) >= 1;
    const passed = solves(i) >= pass;
    if (tried && (passed || catElapsed >= deadline || remaining < laterNeed)) i++;
    else break;
  }

  // Don't start a puzzle there is clearly no time for (except the very first
  // of the final length - you always get to see at least one 4+ mover).
  if (i === last && attempts(last) >= 1 && remaining < 0.4 * est(last)) {
    return { kind: 'done', reason: 'time' };
  }

  const category = CATEGORIES[i].key;
  const level = state.cats[category].level;
  return { kind: 'new', catIndex: i, category, level, difficulty: LEVELS[level] };
}

/**
 * Untimed: due reviews first, then the lengths in turn (1, 2, 3, 4+, 1, ...),
 * so even three puzzles reach a 3-mover. Never 'done' - you end it.
 */
function nextUntimed(session, state) {
  const results = session.results || [];
  const reviewsDone = results.filter((r) => r.review).length;
  const queue = session.reviewQueue || [];
  if (reviewsDone < queue.length) return { kind: 'review', ...queue[reviewsDone] };
  const i = results.filter((r) => !r.review).length % CATEGORIES.length;
  const category = CATEGORIES[i].key;
  const level = state.cats[category].level;
  return { kind: 'new', catIndex: i, category, level, difficulty: LEVELS[level] };
}

/**
 * Expected puzzles per length for the home-screen plan, assuming you solve:
 * each shorter length stops at passNeeded (or its time share), the rest of
 * the time goes to the next ones.
 */
export function planCounts(minutes, state) {
  const pass = passNeeded(minutes);
  const totalW = CATEGORIES.reduce((a, c) => a + c.weight, 0);
  let left = minutes * 60;
  let budgetW = totalW;
  return CATEGORIES.map((c, i) => {
    const est = state.cats[c.key].estSec;
    const share = (left * c.weight) / budgetW;
    const n = i === CATEGORIES.length - 1
      ? Math.max(1, Math.round(left / est))
      : Math.max(1, Math.min(pass, Math.round(share / est)));
    left = Math.max(0, left - n * est);
    budgetW -= c.weight;
    return n;
  });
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
