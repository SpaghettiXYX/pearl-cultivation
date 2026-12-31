# Handoff: Install Pearl Cultivation Society web console on a Mac mini

> 中文摘要：呢份文件畀「操控螢幕嘅本地 AI」逐步執行，喺 Mac mini 安裝同啟動
> Pearl Tank 網站後端（Node + launchd），再用 Cloudflare Tunnel 出公開 HTTPS。
> 遇到要輸入密碼、2FA、或檔案唔存在，必須停低問人。

You are a computer-use agent operating a macOS desktop (Apple silicon). Follow the
steps in order. After every command, compare the observed output with "EXPECT".
If it does not match, stop and report instead of improvising.

## 0. Ground rules

- Work only inside `~/Downloads/pearl-tank` and `~/pearl-tank`. Do not delete or move
  any other user files.
- Never run `sudo` commands without an explicit "yes" from the human.
- Never open router ports, disable the firewall, or change network settings.
- Do not run `rm -rf` on `~/pearl-tank/data`.
- The human must type passwords / 2FA codes. Pause and ask when a password prompt,
  Touch ID prompt, or browser login appears.
- Report progress after each numbered step using this format:
  `STEP n: PASS/FAIL — <one line of evidence>`.

## 1. Preflight checks

Open **Terminal** (Spotlight: `Cmd+Space`, type `Terminal`, press Return).

Run:

```sh
sw_vers -productVersion
uname -m
command -v brew || echo "NO_BREW"
command -v node && node -v || echo "NO_NODE"
```

EXPECT:
- macOS 13 or newer.
- `arm64`.
- `brew` path printed, or `NO_BREW`.
- `node` v20.x or newer, or `NO_NODE`.

If `NO_BREW`: STOP. Ask the human to install Homebrew (it needs an admin password
and is interactive).
If `NO_NODE` or version < 20: run step 2. Otherwise skip to step 3.

## 2. Install Node 20 (only if needed)

```sh
brew install node@20
echo 'export PATH="/opt/homebrew/opt/node@20/bin:$PATH"' >> ~/.zshrc
export PATH="/opt/homebrew/opt/node@20/bin:$PATH"
node -v
```

EXPECT: `v20.` at the start of the last line.

## 3. Verify the project is present

```sh
ls ~/Downloads/pearl-tank/webapp/server.js
ls ~/Downloads/pearl-tank/webapp/deploy/mac/install.sh
```

EXPECT: both paths print without "No such file".

If either is missing: STOP and ask the human to export/copy the project folder from
the Trae workspace (`webapp`, including `public/` and `deploy/`).

If macOS blocks the downloaded script, clear the quarantine flag:

```sh
xattr -dr com.apple.quarantine ~/Downloads/pearl-tank 2>/dev/null || true
```

## 4. Install and start the service

```sh
cd ~/Downloads/pearl-tank/webapp
sh deploy/mac/install.sh
```

EXPECT (last lines):

```
Installed and started.
  Local:   http://127.0.0.1:8000
  Health:  http://127.0.0.1:8000/api/health
```

The installer:
- copies the app to `~/pearl-tank`,
- keeps data in `~/pearl-tank/data/db.json`,
- registers the launchd service `com.pearlcultivation.tank`,
- binds only to `127.0.0.1:8000`.

If it reports `Node 20+ required` or `Node.js not found`: STOP and report. The
launchd service cannot find Node when Node was installed after the script ran;
re-run step 2 then this step.

## 5. Verify the local service

```sh
launchctl print gui/$(id -u)/com.pearlcultivation.tank | head -n 15
curl -s http://127.0.0.1:8000/api/health
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8000/
```

EXPECT:
- launchctl shows `state = running`.
- health returns JSON containing `"ok":true`.
- the last line is `200`.

Then open the UI and verify visually:

1. Open **Safari**.
2. Navigate to `http://127.0.0.1:8000`.
3. EXPECT: login screen titled **Pearl Cultivation Society**.
4. Log in with the account the operator set in `ADMIN_EMAIL` / `ADMIN_PASSWORD`
   (the server refuses sign-in until those env vars exist).
5. EXPECT: dashboard loads with cards and navigation tabs.

If the page is blank: check `tail -n 40 ~/pearl-tank/logs/server.err.log` and report.

## 6. Prevent sleep and survive power loss

Ask the human for approval, then run:

```sh
sudo pmset -a sleep 0 disksleep 0 autorestart 1 womp 1
pmset -g custom
```

EXPECT: `sleep 0`, `autorestart 1`, `womp 1` in the output.

Optional (needs the human to type their login password in System Settings):
**Apple menu → System Settings → Users & Groups → Automatically log in as → <user>**.
This makes launchd start the app after a reboot.

## 7. Public HTTPS with Cloudflare Tunnel

This step needs a domain hosted on Cloudflare and an interactive browser login.
STOP and ask the human before starting; they must complete the browser login and
2FA themselves.

If `cloudflared` is missing:

```sh
brew install cloudflared
cloudflared --version
```

EXPECT: `cloudflared version 202x...`.

Then, with the human watching:

```sh
cloudflared tunnel login
```

A browser opens. The human selects the domain/zone and authorises. Wait until
Terminal prints a success message and `cert.pem` is written.

Create the tunnel (replace `pearl-tank` only if the human wants another name):

```sh
cloudflared tunnel create pearl-tank
cloudflared tunnel list
```

EXPECT: a tunnel row with a UUID. Record the UUID.

Ask the human for the hostname they want (example: `tank.example.com`). Then:

```sh
cloudflared tunnel route dns pearl-tank tank.example.com
```

Create `~/.cloudflared/config.yml` with these exact contents, replacing `<UUID>` and
`<HOSTNAME>` with the recorded values:

```yaml
tunnel: <UUID>
credentials-file: /Users/<MAC_USERNAME>/.cloudflared/<UUID>.json
ingress:
  - hostname: <HOSTNAME>
    service: http://127.0.0.1:8000
  - service: http_status:404
```

Use the Terminal command below (replace the three placeholders first):

```sh
cat > ~/.cloudflared/config.yml <<'YAML'
tunnel: <UUID>
credentials-file: /Users/<MAC_USERNAME>/.cloudflared/<UUID>.json
ingress:
  - hostname: <HOSTNAME>
    service: http://127.0.0.1:8000
  - service: http_status:404
YAML
```

Validate:

```sh
cloudflared tunnel ingress validate
```

EXPECT: `Tunnel configuration is valid` (or equivalent success text).

Install as a background service (asks for admin password — human types it):

```sh
sudo cloudflared service install
sudo launchctl list | grep -i cloudflare
```

EXPECT: a line containing `com.cloudflare.cloudflared`.

Verify from the public internet:

```sh
curl -s -o /dev/null -w "%{http_code}\n" https://<HOSTNAME>/
curl -s https://<HOSTNAME>/api/health
```

EXPECT: `200` and JSON with `"ok":true`.

If you get 502/530: check `sudo launchctl print system/com.cloudflare.cloudflared`
and confirm `config.yml` hostname matches the DNS route; report, do not guess.

### Temporary alternative (no domain needed)

If the human has no domain, run a quick tunnel for a demo only:

```sh
cloudflared tunnel --url http://127.0.0.1:8000
```

EXPECT: a `https://<random>.trycloudflare.com` URL in the output. Tell the human
this URL changes every restart and is not for production. Keep the Terminal window
open.

## 8. Daily backup

```sh
sh ~/pearl-tank/backup.sh
ls -lh ~/pearl-tank-backups
```

EXPECT: a `db-YYYYMMDD-HHMMSS.json` file.

Schedule it:

```sh
( crontab -l 2>/dev/null; echo "0 3 * * * /bin/sh $HOME/pearl-tank/backup.sh" ) | crontab -
crontab -l
```

EXPECT: the new line appears exactly once.

Note: macOS may ask for permission the first time `cron` writes files. If backups do
not appear the next day, report it; do not change security settings yourself.

## 9. Security handover (human must do this)

Tell the human, do not perform silently:

1. Log in as the `ADMIN_EMAIL` account → top-right user menu → **Change password**.
2. Confirm no seeded accounts remain (the register starts empty by design).
3. Confirm `ADMIN_PASSWORD` is a strong, unique value held outside the repo.
4. Confirm `~/pearl-tank/data` is not inside any Git repository or cloud sync folder.

## 10. Final acceptance checklist

Run and record results:

```sh
launchctl print gui/$(id -u)/com.pearlcultivation.tank | grep -E "state|pid"
curl -s http://127.0.0.1:8000/api/health
curl -s -o /dev/null -w "%{http_code}\n" https://<HOSTNAME>/
ls -lh ~/pearl-tank/data/db.json
```

PASS when:
- service state is `running` with a PID,
- local health is `{"ok":true,...}`,
- public URL returns `200`,
- `db.json` exists and is non-zero,
- the dashboard renders and a test login succeeds.

Report the final status to the human in this template:

```
DONE: service=running | local=200 | public=200 | backup=<file> | hostname=<url>
ISSUES: <none or list>
NEXT: human to change demo passwords
```

## 11. Troubleshooting

| Symptom | Check | Fix |
|---|---|---|
| `EADDRINUSE` in logs | `lsof -nP -iTCP:8000 -sTCP:LISTEN` | Ask human; stop the other process or reinstall with `PEARL_PORT=8001 sh deploy/mac/install.sh` |
| Service not running | `tail -n 60 ~/pearl-tank/logs/server.err.log` | Usually Node path; re-run install after fixing PATH |
| 502 from Cloudflare | `sudo launchctl print system/com.cloudflare.cloudflared` | Verify tunnel service + `config.yml` |
| Login loops | Browser devtools → Network → `/api/me` status | Confirm same hostname; clear site data for that host |
| Data looks reset | `ls -lh ~/pearl-tank/data/db.json` | Restore from `~/pearl-tank-backups` |
| Page blank | `curl -s http://127.0.0.1:8000/ \| head` | Re-run install to recopy `public/` |

## 12. Uninstall / rollback

```sh
launchctl bootout gui/$(id -u)/com.pearlcultivation.tank
rm ~/Library/LaunchAgents/com.pearlcultivation.tank.plist
# stop tunnel if used
sudo launchctl bootout system/com.cloudflare.cloudflared 2>/dev/null || true
```

Keep `~/pearl-tank/data` and `~/pearl-tank-backups` untouched unless the human asks.
