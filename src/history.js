// The attempt log: one compact record per puzzle attempt, from this app or
// imported from your Lichess puzzle history. Pure, no DOM.
//
// record = {id, t, win, rating, len (1..4), tags[], src:'app'|'lichess',
//           secs?, level?, review?, fail?: {at, tags[]}}

import { tagPuzzle } from './motifs.js';

export const MAX_LOG = 8000;
const SAME_ATTEMPT_MS = 6 * 3600 * 1000;

export function puzzleLen(solution) {
  return Math.min(4, Math.ceil(solution.length / 2));
}

/** Record for an attempt made in this app. */
export function appRecord({ puzzle, t, win, secs, level, review, fail }) {
  const rec = {
    id: puzzle.id,
    t,
    win,
    rating: puzzle.rating,
    len: puzzleLen(puzzle.solution),
    tags: tagPuzzle(puzzle),
    src: 'app',
    secs: Math.round(secs * 10) / 10,
    level,
    review: !!review,
  };
  if (fail) rec.fail = fail;
  return rec;
}

/** Record from one line of Lichess /api/puzzle/activity. */
export function lichessRecord(a) {
  return {
    id: a.puzzle.id,
    t: a.date,
    win: !!a.win,
    rating: a.puzzle.rating,
    len: puzzleLen(a.puzzle.solution),
    tags: tagPuzzle(a.puzzle),
    src: 'lichess',
  };
}

/**
 * Merge new records into the log. A Lichess record matching an app attempt
 * (same puzzle within 6 h - the app syncs results to Lichess) is dropped in
 * favour of the richer app record; exact duplicates are dropped. Sorted by
 * time, capped to the newest MAX_LOG.
 */
export function mergeRecords(log, incoming, max = MAX_LOG) {
  const byId = new Map();
  for (const r of log) {
    if (!byId.has(r.id)) byId.set(r.id, []);
    byId.get(r.id).push(r);
  }
  const out = [...log];
  let added = 0;
  for (const r of incoming) {
    const same = byId.get(r.id) || [];
    const dup = same.some((x) => (x.src === r.src && x.t === r.t) || (x.src !== r.src && Math.abs(x.t - r.t) < SAME_ATTEMPT_MS));
    if (dup) continue;
    if (!byId.has(r.id)) byId.set(r.id, []);
    byId.get(r.id).push(r);
    out.push(r);
    added++;
  }
  out.sort((a, b) => a.t - b.t);
  return { log: out.slice(-max), added };
}

/** Parse ndjson text into objects, skipping blank/bad lines. */
export function parseNdjson(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try {
      out.push(JSON.parse(s));
    } catch {
      /* skip */
    }
  }
  return out;
}

export function filterSince(log, sinceMs) {
  return sinceMs ? log.filter((r) => r.t >= sinceMs) : log;
}
