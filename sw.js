// Network-first for the app's own files (always fresh when online, works
// offline from cache). Lichess API calls are never cached.
const CACHE = 'tactics-ladder-v10';
const SHELL = [
  './', 'index.html', 'style.css', 'manifest.webmanifest',
  'src/app.js', 'src/ladder.js', 'src/review.js', 'src/puzzle.js', 'src/lichess.js', 'src/store.js',
  'src/motifs.js', 'src/insights.js', 'src/history.js', 'src/insightsView.js', 'src/pool.js', 'src/analysis.js', 'src/analysisView.js', 'src/boardInput.js', 'src/glyph.js',
  'src/engine.js', 'src/tree.js', 'src/promo.js', 'src/trends.js', 'src/charts.js',
  'pool/oneMove.json', 'pool/short.json', 'pool/long.json', 'pool/veryLong.json',
  'vendor/chess.js', 'vendor/chessground.js',
  'vendor/stockfish/stockfish-19-lite-single.js', 'vendor/stockfish/stockfish-19-lite-single.wasm',
  'vendor/chessground.base.css', 'vendor/chessground.brown.css', 'vendor/chessground.cburnett.css',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-180.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
