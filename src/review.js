// Spaced repetition for missed puzzles.
//
// A missed puzzle comes back after 1 day. Each time you solve it on review the
// gap grows (3, 7, 21 days); after the 21-day review it graduates and leaves
// the queue. Missing a review sends it back to the 1-day step.

export const DAY_MS = 86400000;
export const INTERVALS_DAYS = [1, 3, 7, 21];

/** Add (or reset) a missed puzzle. Returns a new queue. */
export function scheduleMiss(queue, { id, category }, now) {
  const rest = queue.filter((q) => q.id !== id);
  return [...rest, { id, category, reps: 0, due: now + INTERVALS_DAYS[0] * DAY_MS, added: now }];
}

/** Record a review outcome. Returns {queue, graduated}. */
export function recordReview(queue, id, solved, now) {
  const item = queue.find((q) => q.id === id);
  if (!item) return { queue, graduated: false };
  const rest = queue.filter((q) => q.id !== id);
  if (!solved) {
    return { queue: [...rest, { ...item, reps: 0, due: now + INTERVALS_DAYS[0] * DAY_MS }], graduated: false };
  }
  const reps = item.reps + 1;
  if (reps >= INTERVALS_DAYS.length) return { queue: rest, graduated: true };
  return { queue: [...rest, { ...item, reps, due: now + INTERVALS_DAYS[reps] * DAY_MS }], graduated: false };
}

/** Items due now, oldest-due first. */
export function dueReviews(queue, now) {
  return queue.filter((q) => q.due <= now).sort((a, b) => a.due - b.due);
}
