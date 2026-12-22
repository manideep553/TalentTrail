// Prints recent security events:  npm run audit   or   node audit.js 500
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { hostingConfig, loadLocalEnv } = require("./hosting-config");
loadLocalEnv(__dirname);
const limit = Math.min(Math.max(1, Number(process.argv[2]) || 100), 5000);
try {
  const db = new DatabaseSync(path.join(hostingConfig().dataDir, "accounts.sqlite"), { readOnly: true });
  const rows = db.prepare("SELECT at, event, email, address, detail FROM audit_log ORDER BY id DESC LIMIT ?").all(limit);
  db.close();
  if (!rows.length) console.log("No security events recorded yet.");
  for (const row of rows) console.log([new Date(row.at).toISOString(), row.event.padEnd(24), (row.email || "-").padEnd(32), (row.address || "-").padEnd(18), row.detail || ""].join("  "));
} catch { console.error("Could not read the audit log. Start the app once so the database exists."); process.exitCode = 1; }
