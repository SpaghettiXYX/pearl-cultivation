#!/bin/sh
# 一條命令推送更新到 Mac（rsync + 重啟 launchd），唔需要再打包 zip。
#
# 用法：
#   sh deploy/mac/push.sh 用戶名@主機            # 推到 ~/pearl-tank（預設）
#   PEARL_APP_DIR=/opt/pearl sh deploy/mac/push.sh 用戶名@主機
#   PEARL_PORT=8000 sh deploy/mac/push.sh mac-mini.local
#
# 只同步程式碼：data/（db.json）、node_modules/、*.log 一律唔會被覆蓋或刪除。
set -eu

TARGET="${1:-${PEARL_TARGET:-}}"
if [ -z "$TARGET" ]; then
  echo "用法: sh deploy/mac/push.sh 用戶名@主機" >&2
  echo "      （亦可設 PEARL_TARGET / PEARL_APP_DIR / PEARL_PORT）" >&2
  exit 1
fi

APP_DIR="${PEARL_APP_DIR:-pearl-tank}"   # 相對遠端家目錄，或絕對路徑
PORT="${PEARL_PORT:-8000}"
LABEL="com.pearlcultivation.tank"
SRC_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

command -v rsync >/dev/null 2>&1 || {
  echo "本機沒有 rsync。macOS 內建已有；Linux 可 apt install rsync。" >&2
  exit 1
}

echo "→ 同步 $SRC_DIR  →  $TARGET:$APP_DIR"
rsync -az --delete \
  --exclude 'data/' \
  --exclude 'logs/' \
  --exclude 'node_modules/' \
  --exclude '.git/' \
  --exclude '*.log' \
  --exclude '.DS_Store' \
  "$SRC_DIR/" "$TARGET:$APP_DIR/"

echo "→ 重啟 launchd ($LABEL)"
# kickstart 失敗（例如服務未安裝）先 bootstrap 一次
ssh "$TARGET" "launchctl kickstart -k gui/\$(id -u)/$LABEL 2>/dev/null || {
  launchctl bootstrap gui/\$(id -u) \"\$HOME/Library/LaunchAgents/$LABEL.plist\" &&
  launchctl enable gui/\$(id -u)/$LABEL &&
  launchctl kickstart -k gui/\$(id -u)/$LABEL
}"

sleep 1
CODE="$(ssh "$TARGET" "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:$PORT/api/health" || echo 000)"
echo "→ /api/health = $CODE"

if [ "$CODE" = "200" ]; then
  echo "✓ 已上線：瀏覽器按 Ctrl/Cmd + Shift + R 強制重新載入"
else
  echo "✗ 健康檢查未過，睇遠端日誌：ssh $TARGET 'tail -50 ~/$APP_DIR/logs/server.err.log'" >&2
  exit 1
fi
