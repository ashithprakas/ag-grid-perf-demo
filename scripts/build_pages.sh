#!/usr/bin/env bash
#
# Build AG Grid 50k-Row Performance Demo as a static site for GitHub Pages.
# Builds only; it does not publish anything.
#
# Usage: scripts/build_pages.sh <repo-name>
# Output: pages-out/site/

set -euo pipefail

REPO="${1:?usage: build_pages.sh <repo-name>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$HERE/pages-out/site"

cd "$HERE"
npx ng test --watch=false
npx ng build --base-href "/${REPO}/"

rm -rf "$OUT"
mkdir -p "$OUT"
cp -R dist/ag-grid-perf-demo/browser/. "$OUT/"
touch "$OUT/.nojekyll"

echo "Built for /${REPO}/ -> $OUT"
