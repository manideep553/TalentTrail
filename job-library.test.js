const test = require("node:test");
const assert = require("node:assert/strict");
const { postingKey, cleanJob, mergeJobs, filterJobs } = require("./job-library");
test("personal progress counts only the supplied customer's records and current stages", () => {
  const { progress } = require("./job-library");
  const records = [{saved:true,status:"applied"},{saved:true,hidden:true,status:"interview"},{status:"offer"},{status:"rejected"},{status:"opened"}];
  assert.deepEqual(progress(records), {saved:2,hidden:1,opened:1,applied:1,interview:1,offer:1,rejected:1});
  records[0].status = "interview";
  assert.equal(progress(records).applied, 0);
  assert.equal(progress(records).interview, 2);
  assert.deepEqual(progress([]), {saved:0,hidden:0,opened:0,applied:0,interview:0,offer:0,rejected:0});
});
test("applied jobs survive searches independently of saved and hidden flags", () => {
  const records = new Map(["opened", "applied", "interview", "offer", "rejected"].map(status => {
    const job = { title:status, company:"Example", url:`https://example.test/jobs/${status}`, workMode:"Remote" };
    return [postingKey(job), { key:postingKey(job), job, status, saved:false, hidden:status === "rejected" }];
  }));
  let jobs = mergeJobs([], records);
  assert.deepEqual(filterJobs(jobs, records, "applied").map(job=>job.title), ["applied", "interview", "offer", "rejected"]);
  assert.equal(filterJobs(jobs, records, "applied", "Hybrid").length, 0);
  records.get("https://example.test/jobs/applied").status = "opened";
  jobs = mergeJobs(jobs, records);
  assert.deepEqual(filterJobs(jobs, records, "applied").map(job=>job.title), ["interview", "offer", "rejected"]);
});
test("posting keys survive searches and strip tracking without discarding posting IDs", () => {
  assert.equal(postingKey({url:"https://example.test/jobs/1?utm_source=test&jk=123#top"}), "https://example.test/jobs/1?jk=123");
  assert.equal(postingKey({url:"javascript:alert(1)"}), "");
  assert.throws(()=>cleanJob({url:"https://example.test/jobs/1"}));
  assert.throws(()=>cleanJob({url:"javascript:alert(1)",title:"Engineer",company:"Example"}));
});
test("saved and hidden postings remain available across searches without duplicates", () => {
  const old={title:"Old",company:"Example",url:"https://example.test/jobs/old",workMode:"Remote"};
  const next={title:"New",company:"Example",url:"https://example.test/jobs/new",workMode:"Hybrid"};
  const records=new Map([[postingKey(old),{key:postingKey(old),job:old,saved:true,hidden:false}]]);
  const all=mergeJobs([next],records);
  assert.equal(all.length,2);
  assert.deepEqual(filterJobs(all,records).map(job=>job.title),["New"]);
  assert.deepEqual(filterJobs(all,records,"saved").map(job=>job.title),["Old"]);
  assert.equal(mergeJobs([old],records).length,1);
  records.get(postingKey(old)).hidden=true;
  assert.equal(filterJobs(all,records,"saved").length,0);
  assert.equal(filterJobs(all,records,"hidden").length,1);
  assert.equal(filterJobs(all,records,"hidden","Hybrid").length,0);
});
