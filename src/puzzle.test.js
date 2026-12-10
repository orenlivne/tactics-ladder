import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PuzzleRun, puzzleStart, parseUci } from './puzzle.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));
const ALL = ['oneMove', 'short', 'long', 'veryLong', 'mateIn1', 'underPromotion'];

test('parseUci', () => {
  assert.deepEqual(parseUci('e2e4'), { from: 'e2', to: 'e4', promotion: undefined });
  assert.deepEqual(parseUci('a7a8n'), { from: 'a7', to: 'a8', promotion: 'n' });
});

test('fixture lengths match the Lichess themes', () => {
  const want = { oneMove: 1, short: 2, long: 3 };
  for (const [k, n] of Object.entries(want)) assert.equal(new PuzzleRun(fixture(k)).playerMoves, n, k);
  assert.ok(new PuzzleRun(fixture('veryLong')).playerMoves >= 4);
});

for (const name of ALL) {
  test(`${name}: playing the full solution solves it`, () => {
    const data = fixture(name);
    const p = new PuzzleRun(data);
    assert.equal(p.turnColor(), p.color, 'player to move at start');
    let res;
    for (let i = 0; i < data.puzzle.solution.length; i += 2) {
      const uci = data.puzzle.solution[i];
      const resolved = p.resolveMove(uci.slice(0, 2), uci.slice(2, 4));
      assert.equal(resolved, uci, 'drag resolves to the expected move');
      res = p.tryMove(resolved);
      assert.notEqual(res.result, 'wrong');
      assert.notEqual(res.result, 'illegal');
      if (res.result === 'correct') {
        assert.equal(res.reply, data.puzzle.solution[i + 1]);
        assert.ok(res.fenAfterMove && res.fenAfterMove !== p.fen(), 'intermediate position');
        assert.equal(p.turnColor(), p.color, 'back to the player after the reply');
      }
    }
    assert.equal(res.result, 'solved');
    assert.equal(p.status, 'solved');
    assert.equal(p.dests().size, 0, 'board frozen once solved');
    assert.throws(() => p.tryMove(data.puzzle.solution[0]));
  });

  test(`${name}: PGN replay reproduces the puzzle position`, () => {
    const data = fixture(name);
    const noFen = { ...data, puzzle: { ...data.puzzle, fen: undefined } };
    const a = puzzleStart(data).fen.split(' ');
    const b = puzzleStart(noFen).fen.split(' ');
    assert.deepEqual(b.slice(0, 3), a.slice(0, 3), 'board, side to move, castling');
  });
}

test('a wrong move fails the puzzle and reports the answer', () => {
  const data = fixture('short');
  const p = new PuzzleRun(data);
  const wrong = p.chess.moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion || ''))
    .find((u) => u !== data.puzzle.solution[0] && !(() => {
      p.chess.move(parseUci(u)); const mate = p.chess.isCheckmate(); p.chess.undo(); return mate;
    })());
  const fenBefore = p.fen();
  const res = p.tryMove(wrong);
  assert.equal(res.result, 'wrong');
  assert.equal(res.expected, data.puzzle.solution[0]);
  assert.ok(res.expectedSan);
  assert.equal(p.status, 'failed');
  assert.equal(p.fen(), fenBefore, 'wrong move is taken back');
});

test('illegal input is rejected without failing the puzzle', () => {
  const p = new PuzzleRun(fixture('long'));
  assert.equal(p.tryMove('a1a1').result, 'illegal');
  assert.equal(p.status, 'playing');
});

test('after a miss, revealStep plays out the rest of the solution', () => {
  const data = fixture('long');
  const p = new PuzzleRun(data);
  const steps = [];
  let s;
  while ((s = p.revealStep())) steps.push(s.uci);
  assert.deepEqual(steps, data.puzzle.solution);
});

test('any checkmating move is accepted, like on Lichess', () => {
  const data = {
    game: { pgn: '' },
    puzzle: { id: 'alt', rating: 1000, solution: ['a1a8'], themes: ['mateIn1'], fen: '6k1/5ppp/8/8/8/8/5PPP/R2R2K1 w - - 0 1' },
  };
  const p = new PuzzleRun(data);
  assert.equal(p.tryMove('d1d8').result, 'solved');
  const q = new PuzzleRun(data);
  assert.equal(q.tryMove('d1d7').result, 'wrong');
});

test('promotion defaults to queen when not the expected move', () => {
  const data = {
    game: { pgn: '' },
    puzzle: { id: 'promo', rating: 1000, solution: ['b7b8n'], themes: [], fen: '8/1P5k/8/8/8/8/8/K7 w - - 0 1' },
  };
  const p = new PuzzleRun(data);
  assert.equal(p.resolveMove('b7', 'b8'), 'b7b8n');
  assert.equal(p.resolveMove('a1', 'a2'), 'a1a2');
  p.ply = 1; // pretend a different move is expected now
  assert.equal(p.resolveMove('b7', 'b8'), 'b7b8q');
});

test('solutionSan numbers moves from the puzzle position', () => {
  const p = new PuzzleRun(fixture('short')); // fixture saved with color=black
  const s = p.solutionSan();
  assert.match(s, /^\d+… /, 'black to move starts with an ellipsis');
  assert.equal(s.split(' ').filter((t) => !/^\d+[.…]$/.test(t)).length, fixture('short').puzzle.solution.length);
});

test('fenBeforeSetup is one move before the puzzle position', () => {
  for (const name of ALL) {
    const data = fixture(name);
    const p = new PuzzleRun(data);
    const before = p.fenBeforeSetup();
    assert.ok(before, name);
    assert.notEqual(before.split(' ')[1], p.fen().split(' ')[1], 'other side to move');
  }
  const bare = new PuzzleRun({ game: { pgn: '' }, puzzle: { id: 'x', solution: ['a1a8'], fen: '6k1/5ppp/8/8/8/8/5PPP/R2R2K1 w - - 0 1' } });
  assert.equal(bare.fenBeforeSetup(), null);
});

test('checkSquare finds the checked king', () => {
  const p = new PuzzleRun({ game: { pgn: '' }, puzzle: { id: 'x', solution: ['a1a8'], fen: '6k1/5ppp/8/8/8/8/5PPP/R2R2K1 w - - 0 1' } });
  assert.equal(p.checkSquare(), null);
  p.tryMove('a1a8');
  assert.equal(p.checkSquare(), 'g8');
});

test('promotion: the piece you pick is the move played, so under-promotion is yours to find', () => {
  const data = {
    game: { pgn: '' },
    puzzle: { id: 'promo', rating: 1000, solution: ['b7b8n'], themes: [], fen: '8/1P5k/8/8/8/8/8/K7 w - - 0 1' },
  };
  assert.equal(new PuzzleRun(data).resolveMove('b7', 'b8', 'r'), 'b7b8r');
  const wrong = new PuzzleRun(data);
  assert.equal(wrong.tryMove(wrong.resolveMove('b7', 'b8', 'q')).result, 'wrong');
  const right = new PuzzleRun(data);
  assert.equal(right.tryMove(right.resolveMove('b7', 'b8', 'n')).result, 'solved');
  assert.equal(new PuzzleRun(data).resolveMove('b7', 'b8', 'x'), 'b7b8n', 'bad piece ignored');
});
