// Adaptive ladder: the pure (DOM-free) training logic.
//
// Two axes: depth (four puzzle lengths, Lichess themes) x difficulty (five
// levels around your rating for that length).
//
// Rating. Each length has its own estimated puzzle rating, kept here and
// updated after every puzzle (Elo against the puzzle's Lichess rating). It
// starts from your Lichess puzzle rating, then follows what you solve in this
// app - so difficulty rises as you improve, whether or not your results are
// also sent to Lichess. "Normal" is that rating; the other levels are 150
// points apart (LEVEL_OFFSET).
//
// Climb. Inside a session, each length is a block that climbs: every solve
// moves you up one level, every miss down one. A block starts at Easier when
// it is long enough to climb through the levels (4+ puzzles) and at Normal
// when the time budget only allows a few. Only when a block has had its
// share of puzzles does the session move on to the next length.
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

/** Puzzle rating targeted at each level, relative to your rating for that length. */
export const LEVEL_OFFSET = [-300, -150, 0, 150, 300];
export const START_LEVEL = 2; // "normal": your own rating for that length
export const CLIMB_FROM = 1; // "easier": where a block long enough to climb starts
export const CLIMB_MIN = 4; // puzzles a block needs to start from CLIMB_FROM
export const DEFAULT_RATING = 1500;
export const RATING_MIN = 400;
export const RATING_MAX = 3000;
export const STATE_VERSION = 3;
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
  // rating null = not seeded yet (see ensureRatings); games = rated puzzles so far
  return { level: START_LEVEL, rating: null, games: 0, estSec: cat.defaultSec, attempts: 0, solved: 0, best: START_LEVEL };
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
 * States from before version 3 had a persistent level per length instead of
 * a rating: that level becomes a head start on the rating (150 points per
 * level above or below Normal), applied when the rating is first seeded.
 */
export function normalizeState(s) {
  const base = initialState();
  if (!s || typeof s !== 'object') return base;
  const old = !(s.version >= 3);
  const cats = { ...base.cats };
  for (const c of CATEGORIES) {
    const stored = s.cats && s.cats[c.key];
    if (stored) {
      const merged = { ...cats[c.key], ...stored };
      merged.level = clampInt(merged.level, 0, MAX_LEVEL);
      merged.best = Math.max(clampInt(merged.best ?? merged.level, 0, MAX_LEVEL), merged.level);
      merged.rating = Number.isFinite(merged.rating) ? clampRating(merged.rating) : null;
      merged.games = clampInt(merged.games, 0, 1e9);
      if (old) {
        merged.seed = LEVEL_OFFSET[merged.level];
        merged.level = START_LEVEL;
        delete merged.streak;
        delete merged.misses;
      }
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

function clampRating(r) {
  return Math.min(RATING_MAX, Math.max(RATING_MIN, r));
}

/**
 * Give every length without a rating its starting one: `base` (your Lichess
 * puzzle rating, or 1500) plus any head start carried over from an older
 * state. Lengths that already have a rating are left alone (unless
 * reseedUnplayed, see below). Does not mutate.
 */
export function ensureRatings(state, base, { reseedUnplayed = false } = {}) {
  const b = Number.isFinite(base) ? base : DEFAULT_RATING;
  let changed = false;
  const cats = {};
  for (const [k, c] of Object.entries(state.cats)) {
    // reseedUnplayed: a better base has arrived (you logged in) - lengths with
    // no rated puzzle yet take it; lengths you have played keep their rating.
    if (Number.isFinite(c.rating) && !(reseedUnplayed && !c.games)) {
      cats[k] = c;
      continue;
    }
    const { seed, ...rest } = c;
    cats[k] = { ...rest, rating: clampRating(b + (Number.isFinite(seed) ? seed : 0)) };
    changed = true;
  }
  return changed ? { ...state, cats } : state;
}

/** Chance of solving a puzzle rated `puzzleRating` at your `rating` (Elo). */
export function expectedScore(rating, puzzleRating) {
  return 1 / (1 + 10 ** ((puzzleRating - rating) / 400));
}

/** Rating step size: moves fast for the first 20 puzzles of a length, then settles. */
export function kFactor(games) {
  return (games || 0) < 20 ? 40 : 24;
}

/** Puzzle rating to serve for a length's state at a level. */
export function targetRating(cat, level) {
  const r = Number.isFinite(cat.rating) ? cat.rating : DEFAULT_RATING;
  return Math.round(clampRating(r + LEVEL_OFFSET[level]));
}

/**
 * The Lichess API only offers five difficulties, 300 points apart, relative
 * to your Lichess rating. Nearest one to a target rating.
 */
export function nearestDifficulty(target, lichessRating) {
  const steps = Math.round((target - lichessRating) / 300);
  return LEVELS[Math.min(MAX_LEVEL, Math.max(0, steps + 2))];
}

/** Level a block of `count` puzzles starts at: room to climb if it is long enough. */
export function startLevel(count) {
  return count >= CLIMB_MIN ? CLIMB_FROM : START_LEVEL;
}

function clampInt(x, lo, hi) {
  const n = Number.isFinite(x) ? Math.round(x) : lo;
  return Math.min(hi, Math.max(lo, n));
}

/**
 * Update one length after a puzzle. Returns {cat, change, delta}:
 *   change = level move, +1 (solved) / -1 (missed), 0 at the top or bottom
 *   delta  = rating change (0 if the puzzle's rating is unknown)
 * Does not mutate the input.
 */
export function applyResult(cat, solved, secs, puzzleRating) {
  const next = { ...cat, attempts: cat.attempts + 1, solved: cat.solved + (solved ? 1 : 0) };
  next.level = Math.min(MAX_LEVEL, Math.max(0, cat.level + (solved ? 1 : -1)));
  const change = next.level - cat.level;
  next.best = Math.max(cat.best ?? cat.level, next.level);
  let delta = 0;
  if (Number.isFinite(puzzleRating) && Number.isFinite(cat.rating)) {
    const r = clampRating(cat.rating + kFactor(cat.games) * ((solved ? 1 : 0) - expectedScore(cat.rating, puzzleRating)));
    delta = r - cat.rating;
    next.rating = r;
    next.games = (cat.games || 0) + 1;
  }
  if (Number.isFinite(secs) && secs > 0) {
    const est = (1 - EST_ALPHA) * cat.estSec + EST_ALPHA * secs;
    next.estSec = Math.min(EST_MAX, Math.max(EST_MIN, est));
  }
  return { cat: next, change, delta };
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
  const share = (j) => CATEGORIES[j].share;
  // Puzzles length i can expect: with n "rounds" fitting in the time left (one
  // round = share(j) puzzles of this length and of every longer one), share * n,
  // counting the ones already done.
  const blockTarget = (i) => {
    let sum = 0;
    for (let j = i; j <= last; j++) sum += share(j) * est(j);
    return Math.max(1, Math.round((share(i) * (remaining + attempts(i) * est(i))) / sum));
  };
  const started = session.started || [];
  // The first puzzle of a length in a session ("fresh") sets where its climb
  // starts; after that the level is wherever your results have moved it.
  const pick = (i, catIndex = i) => {
    const category = CATEGORIES[i].key;
    const fresh = !started.includes(category);
    const level = fresh ? startLevel(blockTarget(i)) : state.cats[category].level;
    return { kind: 'new', catIndex, category, level, difficulty: LEVELS[level], fresh };
  };

  // Block phase: stay on a length until it has its share (blockTarget) - so a
  // slow start shrinks all later blocks evenly instead of starving the last one.
  let i = session.catIndex || 0;
  while (i < last && attempts(i) >= blockTarget(i)) i++;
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
  // No budget to size the blocks: 1-movers start at Normal, the rest climb from Easier.
  const fresh = !(session.started || []).includes(category);
  const level = fresh ? (i === 0 ? START_LEVEL : CLIMB_FROM) : state.cats[category].level;
  return { kind: 'new', catIndex: i, category, level, difficulty: LEVELS[level], fresh };
}

/**
 * Take a step from nextStep: remember the block (catIndex) and, for the first
 * puzzle of a length in this session, put that length at the step's start
 * level. Returns the new {session, state}; does not mutate.
 */
export function beginStep(session, state, step) {
  if (step.kind !== 'new') return { session, state };
  const s = { ...session, catIndex: step.catIndex ?? session.catIndex };
  if (!step.fresh) return { session: s, state };
  s.started = [...(session.started || []), step.category];
  const cat = { ...state.cats[step.category], level: step.level };
  return { session: s, state: { ...state, cats: { ...state.cats, [step.category]: cat } } };
}

/**
 * The home-screen plan: run the scheduler on a session where you solve every
 * puzzle in exactly its current time estimate. Returns, per length,
 *   {count, start, levels}: puzzles, the level the block starts at, and the
 *   levels it passes through (the climb if nothing is missed).
 */
export function planSession(minutes, state) {
  let session = { startedAt: 0, budgetSec: minutes * 60, catIndex: 0, results: [], reviewQueue: [] };
  let st = state;
  const plan = CATEGORIES.map(() => ({ count: 0, start: null, levels: [] }));
  let t = 0;
  for (let guard = 0; guard < 200; guard++) {
    const step = nextStep(session, st, t);
    if (step.kind !== 'new') break;
    ({ session, state: st } = beginStep(session, st, step));
    const p = plan[CATEGORIES.findIndex((c) => c.key === step.category)];
    p.count++;
    if (p.start === null) p.start = step.level;
    if (!p.levels.includes(step.level)) p.levels.push(step.level);
    const secs = state.cats[step.category].estSec; // fixed pace: the plan, not a forecast of your speed
    const cat = { ...applyResult(st.cats[step.category], true).cat, estSec: secs };
    st = { ...st, cats: { ...st.cats, [step.category]: cat } };
    session = { ...session, results: [...session.results, { category: step.category, review: false, solved: true, secs }] };
    t += secs * 1000;
  }
  return plan;
}

/** Expected puzzles per length (see planSession). */
export function planCounts(minutes, state) {
  return planSession(minutes, state).map((p) => p.count);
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
export function summarizeSession(session, levelsBefore, levelsAfter, ratingsBefore = null, ratingsAfter = null) {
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
    // highest level you solved a puzzle at in this session, and the rating move
    const peak = Math.max(-1, ...rs.filter((r) => r.solved && Number.isInteger(r.level)).map((r) => r.level));
    if (peak >= 0) byCat[c.key].peak = peak;
    if (ratingsBefore && ratingsAfter && Number.isFinite(ratingsBefore[c.key]) && Number.isFinite(ratingsAfter[c.key])) {
      byCat[c.key].rFrom = Math.round(ratingsBefore[c.key]);
      byCat[c.key].rTo = Math.round(ratingsAfter[c.key]);
    }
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
