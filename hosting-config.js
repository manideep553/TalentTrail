const fs = require("node:fs");
const path = require("node:path");

function loadLocalEnv(root, env = process.env) {
  if (env.NODE_ENV === "production") return;
  const file = path.join(root, ".env");
  if (fs.existsSync(file)) process.loadEnvFile(file);
}
function integer(env, key, fallback, min, max) {
  const raw = env[key] ?? String(fallback);
  if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) throw new Error(`Invalid ${key}.`);
  return Number(raw);
}
function hostingConfig(env = process.env, root = __dirname) {
  const production = env.NODE_ENV === "production";
  const port = integer(env, "PORT", 4173, 1, 65535);
  let publicOrigin = "";
  if (env.PUBLIC_ORIGIN) {
    const url = new URL(env.PUBLIC_ORIGIN);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/" || (production && url.protocol !== "https:")) throw new Error("PUBLIC_ORIGIN must be a valid origin (HTTPS in production).");
    publicOrigin = url.origin;
  }
  if (production && (!publicOrigin || !env.APP_DATA_DIR || !path.isAbsolute(env.APP_DATA_DIR))) throw new Error("Production requires PUBLIC_ORIGIN and an absolute APP_DATA_DIR on persistent storage.");
  if (production && env.COOKIE_SECURE === "0") throw new Error("Secure cookies cannot be disabled in production.");
  const dataDir = path.resolve(env.APP_DATA_DIR || path.join(root, ".data"));
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  if (publicOrigin) allowedHosts.add(new URL(publicOrigin).host);
  integer(env, "TRUST_PROXY_HOPS", 0, 0, 5);
  if (env.REGISTRATION && !["open", "closed"].includes(env.REGISTRATION)) throw new Error("REGISTRATION must be open or closed.");
  const backupPassphrase = env.BACKUP_PASSPHRASE || "";
  if (backupPassphrase && backupPassphrase.length < 16) throw new Error("BACKUP_PASSPHRASE must be at least 16 characters.");
  // Local development listens on this computer only. Production listens on every interface for the proxy.
  return { production, port, host:env.HOST || (production ? "0.0.0.0" : "127.0.0.1"), publicOrigin, allowedHosts, dataDir,
    backupDir:path.resolve(env.BACKUP_DIR || path.join(dataDir, "backups")),
    backupPassphrase,
    backupHours:integer(env,"BACKUP_INTERVAL_HOURS",24,1,168), backupRetention:integer(env,"BACKUP_RETENTION",14,1,365) };
}
function allowedOrigin(request, publicOrigin = process.env.PUBLIC_ORIGIN || "") {
  if (request.headers["sec-fetch-site"] === "cross-site") return false;
  if (!request.headers.origin) return true;
  const expected = publicOrigin ? new URL(publicOrigin).origin : `${request.socket.encrypted ? "https" : "http"}://${request.headers.host}`;
  return request.headers.origin === expected;
}
module.exports = {hostingConfig, loadLocalEnv, allowedOrigin};
