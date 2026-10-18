const { PGlite } = require("@electric-sql/pglite");

class TestPool {
  constructor(directory) { this.db = new PGlite(directory); this.tail = Promise.resolve(); }
  async lock() {
    const previous = this.tail;
    let release;
    this.tail = new Promise(resolve => { release = resolve; });
    await previous;
    return release;
  }
  async direct(sql, params) {
    if (params !== undefined) return this.db.query(sql, params);
    const results = await this.db.exec(sql);
    return results.at(-1) || { rows: [] };
  }
  async connect() {
    const release = await this.lock();
    return { query: (sql, params) => this.direct(sql, params), release };
  }
  async query(sql, params) {
    const release = await this.lock();
    try { return await this.direct(sql, params); } finally { release(); }
  }
  async end() { await this.tail; await this.db.close(); }
}
module.exports = { TestPool };
