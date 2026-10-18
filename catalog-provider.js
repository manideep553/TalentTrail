const { createHmac, timingSafeEqual } = require("node:crypto");

function createCatalogProvider(apiKey, fetchImpl = fetch) {
  let nextRequestAt = 0;
  async function call(route, body) {
    if (!apiKey) throw Object.assign(new Error("JobsPipe API key is not configured."), { code: "PROVIDER_KEY_MISSING" });
    const delay = Math.max(0,nextRequestAt-Date.now());
    if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
    nextRequestAt = Date.now()+600;
    let response;
    try { response = await fetchImpl(`https://api.jobspipe.dev/v1/${route}`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }); }
    catch { throw Object.assign(new Error("JobsPipe collection could not reach the provider."), { code: "PROVIDER_UNREACHABLE" }); }
    if (!response.ok) throw Object.assign(new Error(`JobsPipe collection returned HTTP ${response.status}.`), { code: `PROVIDER_${response.status}`, upstreamStatus: response.status });
    try { return await response.json(); } catch { throw Object.assign(new Error("JobsPipe collection returned invalid JSON."), { code: "PROVIDER_INVALID_JSON" }); }
  }
  return { async search(filters) {
    const data = await call("jobs/search", { ...filters, include_technologies: false });
    if (!Array.isArray(data.data)) throw Object.assign(new Error("JobsPipe collection returned invalid jobs."), { code: "PROVIDER_INVALID_JOBS" });
    if (data.data.length > filters.limit) throw Object.assign(new Error("JobsPipe exceeded the requested page limit."), { code: "PROVIDER_LIMIT_EXCEEDED" });
    const credits = data.metadata?.credits_charged;
    if (credits !== undefined && (!Number.isInteger(credits) || credits < 0 || credits > filters.limit)) throw Object.assign(new Error("Unexpected JobsPipe credit usage; collection stopped."), { code: "PROVIDER_INVALID_CREDITS" });
    return { jobs: data.data, cursor: typeof data.metadata?.next_cursor === "string" ? data.metadata.next_cursor : "", credits: credits ?? null };
  }, monitor: body => call("monitors", body), renew: id => call(`monitors/${encodeURIComponent(id)}/renew`, { expires_in_days: 90 }) };
}

function verifyWebhook(raw, headers, secret, now = Date.now()) {
  const timestamp = headers["x-jobspipe-timestamp"], signature = headers["x-jobspipe-signature"];
  if (!secret || typeof timestamp !== "string" || !/^\d+$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > 300 || typeof signature !== "string" || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.`).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, "hex"));
}
module.exports = { createCatalogProvider, verifyWebhook };
