#!/bin/sh
# One-shot installer for running the Pearl Tank backend on macOS (launchd).
# Usage:  sh deploy/mac/install.sh
# Optional env: PEARL_APP_DIR, PEARL_PORT
set -eu

APP_DIR="${PEARL_APP_DIR:-$HOME/pearl-tank}"
PORT="${PEARL_PORT:-8000}"
LABEL="com.pearlcultivation.tank"
AGENT="$HOME/Library/LaunchAgents/$LABEL.plist"
SRC_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
NODE_BIN="$(command -v node || true)"

if [ -z "$NODE_BIN" ]; then
  echo "Node.js not found. Install Node 20+ first:  brew install node@20" >&2
  exit 1
fi

NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Node 20+ required (found $("$NODE_BIN" -v))." >&2
  exit 1
fi

echo "Installing to $APP_DIR"
mkdir -p "$APP_DIR/data" "$APP_DIR/logs" "$HOME/Library/LaunchAgents"
cp "$SRC_DIR/server.js" "$APP_DIR/server.js"
rm -rf "$APP_DIR/public"
cp -R "$SRC_DIR/public" "$APP_DIR/public"
cp "$SRC_DIR/deploy/mac/backup.sh" "$APP_DIR/backup.sh"
chmod +x "$APP_DIR/backup.sh"

cat > "$AGENT" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$APP_DIR/server.js</string>
  </array>
  <key>WorkingDirectory</key><string>$APP_DIR</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PORT</key><string>$PORT</string>
    <key>HOST</key><string>127.0.0.1</string>
    <key>DATA_DIR</key><string>$APP_DIR/data</string>
    <key>NODE_ENV</key><string>production</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$APP_DIR/logs/server.log</string>
  <key>StandardErrorPath</key><string>$APP_DIR/logs/server.err.log</string>
</dict>
</plist>
PLIST

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$AGENT"
launchctl enable "gui/$(id -u)/$LABEL"
launchctl kickstart -k "gui/$(id -u)/$LABEL"

sleep 1
echo ""
echo "Installed and started."
echo "  Local:   http://127.0.0.1:$PORT"
echo "  Health:  http://127.0.0.1:$PORT/api/health"
echo "  Logs:    $APP_DIR/logs/server.log"
echo "  Data:    $APP_DIR/data/db.json"
echo ""
echo "Restart: launchctl kickstart -k gui/$(id -u)/$LABEL"
echo "Stop:    launchctl bootout gui/$(id -u)/$LABEL"
