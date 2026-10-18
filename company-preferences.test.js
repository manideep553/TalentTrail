const test = require("node:test");
const assert = require("node:assert/strict");
const { parseCompanies, prioritizeJobs, companyMatches, companySearchName } = require("./company-preferences");

test("company preferences preserve priority, remove duplicates and support international names", () => {
  assert.deepEqual(parseCompanies(" Google \nMicrosoft\ngoogle Inc.\n\n腾讯"), ["Google", "Microsoft", "腾讯"]);
  assert.equal(parseCompanies(["a", "b", "c", "d", "e", "f"]).length, 5);
});

test("Microsoft legal/regional names match, but Microsoft product consultants do not", () => {
  for (const name of ["Microsoft", "Microsoft Corp", "Microsoft Corporation India Pvt Ltd.", "Microsoft India Private Limited"]) {
    assert.equal(companyMatches(name, "microsoft"), true, name);
  }
  for (const name of ["Microsoft Partner Consulting", "Microsoft Solutions Recruitment", "WillWare Technologies", "Artic Consulting"]) {
    assert.equal(companyMatches(name, "Microsoft"), false, name);
  }
  assert.equal(companyMatches("Tata Consultancy Services Limited", "TCS"), true);
  assert.equal(companySearchName("TCS"), "Tata Consultancy Services");
  assert.deepEqual(parseCompanies(["TCS", "Tata Consultancy Services"]), ["TCS"]);
});
test("Amazon.com matches Amazon, but Amazon-branded unrelated companies do not",()=>{
  for(const name of ["Amazon","Amazon.com","Amazon.com, Inc."]) assert.equal(companyMatches(name,"Amazon"),true);
  for(const name of ["AMAZON INFOSOLUTION PVT LTD","Amazon consultants","Amazon Partner Recruiting"]) assert.equal(companyMatches(name,"Amazon"),false);
  assert.deepEqual(parseCompanies(["Amazon","Amazon.com"]),["Amazon"]);
});

test("preferred employers come first in order; unrelated names and ordinary jobs retain their order", () => {
  const jobs = [
    { company: "Other", title: "A" },
    { company: "Microsoft Corporation", title: "B" },
    { company: "Google India", title: "C" },
    { company: "Metaverse", title: "D" },
    { company: "Google LLC", title: "E" },
    { company: "Meta Platforms", title: "F" }
  ];
  const ranked = prioritizeJobs(jobs, ["Google", "Meta", "Microsoft"]);
  assert.deepEqual(ranked.map(job => job.title), ["C", "E", "F", "B", "A", "D"]);
  assert.equal(ranked[0].companyPriority, 1);
  assert.equal(ranked[4].companyPriority, null);
  assert.deepEqual(prioritizeJobs(jobs, []).map(job => job.title), jobs.map(job => job.title));
  assert.equal(jobs[0].companyPriority, undefined);
});
