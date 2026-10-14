const test = require("node:test");
const assert = require("node:assert/strict");
const { collectJobs } = require("./job-search");

test("broad searches read multiple pages and continue without restarting at page one", async () => {
  const calls = [];
  const fetchPage = async (query, options) => {
    calls.push(options.cursor);
    const number = Number(options.cursor || 1);
    return { jobs: [{ employer_name: "Example", job_title: `Engineer ${number}` }], cursor: number < 5 ? String(number + 1) : "" };
  };
  const plans = [{ company: "", query: "Engineer in India" }];
  const first = await collectJobs(plans, fetchPage);
  assert.equal(first.jobs.length, 2);
  assert.equal(first.continuations[0].cursor, "3");
  const second = await collectJobs(plans, fetchPage, first.continuations);
  assert.deepEqual(second.jobs.map(job => job.job_title), ["Engineer 3", "Engineer 4"]);
  const last = await collectJobs(plans, fetchPage, second.continuations);
  assert.equal(last.jobs.length, 1);
  assert.equal(last.continuations.length, 0);
  assert.deepEqual(calls, ["", "2", "3", "4", "5"]);
});

test("company-specific searches verify actual employer; broader results stay available", async () => {
  const result = await collectJobs([{ company: "Microsoft", query: "company query" }, { company: "", query: "broad query" }], async query => ({
    jobs: query === "company query" ? [
      { employer_name: "WillWare Technologies", job_title: "Microsoft Purview Developer" },
      { employer_name: "Microsoft Corporation India Pvt Ltd.", job_title: "Software Engineer" }
    ] : [{ employer_name: "Other", job_title: "Engineer" }], cursor: ""
  }));
  assert.deepEqual(result.jobs.map(job => job.employer_name), ["Microsoft Corporation India Pvt Ltd.", "Other"]);
  assert.equal(result.companySearches[0].completed, 1);
});
test("a missing preferred employer on page one can be found on a later cursor page", async () => {
  const calls = [];
  const result = await collectJobs([{ company: "Microsoft", query: "company query" }], async (query, options) => {
    calls.push(options);
    return options.cursor ? { jobs: [{ employer_name: "Microsoft" }], cursor: "" } : { jobs: [{ employer_name: "Unrelated" }], cursor: "next-page" };
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].cursor, "next-page");
  assert.equal(result.jobs[0].employer_name, "Microsoft");
});
test("failed company searches are reported rather than silently treated as no matches", async () => {
  const result = await collectJobs([{ company: "Microsoft", query: "company query" }, { company: "Google", query: "second query" }], async () => {
    throw Object.assign(new Error("Quota exceeded"), { upstreamStatus: 429 });
  });
  assert.equal(result.companySearches[0].failed, 1);
  assert.equal(result.companySearches[1].failed, 1);
  assert.equal(result.companySearches[0].completed, 0);
});
