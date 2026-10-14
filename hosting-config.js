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
function aiEndpoint(base, token = "") {
  const url = new URL(base);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("OLLAMA_BASE_URL must be an HTTP(S) origin without credentials or paths.");
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (!local && (url.protocol !== "https:" || !token.trim())) throw new Error("Remote Ollama requires HTTPS and OLLAMA_API_KEY for an authenticated endpoint.");
  if (/[\r\n]/.test(token)) throw new Error("Invalid OLLAMA_API_KEY.");
  return { origin:url.origin, local };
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
  const ai = aiEndpoint(env.OLLAMA_BASE_URL || "http://127.0.0.1:11434", env.OLLAMA_API_KEY || "");
  return { production, port, host:env.HOST || "0.0.0.0", publicOrigin, allowedHosts, dataDir, ai,
    backupDir:path.resolve(env.BACKUP_DIR || path.join(dataDir, "backups")),
    backupHours:integer(env,"BACKUP_INTERVAL_HOURS",24,1,168), backupRetention:integer(env,"BACKUP_RETENTION",14,1,365),
    aiConcurrency:integer(env,"AI_CONCURRENCY",1,1,4), aiQueueSize:integer(env,"AI_QUEUE_MAX",32,1,200), aiWaitMs:integer(env,"AI_QUEUE_WAIT_MS",30000,100,120000) };
}
function allowedOrigin(request, publicOrigin = process.env.PUBLIC_ORIGIN || "") {
  if (request.headers["sec-fetch-site"] === "cross-site") return false;
  if (!request.headers.origin) return true;
  const expected = publicOrigin ? new URL(publicOrigin).origin : `${request.socket.encrypted ? "https" : "http"}://${request.headers.host}`;
  return request.headers.origin === expected;
}
module.exports = {hostingConfig, loadLocalEnv, aiEndpoint, allowedOrigin};
