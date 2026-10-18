const fs = require("node:fs");

function number(env, name, fallback, min, max) {
  const value = env[name] ?? String(fallback);
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw new Error(`Invalid ${name}.`);
  return Number(value);
}

function catalogConfig(env = process.env) {
  const url = env.JOB_CATALOG_DATABASE_URL || "";
  const mode = env.JOB_SEARCH_MODE || (url ? "catalog" : "live");
  if (!["catalog", "live"].includes(mode)) throw new Error("JOB_SEARCH_MODE must be catalog or live.");
  if (mode === "catalog" && !url) throw new Error("Catalog mode requires JOB_CATALOG_DATABASE_URL.");
  let connection;
  if (url) {
    let parsed;
    try { parsed = new URL(url); } catch { throw new Error("Invalid JOB_CATALOG_DATABASE_URL."); }
    if (!["postgres:", "postgresql:"].includes(parsed.protocol) || !parsed.hostname) throw new Error("Invalid JOB_CATALOG_DATABASE_URL.");
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname);
    // URL SSL options otherwise override the explicit, verified TLS settings in pg.
    for (const key of ["sslmode", "sslcert", "sslkey", "sslrootcert"]) parsed.searchParams.delete(key);
    connection = { connectionString: parsed.href, max: number(env, "JOB_CATALOG_POOL_SIZE", 5, 1, 30),
      connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000, statement_timeout: 20000,
      ssl: local ? false : { rejectUnauthorized: true, ...(env.JOB_CATALOG_CA_FILE ? { ca: fs.readFileSync(env.JOB_CATALOG_CA_FILE, "utf8") } : {}) } };
  }
  return { connection, mode, enabled: env.JOB_CATALOG_SYNC_ENABLED === "1",
    dailyCredits: number(env, "JOB_CATALOG_DAILY_CREDITS", 500, 0, 100000),
    pageSize: number(env, "JOB_CATALOG_PAGE_SIZE", 25, 1, 100),
    initialDays: number(env, "JOB_CATALOG_INITIAL_DAYS", 30, 1, 90),
    overlapMinutes: number(env, "JOB_CATALOG_OVERLAP_MINUTES", 60, 1, 1440),
    reconcileDays: number(env, "JOB_CATALOG_RECONCILE_DAYS", 7, 1, 90),
    tickMs: number(env, "JOB_CATALOG_TICK_SECONDS", 300, 30, 3600) * 1000,
    maxPages: number(env, "JOB_CATALOG_MAX_PAGES_PER_TICK", 20, 1, 100),
    maxScopes: number(env, "JOB_CATALOG_MAX_COUNTRIES", 20, 1, 100),
    webhookId: env.JOBSPIPE_WEBHOOK_ID || "", webhookSecret: env.JOBSPIPE_WEBHOOK_SECRET || "" };
}

module.exports = { catalogConfig };
