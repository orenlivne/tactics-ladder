# Tactics Ladder ♞

A daily, time-boxed Lichess puzzle trainer that works on phone and laptop.

**Live:** https://orenlivne.github.io/tactics-ladder/ (add it to your home screen: Share → *Add to Home Screen* on iPhone, ⋮ → *Install app* on Android/Chrome).

## Where the puzzles come from

* **Logged out:** a bundled pool of about 6,400 puzzles sampled from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0): well-rated, popular puzzles, up to 80 per 100-point rating band for each length. The app makes no calls to Lichess's puzzle API, which rate-limits anonymous use per IP address. The pool also works offline.
* **Logged in:** the Lichess API, which gives puzzles you've never seen, set to your rating. If the API fails or rate-limits, the app switches to the pool for 15 minutes without interrupting your session.

Rebuild the pool with `zstd -dc lichess_db_puzzle.csv.zst | python3 scripts/build_pool.py pool`.

## How a session works

1. Pick how long you have: **Short 5 min**, **Medium 12 min**, **Long 25 min**, or any length from 3 to 60 minutes.
2. Any **missed puzzles that are due for review** come first. You get up to 1 review per 5 minutes of session, at most 4.
3. Then the session goes up the puzzle lengths Lichess offers on its [themes page](https://lichess.org/training/themes):
   **1 move → 2 moves → 3 moves → 4+ moves** (`oneMove`, `short`, `long`, `veryLong`), with the puzzle counts in the ratio **1 : 3 : 2 : 2**. That is a short warm-up of 1-movers, the biggest block on 2-movers, then 3 and 4+ (a 25-minute session is about 3 · 9 · 6 · 5). If time gets short, every later block shrinks evenly so that you always reach the long puzzles. An untimed session goes 1, 2, 2, 3, 4+, 2, 3, 4+ and round again.
4. When the clock runs out the session stops and you get a summary. The puzzle that was on the board doesn't count, but it is shown under **Not finished** (and goes into the review queue) so you can open it on the analysis board. Your mistakes are listed first ("You played Qb8 · best was Nh3#"), followed by colour-coded tiles for every puzzle (blue = solved, red = missed).

## Analysis

Right after a miss, the verdict under the board shows Stockfish's score for your move and for the best one, from your side's point of view: "+" is good for you and "#" is mate. **The session clock stops at a miss and starts again when you tap Next**, so looking at the solution or the analysis costs no session time. Tap **Analyse**, or tap any mistake or tile in the summary, to open the analysis board. It runs in the app, so you don't need to go to Lichess:

* **Stockfish 19** runs on your device (WASM, lite network, single-threaded, about 1.9 MB, cached for offline use). It shows an eval bar, the current evaluation and its **top three lines**, analysed live to depth 20. Tap any move in a line to play the line up to that move. The top two moves are drawn as arrows. A switch turns the engine off, and the app remembers your choice.
* **The board is yours to play on.** Any legal move, by tap-tap or drag, is added as a variation, the way the Lichess analysis board does it. Promotions ask which piece you want.
* **The move tree:** the puzzle's solution is the main line, your wrong move (✗) is a variation where you played it, and your explorations are variations too, shown in brackets. Tap any move to jump to it, and use *Delete this variation* to clean up.
* **Before the opponent's move:** from the start of the puzzle, ◀ goes one more step back to the position before the opponent's last move, and ▶ plays it again. The same ◀ ▶ buttons (and the ← → keys) are on the puzzle screen while you solve; mid-puzzle they undo the opponent's latest reply.
* **Navigation:** ⏮ ◀ ▶ ⏭ and ⇅ (flip), or the keys ← → (back and forward), ↑ / Home (start), ↓ / End (end of the line) and f (flip). Esc closes the board.
* It opens at the position where you went wrong, with your move as a red arrow and the best move as a blue one.
* Small links to the puzzle on Lichess and to the current position on Lichess are still there if you want them.

When you step quickly through positions, the engine stops the old search and waits for it to end, so you never see lines for the wrong position. Tests cover this with a scripted fake engine, and also with the real WASM build run under Node. On a Mac with Homebrew's `stockfish` installed, a test also checks that the WASM build agrees with the native engine on the fixture puzzles.

## The ladder: depth × difficulty

There are two axes. **Depth** is the puzzle length (1, 2, 3, 4+ moves). **Difficulty** is five levels around your rating for that length: *Easiest, Easier, Normal, Harder, Hardest*, 150 points apart.

**Your rating is kept in the app, one per length.** It starts from your Lichess puzzle rating (1500 logged out) and then moves after every puzzle you do here, Elo-style against the puzzle's Lichess rating: solving a puzzle rated above you gains a lot, missing one rated below you costs a lot. The step is 40 points at most for the first 20 puzzles of a length and 24 after that. *Normal* is that rating, so difficulty follows your results here whether or not they are also sent to Lichess. (The optional "Count results on Lichess" switch still sends them, but the app no longer depends on it.)

**Inside a session each length is a climb.** Every solve moves you up one level, every miss down one. A block of four or more puzzles starts at *Easier* and can climb to *Hardest*; when the time budget only allows a block of one to three puzzles it starts at *Normal*. Only when a length has had its share of puzzles does the session move on to the next one. The next session starts each climb again, from your updated rating.

The home screen shows this as a grid: lengths across, levels up, with the session's climb for the chosen time coloured in and your rating under each column. During a session a small map next to the clock shows the same grid, green and red for what you have solved and missed, with the current puzzle outlined.

When you are logged in the app asks the Lichess API for the nearest of its five difficulties and keeps the puzzle only if its rating is within 120 points of the target; otherwise the puzzle comes from the bundled pool, which can be picked by rating directly.

## Spaced repetition

Every puzzle you miss goes into a review queue. It comes back after **1 day**. Each time you solve it again, the gap grows to **3, 7 and then 21 days**, and after that it leaves the queue. If you miss a review, it goes back to 1 day.

## Stats & blind spots

Every attempt is logged: the puzzle, its rating and length, whether you solved it, how long it took, and for misses in this app, **which move you played instead**. If you log in, you can also import your **entire Lichess puzzle history**, so the analysis covers puzzles you did on lichess.org too.

Each puzzle is tagged with:

* **Lichess themes:** fork, pin, skewer, discovered attack, deflection, back-rank mate, and so on.
* **Computed geometry and move-type tags:** whether the key move goes along a diagonal or a long diagonal, is a long-range, backward or sideways move, creates an alignment (two enemy pieces on one line, behind which a pin or skewer becomes possible), is quiet or a check or a capture, and which piece makes it. The tags also mark a quiet move later in the line, a sacrifice, a promotion, a king move, playing as Black, and starting in check.

**Blind spots are adjusted for difficulty.** Hard themes show up on hard puzzles, so raw miss rates mislead. Each puzzle's expected miss probability comes from your own results on puzzles of the same length and a similar rating (200-point buckets, smoothed). For each tag the app computes

    z = (misses − expected misses) / √Σ p(1−p)

and flags tags with z ≥ 1.28 (tentative), ≥ 1.64 (moderate) or ≥ 2.33 (strong), counting only your first attempt at each puzzle. Each blind spot comes with a "what to look for" habit, links to your recent misses, and a link to practise that theme on Lichess. Tags are also grouped into higher-level families (Geometry, Alignments & lines, Move type, Material & status changes, King attacks & mates, Double attacks, Context), and the families are shown as a chart of more or fewer misses than expected.

**How you miss** uses the wrong moves recorded in the app. It shows whether you go wrong on the first move (you didn't find the idea) or deeper in the line (calculation), how often you play a check or capture when the answer is a quiet move, and how often you pick the right piece but the wrong square.

**Progress over time:**

* **Puzzle performance by week**, pooled over 4 weeks so that light weeks don't jump around. It is the puzzle rating at which your results would be an even score: the average rating of the puzzles you played, plus 400 × (solved − missed) / puzzles.
* Puzzles solved and missed per week.
* **Your ladder level for each length after every session**, as small step charts.
* **Error patterns over time:** a heatmap of motif families by month. Each cell compares that month's misses with what the puzzles' difficulty predicts (the same model as the blind spots). Red means more misses than expected and blue means fewer.

Hover over or tap any mark for details.

You can view all of this for all time, the last 90 days or the last 30 days, and use **Export / Import backup** (JSON) to keep your data or move it between devices.

## Lichess login

Press **Log in with Lichess**, sign in on lichess.org and approve the request. The app uses OAuth with PKCE, so it never sees your password. The scopes are `puzzle:read` and `puzzle:write`. Logging in gives you:

* puzzles you have **never seen before**,
* difficulty relative to **your** puzzle rating,
* results reported to Lichess, so they count toward your puzzle rating and history. You can turn this off on the home screen.
* your full Lichess puzzle history imported into Stats & blind spots.

The token is kept in this browser's `localStorage`. **Log out** revokes it.

Levels, history and the review queue are stored **per device** in `localStorage`, so your phone and laptop each keep their own ladder.

## Development

No build step. The site is static ES modules, plus `chess.js` and `chessground`, which are vendored into `vendor/`.

```bash
npm install          # dev deps: chess.js + chessground (for tests and vendoring)
npm test             # node --test, all logic is unit-tested
npm run vendor       # re-copy the browser builds into vendor/ after upgrading
npm run serve        # http://localhost:8765  (append ?debug to expose window.__tl)
```

| File | What |
|---|---|
| `src/ladder.js` | lengths/levels, per-length rating, in-session climb, time-budget scheduler, streaks (pure) |
| `src/review.js` | spaced-repetition queue (pure) |
| `src/puzzle.js` | puzzle state machine on chess.js: move checking, alt-mates, promotion |
| `src/lichess.js` | API calls and OAuth PKCE |
| `src/store.js` | localStorage persistence |
| `src/motifs.js` | geometry and move-type tagging of puzzles, and classification of wrong moves |
| `src/history.js` | attempt log: app and Lichess-history records, merge/dedupe |
| `src/insights.js` | difficulty-adjusted blind-spot statistics, families, miss profile, trends |
| `src/insightsView.js` | the Stats & blind spots screen |
| `src/analysis.js` | solution line, wrong-move branch, Lichess analysis URLs (pure) |
| `src/tree.js` | the analysis move tree: main line, variations, navigation, move-list tokens (pure) |
| `src/engine.js` | Stockfish: UCI parsing, eval formatting, a worker driver that never shows stale lines |
| `src/analysisView.js` | the analysis board (engine, eval bar, lines, free moves, move tree) |
| `src/promo.js` | promotion piece picker |
| `src/trends.js` | weekly performance, ladder-level history, monthly error-pattern heatmap (pure) |
| `src/charts.js` | small SVG chart builders |
| `src/app.js` | UI (home, board, summary) |
| `sw.js`, `manifest.webmanifest` | installable PWA, offline shell |

Licence: GPL-3.0-or-later, because the app bundles [chessground](https://github.com/lichess-org/chessground), which is GPL. chess.js is BSD-2. Stockfish and [stockfish.js](https://github.com/nmrugg/stockfish.js) (vendored in `vendor/stockfish/`) are GPL-3.0. Puzzles come from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0).
