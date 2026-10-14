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
| `OLLAMA_BASE_URL` | Your authenticated HTTPS AI gateway origin |
| `OLLAMA_API_KEY` | Gateway token, or the chosen hosted AI service's token |
| `OLLAMA_MODEL` | Exact installed/supported model name |

Customer payments additionally require the five Razorpay variables in
[BILLING.md](./BILLING.md). Set them through the same hosting secret store and
configure the signed webhook before selling subscriptions. Production customer
searches require an active paid entitlement; business searches remain unchanged.

The Blueprint requests these values with `sync: false`; no credentials are
embedded in it. It sets `NODE_ENV=production`, `HOST=0.0.0.0`, and
`APP_DATA_DIR=/var/data/talenttrail`. Render supplies `PORT`.
Production ignores the local `.env`, requires an HTTPS public origin and an
absolute data directory, and sets Secure cookies plus HSTS. Host and CSRF origin
checks use the configured public origin without trusting forwarded headers.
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

## Secure AI Host

Remote AI connections require HTTPS and a nonempty `OLLAMA_API_KEY`; requests send
`Authorization: Bearer ...`. Credentials are never placed in URLs or returned to
the browser. Redirects are rejected to avoid forwarding credentials elsewhere.
Local loopback Ollama remains supported without a token for development.

For self-hosted Ollama on a separate server:

1. Bind Ollama to `127.0.0.1:11434`, never a public network interface.
2. Install Caddy from its official distribution. Put the files under `deploy/`
   on that AI host, and point your AI domain to it.
3. Set `AI_DOMAIN` and a random `AI_GATEWAY_TOKEN` of at least 32 characters through
   that host's secret environment. Set the same token as the app's OLLAMA_API_KEY.
4. Start the gateway with `sh deploy/start-ai-gateway.sh`. It refuses missing or
   short tokens; the Caddy configuration exposes only tags and generation routes.
5. Firewall port 11434 from external traffic. Expose only the gateway's HTTPS
   endpoint, preferably restricting ingress to the application network.
6. Test an unauthenticated request is rejected and an authenticated request works.

The gateway is supplied as a deployment template, not installed on a live AI
host. Caddy provisions HTTPS for the configured domain. Application production
mode never auto-starts Ollama. Model licensing, host credentials, GPU provisioning,
and remote-provider privacy terms still need review for the selected service.
Remote AI receives the resume/job data needed for extraction and fit assessment;
account for this in customer consent, retention rules, and provider selection.

## Shared AI Queue

All job-fit inference and resume extraction share one FIFO queue across users in
the Node server. Defaults: one running request, 32 waiting requests, and a 30-second
queue wait limit. `AI_CONCURRENCY` supports 1-4; `AI_QUEUE_MAX` and
`AI_QUEUE_WAIT_MS` configure backpressure. Full/timed-out queues return HTTP 429.
Generation requests time out after 120 seconds. Cached assessments bypass the
queue, and identical in-flight customer/content reviews share one inference.
Queued work rechecks login and selected resume before sending data to AI.

Start with concurrency 1; benchmark 2 only if your AI hardware can support it.
For self-hosted Ollama, configure its own parallelism to match the available
hardware. Increasing app concurrency alone does not add GPU capacity.

**This deployment uses one app instance.** The queue and pending searches are
process-local; SQLite and the persistent disk are also single-instance. Pending
AI jobs are not durable across deploys. Before running multiple instances, move
data to managed PostgreSQL and use a distributed job queue/worker system.

## Validation

`npm test` includes production-mode HTTP host/origin/cookie checks, authenticated
AI transport, shared queue limits, and SQLite backup/restore tests. These use
synthetic data and mocked AI, not your provider credits. Real hosting, TLS gateway,
off-site backups, secrets installation, and recovery drills must still be verified
on the chosen infrastructure before launch.
