const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createHmac } = require("node:crypto");
const { catalogConfig } = require("./catalog-config");
const { JobCatalog } = require("./job-catalog");
const { TestPool } = require("./test-fixtures/catalog-pool.cjs");

test("catalog serves 400+ local jobs, persists across restart, separates tenant profiles, and verifies public closure webhook", async () => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"talenttrail-catalog-http-"));
  const database=path.join(directory,"postgres"), external=path.join(directory,"external.log"), port=4258;
  const config=catalogConfig({JOB_CATALOG_DATABASE_URL:"postgresql://fixture@localhost/fixture"});
  const catalog=new JobCatalog(config,new TestPool(database));
  await catalog.migrate();
  const observed=Date.now()-10000;
  await catalog.transaction(async client=>{
    for(let index=0;index<430;index++)await catalog.upsert(client,{id:String(index),job_title:"Frontend Developer",company:index%2 ? "Microsoft" : "Google",
      description:index<420 ? "Develop React applications. Requires 3 years of experience." : "Build products with the team. Requires 3 years of experience.",
      country_code:"IN",normalized_city:"Hyderabad",url:`https://careers.example.test/jobs/${index}`,date_posted:"2026-10-15T12:00:00Z",
      ...(index%3===0 ? {salary_string:"INR 12-18 LPA",salary_type:"observed"} : index%3===1 ? {salary_string:"INR 15-20 LPA",salary_type:"estimated"} : {})},observed,"IN");
    await catalog.upsert(client,{id:"wrong-tech",job_title:"Frontend Developer",company:"Microsoft",description:"Python development. 3 years of experience.",country_code:"IN",url:"https://careers.example.test/wrong"},observed,"IN");
  });
  await catalog.close();
  const start=()=>{
    const child=spawn(process.execPath,["-r",path.join(__dirname,"test-fixtures/catalog-server.cjs"),"server.js"],{cwd:__dirname,
      env:{...process.env,PORT:String(port),HOST:"127.0.0.1",AUTO_START_OLLAMA:"0",APP_DATA_DIR:path.join(directory,"accounts"),TEST_CATALOG_DIR:database,
        TEST_EXTERNAL_LOG:external,JOBSPIPE_API_KEY:"",JOBSPIPE_WEBHOOK_SECRET:"fixture-signing-secret",BILLING_ENFORCED:"0"},stdio:["ignore","pipe","pipe"]});
    let output="";
    const ready=new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error(`Catalog server did not start: ${output}`)),20000);
      child.stdout.on("data",data=>{output+=data;if(output.includes("running at")){clearTimeout(timer);resolve();}});
      child.stderr.on("data",data=>{output+=data;});
      child.once("exit",code=>{clearTimeout(timer);reject(new Error(`Catalog server exited ${code}: ${output}`));});
    });
    return {child,ready};
  };
  let server=start();
  const stop=async()=>{if(server.child.exitCode===null){const exited=new Promise(resolve=>server.child.once("exit",resolve));server.child.kill();await exited;}};
  const base=`http://127.0.0.1:${port}`;
  async function call(route,method="GET",body,headers={}) {
    const response=await fetch(base+route,{method,headers:{...headers,...(body ? {"Content-Type":"application/json"} : {})},...(body ? {body:JSON.stringify(body)} : {})});
    return {response,data:await response.json()};
  }
  try {
    await server.ready;
    const auth=await call("/api/auth/register","POST",{name:"Catalog customer",email:"catalog@example.test",role:"customer",region:"India",password:"test-password-123"});
    assert.equal(auth.response.status,200);
    const customerId=auth.data.customers[0].id;
    const headers={Cookie:auth.response.headers.get("set-cookie").split(";")[0],"X-CSRF-Token":auth.data.csrfToken};
    await call(`/api/customers/${customerId}`,"PUT",{profile:{firstName:"Catalog",lastName:"Customer",country:"India",countryCode:"IN",roleCategories:"frontend",technologies:"ReactJS",experienceOverrideYears:"3",experienceOverrideMonths:"0"}},headers);
    const query=new URLSearchParams({customerId,countryCode:"IN",titles:"Frontend Developer",technologies:"ReactJS"});
    const first=await call(`/api/jobs?${query}`,"GET",null,headers);
    assert.equal(first.response.status,200,JSON.stringify(first.data));
    assert.equal(first.data.source,"catalog");
    assert.ok(first.data.jobs.length>=400);
    assert.ok(first.data.jobs.every(job=>job.title==="Frontend Developer" && job.id===`jobspipe:${job.providerId}`));
    assert.ok(!first.data.jobs.some(job=>job.providerId==="wrong-tech"));
    assert.ok(first.data.jobs.some(job=>job.technologyGroup==="unspecified"));
    assert.ok(first.data.jobs.some(job=>job.salary==="INR 12-18 LPA"));
    assert.ok(first.data.jobs.every(job=>Number(job.providerId)%3===0 ? job.salary==="INR 12-18 LPA" : job.salary===""));
    assert.equal(fs.existsSync(external),false);
    assert.equal((await call("/api/owner/job-catalog","GET",null,headers)).response.status,403);
    assert.equal((await call(`/api/jobs?${query}`)).response.status,401);
    const outsider=await call("/api/auth/register","POST",{name:"Other tenant",email:"outsider@example.test",role:"customer",region:"India",password:"test-password-123"});
    const otherHeaders={Cookie:outsider.response.headers.get("set-cookie").split(";")[0]};
    assert.equal((await call(`/api/jobs?continuation=${first.data.searchId}`,"GET",null,otherHeaders)).response.status,410);
    await stop();server=start();await server.ready;
    const saved=await call(`/api/jobs/saved?customerId=${customerId}`,"GET",null,headers);
    assert.deepEqual(saved.data.search,first.data);
    const next=await call(`/api/jobs?continuation=${first.data.searchId}`,"GET",null,headers);
    assert.equal(next.data.jobs.length,430);
    const id=next.data.jobs[0].providerId;
    const event={event:"job.closed",id,data:{job_id:id,closed_at:new Date().toISOString()}};
    const raw=JSON.stringify(event), timestamp=String(Math.floor(Date.now()/1000));
    const signature=createHmac("sha256","fixture-signing-secret").update(`${timestamp}.${raw}`).digest("hex");
    const invalid=await call("/api/jobs/closure-webhook","POST",event);
    assert.equal(invalid.response.status,401);
    const closed=await call("/api/jobs/closure-webhook","POST",event,{"x-jobspipe-timestamp":timestamp,"x-jobspipe-signature":signature});
    assert.equal(closed.response.status,200);
    const refreshed=await call(`/api/jobs/saved?customerId=${customerId}`,"GET",null,headers);
    assert.equal(refreshed.data.search.jobs.length,429);
    assert.ok(!refreshed.data.search.jobs.some(job=>job.providerId===id));
    assert.equal(fs.existsSync(external),false);
    for(const file of ["/.env","/job-catalog.js","/catalog-sync.js","/catalog-cli.js"])assert.equal((await fetch(base+file)).status,404);
  } finally { await stop();fs.rmSync(directory,{recursive:true,force:true}); }
});
