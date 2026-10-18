const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("grouped backend batches provider pages and keeps cursor, employer validation and deduplication", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "grouped-jobs-"));
  const log = path.join(directory, "requests.jsonl");
  const aiLog = path.join(directory, "ai.log");
  const port = 4217;
  const start = () => spawn(process.execPath, ["-r", path.join(__dirname, "test-fixtures/grouped-jobspipe.cjs"), "server.js"], {
    cwd: __dirname, env: { ...process.env, BILLING_ENFORCED:"0", PORT: String(port), AUTO_START_OLLAMA: "0", APP_DATA_DIR: directory, JOBSPIPE_API_KEY: "fixture", TEST_PROVIDER_LOG: log, TEST_AI_LOG: aiLog, OLLAMA_MODEL: "fixture-model" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let child = start();
  const ready = () => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Test server did not start")), 10000);
      child.stdout.on("data", value => { if (value.toString().includes("running at")) { clearTimeout(timer); resolve(); } });
      child.once("exit", code => { clearTimeout(timer); reject(new Error(`Test server exited ${code}`)); });
    });
  try {
    await ready();
    const base = `http://127.0.0.1:${port}`;
    const auth = await fetch(`${base}/api/auth/register`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Test", email: "grouped@example.test", role: "customer", region: "India", password: "test-password-123" }) });
    assert.equal(auth.status, 200);
    const account = await auth.json();
    const customerId = account.customers[0].id;
    const headers = { Cookie: auth.headers.get("set-cookie").split(";")[0] };
    const query = new URLSearchParams({ countryCode: "IN", preferredCompaniesOnly: "true", cities: JSON.stringify([{ name: "Hyderabad", stateCode: "TG" }, { name: "Bengaluru", stateCode: "KA" }]) });
    query.set("customerId", customerId);
    query.set("yearsOfExperience", "3");
    query.append("technologies", "ReactJS");
    query.append("technologies", "Spring Boot");
    query.append("technologies", "Built React applications and guided developers through architecture and code reviews while improving onboarding time and delivering reliable user interfaces across the platform.");
    const savedUrl = `${base}/api/jobs/saved?customerId=${customerId}`;
    assert.equal((await (await fetch(savedUrl, { headers })).json()).search, null);
    assert.equal((await fetch(savedUrl)).status, 401);
    for (const title of ["Software Engineer", "Frontend Developer", "Full Stack Developer"]) query.append("titles", title);
    for (const company of ["Microsoft", "Google"]) query.append("preferredCompanies", company);
    const invalidTitleQuery=new URLSearchParams(query);
    invalidTitleQuery.delete("titles");
    invalidTitleQuery.append("titles","Connected user-facing Visual Builder/JET components to scalable backend services and optimized complex data fetching workflows.");
    const invalidTitleResponse=await fetch(`${base}/api/jobs?${invalidTitleQuery}`,{headers});
    assert.equal(invalidTitleResponse.status,400);
    assert.match((await invalidTitleResponse.json()).error,/short job title/);
    assert.equal(fs.existsSync(log),false);
    const first = await (await fetch(`${base}/api/jobs?${query}`, { headers })).json();
    assert.equal(first.ok, true);
    assert.equal(first.jobs.length, 5);
    assert.equal(first.jobs.find(job=>job.providerId==="1").salary,"INR 18,00,000 - 24,00,000 a year");
    assert.ok(first.jobs.some(job=>job.salary===""));
    assert.equal(first.hasMore, false);
    assert.equal(first.technologyStage,"combined");
    assert.deepEqual(first.technologyCounts,{matched:3,unspecified:2});
    assert.equal(new Set(first.jobs.map(job=>job.url)).size,5);
    assert.ok(first.jobs.every(job=>Number.isFinite(job.matchScore.percentage)));
    assert.ok(first.jobs.every((job,index)=>index===0 || first.jobs[index-1].matchScore.percentage>=job.matchScore.percentage));
    let requests = fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(requests.length, 4);
    assert.equal(requests[0].limit, 200);
    assert.deepEqual(requests[0].order_by,[{field:"posted_at",desc:true}]);
    assert.deepEqual(requests[0].city_or, ["Hyderabad", "Bengaluru"]);
    assert.deepEqual(requests[0].company_name_or, ["Microsoft", "Google"]);
    assert.ok(requests[0].job_title_or.includes("Front-End Engineer"));
    assert.deepEqual(requests[0].description_or, ["React", "ReactJS", "React.js", "Spring Boot", "SpringBoot"]);
    assert.equal(requests[0].include_technologies, true);
    assert.ok(first.jobs.every(job => ["matched","unspecified"].includes(job.technologyGroup)));
    assert.ok(requests.some(request=>request.description_not));
    const reviewResponse = await fetch(`${base}/api/job-fit`, { method: "POST", headers: { ...headers, "Content-Type": "application/json", "X-CSRF-Token": account.csrfToken },
      body: JSON.stringify({ searchId: first.searchId, jobId: first.jobs[0].id }) });
    const review = await reviewResponse.json();
    assert.equal(reviewResponse.status, 200);
    first.jobs[0].assessment = review.assessment;
    assert.equal(fs.readFileSync(aiLog, "utf8").trim().split("\n").length, 1);
    child.kill();
    await new Promise(resolve => child.once("exit", resolve));
    child = start();
    await ready();
    const restored = await (await fetch(savedUrl, { headers })).json();
    assert.deepEqual(restored.search, first);
    assert.equal(fs.readFileSync(log, "utf8").trim().split("\n").length, 4);
    // Keep the browser's old continuation, but lose every in-memory session again.
    child.kill();
    await new Promise(resolve => child.once("exit", resolve));
    child = start();
    await ready();
    const next = await (await fetch(`${base}/api/jobs?continuation=${first.searchId}`, { headers })).json();
    assert.equal(next.ok, true);
    assert.equal(next.jobs.length, 5);
    assert.equal(next.hasMore, false);
    assert.equal(next.jobs[0].id, first.jobs[0].id);
    requests = fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
    assert.equal(requests.length, 4);
    assert.ok(requests.some(request=>request.cursor==="opaque-second-page"));
    assert.ok(requests.every(request=>JSON.stringify(request.job_title_or)===JSON.stringify(requests[0].job_title_or)));
    assert.deepEqual((await (await fetch(savedUrl, { headers })).json()).search, next);
    const supplemental = await (await fetch(`${base}/api/jobs?continuation=${first.searchId}`, { headers })).json();
    assert.equal(supplemental.ok, true);
    assert.equal(supplemental.jobs.length, 5);
    assert.equal(supplemental.hasMore, false);
    assert.equal(supplemental.technologyStage, "combined");
    assert.deepEqual(supplemental.technologyCounts, { matched: 3, unspecified: 2 });
    assert.ok(supplemental.warning.includes("omitted technology data"));
    child.kill();
    await new Promise(resolve => child.once("exit", resolve));
    child = start();
    await ready();
    const completed = await (await fetch(`${base}/api/jobs?continuation=${first.searchId}`, { headers })).json();
    assert.equal(completed.jobs.length, 5);
    assert.equal(completed.hasMore, false);
    assert.deepEqual(completed.technologyCounts, { matched: 3, unspecified: 2 });
    assert.deepEqual(completed.jobs.map(job => job.technologyGroup), ["matched", "matched", "matched", "unspecified", "unspecified"]);
    requests = fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse);
    const broad=requests.find(request=>request.description_not && !request.cursor);
    assert.deepEqual(broad.description_not, requests[0].description_or);
    assert.equal(broad.include_technologies,true);
    assert.ok(requests.some(request=>request.cursor==="opaque-unspecified-page"));
    const exhausted = await (await fetch(`${base}/api/jobs?continuation=${first.searchId}`, { headers })).json();
    assert.deepEqual(exhausted, completed);
    assert.equal(fs.readFileSync(log, "utf8").trim().split("\n").length, 4);
    const replacement = await (await fetch(`${base}/api/jobs?${query}`, { headers })).json();
    assert.notEqual(replacement.searchId, first.searchId);
    assert.notEqual(replacement.jobs[0].id, first.jobs[0].id);
    assert.deepEqual(replacement.jobs[0].assessment, review.assessment);
    const reused = await (await fetch(`${base}/api/job-fit`, { method: "POST", headers: { ...headers, "Content-Type": "application/json", "X-CSRF-Token": account.csrfToken },
      body: JSON.stringify({ searchId: replacement.searchId, jobId: replacement.jobs[0].id }) })).json();
    assert.deepEqual(reused.assessment, review.assessment);
    assert.equal(fs.readFileSync(aiLog, "utf8").trim().split("\n").length, 1);
    assert.deepEqual((await (await fetch(savedUrl, { headers })).json()).search, replacement);
    const excludedQuery = new URLSearchParams(query);
    excludedQuery.set("yearsOfExperience", "7");
    const excluded = await (await fetch(`${base}/api/jobs?${excludedQuery}`, { headers })).json();
    assert.equal(excluded.ok, true);
    assert.equal(excluded.jobs.length, 0);
    assert.equal(excluded.relaxedExperienceFilter, false);
    const customerBefore = (await (await fetch(`${base}/api/customers/${customerId}`, {headers})).json()).customer;
    const versionResponse = await fetch(`${base}/api/customers/${customerId}/resume-versions`, {method:"POST",headers:{...headers,"Content-Type":"application/json","X-CSRF-Token":account.csrfToken},body:JSON.stringify({name:"Cloud",expectedRevision:customerBefore.revision})});
    assert.equal(versionResponse.status,201);
    const version = await versionResponse.json();
    assert.equal((await (await fetch(savedUrl,{headers})).json()).search,null);
    assert.equal((await fetch(`${base}/api/jobs?continuation=${replacement.searchId}`,{headers})).status,410);
    assert.equal((await fetch(`${base}/api/job-fit`,{method:"POST",headers:{...headers,"Content-Type":"application/json","X-CSRF-Token":account.csrfToken},body:JSON.stringify({searchId:replacement.searchId,jobId:replacement.jobs[0].id})})).status,410);
    const staleQuery = new URLSearchParams(query);
    staleQuery.set("resumeVersionId","default");
    assert.equal((await fetch(`${base}/api/jobs?${staleQuery}`,{headers})).status,409);
    const currentQuery = new URLSearchParams(query);
    currentQuery.set("resumeVersionId",version.customer.resumeVersionId);
    const versionSearch = await (await fetch(`${base}/api/jobs?${currentQuery}`,{headers})).json();
    assert.equal(versionSearch.ok,true);
    assert.notEqual((await (await fetch(savedUrl,{headers})).json()).search,null);
    for (const [years, expectedCount] of [[2,5],[4,5],[1.99,0],[4.01,0]]) {
      const boundaryQuery = new URLSearchParams(currentQuery);
      boundaryQuery.set("yearsOfExperience", String(years));
      const response = await fetch(`${base}/api/jobs?${boundaryQuery}`, {headers});
      const result = await response.json();
      assert.equal(response.status,200);
      assert.equal(result.jobs.length,expectedCount,`Three-year posting compared with ${years} YOE`);
      assert.deepEqual(result.experienceRange,{min:Math.max(0,years-1),max:years+1});
    }
    // Development searches stay available beyond the normal 20-request window.
    for (let index = 0; index < 25; index += 1) {
      const response = await fetch(`${base}/api/jobs?${currentQuery}`, {headers});
      const result = await response.json();
      assert.equal(response.status,200,`Development search ${index + 1}: ${result.error || ""}`);
      assert.equal(result.ok,true);
    }
    assert.equal((await fetch(`${base}/api/jobs?${currentQuery}`)).status,401);
    const localBilling = await (await fetch(`${base}/api/billing`,{headers})).json();
    assert.equal(localBilling.enforced,false);
    assert.equal(localBilling.usage.used,0);
    const adminResponse = await fetch(`${base}/api/auth/register`, {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"HTTP Admin",email:"http-admin@example.test",password:"test-password-123",role:"business"})});
    const adminAccount = await adminResponse.json();
    const adminHeaders = {Cookie:adminResponse.headers.get("set-cookie").split(";")[0],"Content-Type":"application/json","X-CSRF-Token":adminAccount.csrfToken};
    assert.equal((await fetch(`${base}/api/employees`,{headers:adminHeaders})).status,200);
    const employeeResponse = await fetch(`${base}/api/employees`,{method:"POST",headers:adminHeaders,body:JSON.stringify({name:"HTTP Employee",email:"http-employee@example.test",password:"employee-password-123"})});
    assert.equal(employeeResponse.status,201);
    const employeeAccount = await employeeResponse.json();
    const employeeLogin = await fetch(`${base}/api/auth/login`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:"http-employee@example.test",password:"employee-password-123",role:"business"})});
    assert.equal(employeeLogin.status,200);
    const employeeCookie = employeeLogin.headers.get("set-cookie").split(";")[0];
    assert.equal((await fetch(`${base}/api/employees`,{headers:{Cookie:employeeCookie}})).status,403);
    assert.equal((await fetch(`${base}/api/employees/${employeeAccount.employee.id}`,{method:"DELETE",headers:adminHeaders})).status,200);
    assert.equal((await fetch(`${base}/api/customers`,{headers:{Cookie:employeeCookie}})).status,401);
    const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
    assert.equal(app.includes("loadMoreJobs(true)"), false);
    assert.equal(app.includes("jobsPagingObserver"), false);
  } finally {
    if (child.exitCode === null) { child.kill(); await new Promise(resolve => child.once("exit", resolve)); }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("HTTP search loads 400 eligible postings and orders newest before technology overlap",async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"bulk-jobs-")),log=path.join(directory,"provider.log"),port=4243;
  const child=spawn(process.execPath,["-r",path.join(__dirname,"test-fixtures/grouped-jobspipe.cjs"),"server.js"],{
    cwd:__dirname,env:{...process.env,PORT:String(port),AUTO_START_OLLAMA:"0",BILLING_ENFORCED:"0",APP_DATA_DIR:directory,JOBSPIPE_API_KEY:"fixture",TEST_PROVIDER_BULK:"1",TEST_PROVIDER_LOG:log},stdio:["ignore","pipe","pipe"]});
  let stderr="";child.stderr.on("data",chunk=>{stderr+=chunk;});
  try {
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Bulk test startup timeout")),10000);
      child.stdout.on("data",chunk=>{if(String(chunk).includes("running at")){clearTimeout(timer);resolve();}});
      child.once("exit",()=>{clearTimeout(timer);reject(new Error(stderr));});});
    const base=`http://127.0.0.1:${port}`;
    const auth=await fetch(base+"/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"Bulk",email:"bulk@example.test",role:"customer",region:"India",password:"test-password-123"})});
    const account=await auth.json(),headers={Cookie:auth.headers.get("set-cookie").split(";")[0]};
    const query=new URLSearchParams({customerId:account.customers[0].id,countryCode:"IN",titles:"Software Engineer",technologies:"React",yearsOfExperience:"3"});
    const response=await fetch(base+"/api/jobs?"+query,{headers}),result=await response.json();
    assert.equal(response.status,200);assert.equal(result.jobs.length,400);
    assert.deepEqual(result.technologyCounts,{matched:200,unspecified:200});
    assert.equal(result.hasMore,false);assert.equal(new Set(result.jobs.map(job=>job.url)).size,400);
    const minimum=job=>require("./experience-options").minimumYears(job.requiredExperience);
    assert.equal(result.jobs.filter(job=>minimum(job)===3).length,200);
    assert.equal(result.jobs.filter(job=>minimum(job)===null).length,200);
    assert.equal(result.includeUnspecifiedExperience,true);
    assert.equal(result.experienceGroups.unspecified.count,200);
    assert.ok(result.jobs.filter(job=>minimum(job)===null).every(job=>job.matchScore.experience===0 && job.experienceGroup==="unspecified"));
    for(let index=1;index<result.jobs.length;index++) assert.ok(Date.parse(result.jobs[index-1].postedAt)>=Date.parse(result.jobs[index].postedAt));
    const requests=fs.readFileSync(log,"utf8").trim().split("\n").map(JSON.parse);
    assert.equal(requests.length,18);assert.equal(requests[0].limit,200);
    assert.ok(requests.every(request=>request.order_by[0].desc===true));
    // Simulate a saved search from before unspecified-experience jobs were included.
    const db=new (require("node:sqlite").DatabaseSync)(path.join(directory,"accounts.sqlite"));
    try {
      const row=db.prepare("SELECT snapshot FROM customer_job_searches WHERE customer_id=?").get(account.customers[0].id);
      const snapshot=JSON.parse(row.snapshot);
      snapshot.result.jobs=snapshot.result.jobs.filter(job=>minimum(job)!==null);
      delete snapshot.result.includeUnspecifiedExperience;
      delete snapshot.result.experienceGroups.unspecified;
      db.prepare("UPDATE customer_job_searches SET snapshot=? WHERE customer_id=?").run(JSON.stringify(snapshot),account.customers[0].id);
    }finally{db.close();}
    const saved=await (await fetch(base+`/api/jobs/saved?customerId=${account.customers[0].id}`,{headers})).json();
    assert.equal(saved.search.jobs.length,400);
    assert.equal(saved.search.experienceGroups.unspecified.count,200);
    assert.deepEqual(saved.search.jobs.map(job=>job.id),result.jobs.map(job=>job.id));
    assert.equal(fs.readFileSync(log,"utf8").trim().split("\n").length,requests.length);
    const update=await fetch(base+`/api/customers/${account.customers[0].id}`,{method:"PUT",headers:{...headers,"Content-Type":"application/json","X-CSRF-Token":account.csrfToken},body:JSON.stringify({profile:{technologies:"React",experienceOverrideYears:"6",experienceOverrideMonths:"0"}})});
    assert.equal(update.status,200);
    const updated=await update.json();
    const changedQuery=new URLSearchParams(query);
    changedQuery.set("profileRevision",String(updated.customer.revision-1));
    assert.equal((await fetch(base+"/api/jobs?"+changedQuery,{headers})).status,409);
    assert.equal(fs.readFileSync(log,"utf8").trim().split("\n").length,requests.length);
    changedQuery.set("profileRevision",String(updated.customer.revision));
    changedQuery.set("yearsOfExperience","6");
    const changed=await (await fetch(base+"/api/jobs?"+changedQuery,{headers})).json();
    assert.equal(changed.ok,true);
    assert.equal(changed.matchCandidate.yearsOfExperience,6);
    assert.equal(changed.jobs.length,250);
  }finally{if(child.exitCode===null){child.kill();await new Promise(resolve=>child.once("exit",resolve));}fs.rmSync(directory,{recursive:true,force:true});}
});

test("company Next fetches fifty new unique matches, persists independent cursors and preserves the original search",async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"company-paging-")),log=path.join(directory,"provider.log"),port=4245;
  const start=()=>spawn(process.execPath,["-r",path.join(__dirname,"test-fixtures/grouped-jobspipe.cjs"),"server.js"],{
    cwd:__dirname,env:{...process.env,PORT:String(port),AUTO_START_OLLAMA:"0",BILLING_ENFORCED:"0",APP_DATA_DIR:directory,JOBSPIPE_API_KEY:"fixture",TEST_PROVIDER_COMPANY_PAGING:"1",TEST_PROVIDER_LOG:log},stdio:["ignore","pipe","pipe"]});
  let child=start();
  const ready=()=>new Promise((resolve,reject)=>{
    let stderr="";child.stderr.on("data",chunk=>{stderr+=chunk;});
    const timer=setTimeout(()=>reject(new Error("Company paging startup timeout")),10000);
    child.stdout.on("data",chunk=>{if(String(chunk).includes("running at")){clearTimeout(timer);resolve();}});
    child.once("exit",()=>{clearTimeout(timer);reject(new Error(stderr));});
  });
  const stop=async()=>{if(child.exitCode===null){child.kill();await new Promise(resolve=>child.once("exit",resolve));}};
  try {
    await ready();
    const base=`http://127.0.0.1:${port}`,auth=await fetch(base+"/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"Company paging",email:"company-paging@example.test",role:"customer",region:"India",password:"test-password-123"})});
    const account=await auth.json(),id=account.customers[0].id,headers={Cookie:auth.headers.get("set-cookie").split(";")[0]};
    const query=new URLSearchParams({customerId:id,countryCode:"IN",state:"Telangana",stateCode:"TG",titles:"Software Engineer",technologies:"React",yearsOfExperience:"3"});
    const initial=await (await fetch(base+"/api/jobs?"+query,{headers})).json();
    assert.equal(initial.ok,true);assert.equal(initial.jobs.length,12);assert.equal(initial.hasMore,false);
    const {postingKey,companySearchKey}=require("./job-library"),key=companySearchKey(["Microsoft","Google"]),initialKeys=new Set(initial.jobs.map(postingKey));
    const requestLog=()=>fs.readFileSync(log,"utf8").trim().split("\n").map(JSON.parse);
    const scoped=companies=>{
      const params=new URLSearchParams({continuation:initial.searchId});companies.forEach(company=>params.append("companies",company));
      return base+"/api/jobs?"+params;
    };
    const before=requestLog().length;
    const response=await fetch(scoped(["Microsoft","Google"]),{headers}),first=await response.json();
    assert.equal(response.status,200);assert.equal(first.searchId,initial.searchId);assert.ok(first.companyBatch.added>=50);
    assert.equal(first.companyBatch.target,50);assert.equal(first.companyContinuations[key],true);assert.equal(first.hasMore,false);
    const additions=first.jobs.filter(job=>!initialKeys.has(postingKey(job)));
    assert.ok(additions.length>=50);assert.ok(additions.every(job=>["Microsoft","Google"].includes(job.company)));
    assert.equal(new Set(first.jobs.map(postingKey)).size,first.jobs.length);assert.equal(new Set(first.jobs.map(job=>job.providerId)).size,first.jobs.length);
    for(const request of requestLog().slice(before)) {
      assert.deepEqual(request.company_name_or,["Microsoft","Google"]);assert.deepEqual(request.job_country_code_or,["IN"]);
      assert.deepEqual(request.job_location_or,["Telangana"]);assert.ok(request.job_title_or.includes("Software Engineer"));
      assert.ok(request.description_or?.includes("React") || request.description_not?.includes("React"));assert.ok(request.limit<=25);
    }
    await stop();child=start();await ready();
    const saved=await (await fetch(base+`/api/jobs/saved?customerId=${id}`,{headers})).json();
    assert.equal(saved.search.jobs.length,first.jobs.length);assert.equal(saved.search.companyContinuations[key],true);
    const beforeSecond=requestLog().length,second=await (await fetch(scoped(["Google","Microsoft"]),{headers})).json();
    assert.ok(second.companyBatch.added>=50 || !second.companyBatch.hasMore);
    assert.ok(requestLog().slice(beforeSecond).every(request=>Boolean(request.cursor)));
    let latest=second;
    while(latest.companyContinuations[key])latest=await (await fetch(scoped(["Microsoft","Google"]),{headers})).json();
    assert.equal(latest.companyBatch.hasMore,false);assert.ok(latest.companyBatch.added<50);
    const exhaustedCount=requestLog().length;
    assert.equal((await (await fetch(scoped(["Microsoft","Google"]),{headers})).json()).jobs.length,latest.jobs.length);
    assert.equal((await (await fetch(base+`/api/jobs?continuation=${initial.searchId}`,{headers})).json()).jobs.length,latest.jobs.length);
    assert.equal(requestLog().length,exhaustedCount);
    assert.equal((await fetch(scoped(["Not in loaded results"]),{headers})).status,400);
    assert.equal(requestLog().length,exhaustedCount);
    const allCompanies=["Apple","Google","Microsoft","Oracle","Salesforce","Zoho"];
    const all=await (await fetch(scoped(allCompanies),{headers})).json();assert.equal(all.ok,true);
    assert.ok(requestLog().slice(exhaustedCount).every(request=>request.company_name_or.length===6));
    const outsider=await fetch(base+"/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"Other",email:"other-company-paging@example.test",role:"customer",region:"India",password:"test-password-123"})});
    assert.equal((await fetch(scoped(["Microsoft"]),{headers:{Cookie:outsider.headers.get("set-cookie").split(";")[0]}})).status,410);
  }finally{await stop();fs.rmSync(directory,{recursive:true,force:true});}
});
