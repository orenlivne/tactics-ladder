import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compactPuzzle, buildLine, lichessAnalysisUrl, lineText, missShapes, MISS_BRUSHES } from './analysis.js';
import { PuzzleRun } from './puzzle.js';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url)));

test('compactPuzzle keeps what analysis needs', () => {
  const c = compactPuzzle(fx('long'));
  assert.deepEqual(Object.keys(c).sort(), ['fen', 'fenBefore', 'id', 'lastMove', 'rating', 'solution', 'themes']);
  assert.equal(compactPuzzle({ puzzle: { ...fx('long').puzzle, fenBefore: 'X' } }).fenBefore, 'X');
});

test('compactPuzzle keeps the position before the opponent\'s move (for stepping back)', () => {
  for (const n of ['oneMove', 'short', 'long', 'veryLong']) {
    const c = compactPuzzle(fx(n));
    // playing lastMove from fenBefore gives the puzzle position
    const run = new PuzzleRun(fx(n));
    assert.equal(c.fenBefore, run.fenBeforeSetup(), n);
    assert.equal(c.fen, run.fen(), n);
    assert.notEqual(c.fenBefore.split(' ')[1], c.fen.split(' ')[1], 'other side to move');
    assert.equal(c.lastMove.length >= 4, true);
  }
  // no PGN and no fenBefore: nothing to step back to
  const bare = compactPuzzle({ puzzle: { ...fx('long').puzzle }, game: { pgn: '' } });
  assert.equal('fenBefore' in bare, false);
});

test('buildLine walks the solution, marking your moves and the opponent replies', () => {
  const d = fx('long');
  const line = buildLine(compactPuzzle(d));
  assert.equal(line.plies.length, d.puzzle.solution.length);
  assert.deepEqual(line.plies.map((x) => x.by), ['you', 'opp', 'you', 'opp', 'you']);
  assert.equal(line.startFen, d.puzzle.fen);
  // final position equals the one PuzzleRun reaches
  const run = new PuzzleRun(d);
  while (run.revealStep());
  assert.equal(line.plies.at(-1).fen, run.fen());
  assert.equal(line.wrong, null);
});

test('buildLine describes a wrong move at the first and at a later ply', () => {
  const p = { id: 'x', fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', solution: ['a1a8'] };
  const l = buildLine(p, { ply: 0, uci: 'a1a7' });
  assert.equal(l.wrong.san, 'Ra7');
  assert.equal(l.wrong.best, 'Ra8#');
  assert.equal(l.wrong.fenBefore, p.fen);
  assert.notEqual(l.wrong.fenAfter, p.fen);

  const d = compactPuzzle(fx('long'));
  const run = new PuzzleRun(fx('long'));
  run.tryMove(d.solution[0]); // correct, opponent replies
  const legalWrong = run.chess.moves({ verbose: true }).find((m) => m.from + m.to !== d.solution[2].slice(0, 4));
  const l2 = buildLine(d, { ply: 2, uci: legalWrong.from + legalWrong.to + (legalWrong.promotion || '') });
  assert.equal(l2.wrong.ply, 2);
  assert.equal(l2.wrong.fenBefore, l2.plies[1].fen);
  assert.equal(l2.wrong.best, l2.plies[2].san);
});

test('illegal or missing wrong moves are ignored', () => {
  const p = { id: 'x', fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', solution: ['a1a8'] };
  assert.equal(buildLine(p, { ply: 0, uci: 'h1h8' }).wrong, null);
  assert.equal(buildLine(p, { ply: 5, uci: 'a1a7' }).wrong, null);
  assert.equal(buildLine(p, {}).wrong, null);
});

test('lichessAnalysisUrl encodes the FEN the way Lichess expects', () => {
  assert.equal(
    lichessAnalysisUrl('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'black'),
    'https://lichess.org/analysis/standard/6k1/5ppp/8/8/8/8/5PPP/R5K1_w_-_-_0_1?color=black',
  );
});

test('lineText numbers moves', () => {
  const line = buildLine(compactPuzzle(fx('short'))); // black to move
  assert.match(lineText(line.plies), /^\d+… \S+ \d+\. \S+ \S+$/);
});

test('missShapes: red arrow for your move, blue for the best one', () => {
  assert.deepEqual(missShapes('a1a7', 'a1a8'), [
    { orig: 'a1', dest: 'a7', brush: 'yours' },
    { orig: 'a1', dest: 'a8', brush: 'best' },
  ]);
  // same squares (e.g. wrong promotion piece): one arrow, not two on top of each other
  assert.equal(missShapes('e7e8q', 'e7e8n').length, 1);
  assert.equal(missShapes('e2e4', null).length, 1);
  assert.deepEqual(Object.keys(MISS_BRUSHES).sort(), ['best', 'yours']);
  for (const b of Object.values(MISS_BRUSHES)) assert.match(b.color, /^#[0-9a-f]{6}$/);
});
