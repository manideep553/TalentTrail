const { Pool } = require("pg");
const { createHash, randomUUID } = require("node:crypto");
const { searchAliases, searchTitles } = require("./role-options");
const { companySearchNames } = require("./company-preferences");
const { posting, technologyKey, iso } = require("./catalog-posting");
const { normalizeLocation } = require("./locations");

const schema = `
CREATE TABLE IF NOT EXISTS tt_catalog_jobs (
  provider TEXT NOT NULL DEFAULT 'jobspipe', provider_id TEXT NOT NULL, raw JSONB NOT NULL,
  title TEXT NOT NULL, company TEXT NOT NULL, country TEXT NOT NULL, city TEXT NOT NULL, state TEXT NOT NULL, location TEXT NOT NULL,
  technology_keys TEXT[] NOT NULL, remote BOOLEAN NOT NULL, status TEXT NOT NULL CHECK(status IN ('active','closed')),
  posted_at TIMESTAMPTZ, closed_at TIMESTAMPTZ, content_hash TEXT NOT NULL,
  first_collected_at TIMESTAMPTZ NOT NULL, observed_at TIMESTAMPTZ NOT NULL, checked_at TIMESTAMPTZ NOT NULL,
  monitor_id TEXT, monitor_until TIMESTAMPTZ, monitor_retry_at TIMESTAMPTZ, PRIMARY KEY(provider, provider_id)
);
CREATE INDEX IF NOT EXISTS tt_catalog_country_date ON tt_catalog_jobs(country, status, posted_at DESC, provider_id);
ALTER TABLE tt_catalog_jobs ADD COLUMN IF NOT EXISTS countries TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE tt_catalog_jobs ADD COLUMN IF NOT EXISTS source_verified_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS tt_catalog_countries ON tt_catalog_jobs USING GIN(countries);
UPDATE tt_catalog_jobs SET countries=ARRAY[country] WHERE cardinality(countries)=0 AND country<>'';
CREATE INDEX IF NOT EXISTS tt_catalog_technology ON tt_catalog_jobs USING GIN(technology_keys);
CREATE INDEX IF NOT EXISTS tt_catalog_checked ON tt_catalog_jobs(checked_at, provider_id);
CREATE TABLE IF NOT EXISTS tt_catalog_scopes (
  country TEXT PRIMARY KEY, titles JSONB NOT NULL, signature TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT true,
  initialized BOOLEAN NOT NULL DEFAULT false, watermark TIMESTAMPTZ, next_due TIMESTAMPTZ NOT NULL DEFAULT 'epoch',
  last_page TIMESTAMPTZ, last_error TEXT, touched_at TIMESTAMPTZ NOT NULL
);
ALTER TABLE tt_catalog_scopes ADD COLUMN IF NOT EXISTS discovery_floor TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS tt_catalog_runs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, country TEXT REFERENCES tt_catalog_scopes(country), signature TEXT,
  filters JSONB NOT NULL, cursor TEXT NOT NULL DEFAULT '', started_at TIMESTAMPTZ NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT false, pages INTEGER NOT NULL DEFAULT 0, retry_at TIMESTAMPTZ NOT NULL DEFAULT 'epoch',
  last_error TEXT
);
DROP INDEX IF EXISTS tt_catalog_open_scope;
CREATE UNIQUE INDEX IF NOT EXISTS tt_catalog_open_collection ON tt_catalog_runs(country,kind) WHERE completed = false AND kind IN ('backfill','additions');
CREATE UNIQUE INDEX IF NOT EXISTS tt_catalog_open_reconcile ON tt_catalog_runs(kind) WHERE completed = false AND kind = 'reconcile';
CREATE TABLE IF NOT EXISTS tt_catalog_cursors (run_id TEXT NOT NULL, cursor_hash TEXT NOT NULL, PRIMARY KEY(run_id,cursor_hash));
CREATE TABLE IF NOT EXISTS tt_catalog_credit_days (day TEXT PRIMARY KEY, credits INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS tt_catalog_requests (
  id TEXT PRIMARY KEY, day TEXT NOT NULL REFERENCES tt_catalog_credit_days(day), credits INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'reserved', run_id TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS tt_catalog_leases (name TEXT PRIMARY KEY, token TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS tt_catalog_monitors (id TEXT PRIMARY KEY, expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE IF NOT EXISTS tt_catalog_events (event_key TEXT PRIMARY KEY, received_at TIMESTAMPTZ NOT NULL);
`;
const dayKey = now => new Date(now + 19800000).toISOString().slice(0, 10);
const utc = now => new Date(now).toISOString().slice(0, 19).replace("T", " ");
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const date = value => value ? new Date(value).toISOString() : null;
const fail = code => Object.assign(new Error(code), { code });
const like = value => `%${String(value).replace(/[\\%_]/g, "\\$&")}%`;

class JobCatalog {
  constructor(config, pool = new Pool(config.connection)) {
    this.config = config; this.pool = pool;
    this.pool.on?.("error", () => console.warn("An idle catalog connection was interrupted; the pool will reconnect on demand."));
  }
  async transaction(operation) {
    const client = await this.pool.connect();
    try { await client.query("BEGIN"); const result = await operation(client); await client.query("COMMIT"); return result; }
    catch (error) { await client.query("ROLLBACK"); throw error; }
    finally { client.release(); }
  }
  async migrate() {
    await this.transaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(72641315)");
      await client.query(schema);
    });
  }
  async close() { await this.pool.end(); }
  async syncDemand(scopes, now = Date.now()) {
    const grouped = new Map();
    for (const scope of scopes) {
      if (!/^[A-Z]{2}$/.test(scope.country)) continue;
      const titles = searchTitles([], scope.titles).slice(0, 80);
      if (!titles.length) continue;
      grouped.set(scope.country, [...new Set([...(grouped.get(scope.country) || []), ...titles])].sort());
    }
    const entries = [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(0, this.config.maxScopes).map(([country,titles])=>[country,titles.slice(0,80)]);
    await this.transaction(async client => {
      await client.query("UPDATE tt_catalog_scopes SET active = false");
      for (const [country, titles] of entries) {
        const signature = digest(titles);
        await client.query(`INSERT INTO tt_catalog_scopes(country,titles,signature,touched_at) VALUES($1,$2,$3,$4)
          ON CONFLICT(country) DO UPDATE SET titles=excluded.titles, signature=excluded.signature, active=true, touched_at=excluded.touched_at,
          initialized=CASE WHEN tt_catalog_scopes.signature=excluded.signature THEN tt_catalog_scopes.initialized ELSE false END,
          next_due=CASE WHEN tt_catalog_scopes.signature=excluded.signature THEN tt_catalog_scopes.next_due ELSE 'epoch'::timestamptz END`,
        [country, JSON.stringify(titles), signature, new Date(now)]);
      }
    });
    return entries.length;
  }
  async acquire(now = Date.now()) {
    const token = randomUUID();
    const result = await this.pool.query(`INSERT INTO tt_catalog_leases VALUES('collector',$1,$2)
      ON CONFLICT(name) DO UPDATE SET token=excluded.token, expires_at=excluded.expires_at
      WHERE tt_catalog_leases.expires_at <= $3 RETURNING token`, [token, new Date(now + 120000), new Date(now)]);
    return result.rows[0]?.token || null;
  }
  async renew(token, now = Date.now()) {
    const result = await this.pool.query("UPDATE tt_catalog_leases SET expires_at=$1 WHERE name='collector' AND token=$2 AND expires_at>$3 RETURNING token", [new Date(now + 120000), token, new Date(now)]);
    if (!result.rows.length) throw fail("CATALOG_LEASE_LOST");
  }
  async release(token) { await this.pool.query("DELETE FROM tt_catalog_leases WHERE name='collector' AND token=$1", [token]); }
  async assertLease(client, token, now) {
    const result = await client.query("SELECT token FROM tt_catalog_leases WHERE name='collector' AND token=$1 AND expires_at>$2 FOR UPDATE", [token, new Date(now)]);
    if (!result.rows.length) throw fail("CATALOG_LEASE_LOST");
  }
  async nextAdditions(token, now = Date.now()) {
    return this.transaction(async client => {
      await this.assertLease(client, token, now);
      let kind="additions";
      let scopes = await client.query(`SELECT s.* FROM tt_catalog_scopes s LEFT JOIN tt_catalog_runs r ON r.country=s.country AND r.completed=false AND r.kind='additions'
        WHERE s.active AND s.discovery_floor IS NOT NULL AND s.next_due<=$1 AND (r.id IS NULL OR r.retry_at<=$1)
        ORDER BY s.last_page NULLS FIRST,s.country LIMIT 1 FOR UPDATE OF s`, [new Date(now)]);
      if(!scopes.rows.length) {
        kind="backfill";
        scopes=await client.query(`SELECT s.* FROM tt_catalog_scopes s LEFT JOIN tt_catalog_runs r ON r.country=s.country AND r.completed=false AND r.kind='backfill'
          WHERE s.active AND s.initialized=false AND (r.id IS NULL OR r.retry_at<=$1)
          ORDER BY s.last_page NULLS FIRST,s.country LIMIT 1 FOR UPDATE OF s`,[new Date(now)]);
      }
      const scope = scopes.rows[0];
      if (!scope) return null;
      const existing = await client.query("SELECT * FROM tt_catalog_runs WHERE country=$1 AND kind=$2 AND completed=false", [scope.country,kind]);
      if (existing.rows[0]) return existing.rows[0];
      const since = kind==="additions" ? new Date(scope.watermark || scope.discovery_floor).getTime() - this.config.overlapMinutes * 60000 : now - this.config.initialDays * 86400000;
      const filters = { job_country_code_or: [scope.country], job_title_or: [...new Set(scope.titles.flatMap(searchAliases))],
        discovered_at_gte: utc(since), status: "active", order_by: [{ field: "posted_at", desc: true }] };
      const result = await client.query("INSERT INTO tt_catalog_runs(id,kind,country,signature,filters,started_at) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",
        [randomUUID(),kind, scope.country, scope.signature, JSON.stringify(filters), new Date(now)]);
      if(kind==="backfill" && !scope.discovery_floor)await client.query("UPDATE tt_catalog_scopes SET discovery_floor=$1,next_due=$2 WHERE country=$3",[new Date(now),new Date(now+86400000),scope.country]);
      return result.rows[0];
    });
  }
  async nextReconciliation(token, now = Date.now()) {
    return this.transaction(async client => {
      await this.assertLease(client, token, now);
      const existing = await client.query("SELECT * FROM tt_catalog_runs WHERE kind='reconcile' AND completed=false");
      if (existing.rows[0]) return new Date(existing.rows[0].retry_at).getTime() <= now ? existing.rows[0] : null;
      const ids = await client.query(`SELECT j.provider_id FROM tt_catalog_jobs j WHERE j.title<>'' AND j.checked_at<$1
        AND EXISTS(SELECT 1 FROM tt_catalog_scopes s WHERE s.country=ANY(j.countries) AND s.active)
        ORDER BY j.checked_at,j.provider_id LIMIT $2`, [new Date(now - this.config.reconcileDays * 86400000), this.config.pageSize]);
      if (!ids.rows.length) return null;
      const result = await client.query("INSERT INTO tt_catalog_runs(id,kind,filters,started_at) VALUES($1,'reconcile',$2,$3) RETURNING *",
        [randomUUID(), JSON.stringify({ job_id_or: ids.rows.map(row => row.provider_id), status: "any" }), new Date(now)]);
      return result.rows[0];
    });
  }
  async reserve(token, runId, now = Date.now()) {
    return this.transaction(async client => {
      await this.assertLease(client, token, now);
      const day = dayKey(now);
      await client.query("INSERT INTO tt_catalog_credit_days(day) VALUES($1) ON CONFLICT DO NOTHING", [day]);
      const result = await client.query("SELECT * FROM tt_catalog_credit_days WHERE day=$1 FOR UPDATE", [day]);
      const used = result.rows[0];
      const limit = Math.min(this.config.pageSize, Math.max(0, this.config.dailyCredits - used.credits));
      if (!limit || used.requests >= 200) return null;
      const id = randomUUID();
      await client.query("UPDATE tt_catalog_credit_days SET credits=credits+$1,requests=requests+1 WHERE day=$2", [limit, day]);
      await client.query("INSERT INTO tt_catalog_requests(id,day,credits,run_id,created_at) VALUES($1,$2,$3,$4,$5)", [id, day, limit, runId, new Date(now)]);
      return { id, limit };
    });
  }
  async upsert(client, job, observedAt, country = "") {
    const row = posting(job, country);
    await client.query(`INSERT INTO tt_catalog_jobs(provider_id,raw,title,company,country,city,state,location,technology_keys,remote,status,posted_at,closed_at,content_hash,first_collected_at,observed_at,checked_at,countries,source_verified_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15,$15,$16,$17)
      ON CONFLICT(provider,provider_id) DO UPDATE SET raw=excluded.raw,title=excluded.title,company=excluded.company,country=excluded.country,
        city=excluded.city,state=excluded.state,location=excluded.location,technology_keys=excluded.technology_keys,remote=excluded.remote,
        status=CASE WHEN excluded.status='active' AND tt_catalog_jobs.closed_at IS NOT NULL AND (excluded.source_verified_at IS NULL OR tt_catalog_jobs.closed_at>=excluded.source_verified_at) THEN 'closed' ELSE excluded.status END,
        closed_at=CASE WHEN excluded.status='active' AND tt_catalog_jobs.closed_at IS NOT NULL AND (excluded.source_verified_at IS NULL OR tt_catalog_jobs.closed_at>=excluded.source_verified_at) THEN tt_catalog_jobs.closed_at ELSE excluded.closed_at END,
        countries=excluded.countries,source_verified_at=excluded.source_verified_at,
        posted_at=excluded.posted_at,content_hash=excluded.content_hash,observed_at=excluded.observed_at,checked_at=excluded.checked_at
      WHERE tt_catalog_jobs.observed_at<=excluded.observed_at`,
    [row.id, JSON.stringify(row.raw), row.title, row.company, row.country, row.city, row.state, row.location, row.technologies, row.remote, row.status,
      row.posted, row.closed, row.hash, new Date(observedAt),row.countries,row.verified]);
  }
  async savePage(token, run, reservation, page, observedAt, now = Date.now()) {
    // Validate the entire page before committing its cursor; a malformed row must not be skipped.
    page.jobs.forEach(job => posting(job, run.country || ""));
    if (page.cursor && page.cursor === run.cursor) throw fail("PROVIDER_CURSOR_STALLED");
    return this.transaction(async client => {
      await this.assertLease(client, token, now);
      const current = await client.query("SELECT * FROM tt_catalog_runs WHERE id=$1 AND completed=false FOR UPDATE", [run.id]);
      if (!current.rows[0] || current.rows[0].cursor !== run.cursor) throw fail("CATALOG_CHECKPOINT_CHANGED");
      if (page.cursor) {
        const cursor = await client.query("INSERT INTO tt_catalog_cursors VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING cursor_hash", [run.id,digest(page.cursor)]);
        if (!cursor.rows.length) throw fail("PROVIDER_CURSOR_STALLED");
      }
      const request = await client.query("SELECT * FROM tt_catalog_requests WHERE id=$1 AND state='reserved' FOR UPDATE", [reservation.id]);
      if (!request.rows[0]) throw fail("CATALOG_RESERVATION_MISSING");
      for (const job of page.jobs) await this.upsert(client, job, observedAt, run.country || "");
      const charged = page.credits === null ? reservation.limit : page.credits;
      if (!Number.isInteger(charged) || charged < 0 || charged > reservation.limit) throw fail("PROVIDER_INVALID_CREDITS");
      await client.query("UPDATE tt_catalog_credit_days SET credits=credits+$1 WHERE day=$2", [charged - request.rows[0].credits, request.rows[0].day]);
      await client.query("UPDATE tt_catalog_requests SET state='committed',credits=$1 WHERE id=$2", [charged, reservation.id]);
      const complete = !page.cursor;
      await client.query("UPDATE tt_catalog_runs SET cursor=$1,completed=$2,pages=pages+1,last_error=NULL,retry_at='epoch' WHERE id=$3", [page.cursor, complete, run.id]);
      if (run.kind === "additions" || run.kind === "backfill") {
        await client.query(`UPDATE tt_catalog_scopes SET last_page=$1,last_error=NULL,
          initialized=CASE WHEN $2 AND signature=$3 AND $7='backfill' THEN true ELSE initialized END,
          watermark=CASE WHEN $2 AND signature=$3 AND $7='additions' THEN $4 ELSE watermark END,
          next_due=CASE WHEN $2 AND signature=$3 AND $7='additions' THEN $5 ELSE next_due END WHERE country=$6`,
        [new Date(now), complete, run.signature, run.started_at, new Date(now + 86400000), run.country,run.kind]);
      } else if (complete) {
        // Missing IDs are not evidence of closure. Throttle their next check, retaining status.
        await client.query("UPDATE tt_catalog_jobs SET checked_at=$1 WHERE provider='jobspipe' AND provider_id=ANY($2::text[]) AND checked_at<$1", [new Date(observedAt), run.filters.job_id_or]);
      }
      return { complete, count: page.jobs.length, credits: charged };
    });
  }
  async failed(token, run, code, now = Date.now()) {
    const safe = String(code || "COLLECTION_FAILED").replace(/[^A-Z0-9_]/g, "").slice(0, 80);
    await this.transaction(async client=>{
      await this.assertLease(client,token,now);
      await client.query("UPDATE tt_catalog_runs SET last_error=$1,retry_at=$2 WHERE id=$3 AND completed=false", [safe, new Date(now + 3600000), run.id]);
      if (run.country) await client.query("UPDATE tt_catalog_scopes SET last_error=$1 WHERE country=$2", [safe, run.country]);
    });
  }
  async closePosting(client, id, closedAt, now) {
    const closed = iso(closedAt);
    if (!id || !closed) throw fail("INVALID_CLOSURE_EVENT");
    await client.query(`INSERT INTO tt_catalog_jobs(provider_id,raw,title,company,country,city,state,location,technology_keys,remote,status,closed_at,content_hash,first_collected_at,observed_at,checked_at)
      VALUES($1,'{}','','','','','','','{}',false,'closed',$2,'',$3,$2,$3)
      ON CONFLICT(provider,provider_id) DO UPDATE SET status='closed',closed_at=excluded.closed_at,
        observed_at=GREATEST(tt_catalog_jobs.observed_at,excluded.observed_at)
      WHERE (tt_catalog_jobs.source_verified_at IS NULL OR tt_catalog_jobs.source_verified_at<=excluded.closed_at)
        AND (tt_catalog_jobs.closed_at IS NULL OR tt_catalog_jobs.closed_at<=excluded.closed_at)`, [String(id), closed, new Date(now)]);
  }
  async closureEvent(event, now = Date.now()) {
    if (event.event !== "job.closed") throw fail("INVALID_CLOSURE_EVENT");
    const id = event.data?.job_id || event.data?.id || event.id;
    if (typeof id !== "string" || id.length > 250 || !iso(event.data?.closed_at)) throw fail("INVALID_CLOSURE_EVENT");
    const key = digest([id, event.data.closed_at]);
    return this.transaction(async client => {
      const saved = await client.query("INSERT INTO tt_catalog_events VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING event_key", [key, new Date(now)]);
      if (!saved.rows.length) return false;
      await this.closePosting(client, id, event.data.closed_at, now);
      return true;
    });
  }
  async monitorWork(now = Date.now()) {
    const renew = await this.pool.query("SELECT * FROM tt_catalog_monitors WHERE expires_at<$1 ORDER BY expires_at LIMIT 1", [new Date(now + 7 * 86400000)]);
    const jobs = await this.pool.query(`SELECT provider_id FROM tt_catalog_jobs WHERE status='active' AND title<>''
      AND (monitor_until IS NULL OR monitor_until<=$1) AND (monitor_retry_at IS NULL OR monitor_retry_at<=$1)
      ORDER BY first_collected_at LIMIT 1000`, [new Date(now)]);
    return { renew: renew.rows[0], ids: jobs.rows.map(row => row.provider_id) };
  }
  async saveMonitor(ids, result, now = Date.now()) {
    if (typeof result.id !== "string" || !iso(result.expires_at)) throw fail("INVALID_MONITOR_RESPONSE");
    await this.transaction(async client => {
      await client.query("INSERT INTO tt_catalog_monitors VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET expires_at=excluded.expires_at", [result.id, result.expires_at]);
      const notFound = Array.isArray(result.not_found) ? result.not_found.map(String) : [];
      const closed = Array.isArray(result.already_closed) ? result.already_closed : [];
      const excluded = new Set([...notFound, ...closed.map(row => String(row.id))]);
      await client.query("UPDATE tt_catalog_jobs SET monitor_until=$1,monitor_id=$3 WHERE provider='jobspipe' AND provider_id=ANY($2::text[])", [result.expires_at, ids.filter(id => !excluded.has(id)), result.id]);
      await client.query("UPDATE tt_catalog_jobs SET monitor_retry_at=$1 WHERE provider='jobspipe' AND provider_id=ANY($2::text[])", [new Date(now + 86400000), notFound]);
      for (const row of closed) await this.closePosting(client, row.id, row.closed_at, now);
    });
  }
  async renewedMonitor(id, result) {
    if (!iso(result.expires_at)) throw fail("INVALID_MONITOR_RESPONSE");
    await this.transaction(async client => {
      await client.query("UPDATE tt_catalog_monitors SET expires_at=$1 WHERE id=$2", [result.expires_at, id]);
      await client.query("UPDATE tt_catalog_jobs SET monitor_until=$1 WHERE monitor_id=$2", [result.expires_at, id]);
    });
  }
  async status(now = Date.now()) {
    const counts = await this.pool.query("SELECT status,count(*)::integer AS count FROM tt_catalog_jobs WHERE title<>'' GROUP BY status");
    const usage = await this.pool.query("SELECT * FROM tt_catalog_credit_days WHERE day=$1", [dayKey(now)]);
    const scopes = await this.pool.query("SELECT country,titles,active,initialized,discovery_floor,watermark,next_due,last_page,last_error FROM tt_catalog_scopes ORDER BY country");
    const pending = await this.pool.query("SELECT kind,count(*)::integer AS count FROM tt_catalog_runs WHERE completed=false GROUP BY kind");
    return { mode: this.config.mode, syncEnabled: this.config.enabled, dailyLimit: this.config.dailyCredits,
      budgetDay: dayKey(now), budgetTimezone: "Asia/Kolkata", creditsUsedOrReserved: usage.rows[0]?.credits || 0,
      requestsToday: usage.rows[0]?.requests || 0, jobs: Object.fromEntries(counts.rows.map(row => [row.status, row.count])),
      scopes: scopes.rows, pendingRuns: pending.rows };
  }
  async searchBatch(plans, { pending, limit = 400, cutoff = new Date().toISOString() }) {
    const jobs = [], next = [];
    for (const entry of pending) {
      const plan = plans[entry.planIndex], values = [];
      const bind = value => { values.push(value); return `$${values.length}`; };
      const where = ["provider='jobspipe'", "status='active'", `countries @> ARRAY[${bind(plan.countryCode.toUpperCase())}]::text[]`, `first_collected_at<=${bind(cutoff)}`];
      where.push(`title ILIKE ANY(${bind([...new Set(plan.titles.flatMap(searchAliases))].map(like))}::text[])`);
      if (plan.companies?.length) where.push(`company ILIKE ANY(${bind([...new Set(plan.companies.flatMap(companySearchNames))].map(like))}::text[])`);
      if (plan.cities?.length) where.push(`city=ANY(${bind(plan.cities.map(normalizeLocation))}::text[])`);
      if (plan.state) where.push(`(lower(state)=${bind(String(plan.stateCode || plan.state).toLowerCase())} OR location ILIKE ${bind(like(plan.state))})`);
      if (plan.remoteOnly) where.push("remote=true");
      const technologies = [...new Set(plan.technologies.map(technologyKey))];
      if (plan.technologyStage === "matched") where.push(`technology_keys && ${bind(technologies)}::text[]`);
      if (plan.technologyStage === "unspecified") where.push("cardinality(technology_keys)=0");
      if (entry.cursor) {
        let cursor;
        try { cursor = JSON.parse(Buffer.from(entry.cursor, "base64url").toString()); } catch { throw fail("CATALOG_INVALID_CURSOR"); }
        if (!Array.isArray(cursor) || cursor.length !== 2 || !iso(cursor[0]) || typeof cursor[1] !== "string") throw fail("CATALOG_INVALID_CURSOR");
        where.push(`(COALESCE(posted_at,'epoch'::timestamptz),provider_id)<(${bind(cursor[0])}::timestamptz,${bind(cursor[1])})`);
      }
      const size = Math.max(1, Math.floor(limit / pending.length));
      const rows = await this.pool.query(`SELECT raw,provider_id,COALESCE(posted_at,'epoch'::timestamptz) AS sort_date FROM tt_catalog_jobs WHERE ${where.join(" AND ")}
        ORDER BY COALESCE(posted_at,'epoch'::timestamptz) DESC,provider_id DESC LIMIT ${bind(size + 1)}`, values);
      const page = rows.rows.slice(0, size);
      jobs.push(...page.map(row => ({ job: { ...row.raw, catalogId: `jobspipe:${row.provider_id}` }, group: plan.technologyStage })));
      if (rows.rows.length > size) {
        const last = page.at(-1);
        next.push({ planIndex: entry.planIndex, cursor: Buffer.from(JSON.stringify([date(last.sort_date), last.provider_id])).toString("base64url") });
      }
    }
    return { jobs, pending: next, scanned: jobs.length, warning: "" };
  }
  async activeIds(ids) {
    if (!ids.length) return new Set();
    const result = await this.pool.query("SELECT provider_id FROM tt_catalog_jobs WHERE provider='jobspipe' AND status='active' AND provider_id=ANY($1::text[])", [ids]);
    return new Set(result.rows.map(row => row.provider_id));
  }
}

module.exports = { JobCatalog, schema, dayKey, utc };
