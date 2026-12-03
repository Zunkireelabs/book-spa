#!/usr/bin/env bash
# Builds the folder layout load.js wants (7 subfolders) from a FLAT folder of Fresha CSVs (matched by file name).
# Any file type missing in the flat folder is copied from the fallback export (older full export) and flagged, so when the owner
# sends the missing files you drop them into the flat folder and re-run this one command.
# Usage: stage-export.sh <flat-dir> <fallback-export-dir> <out-dir>      (client data: keep all three outside git)
set -euo pipefail
FLAT="$1"; FALL="$2"; OUT="$3"
rm -rf "$OUT"; mkdir -p "$OUT"
stage() { # <subfolder> <name pattern (case-insensitive, grep -E)>
  mkdir -p "$OUT/$1"; local n=0
  while IFS= read -r f; do cp "$f" "$OUT/$1/"; n=$((n+1)); done < <(find "$FLAT" -maxdepth 1 -type f -iname '*.csv' | grep -E -i "$2" || true)
  if [ "$n" -eq 0 ]; then cp "$FALL/$1/"*.csv "$OUT/$1/"; echo "FALLBACK  $1: not in $FLAT, copied from the older export; results that depend on it are provisional"; else echo "new       $1: $n file(s)"; fi
}
stage Appointments '/appointments|/exported_file_'
stage Clients      '/(export_)?customer|/clients'
stage Payments     '/payments'
stage Sales        '/sales'
stage Products     '/product'
stage "Service Menu" '/(export_)?service|/menu'
stage "Team members" '/employees|/team'
find "$FLAT" -maxdepth 1 -type f ! -iname '*.csv' ! -name '.*' | while IFS= read -r f; do echo "IGNORED   $(basename "$f"): not a CSV (save as CSV from Fresha or convert it)"; done
