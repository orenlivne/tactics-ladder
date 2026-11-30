#!/usr/bin/env python3
"""Build pool/<angle>.json from the Lichess puzzle database (CC0).

Usage:
  curl -O https://database.lichess.org/lichess_db_puzzle.csv.zst
  zstd -dc lichess_db_puzzle.csv.zst | python3 scripts/build_pool.py pool/

Keeps well-established, popular puzzles and samples up to PER_BIN puzzles in
each 100-point rating bin for each length (oneMove/short/long/veryLong), so
every difficulty level has plenty of fresh puzzles.
"""
import csv
import json
import os
import random
import sys

ANGLES = ["oneMove", "short", "long", "veryLong"]
PER_BIN = 80
BIN = 100
MIN_R, MAX_R = 400, 3000
MAX_RD = 80          # rating deviation: rating is reliable
MIN_POP = 80         # popularity (-100..100): players liked it
MIN_PLAYS = 300

def main(out_dir):
    random.seed(20261130)
    # reservoir per (angle, bin)
    res = {}
    seen = {}
    reader = csv.reader(sys.stdin)
    header = next(reader)
    col = {k: i for i, k in enumerate(header)}
    for row in reader:
        try:
            rating = int(row[col["Rating"]])
            if not (MIN_R <= rating < MAX_R):
                continue
            if int(row[col["RatingDeviation"]]) > MAX_RD or int(row[col["Popularity"]]) < MIN_POP or int(row[col["NbPlays"]]) < MIN_PLAYS:
                continue
            themes = row[col["Themes"]].split()
        except (ValueError, IndexError):
            continue
        angle = next((a for a in ANGLES if a in themes), None)
        if angle is None:
            continue
        key = (angle, rating // BIN)
        n = seen.get(key, 0) + 1
        seen[key] = n
        item = [row[col["PuzzleId"]], row[col["FEN"]], row[col["Moves"]], rating,
                " ".join(t for t in themes if t != angle)]
        bucket = res.setdefault(key, [])
        if len(bucket) < PER_BIN:
            bucket.append(item)
        else:
            j = random.randrange(n)
            if j < PER_BIN:
                bucket[j] = item
    os.makedirs(out_dir, exist_ok=True)
    for angle in ANGLES:
        rows = sorted((r for (a, _), b in res.items() if a == angle for r in b), key=lambda r: r[3])
        with open(os.path.join(out_dir, f"{angle}.json"), "w") as f:
            json.dump({"angle": angle, "source": "Lichess puzzle database (CC0)", "puzzles": rows}, f, separators=(",", ":"))
        print(angle, len(rows), file=sys.stderr)

if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "pool")
