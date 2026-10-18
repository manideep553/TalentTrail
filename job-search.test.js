const test = require("node:test");
const assert = require("node:assert/strict");
const { collectJobs, collectMatchingJobs } = require("./job-search");
const { searchTechnologyBatch, technologySearchPlans } = require("./jobspipe");
const { resolveGeography } = require("./locations");

test("company batches collect fifty new eligible postings, not fifty duplicates or rejected matches",async()=>{
  const initial=Array.from({length:25},(_,i)=>({providerId:String(i),company:"Microsoft",years:3,url:`https://example.test/jobs/${i}`}));
  let calls=0;
  const result=await collectMatchingJobs({initial,pending:[{cursor:"0"}],target:50,batchSize:50,maxRounds:40,
    normalize:job=>job,accept:job=>job.company==="Microsoft",eligible:job=>job.years===3,
    fetchPage:async(pending,limit)=>{
      assert.equal(limit,50);calls++;
      const offset=Number(pending[0].cursor),jobs=Array.from({length:50},(_,i)=>({providerId:String(offset+i),url:`https://example.test/jobs/${offset+i}`,company:offset+i===30 ? "Unrelated" : "Microsoft",years:offset+i===31 ? 8 : 3}));
      return {jobs,pending:offset<100 ? [{cursor:String(offset+50)}] : []};
    }});
  assert.equal(calls,2);assert.ok(result.jobs.filter(job=>job.years===3).length-initial.length>=50);
  assert.ok(result.jobs.every(job=>job.company==="Microsoft"));
  assert.equal(new Set(result.jobs.map(job=>job.url)).size,result.jobs.length);
});

test("400 eligible jobs are collected across plan-capped technology streams before pagination", async () => {
  const plans=technologySearchPlans({title:"Engineer",technologies:["React"]},resolveGeography({countryCode:"IN"}));
  let calls=0;
  const result=await collectMatchingJobs({pending:plans.map((_,planIndex)=>({planIndex,cursor:""})),
    normalize:({job,group})=>({...job,url:`https://example.test/jobs/${job.id}`,technologyGroup:group}),eligible:job=>job.years===3,
    fetchPage:(pending,limit)=>searchTechnologyBatch("fixture",plans,{pending,limit},async(_url,options)=>{
      calls++;
      const filters=JSON.parse(options.body), offset=Number(filters.cursor || 0), matched=Boolean(filters.description_or);
      return Response.json({data:Array.from({length:25},(_,i)=>({id:`${matched}-${offset+i}`,years:offset<100 ? 7 : 3,technologies:matched?[{name:"React"}]:[]})),metadata:{next_cursor:String(offset+25)}});
    })});
  assert.equal(result.jobs.filter(job=>job.years===3).length,400);
  assert.equal(calls,24);
  assert.equal(result.jobs.filter(job=>job.technologyGroup==="matched").length,300);
  assert.equal(new Set(result.jobs.map(job=>job.url)).size,600);
  assert.deepEqual(result.pending,[{planIndex:0,cursor:"300"},{planIndex:1,cursor:"300"}]);
});

test("large batches deduplicate canonical URLs and provider IDs, including previous results", async () => {
  const first={providerId:"one",url:"https://example.test/jobs/one"};
  let calls=0;
  const result=await collectMatchingJobs({initial:[first],pending:[{planIndex:0,cursor:""}],eligible:()=>true,normalize:row=>row,
    fetchPage:async()=>{calls++;return {jobs:[{...first,providerId:"other",url:first.url+"?utm_source=test"},{...first,url:"https://another.test/jobs/one"},
      ...Array.from({length:400},(_,i)=>({providerId:String(i+2),url:`https://example.test/jobs/${i+2}`}))],pending:[]};}});
  assert.equal(result.jobs.length,401);assert.equal(calls,1);assert.equal(result.pending.length,0);
});

test("exhausted, stalled and failed providers preserve partial jobs without looping", async () => {
  const job={url:"https://example.test/jobs/one"};
  const options={pending:[{planIndex:0,cursor:"next"}],eligible:()=>true,normalize:row=>row};
  const exhausted=await collectMatchingJobs({...options,fetchPage:async()=>({jobs:[job],pending:[]})});
  assert.equal(exhausted.jobs.length,1);assert.equal(exhausted.pending.length,0);
  const stalled=await collectMatchingJobs({...options,fetchPage:async()=>({jobs:[job],pending:options.pending})});
  assert.match(stalled.warning,/did not advance/);
  const failed=await collectMatchingJobs({...options,initial:[job],fetchPage:async()=>{throw new Error("Provider rate limit");}});
  assert.equal(failed.jobs.length,1);assert.match(failed.warning,/rate limit/);assert.deepEqual(failed.pending,options.pending);
  const timedOut=await collectMatchingJobs({...options,initial:[job],deadline:0,fetchPage:()=>{throw new Error("Should not fetch");}});
  assert.match(timedOut.warning,/time limit/);assert.deepEqual(timedOut.pending,options.pending);
});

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
