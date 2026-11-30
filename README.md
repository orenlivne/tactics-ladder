# Tactics Ladder ♞

A daily, time-boxed Lichess puzzle trainer that works on phone and laptop.

**Live:** https://orenlivne.github.io/tactics-ladder/ (add it to your home screen: Share → *Add to Home Screen* on iPhone, ⋮ → *Install app* on Android/Chrome).

## How a session works

1. Pick how long you have: **Short 5 min**, **Medium 12 min**, **Long 25 min**, or any length from 3 to 60 minutes.
2. Any **missed puzzles that are due for review** come first. You get up to 1 review per 5 minutes of session, at most 4.
3. Then the session goes up the puzzle lengths Lichess offers on its [themes page](https://lichess.org/training/themes):
   **1 move → 2 moves → 3 moves → 4+ moves** (`oneMove`, `short`, `long`, `veryLong`).
   Longer puzzles get more of the clock (weights 1 : 1.25 : 1.5 : 1.75). If time gets short, the session moves on early so that you always reach the long puzzles.
4. When the clock runs out you finish the puzzle you're on and get a summary. Each puzzle links to Lichess so you can analyse it there.

## The ladder: five levels per length

Each length has its own level, using Lichess's five difficulties: *Easiest, Easier, Normal, Harder, Hardest*. When you're logged in these are relative to your Lichess puzzle rating (roughly −600 … +600); logged out, they're relative to 1500.

* **Two solves in a row → up one level.**
* **One miss → down one level.**

This "2-up / 1-down" staircase settles where you solve about 71% of puzzles, which is hard enough to be training and easy enough to keep you going. Your levels carry over from day to day, so you start each session where you left off.

## Spaced repetition

Every puzzle you miss goes into a review queue. It comes back after **1 day**. Each time you solve it again, the gap grows to **3, 7 and then 21 days**, and after that it leaves the queue. If you miss a review, it goes back to 1 day.

## Lichess login

Press **Log in with Lichess**, sign in on lichess.org and approve the request. The app uses OAuth with PKCE, so it never sees your password. The scopes are `puzzle:read` and `puzzle:write`. Logging in gives you:

* puzzles you have **never seen before**,
* difficulty relative to **your** puzzle rating,
* results reported to Lichess, so they count toward your puzzle rating and history. You can turn this off on the home screen.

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
| `src/app.js` | UI (home, board, summary) |
| `sw.js`, `manifest.webmanifest` | installable PWA, offline shell |

Licence: GPL-3.0-or-later, because the app bundles [chessground](https://github.com/lichess-org/chessground), which is GPL. chess.js is BSD-2. Puzzles come from the [Lichess puzzle database](https://database.lichess.org/#puzzles) (CC0).
