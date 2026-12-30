// Bundled offline puzzle pool, sampled from the Lichess open puzzle database
// (CC0, https://database.lichess.org/#puzzles). Lets the app run without the
// Lichess puzzle-selection API, which rate-limits anonymous use per IP.
//
// pool/<angle>.json = {angle, puzzles: [[id, fenBefore, moves, rating, themes], ...]}
//   fenBefore: position before the opponent's setup move (database format)
//   moves:     space-separated UCI, first = opponent's setup move, rest = solution
//   themes:    space-separated Lichess themes

import { Chess } from 'chess.js';
import { parseUci } from './puzzle.js';

export const DIFF_OFFSET = { easiest: -600, easier: -300, normal: 0, harder: 300, hardest: 600 };

export function targetRating(base, difficulty) {
  return Math.round((base || 1500) + (DIFF_OFFSET[difficulty] ?? 0));
}

/** Convert one pool row into the same shape the Lichess API returns. */
export function decodeRow([id, fenBefore, moves, rating, themes]) {
  const ms = moves.split(' ');
  const c = new Chess(fenBefore);
  c.move(parseUci(ms[0]));
  return {
    game: { pgn: '' },
    puzzle: {
      id,
      rating,
      solution: ms.slice(1),
      themes: themes ? themes.split(' ') : [],
      fen: c.fen(),
      fenBefore,
      lastMove: ms[0],
    },
    source: 'pool',
  };
}

/**
 * Pick a row near the target rating, preferring puzzles not seen before.
 * The rating window starts at +-75 and doubles until there are at least
 * `minChoices` unseen candidates (or it covers everything).
 */
export function pickRow(rows, target, seen = new Set(), rand = Math.random, minChoices = 5) {
  if (!rows.length) return null;
  let win = 75;
  let cands = [];
  while (win <= 3200) {
    cands = rows.filter((r) => Math.abs(r[3] - target) <= win && !seen.has(r[0]));
    if (cands.length >= minChoices) break;
    win *= 2;
  }
  if (!cands.length) {
    // Everything seen: fall back to the closest-rated puzzles.
    const sorted = [...rows].sort((a, b) => Math.abs(a[3] - target) - Math.abs(b[3] - target));
    cands = sorted.slice(0, minChoices);
  }
  return cands[Math.floor(rand() * cands.length)];
}

const cache = new Map();

/** Load (once) and return the rows for an angle. */
export async function loadPool(angle, fetchImpl = fetch, base = 'pool') {
  if (!cache.has(angle)) {
    cache.set(angle, fetchImpl(`${base}/${angle}.json`).then((r) => {
      if (!r.ok) throw new Error(`offline puzzles for ${angle} missing (${r.status})`);
      return r.json();
    }).then((j) => j.puzzles).catch((e) => {
      cache.delete(angle);
      throw e;
    }));
  }
  return cache.get(angle);
}

/** A pool puzzle of this length rated near `target`, preferring unseen ones. */
export async function poolPuzzleNear(angle, target, seen, opts = {}) {
  const rows = await loadPool(angle, opts.fetchImpl, opts.base);
  const row = pickRow(rows, target, seen, opts.rand);
  if (!row) throw new Error('no offline puzzle available');
  return decodeRow(row);
}

/** Same, by Lichess difficulty name relative to a base rating. */
export function poolPuzzle(angle, difficulty, baseRating, seen, opts = {}) {
  return poolPuzzleNear(angle, targetRating(baseRating, difficulty), seen, opts);
}
