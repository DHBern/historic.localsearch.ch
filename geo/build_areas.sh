#!/usr/bin/env bash
# Rebuild the table `code_areas` (#89): the areas of the area codes of 1938–1950 in today's municipal borders.
# Needs `place_codes`: run it after db/area_codes.sql (which itself follows geo/build.sh).
# Connection from the usual PG* variables. Needs python3 and psql.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=${GEO_OUT:-geo/out}
mkdir -p "$OUT"
psql -X -q -v ON_ERROR_STOP=1 -c "\\copy (SELECT bfs, code, municipality, entries FROM place_codes ORDER BY bfs) TO '$OUT/place_codes.tsv'"
python3 geo/build_areas.py "$OUT/place_codes.tsv" "$OUT"
psql -X -q -v ON_ERROR_STOP=1 -v areasfile="$OUT/areas_load.tsv" -f db/code_areas.sql
