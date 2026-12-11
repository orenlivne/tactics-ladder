// Progress over time: weekly performance, ladder levels per length, and how
// your error patterns change month to month. Pure, no DOM.

import { firstAttempts, expectedMiss, tagFamily, FAMILIES } from './insights.js';

const DAY = 86400000;

/** Local midnight of the Monday starting the week that contains `ms`. */
export function weekStart(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return d.getTime();
}

/** Local midnight of the 1st of the month containing `ms`. */
export function monthStart(ms) {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

/**
 * Performance rating of a set of attempts: the puzzle rating at which you
 * would score what you scored (linear approximation, as in tournament
 * performance ratings): mean rating + 400 * (wins - losses) / n.
 * null if fewer than `minN` attempts with a rating.
 */
export function performance(records, minN = 3) {
  const rs = records.filter((r) => Number.isFinite(r.rating));
  if (rs.length < minN) return null;
  const mean = rs.reduce((s, r) => s + r.rating, 0) / rs.length;
  const wins = rs.filter((r) => r.win).length;
  return Math.round(mean + (400 * (2 * wins - rs.length)) / rs.length);
}

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Weekly buckets for the last `weeks` weeks (oldest first, the current week
 * last). Reviews (repeats of puzzles you've seen) are left out.
 * Each: {start, n, solved, acc, perf, perf4, avgRating, medSecs, byLen:[{n, solved}] x4}
 * perf4 pools this week with the three before it: steadier when you only
 * play a few puzzles a week.
 */
export function weeklyTrend(records, now, weeks = 26) {
  const end = weekStart(now);
  const starts = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(end);
    d.setDate(d.getDate() - 7 * i);
    starts.push(d.getTime());
  }
  const buckets = starts.map((start) => ({ start, rs: [] }));
  const index = new Map(starts.map((s, i) => [s, i]));
  for (const r of records) {
    if (r.review) continue;
    const i = index.get(weekStart(r.t));
    if (i !== undefined) buckets[i].rs.push(r);
  }
  return buckets.map(({ start, rs }, i) => {
    const pooled = buckets.slice(Math.max(0, i - 3), i + 1).flatMap((b) => b.rs);
    const solved = rs.filter((r) => r.win).length;
    const rated = rs.filter((r) => Number.isFinite(r.rating));
    return {
      start,
      n: rs.length,
      solved,
      acc: rs.length ? solved / rs.length : null,
      perf: performance(rs),
      perf4: rs.length ? performance(pooled, 5) : null,
      avgRating: rated.length ? Math.round(rated.reduce((s, r) => s + r.rating, 0) / rated.length) : null,
      medSecs: median(rs.map((r) => r.secs).filter(Number.isFinite)),
      byLen: [1, 2, 3, 4].map((len) => {
        const x = rs.filter((r) => r.len === len);
        return { n: x.length, solved: x.filter((r) => r.win).length };
      }),
    };
  });
}

/** How many weeks back the data goes (at least `min`, at most `max`). */
export function weeksSpan(records, now, min = 8, max = 52) {
  if (!records.length) return min;
  const first = Math.min(...records.map((r) => r.t));
  const w = Math.round((weekStart(now) - weekStart(first)) / (7 * DAY)) + 1; // round: DST weeks are 167/169 h
  return Math.max(min, Math.min(max, w));
}

/**
 * Ladder level per length after each session, oldest first, starting with
 * the levels before the first session. sessions: the app's session summaries
 * ({startedAt, byCat: {key: {from, to, attempts}}}).
 * Returns [{t, levels: {key: level}}]; keys missing from a summary keep
 * their previous value.
 */
export function levelHistory(sessions, keys) {
  const ss = [...sessions].filter((s) => s && s.byCat).sort((a, b) => a.startedAt - b.startedAt);
  if (!ss.length) return [];
  const cur = {};
  for (const k of keys) cur[k] = ss[0].byCat[k]?.from ?? null;
  const out = [{ t: ss[0].startedAt, levels: { ...cur }, start: true }];
  for (const s of ss) {
    for (const k of keys) {
      const b = s.byCat[k];
      if (b && Number.isFinite(b.to)) cur[k] = b.to;
    }
    out.push({ t: s.startedAt, levels: { ...cur } });
  }
  return out;
}

/**
 * Error patterns month by month: for each motif family, misses compared
 * with what the puzzles' difficulty predicts (same model as the blind-spot
 * analysis, first attempts only). Returns
 *   {months: [start ms...], rows: [{key, label, n, lift, cells: [{n, misses, exp, lift} | null]}]}
 * rows sorted worst (highest overall lift) first; families with fewer than
 * `minN` puzzles in the window are left out, and a month with fewer than
 * `minCell` puzzles of a family is null (too few to say).
 */
export function familyTrend(records, now, months = 6, { minN = 10, minCell = 4 } = {}) {
  const starts = [];
  const d = new Date(monthStart(now));
  for (let i = months - 1; i >= 0; i--) starts.push(new Date(d.getFullYear(), d.getMonth() - i, 1).getTime());
  const index = new Map(starts.map((s, i) => [s, i]));
  const rs = firstAttempts(records);
  const p = expectedMiss(rs);
  const fams = new Map();
  rs.forEach((r, i) => {
    const m = index.get(monthStart(r.t));
    if (m === undefined) return;
    const seen = new Set();
    for (const t of r.tags || []) {
      if (t.startsWith('w:')) continue;
      const f = tagFamily(t);
      if (!f || seen.has(f)) continue;
      seen.add(f);
      if (!fams.has(f)) fams.set(f, starts.map(() => ({ n: 0, misses: 0, exp: 0 })));
      const c = fams.get(f)[m];
      c.n++;
      if (!r.win) c.misses++;
      c.exp += p[i];
    }
  });
  const lift = (c) => (c.exp > 0 ? c.misses / c.exp : 1);
  const rows = [...fams.entries()].map(([key, cells]) => {
    const tot = cells.reduce((a, c) => ({ n: a.n + c.n, misses: a.misses + c.misses, exp: a.exp + c.exp }), { n: 0, misses: 0, exp: 0 });
    return {
      key,
      label: FAMILIES[key]?.label || key,
      n: tot.n,
      lift: lift(tot),
      cells: cells.map((c) => (c.n >= minCell ? { ...c, lift: lift(c) } : null)),
    };
  }).filter((r) => r.n >= minN).sort((a, b) => b.lift - a.lift);
  return { months: starts, rows };
}

/**
 * Trend direction of a series of numbers (nulls skipped): least-squares
 * slope per step, or null with fewer than 3 points.
 */
export function slope(values) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => Number.isFinite(v));
  if (pts.length < 3) return null;
  const mx = pts.reduce((s, [x]) => s + x, 0) / pts.length;
  const my = pts.reduce((s, [, y]) => s + y, 0) / pts.length;
  let num = 0;
  let den = 0;
  for (const [x, y] of pts) {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  }
  return den ? num / den : 0;
}
