# Shared job catalog

TalentTrail can collect public postings once into PostgreSQL, then search those
postings for every customer. Resume data, saved/applied state and AI assessments
remain customer-scoped in the existing accounts database. A customer search or
company pagination never calls JobsPipe in catalog mode. A database failure does
not silently fall back to a paid provider search.

## Setup

Requires Node 24+, PostgreSQL, and the existing server-side JobsPipe key. The
database role needs CONNECT on its database and USAGE/CREATE on the public schema;
it does not need superuser, role-management, or database-creation privileges.

Set these on the server, not in frontend code:

```dotenv
JOB_CATALOG_DATABASE_URL=postgresql://APP_USER:PASSWORD@DB_HOST:5432/talenttrail
JOB_SEARCH_MODE=catalog
JOB_CATALOG_SYNC_ENABLED=0
JOB_CATALOG_DAILY_CREDITS=500
JOB_CATALOG_PAGE_SIZE=25
JOB_CATALOG_INITIAL_DAYS=30
JOB_CATALOG_OVERLAP_MINUTES=60
JOB_CATALOG_RECONCILE_DAYS=7
```

URL-encode a password containing reserved URL characters. Remote PostgreSQL uses
certificate-verified TLS; provide JOB_CATALOG_CA_FILE if the provider requires a
custom root certificate. The local, password-free Postgres.app setup is for
development only. Do not expose port 5432 to the internet. It is a database
protocol, not a website; the TalentTrail website normally runs on port 4173.

```sh
npm run catalog:migrate
npm run catalog:status
```

Save a country and role categories/custom titles in customer profiles first.
The collector derives grouped country/title scopes from active customer profiles
and their resume versions. It excludes names, contact details and resume text.
There is no worldwide seed list, and it does not multiply requests by customer,
company, technology, experience, state or city. Each country groups all requested
role aliases in one OR filter. Default safeguards allow at most 20 countries and
80 distinct titles per country; additional scope demand needs operator review.

Enable JOB_CATALOG_SYNC_ENABLED=1 after checking the budget and provider rights.
Then restart the app with `npm run start:app-only` (or `npm start`). The embedded
scheduler starts after the HTTP listener is ready, checks every five minutes and
collects scopes whose daily update is due. It catches up after restarts. App
sleep or downtime also pauses the scheduler. An always-on host is needed for
unattended daily updates.

For a one-shot job on a hosting scheduler, use `npm run catalog:sync` against the
same secrets, PostgreSQL database and persistent APP_DATA_DIR. It uses the same
lease and budget as the embedded worker, so do not create a second independent
database for that worker. Run status to see progress, scope watermarks, next-due
times, pending runs, and safe error codes. The optional owner-only API is
GET /api/owner/job-catalog; POST starts one bounded tick and requires owner
allowlisting, session authentication and CSRF protection. It cannot change budgets.

## Collection and recovery

- Initial collection covers jobs discovered during the last 30 days for the
  configured demand, bounded by the same daily credit cap as subsequent runs.
- Initial backfill and daily additions have independent cursors. The first
  backfill establishes a discovery baseline; daily additions get priority after
  that baseline's first day even when older backfill pages are still unfinished.
  A slow initial import therefore does not prevent daily discovery checks.
- Additions use discovered_at_gte from the last completed run's start time minus
  a one-hour overlap (the first daily run uses the backfill's discovery baseline).
  Older postings discovered late are included. The discovery timestamp is UTC;
  it is not a posted-date filter.
- JobsPipe provider ID is the primary key (along with provider). Refetching a
  posting updates it instead of duplicating it. Original source title, description
  and application URLs are retained. UI Apply still prefers a direct ATS link
  when JobsPipe provides one.
- Filters and run-start time freeze for the duration of a cursor walk. Every
  page atomically upserts jobs, settles its credit reservation and saves its
  cursor. No successful-additions watermark advances until its final cursor is
  exhausted; the separate backfill checkpoint remains intact.
- A failed request, malformed row, repeated/cyclic cursor or failed transaction
  leaves the previous checkpoint intact. Failed runs back off for one hour. A
  process restart or a new budget day resumes the same frozen request, not a new
  later discovery window. Added role demand triggers a new bounded backfill
  after the in-flight run finishes.
- A fenced PostgreSQL lease permits one collector across app/worker instances.
  Expired workers cannot commit a page. Lost/uncertain requests retain their
  worst-case credit reservation for that day; this is deliberately conservative.
- The default global 500-credit cap resets at midnight Asia/Kolkata. It includes
  collection and reconciliation, across all users and worker instances. It counts
  JobsPipe metadata.credits_charged once; technology charges are not added again.
  Monthly provider billing still resets on JobsPipe's UTC calendar schedule.
- Page size shrinks to remaining daily credits. Paid technology enrichment is
  disabled. Free technology slugs plus local alias-aware description detection
  classify matching technologies and postings with no detected technologies.
  No detected technologies is not proof that a role has no technical requirements.
- Additional bounds: 20 pages per tick, 200 provider search requests per budget
  day, and a 600 ms request spacing. Zero-credit repeat requests cannot form an
  unlimited collection loop. These are collection limits, not per-customer limits.

Customers retain the existing experience window, company/location filters,
20-posting UI pages, ranking and private AI assessment cache. Searches target
400 eligible stored jobs and company continuations target 50 additional stored
jobs, but cannot guarantee those numbers when the catalog has fewer matching
postings. Filling the initial catalog may take multiple budget days. Newly
collected jobs enter the next Find jobs search; an existing search has its own
pagination cutoff and remains stable across refreshes.

## Closures and edits

Every seven days, reconciliation re-fetches bounded batches of known IDs with
status=any. It refreshes descriptions, titles, URLs, and explicit closure status.
Missing IDs are not automatically declared closed. Reconciliation receives a
bounded share of the same 500-credit budget, so a large catalog may need a larger
budget or longer reconciliation interval. There is no claim of instant closure
detection or complete market coverage.

Optional closure monitors require a JobsPipe plan that supports them, a public
HTTPS webhook endpoint, and the provider-issued webhook ID/signing secret:

```dotenv
JOBSPIPE_WEBHOOK_ID=YOUR_PROVIDER_WEBHOOK_ID
JOBSPIPE_WEBHOOK_SECRET=YOUR_PROVIDER_SIGNING_SECRET
```

Register your endpoint in JobsPipe as
`https://YOUR_DOMAIN/api/jobs/closure-webhook`, with job.closed enabled. Localhost
cannot receive provider webhooks without a deliberate secure HTTPS tunnel.
Monitors are not created until both settings exist. The worker registers batches
of up to 1000 active jobs, records immediate already_closed results and renews
monitors before expiry. Unsupported plans/errors defer monitoring and leave
reconciliation enabled. Events verify an HMAC over the raw body and a timestamp
within five minutes, compare signatures in constant time, and deduplicate by
job ID and closure time. Closure tombstones guard against an older in-flight
collection page reopening a job. Closed jobs disappear from restored search
results; historical saved/applied records are retained.

Provider references: [discovery/status filters](https://docs.jobspipe.dev/api-reference/filters),
[credit accounting](https://docs.jobspipe.dev/usage/rate-limits),
[monitors](https://docs.jobspipe.dev/api-reference/monitors), and
[webhook signatures](https://docs.jobspipe.dev/api-reference/webhooks).
Monitors are best-effort and cannot replace periodic reconciliation. Verify your
JobsPipe contract permits the intended multi-customer storage, display and
retention before deploying; API access alone is not a redistribution license.

## Operations and backups

PostgreSQL is a separate datastore. Existing `npm run backup` and automatic
SQLite backups cover accounts/resumes, NOT this catalog. Configure managed daily
PostgreSQL backups and point-in-time recovery where available; encrypt backups,
set retention and test a restore into a separate database. For a local manual
catalog backup using installed PostgreSQL tools:

```sh
pg_dump -h 127.0.0.1 -p 5432 -U YOUR_ROLE -d talenttrail -Fc -f talenttrail-catalog.dump
```

Keep backup files outside Git and publicly served directories. Restore into a
separate database first. Preserve catalog tables, credit reservations, scopes,
run checkpoints and monitor state together. Restoring yesterday's ledger during
the same budget day can invalidate spending accounting; pause sync until the
operator reconciles usage with JobsPipe or the next budget day starts.

The job catalog is shared PostgreSQL storage, but account/session/profile storage
is still the existing SQLite database. This change alone does not make the whole
app safe for multiple independent HTTP replicas. Keep one app instance with a
persistent APP_DATA_DIR until account/session storage is migrated as well.

Tests use isolated embedded PostgreSQL (PGlite), fixture HTTP servers and no paid
provider calls. They cover real SQL, budgets, recovery, leases, deduplication,
technology groups, closure signatures, reconciliation and tenant isolation.
