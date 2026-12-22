# Hosting TalentTrail

## Render Setup

Deploy this application directory as the repository root. The included
`render.yaml` provisions one paid Node.js service and a persistent disk. If your
repository contains this app in a subdirectory, configure Render's root directory
to that subdirectory and use its Blueprint path accordingly.

Set these values in Render's Environment/Secrets dashboard, not in source files:

| Variable | Value |
| --- | --- |
| `PUBLIC_ORIGIN` | Your exact HTTPS origin, e.g. `https://talenttrail.example.com` |
| `JOBSPIPE_API_KEY` | Your JobsPipe key |

The Blueprint requests these values with `sync: false`; no credentials are
embedded in it. It sets `NODE_ENV=production`, `HOST=0.0.0.0`, and
`APP_DATA_DIR=/var/data/talenttrail`. Render supplies `PORT`.
Production ignores the local `.env`, requires an HTTPS public origin and an
absolute data directory, and sets Secure cookies plus HSTS. Host and CSRF origin
checks use the configured public origin without trusting forwarded headers.

Sign-in rate limits and lockouts are counted per visitor address. Behind a reverse
proxy every connection comes from the proxy, so set `TRUST_PROXY_HOPS` to the number of
proxies in front of the app (1 on Render or behind a single Caddy/nginx). The app then
reads the address that proxy appended to `X-Forwarded-For`. Leave it at 0 when the app
is reached directly; a wrong value lets visitors spoof their address or makes everyone
share one limit. Static files are sent gzip-compressed with an ETag and revalidated on
each load.
`GET /healthz` is the health check. Update PUBLIC_ORIGIN when changing domains.

Do not upload `.env`, `.data`, database snapshots, or real resumes to Git. Existing
local database contents are not automatically transferred to the host. Take a
backup and use the hosting provider's secure file transfer to migrate if needed.
Rotate any API credentials previously shared in chat or committed to source.
Only explicitly whitelisted frontend assets are served; server configuration,
keys, database files, deployment files, and backups are not web-accessible.

## Database Backups

The server takes an integrity-checked SQLite online backup at startup and every
24 hours. Defaults retain 14 snapshots under `APP_DATA_DIR/backups`; configure
`BACKUP_DIR`, `BACKUP_INTERVAL_HOURS`, and `BACKUP_RETENTION` as needed. Backups
are written to a private temporary file, checked, then renamed atomically.
Only owned, timestamped snapshots are pruned. Directories use mode 0700 and
backup files 0600. Failures are reported in server logs without secret values.

Run a manual backup with `npm run backup`. This command uses the same storage
settings and must run on the host with access to the persistent disk.

**These snapshots are on the same disk by default, not off-site disaster recovery.**
Configure your hosting provider's disk snapshots and/or an encrypted off-site
copy of completed `.sqlite` snapshots. No cloud backup destination or credentials
have been provided, so off-site transfer is not configured by this repository.

For a restore:

1. Stop the application; take a separate backup of the current database.
2. Verify the selected snapshot's `PRAGMA quick_check` reports `ok`.
3. Restore it as `APP_DATA_DIR/accounts.sqlite` with mode 0600. Do not reuse WAL
   or SHM files from the replaced database; preserve them with the old copy.
4. Restart, check login/customer access, and verify resume versions and jobs.

Snapshots contain personal data and account/session records. Treat access to
them as privileged. A restored old snapshot may restore old login sessions or
employee access; revoke sessions and recheck employee permissions after recovery.

## Validation

`npm test` includes production-mode HTTP host/origin/cookie checks, a check that the
server makes no outbound calls of its own, and SQLite backup/restore tests. These use
synthetic data and a mocked job provider, not your provider credits. Real hosting, TLS,
off-site backups, secrets installation, and recovery drills must still be verified
on the chosen infrastructure before launch.

## Your own VPS (Ubuntu)

1. Point your domain's A record at the server.
2. Install Node 22.13 or newer and Caddy.
3. Copy the project to `/opt/talenttrail`, then `sudo bash deploy/harden-server.sh`.
4. `cd /opt/talenttrail && sudo npm ci --omit=dev && sudo chown -R root:talenttrail /opt/talenttrail && sudo chmod -R g+rX,o-rwx /opt/talenttrail`
5. `sudo cp deploy/talenttrail.env.example /etc/talenttrail/talenttrail.env`, fill it in, `sudo chmod 600` it.
6. `sudo cp deploy/talenttrail.service /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now talenttrail`
7. Put your domain in `deploy/Caddyfile`, `sudo cp deploy/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy`.
8. Set up `deploy/backup-offsite.sh` (instructions at the top of the file).

Check: `curl -I https://your-domain` shows `strict-transport-security`, and `sudo ss -ltnp` shows node on `127.0.0.1:4173` only. `SECURITY.md` lists every protection.
