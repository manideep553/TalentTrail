const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAccounts } = require("./accounts");
const { cleanStoredJob, searchStoredJobs, titleMatches } = require("./job-store");

const job = (id, title, extra = {}) => ({ id: `view-${id}`, providerId: id, title, company: "Acme", location: "Bengaluru, Karnataka, India", workMode: "Hybrid",
  roleDetails: "Build products with React and TypeScript.", postingTechnologies: [{ name: "React" }], postedAt: "2026-10-10", url: `https://jobs.example.test/${id}`,
  assessment: { verdict: "x" }, profileMatch: { score: 1 }, ...extra });
const plan = (extra = {}) => ({ titles: ["Frontend Developer"], technologies: [], countryCode: "IN", cities: [], state: "", remoteOnly: false, companies: [], ...extra });

test("stored postings keep posting facts and drop one person's results", () => {
  const clean = cleanStoredJob(job("1", "Frontend Engineer"));
  assert.equal(clean.providerId, "1");
  for (const key of ["id", "assessment", "profileMatch"]) assert.equal(key in clean, false, key);
  assert.equal(cleanStoredJob({ title: "No id", url: "https://x.test" }), null);
  assert.equal(cleanStoredJob(job("2", "Bad link", { url: "javascript:alert(1)" })), null);
});

test("a search over our own job table filters by title, place, company and technology", () => {
  assert.equal(titleMatches("Senior Front-End Engineer", ["Frontend Developer"]), true);
  assert.equal(titleMatches("Full Stack Developer", ["Fullstack Engineer"]), true);
  assert.equal(titleMatches("Backend Engineer", ["Frontend Developer"]), false);
  assert.equal(titleMatches("Accountant", ["Developer"]), false);
  const rows = [
    { countryCode: "IN", job: cleanStoredJob(job("1", "Senior Front-End Engineer")) },
    { countryCode: "IN", job: cleanStoredJob(job("2", "Backend Engineer")) },
    { countryCode: "US", job: cleanStoredJob(job("3", "Frontend Developer", { location: "Austin, Texas, United States", postedAt: "2026-10-12" })) },
    { countryCode: "IN", job: cleanStoredJob(job("4", "Frontend Developer", { company: "Globex", location: "Pune, Maharashtra, India", roleDetails: "Vue only.", postingTechnologies: [], postedAt: "2026-10-13" })) }
  ];
  const india = searchStoredJobs(rows, plan(), { country: "India" });
  assert.deepEqual(india.map(item => item.providerId), ["4", "1"]);
  assert.ok(india.every(item => item.id && item.technologyGroup === "all"));
  assert.notEqual(india[0].id, india[1].id);
  assert.deepEqual(searchStoredJobs(rows, plan({ countryCode: "US" }), { country: "United States" }).map(item => item.providerId), ["3"]);
  assert.deepEqual(searchStoredJobs(rows, plan({ state: "Maharashtra" }), { country: "India" }).map(item => item.providerId), ["4"]);
  assert.deepEqual(searchStoredJobs(rows, plan({ companies: ["Globex"] }), { country: "India" }).map(item => item.providerId), ["4"]);
  assert.deepEqual(searchStoredJobs(rows, plan({ remoteOnly: true }), { country: "India" }), []);
  // A detail left blank filters nothing.
  assert.equal(searchStoredJobs(rows, plan({ titles: [], countryCode: "" }), { country: "" }).length, 4);
  assert.deepEqual(searchStoredJobs(rows, plan({ titles: [] }), { country: "India" }).map(item => item.providerId).sort(), ["1", "2", "4"]);
  assert.equal(searchStoredJobs(rows, plan({ technologies: ["Rust"] }), { country: "India" }).find(item => item.providerId === "1").technologyGroup, "all");
  const grouped = searchStoredJobs(rows, plan({ technologies: ["React"] }), { country: "India" });
  assert.deepEqual(grouped.map(item => [item.providerId, item.technologyGroup]), [["4", "unspecified"], ["1", "matched"]]);
});

test("the job table stores each posting once by job id and refreshes it", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "job-store-"));
  const accounts = createAccounts({ directory, sendJson() {}, async readJsonBody() { return {}; } });
  try {
    assert.equal(accounts.storedJobCount(), 0);
    assert.equal(accounts.storeJobs([cleanStoredJob(job("1", "Frontend Engineer")), cleanStoredJob(job("2", "Backend Engineer"))], "in"), 2);
    accounts.storeJobs([cleanStoredJob(job("1", "Frontend Engineer II"))], "");
    assert.equal(accounts.storedJobCount(), 2);
    const rows = accounts.storedJobs();
    assert.deepEqual(rows.map(row => row.countryCode), ["IN", "IN"]);
    assert.ok(rows.some(row => row.job.title === "Frontend Engineer II"));
  } finally { accounts.close(); fs.rmSync(directory, { recursive: true, force: true }); }
});
