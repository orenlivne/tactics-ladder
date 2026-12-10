import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stairPoints, stairGlyph } from './glyph.js';

const pts = (n) => stairPoints(n).split(' ').map((p) => p.split(',').map(Number));

test('one step per move: the outline has 2 corners per step plus the base', () => {
  for (const n of [1, 2, 3, 4]) {
    const p = pts(n);
    assert.equal(p.length, 2 * n + 2, `${n} steps`);
    // fills the same 16x16 box whatever the length
    assert.deepEqual([Math.min(...p.map((q) => q[0])), Math.max(...p.map((q) => q[0]))], [0, 16]);
    assert.deepEqual([Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1]))], [0, 16]);
    // rises left to right: each step is higher than the last
    const tops = p.slice(1, -1).filter((_, i) => i % 2 === 0).map((q) => q[1]);
    for (let i = 1; i < tops.length; i++) assert.ok(tops[i] < tops[i - 1]);
  }
});

test('1-mover is a plain block; out-of-range lengths clamp', () => {
  assert.equal(stairPoints(1), '0,16 0,0 16,0 16,16');
  assert.equal(stairPoints(9), stairPoints(4));
  assert.equal(stairPoints(0), stairPoints(1));
});

test('stairGlyph carries classes and a label', () => {
  const s = stairGlyph(3, 'ok rv', 'Solved 3-mover');
  assert.match(s, /^<svg class="stair ok rv"/);
  assert.match(s, /<title>Solved 3-mover<\/title>/);
  assert.match(s, /<polygon points="0,16 0,10.67/);
});
