import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { tagPuzzle, createsAlignment, classifyMiss, moveShape } from './motifs.js';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url))).puzzle;
const has = (tags, ...want) => want.forEach((t) => assert.ok(tags.includes(t), `expected ${t} in ${tags}`));
const lacks = (tags, ...no) => no.forEach((t) => assert.ok(!tags.includes(t), `did not expect ${t} in ${tags}`));

test('long diagonal quiet bishop move', () => {
  const tags = tagPuzzle({ fen: '4k3/8/8/8/8/8/8/2B1K3 w - - 0 1', solution: ['c1h6'], themes: [] });
  has(tags, 'm:diagonal', 'm:long-diagonal', 'm:long-move', 'm:key-b', 'm:key-quiet');
  lacks(tags, 'm:backward', 'm:black', 'm:sideways');
});

test('backward is relative to the side moving', () => {
  // White rook retreats e7 -> e1: backward for White.
  has(tagPuzzle({ fen: '7k/4R3/8/8/8/8/8/K7 w - - 0 1', solution: ['e7e1'] }), 'm:backward', 'm:key-r', 'm:long-move');
  // Black rook e2 -> e8 is backward for Black.
  const t = tagPuzzle({ fen: 'k7/8/8/8/8/8/4r3/7K b - - 0 1', solution: ['e2e8'] });
  has(t, 'm:backward', 'm:black');
  // ... and e2 -> e1 is forward for Black.
  lacks(tagPuzzle({ fen: 'k7/8/8/8/8/8/4r3/7K b - - 0 1', solution: ['e2e1'] }), 'm:backward');
});

test('sideways rook move along a rank', () => {
  has(tagPuzzle({ fen: '6k1/8/8/8/8/8/R7/6K1 w - - 0 1', solution: ['a2h2'] }), 'm:sideways');
});

test('queen sacrifice: piece taken back on its square is a sacrifice', () => {
  // Qxh7+ Kxh7 : gives 9 for 1.
  const tags = tagPuzzle({ fen: '6k1/5ppp/8/8/8/8/3Q1PPP/6K1 w - - 0 1', solution: ['d2d8'], themes: ['backRankMate', 'mateIn1', 'oneMove'] });
  has(tags, 'backRankMate', 'm:key-check', 'm:key-q');
  lacks(tags, 'mateIn1', 'oneMove', 'm:sacrifice');
  const sac = tagPuzzle({ fen: '6k1/6pp/8/8/8/8/3Q2PP/3R2K1 w - - 0 1', solution: ['d2d8', 'g8f7', 'd8f8'] });
  lacks(sac, 'm:sacrifice');
  const realSac = tagPuzzle({ fen: 'r5k1/5ppp/8/8/8/8/5PPP/3QR1K1 w - - 0 1', solution: ['d1d8', 'a8d8', 'e1e8', 'd8e8'] });
  has(realSac, 'm:sacrifice');
});

test('alignment: bishop pins knight to king', () => {
  const c = new Chess('4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1');
  c.move('Bb5');
  assert.equal(createsAlignment(c, 'b5'), true);
  has(tagPuzzle({ fen: '4k3/8/2n5/8/8/8/8/4KB2 w - - 0 1', solution: ['f1b5'] }), 'm:alignment', 'm:key-b');
});

test('alignment: rook skewers king and queen; no alignment through own piece', () => {
  const c = new Chess('8/8/4k3/8/8/2q5/8/R5K1 w - - 0 1');
  c.move('Ra6+');
  assert.equal(createsAlignment(c, 'a6'), false, 'nothing behind the king on the 6th rank');
  const s = new Chess('4q3/8/4k3/8/8/8/8/R5K1 w - - 0 1');
  s.move('Re1');
  assert.equal(createsAlignment(s, 'e1'), true);
  const own = new Chess('4k3/8/2N5/8/8/8/8/4KB2 w - - 0 1');
  own.move('Bb5');
  assert.equal(createsAlignment(own, 'b5'), false);
});

test('in-check, king move, promotion, quiet-later', () => {
  has(tagPuzzle({ fen: '4k3/8/8/8/8/8/4r3/4K3 w - - 0 1', solution: ['e1e2'] }), 'm:in-check', 'm:king-move', 'm:key-k', 'm:key-capture');
  has(tagPuzzle({ fen: '7k/1P6/8/8/8/8/8/K7 w - - 0 1', solution: ['b7b8q'] }), 'm:promotion', 'm:key-check', 'm:key-p');
  const ql = tagPuzzle({ fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', solution: ['a1a7', 'h7h6', 'g1f1'] });
  has(ql, 'm:quiet-later', 'm:key-quiet', 'm:king-move');
});

test('castling is not a king move or sideways move', () => {
  const s = moveShape(new Chess('4k3/8/8/8/8/8/8/4K2R w K - 0 1').move('O-O'));
  assert.equal(s.castle, true);
  assert.equal(s.sideways, false);
});

test('real Lichess fixtures tag without throwing and drop length themes', () => {
  for (const n of ['oneMove', 'short', 'long', 'veryLong', 'mateIn1', 'underPromotion']) {
    const p = fixture(n);
    const tags = tagPuzzle(p);
    assert.ok(tags.length >= 3, n);
    lacks(tags, 'short', 'long', 'veryLong', 'oneMove');
    assert.equal(tags.some((t) => t.startsWith('m:key-')), true);
  }
});

test('bad input degrades gracefully', () => {
  assert.deepEqual(tagPuzzle({ fen: 'garbage', solution: ['e2e4'], themes: ['fork'] }), ['fork']);
  assert.ok(tagPuzzle({ fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1', solution: ['a1a2'], themes: [] }).includes('m:black') === false);
});

test('classifyMiss describes the wrong move', () => {
  const fen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
  // Needed Ra8# (check); played Ra7 (quiet, right piece, wrong square).
  const w = classifyMiss(fen, 'a1a8', 'a1a7');
  has(w, 'w:played-quiet', 'w:needed-check', 'w:right-piece');
  lacks(w, 'w:right-square');
  const w2 = classifyMiss(fen, 'a1a8', 'g1f1');
  has(w2, 'w:other-piece');
  assert.deepEqual(classifyMiss(fen, 'a1a8', 'h1h8'), []);
});
