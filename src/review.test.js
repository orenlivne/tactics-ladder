import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleMiss, recordReview, dueReviews, DAY_MS, INTERVALS_DAYS } from './review.js';

const T = 1_800_000_000_000;

test('a miss is due one day later', () => {
  const q = scheduleMiss([], { id: 'a', category: 'short' }, T);
  assert.equal(q.length, 1);
  assert.equal(q[0].due, T + DAY_MS);
  assert.deepEqual(dueReviews(q, T + DAY_MS - 1), []);
  assert.equal(dueReviews(q, T + DAY_MS)[0].id, 'a');
});

test('missing the same puzzle again resets it, no duplicates', () => {
  let q = scheduleMiss([], { id: 'a', category: 'short' }, T);
  q = scheduleMiss(q, { id: 'a', category: 'short' }, T + 5 * DAY_MS);
  assert.equal(q.length, 1);
  assert.equal(q[0].due, T + 6 * DAY_MS);
});

test('solved reviews space out 3, 7, 21 days, then graduate', () => {
  let q = scheduleMiss([], { id: 'a', category: 'long' }, T);
  let now = T + DAY_MS;
  for (const days of INTERVALS_DAYS.slice(1)) {
    const r = recordReview(q, 'a', true, now);
    assert.equal(r.graduated, false);
    q = r.queue;
    assert.equal(q[0].due, now + days * DAY_MS);
    now = q[0].due;
  }
  const r = recordReview(q, 'a', true, now);
  assert.equal(r.graduated, true);
  assert.deepEqual(r.queue, []);
});

test('a missed review goes back to the 1-day step', () => {
  let q = scheduleMiss([], { id: 'a', category: 'long' }, T);
  q = recordReview(q, 'a', true, T + DAY_MS).queue;
  assert.equal(q[0].reps, 1);
  q = recordReview(q, 'a', false, T + 4 * DAY_MS).queue;
  assert.equal(q[0].reps, 0);
  assert.equal(q[0].due, T + 5 * DAY_MS);
});

test('dueReviews sorts oldest first and ignores unknown ids gracefully', () => {
  let q = scheduleMiss([], { id: 'late', category: 'short' }, T + DAY_MS);
  q = scheduleMiss(q, { id: 'early', category: 'short' }, T);
  assert.deepEqual(dueReviews(q, T + 10 * DAY_MS).map((x) => x.id), ['early', 'late']);
  const r = recordReview(q, 'nope', true, T);
  assert.equal(r.queue, q);
});
