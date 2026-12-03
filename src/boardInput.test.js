import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepBoundsFresh } from './boardInput.js';

function fakeEl() {
  const ls = [];
  return {
    ls,
    addEventListener: (type, fn, opts) => ls.push({ type, fn, opts }),
    removeEventListener: (type, fn, opts) => {
      const i = ls.findIndex((l) => l.type === type && l.fn === fn && l.opts?.capture === opts?.capture);
      if (i >= 0) ls.splice(i, 1);
    },
    fire(type) { ls.filter((l) => l.type === type).forEach((l) => l.fn({ type })); },
  };
}

// Mimics Chessground's memoized bounds: computed once, reused until cleared.
function fakeCg(measure) {
  let cached;
  const bounds = () => (cached ??= measure());
  bounds.clear = () => { cached = undefined; };
  return { state: { dom: { bounds } } };
}

test('every press re-measures the board before Chessground reads it', () => {
  let top = 100;
  const cg = fakeCg(() => ({ top }));
  const el = fakeEl();
  keepBoundsFresh(el, () => cg);
  assert.equal(cg.state.dom.bounds().top, 100);
  top = 156; // a row above the board grew: board moved, no resize/scroll
  assert.equal(cg.state.dom.bounds().top, 100, 'stale without a press');
  for (const type of ['pointerdown', 'touchstart', 'mousedown']) {
    top += 1;
    el.fire(type);
    assert.equal(cg.state.dom.bounds().top, top, type);
  }
});

test('listens in the capture phase, passively, and can be removed', () => {
  const el = fakeEl();
  const off = keepBoundsFresh(el, () => null);
  assert.equal(el.ls.length, 3);
  assert.ok(el.ls.every((l) => l.opts.capture && l.opts.passive));
  el.fire('pointerdown'); // no board yet: no throw
  off();
  assert.equal(el.ls.length, 0);
});
