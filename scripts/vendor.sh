#!/bin/sh
# Copy browser builds of the two libraries into vendor/ so the site is fully static.
set -e
cd "$(dirname "$0")/.."
mkdir -p vendor
cp node_modules/chess.js/dist/esm/chess.js vendor/chess.js
cp node_modules/chessground/dist/chessground.min.js vendor/chessground.js
cp node_modules/chessground/assets/chessground.base.css \
   node_modules/chessground/assets/chessground.brown.css \
   node_modules/chessground/assets/chessground.cburnett.css vendor/
cp node_modules/chess.js/LICENSE vendor/LICENSE.chess.js 2>/dev/null || true
cp node_modules/chessground/LICENSE vendor/LICENSE.chessground
echo "vendored: $(ls vendor | tr '\n' ' ')"
# Stockfish (vendor/stockfish/) is copied by hand, not installed: the npm
# package is ~200 MB because of the full-size builds we don't use. To update:
#   npm pack stockfish@<version> && tar xzf stockfish-*.tgz
#   cp package/bin/stockfish-*-lite-single.{js,wasm} vendor/stockfish/
# then fix ENGINE_URL in src/engine.js and the file names in sw.js.
