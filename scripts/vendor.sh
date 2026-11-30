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
