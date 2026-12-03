// Chessground maps a tap to a square using the board's on-screen position,
// which it caches and only refreshes on window resize, page scroll or a board
// size change. If the board moves without any of those (a row above it
// changes height, iOS zoom or momentum-scroll settling as a session starts),
// taps land a square off: tapping a move dot does nothing, picks the wrong
// square, or grabs another piece. Re-measure at the start of every touch.

const START_EVENTS = ['pointerdown', 'touchstart', 'mousedown'];

/**
 * Listen (capture phase, so before Chessground) on an ancestor of the board
 * and drop Chessground's cached bounds on every press. getCg returns the
 * current Chessground api (or null). Returns a function that removes the
 * listeners.
 */
export function keepBoundsFresh(el, getCg) {
  const clear = () => getCg()?.state?.dom?.bounds?.clear?.();
  const opts = { capture: true, passive: true };
  for (const t of START_EVENTS) el.addEventListener(t, clear, opts);
  return () => {
    for (const t of START_EVENTS) el.removeEventListener(t, clear, opts);
  };
}
