#!/bin/sh
# 一鍵發佈：打包 zip（含 Pi 端）→ commit → push → 印出 Mac mini 更新命令。
#
# 用法：
#   sh deploy/release.sh                 # commit message 用時間
#   sh deploy/release.sh "Fix leaderboard"
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
REPO="SpaghettiXYX/pearl-cultivation"
BRANCH="main"
STAMP="$(date +%Y-%m-%d-%H%M)"
MSG="${1:-Release $STAMP}"

cd "$ROOT"

# 1) 打包（含 public/pi，只出 zip）
OUT="$(dirname "$ROOT")/pearl-tank-$STAMP.zip"
sh "$ROOT/deploy/pack.sh" "$OUT"
chmod 644 "$OUT"

# 2) commit + push
git add -A
if git diff --cached --quiet; then
  echo "No file changes — commit skipped."
else
  git commit -q -m "$MSG"
fi
# 即使今次冇新檔案要 commit，本地未推嘅提交都要照樣推上去，
# 否則 Mac mini 拉唔到最新版。
if [ -n "${GH_TOKEN:-}" ]; then
  git push -q "https://x-access-token:${GH_TOKEN}@github.com/$REPO.git" "$BRANCH"
else
  git push -q origin "$BRANCH"
fi
SHA="$(git rev-parse --short HEAD)"

echo ""
echo "Package: $OUT"
echo "Commit:  $SHA  ($(git rev-parse --abbrev-ref HEAD))"
echo ""
echo "=== 複製下面一行，貼落 Mac mini 嘅 Trae 本地任務執行 ==="
echo ""
echo "cd ~ && { [ -d pearl-tank-src/.git ] || git clone -q https://github.com/$REPO.git pearl-tank-src; } && cd pearl-tank-src && git fetch -q && git reset -q --hard origin/$BRANCH && sh deploy/mac/install.sh && sleep 1 && curl -s http://127.0.0.1:8000/api/health"
echo ""
