#!/usr/bin/env bash
# CI guard (ZNLY-491): the main entry chunk (the index-*.js that build/index.html loads) must stay <= LIMIT bytes gzipped.
# Method: `gzip -9 -c <file> | wc -c` (gzip level 9, same as the prod measurement). Prints the measured size every run.
# Run after `npm run build`. Override for a local test:  LIMIT=1000 scripts/check-bundle-size.sh
set -euo pipefail
cd "$(dirname "$0")/.."

LIMIT="${LIMIT:-560000}"   # the one place the limit lives
# Other lazy chunks are also named index-*.js, so take the entry from the <script> tag in build/index.html.
entries=$(grep -oE 'assets/index-[^"]+\.js' build/index.html | sort -u)
if [ "$(echo "$entries" | grep -c .)" -ne 1 ]; then
  echo "Expected exactly one entry script in build/index.html, found: ${entries:-none}" >&2
  exit 1
fi
FILE="build/$entries"

size=$(gzip -9 -c "$FILE" | wc -c | tr -d ' ')
echo "Entry chunk $FILE: ${size} B gzip -9 (limit ${LIMIT} B)"
if [ "$size" -gt "$LIMIT" ]; then
  echo "FAIL: entry chunk is $((size - LIMIT)) B over the limit. Lazy-load the new code, or raise LIMIT in scripts/check-bundle-size.sh with a reason in the PR." >&2
  exit 1
fi
