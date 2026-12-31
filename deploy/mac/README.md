# Pearl Tank on a Mac mini (M2, 8 GB)

Runs the existing Node backend as a launchd service, bound to `127.0.0.1` only.
Public access goes through Cloudflare Tunnel (HTTPS, no port forwarding).

Capacity note: 80 concurrent club users is well within an M2. The real limits are
home upload bandwidth and uptime (power / ISP), not CPU.

## 1. Prerequisites

```sh
brew install node@20
node -v            # must be v20 or newer
```

Copy the project folder to the Mac (e.g. `~/Downloads/pearl-tank`), then:

```sh
cd ~/Downloads/pearl-tank/webapp
sh deploy/mac/install.sh
```

The installer copies `server.js` + `public/` to `~/pearl-tank`, keeps data in
`~/pearl-tank/data`, and registers `com.pearlcultivation.tank` in launchd.

Check it:

```sh
curl http://127.0.0.1:8000/api/health
open http://127.0.0.1:8000
```

Re-run `install.sh` after pulling code updates. `data/db.json` is preserved.

### Updating without repackaging (one command)

From the **development machine**, with SSH access to the Mac:

```sh
sh deploy/mac/push.sh 用戶名@mac-host          # 或 npm run deploy -- 用戶名@mac-host
```

It rsyncs `server.js` + `public/` + `deploy/` into `~/pearl-tank`, restarts the
launchd service, then checks `/api/health` and reports the status code.
`data/`, `node_modules/`, `*.log` are excluded, so `db.json` is never touched.

Overrides: `PEARL_APP_DIR`（遠端目錄，預設 `pearl-tank`）、`PEARL_PORT`（預設 8000）。

If the code already lives **on the Mac**, the one-liner is just:

```sh
cd ~/pearl-tank && sh deploy/mac/install.sh
```

Single-file hotfix (no rsync, no packaging):

```sh
scp public/styles.css 用戶名@mac-host:pearl-tank/public/ \
  && ssh 用戶名@mac-host 'launchctl kickstart -k gui/$(id -u)/com.pearlcultivation.tank'
```

## 2. Keep the Mac awake

```sh
sudo pmset -a sleep 0 disksleep 0 autorestart 1 womp 1
```

`autorestart 1` = boot back up after a power failure. Do not let macOS
auto-restart for updates during meeting hours.

## 3. Public HTTPS with Cloudflare Tunnel (free)

```sh
brew install cloudflared
cloudflared tunnel login
cloudflared tunnel create pearl-tank
cloudflared tunnel route dns pearl-tank tank.example.com
```

`~/.cloudflared/config.yml`:

```yaml
tunnel: <TUNNEL_ID>
credentials-file: /Users/<you>/.cloudflared/<TUNNEL_ID>.json
ingress:
  - hostname: tank.example.com
    service: http://127.0.0.1:8000
  - service: http_status:404
```

Run it as a service:

```sh
sudo cloudflared service install
sudo launchctl start com.cloudflare.cloudflared
```

Now `https://tank.example.com` serves the app, and the Node port stays closed to
the LAN/WAN.

## 4. Frontend on GitHub Pages (optional)

The backend already serves `public/` itself, so Pages is optional. To split them:

1. Push the contents of `public/` to a GitHub repo and enable Pages.
2. Edit `public/config.js`:

   ```js
   window.PEARL_CONFIG = { apiBase: 'https://tank.example.com' };
   ```

3. Allow the Pages origin in the launchd plist under `EnvironmentVariables`:

   ```xml
   <key>ALLOWED_ORIGINS</key>
   <string>https://<user>.github.io</string>
   ```

   Then reload:

   ```sh
   launchctl bootout gui/$(id -u)/com.pearlcultivation.tank
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.pearlcultivation.tank.plist
   ```

Data always lives on the Mac; Pages only serves static files, so no rebuild or
sync is needed after data changes. SSE (with 15 s polling fallback) keeps clients
current.

## 5. Daily backup

```sh
crontab -e
```

Add:

```
0 3 * * * /bin/sh "$HOME/pearl-tank/backup.sh"
```

Snapshots go to `~/pearl-tank-backups/db-YYYYMMDD-HHMMSS.json`, kept 14 days.
Copy that folder to iCloud/another disk for off-machine backups.

## 6. Ops cheat sheet

| Task | Command |
|---|---|
| Restart | `launchctl kickstart -k gui/$(id -u)/com.pearlcultivation.tank` |
| Stop | `launchctl bootout gui/$(id -u)/com.pearlcultivation.tank` |
| Logs | `tail -f ~/pearl-tank/logs/server.log` |
| Data | `~/pearl-tank/data/db.json` |
| Health | `curl -s http://127.0.0.1:8000/api/health` |

## 7. Before real student data

- Accounts come from `ADMIN_EMAIL` / `ADMIN_PASSWORD`; rotate that password and keep it out of the repo.
- Keep `~/pearl-tank/data` out of any Git repo.
- Passwords are stored as scrypt hashes; login is rate limited per IP and per account.
- Set `ALLOWED_ORIGINS` when the frontend is on a different origin.
- Test a restore from `~/pearl-tank-backups` once.
