// Collects every job posting saved in this app's database (saved searches, saved and applied jobs,
// and the job table itself) into seed-jobs.json, which the server loads into its job table at start-up.
//   node export-jobs.js            reads the database in APP_DATA_DIR (or .data)
//   node export-jobs.js <file>     reads another accounts.sqlite
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { hostingConfig, loadLocalEnv } = require("./hosting-config");
const { cleanStoredJob } = require("./job-store");
loadLocalEnv(__dirname);
const file = process.argv[2] || path.join(hostingConfig().dataDir, "accounts.sqlite");
const db = new DatabaseSync(file, { readOnly: true });
const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(row => row.name));
const groups = new Map();   // country code -> Map(job id -> job)
const add = (job, countryCode) => {
  const clean = cleanStoredJob(job);
  if (!clean) return;
  const code = String(countryCode || "").toUpperCase();
  for (const jobs of groups.values()) if (jobs.has(clean.providerId) && code === "") return;
  if (!groups.has(code)) groups.set(code, new Map());
  groups.get(code).set(clean.providerId, clean);
};
const customerCountry = new Map();
if (tables.has("customer_job_searches")) for (const row of db.prepare("SELECT customer_id, snapshot FROM customer_job_searches").all()) {
  try {
    const snapshot = JSON.parse(row.snapshot);
    const state = snapshot.state || snapshot;
    const code = state.geography?.countryCode || "";
    customerCountry.set(row.customer_id, code);
    for (const job of [...(state.rawJobs || []), ...(snapshot.result?.jobs || state.result?.jobs || [])]) add(job, code);
  } catch { /* skip an unreadable snapshot */ }
}
if (tables.has("customer_job_records")) for (const row of db.prepare("SELECT customer_id, job FROM customer_job_records").all()) {
  try { add(JSON.parse(row.job), customerCountry.get(row.customer_id) || ""); } catch { /* skip */ }
}
if (tables.has("jobs")) for (const row of db.prepare("SELECT country_code, job FROM jobs").all()) {
  try { add(JSON.parse(row.job), row.country_code); } catch { /* skip */ }
}
db.close();
const output = { exportedAt: new Date().toISOString(), groups: [...groups].map(([countryCode, jobs]) => ({ countryCode, jobs: [...jobs.values()] })) };
const total = output.groups.reduce((sum, group) => sum + group.jobs.length, 0);
fs.writeFileSync(path.join(__dirname, "seed-jobs.json"), JSON.stringify(output));
console.log(`Wrote ${total} postings to seed-jobs.json (${output.groups.map(group => `${group.countryCode || "no country"}: ${group.jobs.length}`).join(", ")}).`);
