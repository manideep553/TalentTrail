const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { readJsonBody, createRateLimiter, securityHeaders } = require("./security");
const { postingUrl } = require("./safe-links");

test("JSON requests reject wrong content types, invalid objects and oversized bodies", async () => {
  const request = (body, type = "application/json") => Object.assign(Readable.from([Buffer.from(body)]), { headers: { "content-type": type } });
  assert.deepEqual(await readJsonBody(request('{"name":"Taylor"}')), { name: "Taylor" });
  await assert.rejects(readJsonBody(request('{}', 'text/plain')), { status: 415 });
  await assert.rejects(readJsonBody(request('[]')), { status: 400 });
  await assert.rejects(readJsonBody(request('{broken')), { status: 400 });
  await assert.rejects(readJsonBody(request(JSON.stringify({ text: 'x'.repeat(700001) }))), { status: 413 });
});
test("unsafe external URL schemes and embedded credentials are blocked", () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,hello', '//example.com', 'https://user:pass@example.com', 'file:///etc/passwd']) assert.equal(postingUrl(url), '');
  assert.equal(postingUrl('https://example.com/jobs/123'), 'https://example.com/jobs/123');
});
test("rate limits separate callers and security headers block framing and inline scripts", () => {
  const allow = createRateLimiter();
  assert.equal(allow('a', 2, 60000), true);
  assert.equal(allow('a', 2, 60000), true);
  assert.equal(allow('a', 2, 60000), false);
  assert.equal(allow('b', 2, 60000), true);
  const headers = {};
  securityHeaders({ setHeader(key, value) { headers[key] = value; } });
  assert.equal(headers['X-Frame-Options'], 'DENY');
  assert.match(headers['Content-Security-Policy'], /script-src 'self'/);
  assert.doesNotMatch(headers['Content-Security-Policy'], /unsafe-inline|unsafe-eval|https:/);
  assert.equal(headers['Cache-Control'], 'no-store');
});
