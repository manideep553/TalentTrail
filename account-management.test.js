const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { Readable } = require("node:stream");
const { createAccounts } = require("./accounts");
const { clientAddress } = require("./security");

function harness() {
  const directory = mkdtempSync(join(tmpdir(), "account-management-"));
  const accounts = createAccounts({ directory, sendJson(response, status, data) { response.status = status; response.data = data; },
    async readJsonBody(request) { let body = ""; for await (const chunk of request) body += chunk; return JSON.parse(body); } });
  const tokens = new Map();
  async function call(url, method = "GET", body = {}, cookie = "", address = "127.0.0.1") {
    const request = Readable.from([JSON.stringify(body)]);
    Object.assign(request, { url, method, headers: { host: "localhost:4173", cookie, "x-csrf-token": tokens.get(cookie) || "" }, socket: { remoteAddress: address } });
    const response = { headers: {}, setHeader(key, value) { this.headers[key] = value; } };
    await accounts.route(request, response, url.split("?")[0]);
    response.cookie = response.headers["Set-Cookie"]?.split(";")[0];
    if (response.cookie && response.data.csrfToken) tokens.set(response.cookie, response.data.csrfToken);
    return response;
  }
  return { accounts, call, close() { accounts.close(); rmSync(directory, { recursive: true, force: true }); } };
}
const register = (call, email, role = "customer") => call("/api/auth/register", "POST", { name: email, region: "India", email, role, password: "first-password-1" });
const login = (call, email, password, role = "customer", address) => call("/api/auth/login", "POST", { email, password, role }, "", address);

test("a half-typed profile email is stored without blocking the save, and limits name the field", async () => {
  const { call, close } = harness();
  try {
    const user = await register(call, "typing@example.test");
    const id = user.data.customers[0].id;
    const saved = await call(`/api/customers/${id}`, "PUT", { profile: { firstName: "A", lastName: "B", email: "priya@" } }, user.cookie);
    assert.equal(saved.status, 200);
    assert.equal(saved.data.customer.profile.email, "priya@");
    assert.equal(saved.data.customer.email, "typing@example.test");
    const tooLong = await call(`/api/customers/${id}`, "PUT", { profile: { mobile: "9".repeat(120) } }, user.cookie);
    assert.equal(tooLong.status, 400);
    assert.match(tooLong.data.error, /^Mobile is too long/);
    const badDate = await call(`/api/customers/${id}`, "PUT", { profile: { experiences: [{ title: "Dev", startDate: "Feb 23" }] } }, user.cookie);
    assert.equal(badDate.status, 400);
    const extra = await call(`/api/customers/${id}`, "PUT", { profile: { education: "B.Tech, 2019", certifications: "AWS", links: "https://github.com/a" } }, user.cookie);
    assert.equal(extra.data.customer.profile.education, "B.Tech, 2019");
  } finally { close(); }
});

test("passwords can be changed, other sessions end, and the keep-alive check stays light", async () => {
  const { call, close } = harness();
  try {
    const first = await register(call, "owner@example.test");
    const second = await login(call, "owner@example.test", "first-password-1");
    assert.equal((await call("/api/auth/password", "POST", { currentPassword: "wrong-password", newPassword: "second-password-2" }, first.cookie)).status, 403);
    assert.equal((await call("/api/auth/password", "POST", { currentPassword: "first-password-1", newPassword: "short" }, first.cookie)).status, 400);
    assert.equal((await call("/api/auth/password", "POST", { currentPassword: "first-password-1", newPassword: "second-password-2" }, first.cookie)).status, 200);
    assert.equal((await call("/api/customers", "GET", {}, second.cookie)).status, 401);
    assert.equal((await call("/api/customers", "GET", {}, first.cookie)).status, 200);
    assert.equal((await login(call, "owner@example.test", "first-password-1")).status, 401);
    assert.equal((await login(call, "owner@example.test", "second-password-2")).status, 200);
    const light = await call("/api/auth/session?light=1", "GET", {}, first.cookie);
    assert.equal(light.data.user.email, "owner@example.test");
    assert.deepEqual(light.data.customers, []);
    assert.equal((await call("/api/auth/session", "GET", {}, first.cookie)).data.customers.length, 1);
  } finally { close(); }
});

test("customers and whole accounts can be deleted, with every related record removed", async () => {
  const { call, close } = harness();
  try {
    const admin = await register(call, "admin@example.test", "business");
    const other = await register(call, "other@example.test", "business");
    const customer = (await call("/api/customers", "POST", { name: "Asha", email: "asha@example.test", region: "Pune" }, admin.cookie)).data.customer;
    const keep = (await call("/api/customers", "POST", { name: "Ravi", email: "ravi@example.test", region: "Pune" }, admin.cookie)).data.customer;
    const job = { title: "Engineer", company: "Acme", url: "https://example.test/jobs/1", postingTechnologies: [{ name: "React", slug: "react" }] };
    const record = await call(`/api/customers/${customer.id}/jobs`, "PUT", { job, saved: true, status: "applied" }, admin.cookie);
    assert.deepEqual(record.data.record.job.postingTechnologies, [{ name: "React", slug: "react" }]);
    assert.equal((await call(`/api/customers/${customer.id}`, "DELETE", {}, other.cookie)).status, 404);
    assert.equal((await call(`/api/customers/${customer.id}`, "DELETE", {}, admin.cookie)).status, 200);
    const listed = (await call("/api/customers", "GET", {}, admin.cookie)).data.customers;
    assert.deepEqual(listed.map(item => item.id), [keep.id]);
    assert.equal((await call(`/api/customers/${customer.id}/jobs`, "GET", {}, admin.cookie)).status, 404);

    await call("/api/employees", "POST", { name: "Emp", email: "emp@example.test", password: "employee-password-1" }, admin.cookie);
    const employeeId = (await call("/api/employees", "GET", {}, admin.cookie)).data.employees[0].id;
    assert.equal((await call(`/api/employees/${employeeId}`, "PUT", { password: "reset-password-9" }, admin.cookie)).status, 200);
    const employee = await login(call, "emp@example.test", "reset-password-9", "business");
    assert.equal(employee.status, 200);
    assert.equal((await call("/api/auth/account", "DELETE", { password: "reset-password-9" }, employee.cookie)).status, 403);
    assert.equal((await call(`/api/customers/${keep.id}`, "DELETE", {}, employee.cookie)).status, 403);
    assert.equal((await call("/api/auth/account", "DELETE", { password: "nope-nope-nope" }, admin.cookie)).status, 403);
    assert.equal((await call("/api/auth/account", "DELETE", { password: "first-password-1" }, admin.cookie)).status, 200);
    assert.equal((await login(call, "admin@example.test", "first-password-1", "business")).status, 401);
    assert.equal((await login(call, "emp@example.test", "reset-password-9", "business")).status, 401);
    assert.equal((await call("/api/customers", "GET", {}, other.cookie)).status, 200);

    const person = await register(call, "person@example.test");
    assert.equal((await call(`/api/customers/${person.data.customers[0].id}`, "DELETE", {}, person.cookie)).status, 403);
    assert.equal((await call("/api/auth/account", "DELETE", { password: "first-password-1" }, person.cookie)).status, 200);
    assert.equal((await register(call, "person@example.test")).status, 200);
  } finally { close(); }
});

test("sign-in lockouts follow the visitor's address, including behind a trusted proxy", async () => {
  const { call, close } = harness();
  try {
    await register(call, "victim@example.test");
    for (let attempt = 0; attempt < 8; attempt++) assert.equal((await login(call, "victim@example.test", "wrong-password", "customer", "203.0.113.9")).status, 401);
    assert.equal((await login(call, "victim@example.test", "first-password-1", "customer", "203.0.113.9")).status, 429);
    assert.equal((await login(call, "victim@example.test", "first-password-1", "customer", "198.51.100.7")).status, 200);
  } finally { close(); }
  const request = { socket: { remoteAddress: "10.0.0.2" }, headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9" } };
  assert.equal(clientAddress(request, 0), "10.0.0.2");
  assert.equal(clientAddress(request, 1), "203.0.113.9");
  assert.equal(clientAddress(request, 2), "6.6.6.6");
  assert.equal(clientAddress({ socket: { remoteAddress: "10.0.0.2" }, headers: { "x-forwarded-for": "not an address" } }, 1), "10.0.0.2");
  assert.equal(clientAddress({ socket: { remoteAddress: "10.0.0.2" }, headers: {} }, 1), "10.0.0.2");
});
