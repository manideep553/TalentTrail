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
test("experience matching includes both YOE minus one and YOE plus one boundaries", () => {
  for (const label of ["3+ YOE", "4 YOE", "4.99 YOE", "5 YOE", "5+ YOE", "3-10 YOE"]) assert.equal(matches(label, 4), true);
  for (const label of ["2+ YOE", "2.99 YOE", "5.01 YOE", "6+ YOE"]) assert.equal(matches(label, 4), false);
  assert.equal(group("3+ YOE", 4), "lower");
  assert.equal(group("3.99 YOE", 4), "lower");
  assert.equal(group("4+ YOE", 4), "current");
  assert.equal(group("4.99 YOE", 4), "current");
  assert.equal(group("5 YOE", 4), "current");
  assert.equal(matches("0 YOE", 0), true);
  assert.equal(matches("1 YOE", 0), true);
  assert.equal(matches("1.01 YOE", 0), false);
  assert.equal(group("0 YOE", 0), "current");
  assert.equal(group("3.5 YOE", 4.5), "lower");
  assert.equal(group("4.5 YOE", 4.5), "current");
  assert.equal(group("5.5 YOE", 4.5), "current");
  assert.equal(matches("5.51 YOE", 4.5), false);
  assert.equal(matches("3 YOE", 4.5), false);
  assert.equal(matches("4 YOE", 4.5), true);
  assert.equal(matches("4 YOE", null), false);
});
test("unstated experience stays eligible without pretending its YOE is known", () => {
  for (const label of [undefined,null,"","Not specified","Experience flexible"]) {
    assert.equal(matches(label,11/12),true);
    assert.equal(group(label,11/12),"unspecified");
  }
  assert.equal(matches("1 YOE",11/12),true);
  assert.equal(matches("2 YOE",11/12),false);
  for (const years of [null,undefined,-1,NaN,Infinity,"1"]) assert.equal(matches("",years),false);
});
test("AI and search share overridden experience without modifying dated work history", () => {
  const profile = { experiences: [{ startDate: "2020-01", endDate: "2022-01" }], experienceOverrideYears: "4", experienceOverrideMonths: "6" };
  const snapshot = candidateSnapshot(profile);
  assert.equal(snapshot.yearsOfExperience, 4.5);
  assert.equal(snapshot.experienceSource, "user override");
  assert.deepEqual(snapshot.experiences, [{ title: undefined, company: undefined, startDate: "2020-01", endDate: "2022-01", details: undefined }]);
});
