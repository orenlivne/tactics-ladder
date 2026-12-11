import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { MoveTree, puzzleTree } from './tree.js';
import { compactPuzzle } from './analysis.js';

const fx = (n) => compactPuzzle(JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url))));
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const sans = (t, ids) => ids.map((i) => t.get(i).san);

test('play: legal moves add nodes with SAN and FEN; illegal returns null', () => {
  const t = new MoveTree(START);
  const e4 = t.play(t.root, 'e2e4');
  assert.equal(t.get(e4).san, 'e4');
  assert.equal(t.get(e4).ply, 1);
  assert.equal(t.get(e4).fen, new Chess(START).move('e4') && 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  assert.equal(t.play(e4, 'e2e4'), null);
  assert.equal(t.play(e4, 'zz'), null);
  assert.equal(t.play('nope', 'e7e5'), null);
});

test('play: the same move twice reuses the node; a new one becomes a variation', () => {
  const t = new MoveTree(START);
  const e4 = t.play(t.root, 'e2e4');
  assert.equal(t.play(t.root, 'e2e4'), e4);
  const d4 = t.play(t.root, 'd2d4');
  assert.deepEqual(t.get(t.root).children, [e4, d4]);
  assert.equal(t.next(t.root), e4, 'forward follows the main line');
  assert.equal(t.parent(d4), t.root);
  assert.equal(t.isMainline(e4), true);
  assert.equal(t.isMainline(d4), false);
});

test('navigation: next, parent, lineEnd, path', () => {
  const t = new MoveTree(START);
  const end = t.playLine(t.root, ['e2e4', 'e7e5', 'g1f3', 'b8c6']);
  const path = t.path(end);
  assert.deepEqual(sans(t, path.slice(1)), ['e4', 'e5', 'Nf3', 'Nc6']);
  assert.equal(t.lineEnd(t.root), end);
  assert.equal(t.next(end), null);
  let at = end;
  for (let i = 0; i < 4; i++) at = t.parent(at);
  assert.equal(at, t.root);
  assert.equal(t.parent(t.root), null);
  // a variation's own continuation
  const v = t.playLine(path[2], ['f2f4', 'e5f4']);
  assert.equal(t.lineEnd(t.get(v).parent), v);
  assert.equal(t.lineEnd(path[2]), end, 'from a fork, the end of the main line');
});

test('playLine stops at the first illegal move', () => {
  const t = new MoveTree(START);
  const at = t.playLine(t.root, ['e2e4', 'e2e4', 'e7e5']);
  assert.equal(t.get(at).san, 'e4');
});

test('promotion: the chosen piece is part of the move', () => {
  const t = new MoveTree('8/1P6/8/8/8/8/6k1/K7 w - - 0 1');
  const q = t.play(t.root, 'b7b8q');
  const n = t.play(t.root, 'b7b8n');
  assert.notEqual(q, n);
  assert.equal(t.get(q).san, 'b8=Q');
  assert.equal(t.get(n).san, 'b8=N');
  assert.equal(t.play(t.root, 'b7b8Q'), q, 'case-insensitive');
});

test('promote and remove variations', () => {
  const t = new MoveTree(START);
  const e4 = t.play(t.root, 'e2e4');
  const d4 = t.play(t.root, 'd2d4');
  const d5 = t.play(d4, 'd7d5');
  t.promote(d5);
  assert.deepEqual(t.get(t.root).children, [d4, e4]);
  assert.equal(t.isMainline(d5), true);
  assert.equal(t.remove(d4), t.root);
  assert.deepEqual(t.get(t.root).children, [e4]);
  assert.equal(t.get(d5), undefined, 'the whole branch goes');
  assert.equal(t.remove(t.root), t.root, 'the root cannot be removed');
});

test('tokens: move numbers, variations in brackets after the main move', () => {
  const t = new MoveTree(START);
  const e4 = t.play(t.root, 'e2e4');
  const e5 = t.play(e4, 'e7e5');
  t.play(e5, 'g1f3');
  t.playLine(e4, ['c7c5', 'g1f3']); // Sicilian as a variation of 1...e5
  t.play(t.root, 'd2d4'); // variation of 1.e4
  const tk = t.tokens();
  const text = tk.map((x) => (x.t === 'move' ? `${x.label}${x.san}` : x.t === 'open' ? '(' : ')')).join(' ');
  assert.equal(text, '1.e4 ( 1.d4 ) 1…e5 ( 1…c5 2.Nf3 ) 2.Nf3');
  assert.deepEqual([...new Set(tk.filter((x) => x.t === 'move').map((x) => x.depth))].sort(), [0, 1]);
  assert.deepEqual(new MoveTree(START).tokens(), []);
});

test('tokens: a black-to-move start is numbered "n…"', () => {
  const p = fx('long');
  const { tree } = puzzleTree(p);
  const first = tree.tokens()[0];
  assert.match(first.label, /^\d+…$/);
});

test('puzzleTree: solution is the main line; wrong move a variation where you played it', () => {
  const p = fx('long');
  const { tree, start, wrongId, solution } = puzzleTree(p);
  assert.equal(solution.length, p.solution.length);
  assert.equal(start, tree.root);
  assert.equal(wrongId, null);
  assert.deepEqual(tree.path(tree.lineEnd(tree.root)).slice(1), solution);
  assert.ok(solution.every((id) => tree.get(id).kind === 'solution'));

  // wrong at ply 2 (your second move)
  const before = new Chess(tree.get(solution[1]).fen);
  const alt = before.moves({ verbose: true }).find((m) => m.from + m.to !== p.solution[2].slice(0, 4));
  const w = puzzleTree(p, { ply: 2, uci: alt.from + alt.to + (alt.promotion || '') });
  assert.equal(w.start, w.solution[1], 'opens where you went wrong');
  assert.equal(w.tree.get(w.wrongId).kind, 'wrong');
  assert.equal(w.tree.parent(w.wrongId), w.solution[1]);
  assert.equal(w.tree.next(w.start), w.solution[2], 'forward from there follows the solution');
  assert.equal(w.tree.get(w.start).children[1], w.wrongId);
});

test('puzzleTree ignores bad wrong-move data', () => {
  const p = fx('long');
  for (const wrong of [{ ply: 0, uci: 'a1a1' }, { ply: 99, uci: 'e2e4' }, { ply: 0, uci: p.solution[0] }, {}, null]) {
    const r = puzzleTree(p, wrong);
    assert.equal(r.wrongId, null, JSON.stringify(wrong));
    assert.equal(r.start, r.tree.root);
  }
});
