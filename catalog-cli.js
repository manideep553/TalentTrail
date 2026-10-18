const { loadLocalEnv } = require("./hosting-config");
const { catalogConfig } = require("./catalog-config");
const { JobCatalog } = require("./job-catalog");
const { createCatalogWorker } = require("./catalog-sync");
const { DatabaseSync } = require("node:sqlite");
const { catalogDemand } = require("./catalog-demand");
const fs = require("node:fs");
const path = require("node:path");

async function main() {
  loadLocalEnv(__dirname);
  const config = catalogConfig();
  if (!config.connection) throw Object.assign(new Error("Set JOB_CATALOG_DATABASE_URL in .env or hosting secrets first."), { public: true });
  const command = process.argv[2] || "status";
  if (!["migrate", "status", "sync"].includes(command)) throw Object.assign(new Error("Use catalog-cli.js migrate, status, or sync."), { public: true });
  const catalog = new JobCatalog(config);
  let accounts;
  try {
    await catalog.migrate();
    if (command === "migrate") return console.log("Shared job catalog schema is ready.");
    if (command === "sync") {
      if (!config.enabled) throw Object.assign(new Error("Set JOB_CATALOG_SYNC_ENABLED=1 to authorize budget-limited collection."), { public: true });
      const file = path.resolve(process.env.APP_DATA_DIR || path.join(__dirname, ".data"), "accounts.sqlite");
      if (fs.existsSync(file)) accounts = new DatabaseSync(file,{readOnly:true});
      console.log(JSON.stringify(await createCatalogWorker(catalog, { demand: () => accounts ? catalogDemand(accounts) : [] }).runOnce(), null, 2));
    }
    console.log(JSON.stringify(await catalog.status(), null, 2));
  } finally { accounts?.close(); await catalog.close(); }
}
main().catch(error => {
  console.error(error.public ? error.message : `Catalog operation failed (${error.code || "DATABASE_ERROR"}). Check the server-side database configuration.`);
  process.exitCode = 1;
});
