const test = require("node:test");
const assert = require("node:assert/strict");
const { postingKey, cleanJob, mergeJobs, filterJobs, companyFacets, companySelection, companySearchKey, canLoadMore } = require("./job-library");
test("job cards retain the applied checkbox without the applicant attribution banner",()=>{
  const source=require("node:fs").readFileSync(require.resolve("./app.js"),"utf8");
  const renderer=source.slice(source.indexOf("function renderJobSearchResults("),source.indexOf("function updateJobPagination("));
  assert.match(renderer,/data-applied-job=/);
  assert.match(renderer,/window\.jobLibrary\.isApplied\(state\) \? "checked"/);
  assert.match(renderer,/appliedTimeMarkup\(state\)/);
  assert.doesNotMatch(renderer,/already-applied-note|appliedName/);
  assert.match(source,/window\.jobLibrary\.isApplied\(record\) && !window\.confirm\(`Already applied/);
});
test("applied timestamps show only the stored date and local time, hiding missing and undone values",()=>{
  const vm=require("node:vm"),source=require("node:fs").readFileSync(require.resolve("./app.js"),"utf8");
  const context=vm.createContext({window:{jobLibrary:require("./job-library")},escapeHtml:value=>String(value).replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;"),
    Intl:{DateTimeFormat:function(_locale,options){return new Intl.DateTimeFormat("en-GB",{...options,timeZone:"Asia/Kolkata"});}}});
  vm.runInContext(source.slice(source.indexOf("function appliedTimeMarkup("),source.indexOf("function renderJobSearchResults(")),context);
  const record={status:"applied",appliedAt:"2026-10-16T12:04:05.000Z",appliedName:"Venkat"},html=context.appliedTimeMarkup(record);
  assert.match(html,/datetime="2026-10-16T12:04:05.000Z"/);assert.match(html,/16 Oct 2026/);assert.match(html,/05:34:05/);
  assert.doesNotMatch(html,/Venkat|Already applied/);
  assert.equal(context.appliedTimeMarkup({...record,status:"opened"}),"");
  for(const appliedAt of [undefined,null,"","invalid"])assert.equal(context.appliedTimeMarkup({...record,appliedAt}),"");
});
test("selected company paging remains available after the broad search ends and tracks each selection independently",()=>{
  const key=companySearchKey(["Microsoft","Google"]);
  assert.equal(key,companySearchKey([" google ","MICROSOFT"]));
  const search={searchId:"root",hasMore:false};
  assert.equal(canLoadMore(search,[]),false);
  assert.equal(canLoadMore(search,["Microsoft"]),true);
  search.companyContinuations={[key]:false};
  assert.equal(canLoadMore(search,["Google","Microsoft"]),false);
  assert.equal(canLoadMore(search,["Microsoft"]),true);
  assert.equal(canLoadMore(search,["Google","Microsoft"],"Remote"),true);
  search.resultLimitReached=true;
  assert.equal(canLoadMore(search,["Microsoft"]),false);
});
test("company selections support multiple employers and legacy single selections",()=>{
  assert.deepEqual(companySelection([" Microsoft ","GOOGLE","microsoft","",null]),["Microsoft","GOOGLE"]);
  assert.deepEqual(companySelection("Microsoft"),["Microsoft"]);
  assert.deepEqual(companySelection(undefined),[]);
  const jobs=[{company:"Microsoft",workMode:"Remote"},{company:"Google",workMode:"Hybrid"},{company:"Apple",workMode:"Remote"},{company:"Microsoft consultants",workMode:"Remote"}];
  assert.deepEqual(filterJobs(jobs,new Map(),"results","all",["microsoft","Google"]),jobs.slice(0,2));
  assert.deepEqual(filterJobs(jobs,new Map(),"results","Remote",["Microsoft","Google"]),[jobs[0]]);
  assert.deepEqual(filterJobs(jobs,new Map(),"results","all",[]),jobs);
});
test("company facets include all loaded employers with alphabetical names and counts",()=>{
  const jobs=[{company:"Microsoft"},{company:" Google "},{company:"microsoft"},{company:"Amazon.com"},{company:"Amazon Infosolution"},{company:""}];
  assert.deepEqual(companyFacets(jobs),[{name:"Amazon Infosolution",count:1},{name:"Amazon.com",count:1},{name:"Google",count:1},{name:"Microsoft",count:2}]);
});
test("company filtering is exact and composes with work mode and saved/applied views",()=>{
  const jobs=[{company:"Microsoft",url:"https://example.test/jobs/1",workMode:"Remote"},{company:"Microsoft consultants",url:"https://example.test/jobs/2",workMode:"Remote"},
    {company:"MICROSOFT",url:"https://example.test/jobs/3",workMode:"Hybrid"},{company:"Google",url:"https://example.test/jobs/4",workMode:"Remote"}];
  const records=new Map([[postingKey(jobs[0]),{saved:true,status:"applied"}]]);
  assert.deepEqual(filterJobs(jobs,records,"results","all"," microsoft "),[jobs[0],jobs[2]]);
  assert.deepEqual(filterJobs(jobs,records,"results","Remote","Microsoft"),[jobs[0]]);
  assert.deepEqual(filterJobs(jobs,records,"saved","all","Microsoft"),[jobs[0]]);
  assert.deepEqual(filterJobs(jobs,records,"applied","all","Google"),[]);
  assert.equal(filterJobs(jobs,records,"results","all","").length,4);
});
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
