const test = require("node:test");
const assert = require("node:assert/strict");
const { effectiveYears, matches, group } = require("./experience-options");
const { candidateSnapshot } = require("./job-fit");

test("experience overrides preserve exact months and fall back only when both fields are blank", () => {
  assert.equal(effectiveYears({}, 3.75), 3.75);
  assert.equal(effectiveYears({ experienceOverrideYears: "4", experienceOverrideMonths: "6" }, 3), 4.5);
  assert.equal(effectiveYears({ experienceOverrideYears: "0", experienceOverrideMonths: "0" }, 3), 0);
  assert.equal(effectiveYears({ experienceOverrideMonths: "6" }, 3), 0.5);
  assert.equal(effectiveYears({ experienceOverrideYears: "5" }, 3), 5);
  for (const months of ["12", "-1", "1.5", "oops"]) assert.throws(() => effectiveYears({ experienceOverrideMonths: months }));
  for (const years of ["100", "-1", "2.5"]) assert.throws(() => effectiveYears({ experienceOverrideYears: years }));
});
test("experience groups include lower boundaries and strictly exclude the upper boundary", () => {
  for (const label of ["3+ YOE", "4 YOE", "4.99 YOE", "3-10 YOE"]) assert.equal(matches(label, 4), true);
  for (const label of ["2+ YOE", "5 YOE", "5+ YOE", "6+ YOE", "", "Experience flexible"]) assert.equal(matches(label, 4), false);
  assert.equal(group("3+ YOE", 4), "lower");
  assert.equal(group("3.99 YOE", 4), "lower");
  assert.equal(group("4+ YOE", 4), "current");
  assert.equal(group("4.99 YOE", 4), "current");
  assert.equal(group("5 YOE", 4), null);
  assert.equal(matches("0 YOE", 0), true);
  assert.equal(matches("1 YOE", 0), false);
  assert.equal(group("0 YOE", 0), "current");
  assert.equal(group("3.5 YOE", 4.5), "lower");
  assert.equal(group("4.5 YOE", 4.5), "current");
  assert.equal(group("5.5 YOE", 4.5), null);
  assert.equal(matches("3 YOE", 4.5), false);
  assert.equal(matches("4 YOE", 4.5), true);
  assert.equal(matches("4 YOE", null), false);
});
test("AI and search share overridden experience without modifying dated work history", () => {
  const profile = { experiences: [{ startDate: "2020-01", endDate: "2022-01" }], experienceOverrideYears: "4", experienceOverrideMonths: "6" };
  const snapshot = candidateSnapshot(profile);
  assert.equal(snapshot.yearsOfExperience, 4.5);
  assert.equal(snapshot.experienceSource, "user override");
  assert.deepEqual(snapshot.experiences, [{ title: undefined, company: undefined, startDate: "2020-01", endDate: "2022-01", details: undefined }]);
});
