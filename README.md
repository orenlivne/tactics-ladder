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
   **1 move → 2 moves → 3 moves → 4+ moves** (`oneMove`, `short`, `long`, `veryLong`).
   Longer puzzles get more of the clock (weights 1 : 1.25 : 1.5 : 1.75). If time gets short, the session moves on early so that you always reach the long puzzles.
4. When the clock runs out you finish the puzzle you're on and get a summary. Your mistakes are listed first ("You played Qb8 · best was Nh3#"), followed by colour-coded tiles for every puzzle (blue = solved, red = missed).

## Analysis

Tap **Analyse** right after a miss (the session clock pauses while it's open), or tap any mistake or tile in the summary. The analysis view shows:

* your wrong move (red arrow) next to the best move (green arrow),
* the whole solution, which you can step through with ⏮ ◀ ▶ ⏭ or the arrow keys,
* **Engine analysis on Lichess**, which opens the Lichess analysis board, with Stockfish, at the position you're looking at,
* a link to the puzzle's Lichess page and its themes.

## The ladder: five levels per length

Each length has its own level, using Lichess's five difficulties: *Easiest, Easier, Normal, Harder, Hardest*. When you're logged in these are relative to your Lichess puzzle rating (roughly −600 … +600); logged out, they're relative to 1500.

* **Two solves in a row → up one level.**
* **One miss → down one level.**

This "2-up / 1-down" staircase settles where you solve about 71% of puzzles, which is hard enough to be training and easy enough to keep you going. Your levels carry over from day to day, so you start each session where you left off.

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
| `src/ladder.js` | lengths/levels, staircase, time-budget scheduler, streaks (pure) |
| `src/review.js` | spaced-repetition queue (pure) |
| `src/puzzle.js` | puzzle state machine on chess.js: move checking, alt-mates, promotion |
| `src/lichess.js` | API calls and OAuth PKCE |
| `src/store.js` | localStorage persistence |
| `src/motifs.js` | geometry and move-type tagging of puzzles, and classification of wrong moves |
| `src/history.js` | attempt log: app and Lichess-history records, merge/dedupe |
| `src/insights.js` | difficulty-adjusted blind-spot statistics, families, miss profile, trends |
| `src/insightsView.js` | the Stats & blind spots screen |
| `src/analysis.js` | solution line, wrong-move branch, Lichess analysis URLs (pure) |
| `src/analysisView.js` | the analysis overlay |
| `src/app.js` | UI (home, board, summary) |
| `sw.js`, `manifest.webmanifest` | installable PWA, offline shell |

Licence: GPL-3.0-or-later, because the app bundles [chessground](https://github.com/lichess-org/chessground), which is GPL. chess.js is BSD-2. Puzzles come from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0).
