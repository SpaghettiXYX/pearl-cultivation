#!/bin/sh
# Package the web app for hand-off.
#
# 由 2026-12-31 起：打包包含 Pi kiosk（public/pi/），而且只出 zip，唔再出 tar.gz。
#
# 用法：sh deploy/pack.sh [輸出路徑]
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="pearl-tank-$(date +%F)"
OUT="${1:-$(dirname "$ROOT")/$NAME.zip}"

cd "$ROOT"
rm -f "$OUT"
zip -rq "$OUT" . \
  -x "data/*" \
  -x ".git/*" \
  -x "*.log" \
  -x "*/.DS_Store"

echo "Wrote $OUT"
