const test = require("node:test");
const assert = require("node:assert/strict");
const { assessmentKey } = require("./assessment-cache");
const { candidateSnapshot } = require("./job-fit");
const job = { title: "Engineer", company: "Example", roleDetails: "Python required", experienceDetails: "3+ years", requiredExperience: "3+ YOE" };
const profile = { technologies: "Python", experiences: [{ title: "Engineer", startDate: "2020-01", endDate: "2023-01" }] };

test("cache uses stable content rather than job IDs, URLs, or profile contact details", () => {
  const key = assessmentKey(job, candidateSnapshot(profile), "model-a");
  assert.equal(key.length, 64);
  assert.equal(key, assessmentKey({ ...job, id: "new-id", providerId: "new", url: "https://example.test/new", posted: "Today" },
    candidateSnapshot({ ...profile, firstName: "Different", email: "private@example.test", mobile: "123" }), "model-a"));
  assert.equal(key, assessmentKey({ company: job.company, ...job }, candidateSnapshot(profile), "model-a"));
});
test("resume, posting, effective experience and model changes invalidate the cache", () => {
  const candidate = candidateSnapshot(profile);
  const key = assessmentKey(job, candidate, "model-a", "local");
  for (const posting of [{ ...job, roleDetails: "Java required" }, { ...job, title: "Senior Engineer" }, { ...job, requiredExperience: "4+ YOE" }]) {
    assert.notEqual(key, assessmentKey(posting, candidate, "model-a", "local"));
  }
  assert.notEqual(key, assessmentKey(job, candidateSnapshot({ ...profile, technologies: "Java" }), "model-a", "local"));
  assert.notEqual(key, assessmentKey(job, candidateSnapshot({ ...profile, experienceOverrideYears: "5" }), "model-a", "local"));
  assert.notEqual(key, assessmentKey(job, candidate, "model-b", "local"));
  assert.notEqual(key, assessmentKey(job, candidate, "model-a", "other-endpoint"));
});
