const fs = require("node:fs");
const { TestPool } = require("./catalog-pool.cjs");
process.env.JOB_SEARCH_MODE = "catalog";
process.env.JOB_CATALOG_SYNC_ENABLED = "0";
process.env.JOB_CATALOG_DATABASE_URL = "postgresql://fixture@localhost/fixture";
require("pg").Pool = class extends TestPool { constructor() { super(process.env.TEST_CATALOG_DIR); } };
global.fetch = async url => {
  fs.appendFileSync(process.env.TEST_EXTERNAL_LOG, `${String(url)}\n`);
  throw new Error("Catalog integration must not call external services.");
};
