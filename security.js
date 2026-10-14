function securityHeaders(response) {
  if(process.env.NODE_ENV === "production") response.setHeader("Strict-Transport-Security","max-age=31536000");
  response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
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

function requestError(status, message) { return Object.assign(new Error(message), { status }); }
async function readRawBody(request,limit=700000) {
  const chunks=[];
  let size=0;
  for await(const chunk of request){size+=Buffer.byteLength(chunk);if(size>limit)throw requestError(413,"Request body is too large.");chunks.push(Buffer.from(chunk));}
  return Buffer.concat(chunks);
}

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
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
        resolve(body);
      } catch { reject(requestError(400, "Send a valid JSON object.")); }
    });
    request.on("error", reject);
    request.on("aborted", () => reject(requestError(400, "Request was interrupted.")));
  });
}

module.exports = { securityHeaders, createRateLimiter, readJsonBody, readRawBody };
