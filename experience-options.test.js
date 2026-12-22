const test = require("node:test");
const assert = require("node:assert/strict");
const { effectiveYears, matches, group } = require("./experience-options");
const { candidateSnapshot } = require("./job-review");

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
  for (const label of ["3+ YOE", "4 YOE", "4.99 YOE", "3-10 YOE", "2+ YOE", "0 YOE"]) assert.equal(matches(label, 4), true);
  for (const label of ["5 YOE", "5+ YOE", "6+ YOE"]) assert.equal(matches(label, 4), false);
  for (const label of ["", "Experience flexible"]) assert.equal(group(label, 4), "unstated");
  assert.equal(group("3+ YOE", 4), "lower");
  assert.equal(group("1 YOE", 8), "lower");
  assert.equal(group("3.99 YOE", 4), "lower");
  assert.equal(group("4+ YOE", 4), "current");
  assert.equal(group("4.99 YOE", 4), "current");
  assert.equal(group("5 YOE", 4), null);
  assert.equal(group("0 YOE", 0), "current");
  assert.equal(group("", 0), "unstated");
  assert.equal(matches("1 YOE", 0), false);
  assert.equal(group("3.5 YOE", 4.5), "lower");
  assert.equal(group("4.5 YOE", 4.5), "current");
  assert.equal(group("5.5 YOE", 4.5), null);
  assert.equal(matches("4 YOE", null), false);
});
test("AI and search share overridden experience without modifying dated work history", () => {
  const profile = { experiences: [{ startDate: "2020-01", endDate: "2022-01" }], experienceOverrideYears: "4", experienceOverrideMonths: "6" };
  const snapshot = candidateSnapshot(profile);
  assert.equal(snapshot.yearsOfExperience, 4.5);
  assert.equal(snapshot.experienceSource, "user override");
  assert.deepEqual(snapshot.experiences, [{ title: undefined, company: undefined, startDate: "2020-01", endDate: "2022-01", details: undefined }]);
});

test("total experience counts overlapping roles once and ignores invalid or future ranges", () => {
  const { totalMonths, formatMonths, formatYears } = require("./experience-options");
  const now = new Date(2026, 11, 1);
  assert.equal(totalMonths([{ startDate: "2023-02", endDate: "" }, { startDate: "2021-01", endDate: "2023-03" }], now), 71);
  assert.equal(totalMonths([{ startDate: "2024-05", endDate: "2024-01" }], now), null);
  assert.equal(totalMonths([{ startDate: "2027-01", endDate: "" }], now), null);
  assert.equal(totalMonths([{ startDate: "", endDate: "2024-01" }], now), null);
  assert.equal(formatMonths(71), "5 years 11 months");
  assert.equal(formatMonths(13), "1 year 1 month");
  assert.equal(formatMonths(12), "1 year");
  assert.equal(formatMonths(0), "Less than 1 month");
  assert.equal(formatYears(4.916666666666667), "4.9");
  assert.equal(formatYears(5), "5");
});

test("experience label is read only from phrases about the applicant", () => {
  const { estimateLabel } = require("./experience-options");
  assert.equal(estimateLabel("Founded 15 years ago, we build tools. Requires 3 years of experience with React."), "3+ YOE");
  assert.equal(estimateLabel("For over 20 years we have served customers. Join us."), "");
  assert.equal(estimateLabel("Minimum 5+ years in backend development."), "5+ YOE");
  assert.equal(estimateLabel("3-5 years of experience"), "3-5 YOE");
  assert.equal(estimateLabel("2 to 4 yrs hands-on with Java"), "2-4 YOE");
  assert.equal(estimateLabel("A 4 year degree is preferred."), "");
  assert.equal(estimateLabel("Build great software with us."), "");
});
