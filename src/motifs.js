// Motif tagging: turn a puzzle (fen + solution + Lichess themes) into tags
// describing what it takes to solve it. Lichess themes cover the tactic
// (fork, pin, ...); the computed `m:` tags cover geometry and move type (did
// the key move go along a diagonal, backwards, was it quiet, a sacrifice,
// did it create an alignment...). Pure, no DOM.

import { Chess } from 'chess.js';
import { parseUci } from './puzzle.js';

export const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

// Lichess themes that only restate the length / source / evaluation.
const IGNORED_THEMES = new Set([
  'oneMove', 'short', 'long', 'veryLong', 'master', 'masterVsMaster', 'superGM',
  'advantage', 'crushing', 'equality', 'mate', 'mix', 'playerGames',
]);

function sq(file, rank) {
  return String.fromCharCode(97 + file) + (rank + 1);
}
function coords(s) {
  return [s.charCodeAt(0) - 97, +s[1] - 1];
}

const DIRS = {
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
};
DIRS.q = [...DIRS.b, ...DIRS.r];

/**
 * Does the slider on `from` (after it moved there) see, along one of its
 * lines, an enemy piece and behind it a more valuable enemy piece or the king?
 * That's the geometry of a pin or skewer ("alignment").
 */
export function createsAlignment(chess, from) {
  const p = chess.get(from);
  if (!p || !DIRS[p.type]) return false;
  const [f0, r0] = coords(from);
  for (const [df, dr] of DIRS[p.type]) {
    const seen = [];
    let f = f0 + df;
    let r = r0 + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8 && seen.length < 2) {
      const q = chess.get(sq(f, r));
      if (q) seen.push(q);
      f += df;
      r += dr;
    }
    if (seen.length === 2 && seen[0].color !== p.color && seen[1].color !== p.color) {
      const [front, back] = seen;
      // pin: front less valuable than what's behind; skewer: front is king/queen
      if (VALUE[back.type] > VALUE[front.type] || front.type === 'k' || (front.type === 'q' && back.type !== 'p')) {
        return true;
      }
    }
  }
  return false;
}

/** Shape of one move from the mover's point of view. */
export function moveShape(move) {
  const [f1, r1] = coords(move.from);
  const [f2, r2] = coords(move.to);
  const dx = f2 - f1;
  const forward = (r2 - r1) * (move.color === 'w' ? 1 : -1);
  const dist = Math.max(Math.abs(dx), Math.abs(r2 - r1));
  const isCastle = move.flags.includes('k') || move.flags.includes('q');
  return {
    diagonal: Math.abs(dx) === Math.abs(r2 - r1) && dist > 0 && move.piece !== 'p' && move.piece !== 'k',
    sideways: forward === 0 && dx !== 0 && !isCastle && move.piece !== 'k',
    backward: forward < 0 && move.piece !== 'k',
    long: dist >= 4 && 'bqr'.includes(move.piece),
    check: /[+#]/.test(move.san),
    capture: !!move.captured,
    castle: isCastle,
  };
}

/**
 * Tags for a puzzle: filtered Lichess themes + computed `m:` motif tags.
 * Input: {fen, solution, themes}. fen = position with the solver to move.
 */
export function tagPuzzle({ fen, solution, themes = [] }) {
  const tags = new Set(themes.filter((t) => !IGNORED_THEMES.has(t) && !/^mateIn\d$/.test(t)));
  let chess;
  try {
    chess = new Chess(fen);
  } catch {
    return [...tags];
  }
  if (chess.turn() === 'b') tags.add('m:black');
  if (chess.inCheck()) tags.add('m:in-check');

  const moves = [];
  for (const uci of solution) {
    try {
      moves.push(chess.move(parseUci(uci)));
    } catch {
      break;
    }
  }
  if (!moves.length) return [...tags];

  // Key (first) move.
  const key = moves[0];
  const ks = moveShape(key);
  tags.add(ks.check ? 'm:key-check' : ks.capture ? 'm:key-capture' : 'm:key-quiet');
  tags.add(`m:key-${key.piece}`);
  if (ks.diagonal) tags.add('m:diagonal');
  if (ks.diagonal && ks.long) tags.add('m:long-diagonal');
  if (ks.long) tags.add('m:long-move');
  if (ks.sideways) tags.add('m:sideways');

  // Alignment created by the key move: replay to just after it.
  const c2 = new Chess(fen);
  c2.move(parseUci(solution[0]));
  if (createsAlignment(c2, key.to)) tags.add('m:alignment');

  // Whole line (solver moves are even indices).
  for (let i = 0; i < moves.length; i += 2) {
    const m = moves[i];
    const s = moveShape(m);
    if (s.backward) tags.add('m:backward');
    if (i > 0 && !s.check && !s.capture) tags.add('m:quiet-later');
    if (m.piece === 'k' && !s.castle) tags.add('m:king-move');
    if (m.promotion) tags.add('m:promotion');
    const reply = moves[i + 1];
    const given = VALUE[m.promotion || m.piece];
    const taken = m.captured ? VALUE[m.captured] : 0;
    if (reply && reply.captured && reply.to === m.to && given > taken + 1 && m.piece !== 'k') {
      tags.add('m:sacrifice');
    }
  }
  return [...tags].sort();
}

/** What kind of wrong move was played instead of the solution move. */
export function classifyMiss(fen, expectedUci, playedUci) {
  const c = new Chess(fen);
  const exp = c.move(parseUci(expectedUci));
  c.undo();
  let played;
  try {
    played = c.move(parseUci(playedUci));
  } catch {
    return [];
  }
  const kind = (m) => (/[+#]/.test(m.san) ? 'check' : m.captured ? 'capture' : 'quiet');
  const out = [`w:played-${kind(played)}`, `w:needed-${kind(exp)}`];
  if (played.from === exp.from) out.push('w:right-piece');
  else if (played.piece === exp.piece) out.push('w:same-type');
  else out.push('w:other-piece');
  if (played.to === exp.to) out.push('w:right-square');
  return out;
}
