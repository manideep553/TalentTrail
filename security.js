const { randomBytes, scrypt, timingSafeEqual } = require("node:crypto");

function securityHeaders(response) {
  const production = process.env.NODE_ENV === "production";
  if (production) response.setHeader("Strict-Transport-Security","max-age=31536000");
  response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" + (production ? "; upgrade-insecure-requests" : ""));
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), bluetooth=(), serial=(), hid=(), display-capture=(), browsing-topics=()");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  response.setHeader("Origin-Agent-Cluster", "?1");
  response.setHeader("X-Permitted-Cross-Domain-Policies", "none");
  response.setHeader("X-DNS-Prefetch-Control", "off");
  response.setHeader("Cache-Control", "no-store");
}

function createRateLimiter() {
  const entries = new Map();
  return function allow(key, limit, windowMs) {
    const now = Date.now();
    for (const [id, entry] of entries) if (entry.until <= now) entries.delete(id);
    let entry = entries.get(key);
    if (!entry) {
      if (entries.size >= 10000) return false;
      entry = { until: now + windowMs, count: 0 };
      entries.set(key, entry);
    }
    entry.count += 1;
    return entry.count <= limit;
  };
}

// Address used for rate limits. Behind a reverse proxy every socket comes from the proxy,
// so TRUST_PROXY_HOPS says how many trusted proxies append to X-Forwarded-For. The entry
// that many places from the right was written by a proxy we control and cannot be spoofed.
function clientAddress(request, hops = Number(process.env.TRUST_PROXY_HOPS || 0)) {
  const socketAddress = request.socket?.remoteAddress || "";
  if (!Number.isInteger(hops) || hops < 1) return socketAddress;
  const forwarded = String(request.headers?.["x-forwarded-for"] || "").split(",").map(part => part.trim()).filter(Boolean);
  const candidate = forwarded[forwarded.length - hops];
  return candidate && /^[0-9a-f.:]{3,45}$/i.test(candidate) ? candidate : socketAddress;
}

function requestError(status, message) { return Object.assign(new Error(message), { status }); }

function readJsonBody(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) {
    return Promise.reject(requestError(415, "Send JSON with Content-Type application/json."));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let rejected = false;
    request.on("data", chunk => {
      size += Buffer.byteLength(chunk);
      if (size > 700000) {
        rejected = true;
        reject(requestError(413, "Request is too large."));
      }
      if (!rejected) chunks.push(Buffer.from(chunk));
    });
    request.on("end", () => {
      if (rejected) return;
      try {
        // Keys that could alter object prototypes are refused outright.
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"), (key, value) => {
          if (key === "__proto__" || key === "constructor" || key === "prototype") throw new Error();
          return value;
        });
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
        resolve(body);
      } catch { reject(requestError(400, "Send a valid JSON object.")); }
    });
    request.on("error", reject);
    request.on("aborted", () => reject(requestError(400, "Request was interrupted.")));
  });
}


// ---- Passwords ----
// scrypt with N=2^15, r=8, p=3 (about 32 MB per check), one of the settings OWASP lists.
// Each account stores the settings its hash was made with, so older hashes still verify
// and are upgraded the next time that person signs in.
const currentKdf = "scrypt:15:8:3";
const legacyKdf = "scrypt:14:8:1";
function deriveKey(password, salt, kdf) {
  const [, logN, r, p] = /^scrypt:(\d+):(\d+):(\d+)$/.exec(kdf || legacyKdf) || [];
  if (!logN || Number(logN) < 14 || Number(logN) > 17) return Promise.reject(new Error("Unsupported password settings."));
  const N = 2 ** Number(logN);
  // Hashes made before this scheme used the password exactly as typed, so those are checked the same way.
  const text = kdf && kdf !== legacyKdf ? String(password).normalize("NFKC") : String(password);
  return new Promise((resolve, reject) => scrypt(text, salt, 64,
    { N, r: Number(r), p: Number(p), maxmem: 256 * N * Number(r) }, (error, key) => error ? reject(error) : resolve(key)));
}
async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return { salt, hash: (await deriveKey(password, salt, currentKdf)).toString("hex"), kdf: currentKdf };
}
// Always does the work of one hash, even for an unknown account, so timing does not reveal which emails exist.
async function verifyPassword(password, stored) {
  if (typeof password !== "string" || !password) password = "\u0000";
  const kdf = stored ? stored.kdf || legacyKdf : currentKdf;
  const actual = await deriveKey(password, stored?.salt || "missing-account-salt", kdf);
  const expected = Buffer.from(stored?.password_hash || "", "hex");
  const ok = Boolean(stored) && expected.length === actual.length && timingSafeEqual(actual, expected);
  return { ok, needsRehash: ok && kdf !== currentKdf };
}
const commonPasswords = new Set(("password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword1 12345678 123456789 1234567890 0123456789 " +
  "987654321 11111111 00000000 12341234 1q2w3e4r 1q2w3e4r5t 1qaz2wsx qwertyui qwerty123 qwerty1234 qwertyuiop asdfghjk asdfghjkl zxcvbnm1 " +
  "iloveyou iloveyou1 letmein1 letmein123 welcome1 welcome123 admin123 admin1234 administrator changeme changeme1 football1 baseball1 " +
  "superman1 sunshine1 princess1 trustno1 abc12345 abcd1234 abcdefgh a1b2c3d4 monkey123 dragon123 master123 michael1 jennifer1 " +
  "starwars1 whatever1 computer1 internet1 passpass testtest test1234 testing123 secret123 talenttrail talenttrail1 resume123 jobsearch1").split(" "));
// Returns a sentence explaining why the password is refused, or "" when it is acceptable.
function passwordProblem(password, { email = "", name = "" } = {}) {
  if (typeof password !== "string" || password.length < 8 || password.length > 128) return "Use a password between 8 and 128 characters.";
  const lower = password.toLowerCase();
  if (commonPasswords.has(lower) || /^(.)\1+$/.test(password) || /^(?:0123456789|1234567890|abcdefghijklmnopqrstuvwxyz)/.test(lower.padEnd(10, "~")) && lower.length <= 12) return "That password is too common. Choose one that is harder to guess.";
  const local = String(email).toLowerCase().split("@")[0];
  if ((local.length >= 4 && lower === local) || lower === String(email).toLowerCase() || (String(name).trim().length >= 4 && lower === String(name).trim().toLowerCase())) return "Do not use your name or email as the password.";
  return "";
}

module.exports = { securityHeaders, createRateLimiter, readJsonBody, clientAddress, hashPassword, verifyPassword, passwordProblem, currentKdf };
