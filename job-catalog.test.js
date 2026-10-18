const test = require("node:test");
const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { JobCatalog, utc } = require("./job-catalog");
const { catalogConfig } = require("./catalog-config");
const { createCatalogWorker } = require("./catalog-sync");
const { createCatalogProvider, verifyWebhook } = require("./catalog-provider");
const { TestPool } = require("./test-fixtures/catalog-pool.cjs");
const { catalogDemand } = require("./catalog-demand");

const start = Date.parse("2026-10-16T10:00:00Z");
const scope = { country: "IN", titles: ["Frontend Developer", "Backend Developer"] };
const job = (id, extra = {}) => ({ id, job_title: "Frontend Developer", description: "Build React applications. 3 years of experience.", company: "Microsoft",
  country_code: "IN", normalized_city: "Hyderabad", state_code: "TG", url: `https://careers.example.test/jobs/${id}`, date_posted: "2026-10-15T12:00:00Z", ...extra });
async function setup(t, overrides = {}) {
  const config = { ...catalogConfig({ JOB_CATALOG_DATABASE_URL: "postgresql://test@localhost/test", JOB_CATALOG_SYNC_ENABLED: "1" }), ...overrides };
  const catalog = new JobCatalog(config, new TestPool());
  await catalog.migrate();
  t.after(() => catalog.close());
  return catalog;
}
async function seed(catalog, jobs, now = start) { await catalog.transaction(async client => { for (const row of jobs) await catalog.upsert(client, row, now, "IN"); }); }

test("catalog configuration requires verified remote TLS and a bounded daily budget", () => {
  const config = catalogConfig({JOB_CATALOG_DATABASE_URL:"postgresql://user:secret@db.example.test/jobs?sslmode=no-verify"});
  assert.equal(config.mode,"catalog");
  assert.equal(config.connection.ssl.rejectUnauthorized,true);
  assert.ok(!config.connection.connectionString.includes("sslmode"));
  assert.equal(config.dailyCredits,500);
  assert.equal(config.enabled,false);
  assert.throws(()=>catalogConfig({JOB_SEARCH_MODE:"catalog"}),/requires/);
  assert.throws(()=>catalogConfig({JOB_CATALOG_DAILY_CREDITS:"-1"}),/Invalid/);
  assert.throws(()=>catalogConfig({JOB_CATALOG_DATABASE_URL:"secret-not-a-url"}),error=>!error.message.includes("secret"));
});

test("catalog demand extracts only country and valid role preferences, never resume/contact data", () => {
  const rows=[{profile:JSON.stringify({country:"India",roleCategories:"frontend backend",firstName:"Private",email:"private@example.test",summary:"Private resume"})},
    {profile:"{}"},{profile:"invalid"},{profile:JSON.stringify({country:"India",jobTitles:"Built many applications using complex algorithms and improved performance for several years of experience."})}];
  const scopes=catalogDemand({prepare:()=>({all:()=>rows})});
  assert.deepEqual(scopes,[{country:"IN",titles:["Frontend Developer","Backend Developer"]}]);
  assert.ok(!JSON.stringify(scopes).includes("Private"));
});

test("upsert uses provider ID, preserves source fields and never stores private assessment fields", async t => {
  const catalog = await setup(t);
  const original=job("one",{assessment:{private:"resume"},customerId:"private"});
  await seed(catalog,[original]);
  await seed(catalog,[job("one",{job_title:"Senior Frontend Developer",description:"Updated original description",url:"https://careers.example.test/jobs/new"})],start+1000);
  await seed(catalog,[job("one")],start-1000);
  const rows=(await catalog.pool.query("SELECT * FROM tt_catalog_jobs")).rows;
  assert.equal(rows.length,1);
  assert.equal(rows[0].raw.job_title,"Senior Frontend Developer");
  assert.equal(rows[0].raw.description,"Updated original description");
  assert.equal(rows[0].raw.url,"https://careers.example.test/jobs/new");
  assert.equal(rows[0].raw.assessment,undefined);
  assert.equal(rows[0].raw.customerId,undefined);
  assert.equal(new Date(rows[0].first_collected_at).getTime(),start);
});

test("budget pause resumes exact cursor and frozen filters after restart, then uses overlapping discovery watermark", async t => {
  const catalog = await setup(t,{dailyCredits:2,pageSize:2});
  let now=start;
  const calls=[];
  const provider={search:async filters=>{
    calls.push(filters);
    return filters.cursor ? {jobs:[job("late",{date_posted:"2025-01-01"})],cursor:"",credits:1} : {jobs:[job("one"),job("two")],cursor:"next-page",credits:2};
  }};
  const worker=()=>createCatalogWorker(catalog,{demand:async()=>[scope],provider,clock:()=>now,logger:{warn(){},log(){}}});
  assert.equal((await worker().runOnce()).state,"budget-paused");
  let status=await catalog.status(now);
  assert.equal(status.creditsUsedOrReserved,2);
  assert.equal(status.scopes[0].watermark,null);
  assert.ok(!calls[0].description_or && !calls[0].city_or && !calls[0].company_name_or);
  now+=9*3600000;
  await worker().runOnce();
  assert.equal(calls[1].cursor,"next-page");
  assert.equal(calls[1].discovered_at_gte,calls[0].discovered_at_gte);
  status=await catalog.status(now);
  assert.equal(status.scopes[0].watermark,null);
  assert.equal(status.scopes[0].initialized,true);
  assert.equal(new Date(status.scopes[0].discovery_floor).getTime(),start);
  assert.equal(status.jobs.active,3);
  now=start+86400000;
  const token=await catalog.acquire(now);
  const next=await catalog.nextAdditions(token,now);
  assert.equal(next.kind,"additions");
  assert.equal(next.filters.discovered_at_gte,utc(start-3600000));
  const reserved=await catalog.reserve(token,next.id,now);
  await catalog.savePage(token,next,reserved,{jobs:[],cursor:"",credits:0},now,now);
  assert.equal(new Date((await catalog.status(now)).scopes[0].watermark).getTime(),now);
  await catalog.release(token);
});

test("daily additions take priority while initial backfill remains paused and resumable", async t => {
  const catalog=await setup(t,{dailyCredits:2,pageSize:2});
  let now=start;
  const calls=[];
  const provider={search:async filters=>{calls.push(filters);return {jobs:[job(String(calls.length))],cursor:"unfinished-backfill",credits:2};}};
  const worker=()=>createCatalogWorker(catalog,{demand:async()=>[scope],provider,clock:()=>now,logger:{warn(){},log(){}}});
  await worker().runOnce();
  now+=86400000;
  await worker().runOnce();
  assert.equal(calls.length,2);
  assert.equal(calls[1].cursor,undefined);
  assert.equal(calls[1].discovered_at_gte,utc(start-3600000));
  const runs=(await catalog.pool.query("SELECT kind,cursor,completed FROM tt_catalog_runs ORDER BY started_at")).rows;
  assert.deepEqual(runs.map(run=>run.kind),["backfill","additions"]);
  assert.equal(runs[0].cursor,"unfinished-backfill");
  assert.equal(runs[0].completed,false);
});

test("changing role demand cannot alter an in-flight cursor or mark new roles backfilled", async t => {
  const catalog=await setup(t);
  await catalog.syncDemand([scope],start);
  const token=await catalog.acquire(start), run=await catalog.nextAdditions(token,start), reserved=await catalog.reserve(token,run.id,start);
  await catalog.syncDemand([{country:"IN",titles:["Cloud Engineer"]}],start+1000);
  await catalog.savePage(token,run,reserved,{jobs:[job("one")],cursor:"",credits:1},start,start+1000);
  const status=await catalog.status(start+1000);
  assert.equal(status.scopes[0].initialized,false);
  assert.equal(status.scopes[0].watermark,null);
  const next=await catalog.nextAdditions(token,start+1000);
  assert.deepEqual(next.filters.job_title_or,["Cloud Engineer"]);
  assert.notEqual(next.id,run.id);
  await catalog.release(token);
});

test("unknown request outcome retains reservation; retry keeps checkpoint and cannot overspend", async t => {
  const catalog=await setup(t,{dailyCredits:2,pageSize:2});
  let calls=0;
  const worker=createCatalogWorker(catalog,{demand:async()=>[scope],clock:()=>start,provider:{search:async()=>{calls++;throw Object.assign(new Error("secret upstream detail"),{code:"PROVIDER_UNREACHABLE"});}},logger:{warn(){}}});
  assert.equal((await worker.runOnce()).state,"retry-paused");
  assert.equal((await catalog.status(start)).creditsUsedOrReserved,2);
  const run=(await catalog.pool.query("SELECT * FROM tt_catalog_runs")).rows[0];
  assert.equal(run.cursor,"");
  assert.equal(run.completed,false);
  assert.equal(run.last_error,"PROVIDER_UNREACHABLE");
  await worker.runOnce();
  assert.equal(calls,1);
});

test("database lease fences stale workers and global reservations serialize", async t => {
  const catalog=await setup(t,{dailyCredits:3,pageSize:2});
  await catalog.syncDemand([scope],start);
  const token=await catalog.acquire(start);
  assert.equal(await catalog.acquire(start),null);
  const run=await catalog.nextAdditions(token,start);
  const reservations=await Promise.all([catalog.reserve(token,run.id,start),catalog.reserve(token,run.id,start),catalog.reserve(token,run.id,start)]);
  assert.deepEqual(reservations.map(value=>value?.limit || 0),[2,1,0]);
  const replacement=await catalog.acquire(start+120001);
  assert.ok(replacement);
  await assert.rejects(catalog.savePage(token,run,reservations[0],{jobs:[job("one")],cursor:"",credits:1},start,start+120001),{code:"CATALOG_LEASE_LOST"});
  assert.equal((await catalog.status(start)).jobs.active,undefined);
  await catalog.release(replacement);
});

test("a malformed row or repeated cursor cannot partially commit jobs or advance the watermark", async t => {
  const catalog=await setup(t,{dailyCredits:100});
  await catalog.syncDemand([scope],start);
  const token=await catalog.acquire(start), run=await catalog.nextAdditions(token,start);
  const reserved=await catalog.reserve(token,run.id,start);
  await assert.rejects(catalog.savePage(token,run,reserved,{jobs:[job("one"),{job_title:"Missing ID"}],cursor:"a",credits:2},start,start));
  assert.equal((await catalog.pool.query("SELECT * FROM tt_catalog_jobs")).rows.length,0);
  await catalog.savePage(token,run,reserved,{jobs:[job("one")],cursor:"a",credits:1},start,start);
  const second=await catalog.nextAdditions(token,start);
  const reserve2=await catalog.reserve(token,run.id,start);
  await assert.rejects(catalog.savePage(token,second,reserve2,{jobs:[job("two")],cursor:"a",credits:1},start,start),{code:"PROVIDER_CURSOR_STALLED"});
  assert.equal((await catalog.pool.query("SELECT * FROM tt_catalog_jobs")).rows.length,1);
  await catalog.release(token);
});

test("technology matches and unspecified postings are combined locally; geography/company filtering and keyset pages work", async t => {
  const catalog=await setup(t);
  await seed(catalog,[job("react"),job("none",{description:"Collaborate with the product team."}),job("python",{description:"Develop Python services."}),job("other-country",{country_code:"US"}),job("other-city",{normalized_city:"Mumbai"})]);
  const base={titles:["Frontend Developer"],countryCode:"IN",technologies:["ReactJS"],companies:["Microsoft"],cities:["Hyderabad"]};
  const plans=[{...base,technologyStage:"matched"},{...base,technologyStage:"unspecified"}];
  const result=await catalog.searchBatch(plans,{pending:[{planIndex:0,cursor:""},{planIndex:1,cursor:""}],cutoff:new Date(start+1).toISOString()});
  assert.deepEqual(result.jobs.map(row=>row.job.id).sort(),["none","react"]);
  assert.ok(result.jobs.every(row=>row.job.catalogId===`jobspipe:${row.job.id}`));
  const all=[{...base,cities:[],technologyStage:"all"}];
  let pending=[{planIndex:0,cursor:""}], ids=[];
  while(pending.length){const page=await catalog.searchBatch(all,{pending,limit:1,cutoff:new Date(start+1).toISOString()});ids.push(...page.jobs.map(row=>row.job.id));pending=page.pending;}
  assert.equal(ids.length,4);
  assert.equal(new Set(ids).size,4);
});

test("signed closure events are idempotent, remove active results, and fence an in-flight stale page", async t => {
  const catalog=await setup(t);
  await seed(catalog,[job("closed")]);
  const event={event:"job.closed",id:"closed",data:{job_id:"closed",closed_at:new Date(start+1000).toISOString()}};
  assert.equal(await catalog.closureEvent(event,start+2000),true);
  assert.equal(await catalog.closureEvent({...event,timestamp:10},start+3000),false);
  await seed(catalog,[job("closed")],start+500);
  assert.equal((await catalog.activeIds(["closed"])).size,0);
  await catalog.closureEvent({event:"job.closed",data:{job_id:"not-yet-collected",closed_at:new Date(start+3000).toISOString()}},start+4000);
  await seed(catalog,[job("not-yet-collected")],start+2000);
  assert.equal((await catalog.activeIds(["not-yet-collected"])).size,0);
  const raw=Buffer.from(JSON.stringify(event)), timestamp=String(Math.floor(start/1000)), secret="test-secret";
  const signature=createHmac("sha256",secret).update(`${timestamp}.`).update(raw).digest("hex");
  assert.equal(verifyWebhook(raw,{"x-jobspipe-timestamp":timestamp,"x-jobspipe-signature":signature},secret,start),true);
  assert.equal(verifyWebhook(raw,{"x-jobspipe-timestamp":timestamp,"x-jobspipe-signature":signature},secret,start+301000),false);
  assert.equal(verifyWebhook(Buffer.from("changed"),{"x-jobspipe-timestamp":timestamp,"x-jobspipe-signature":signature},secret,start),false);
});

test("stale provider snapshots cannot reopen closed jobs; a later source verification can", async t => {
  const catalog=await setup(t);
  await seed(catalog,[job("one",{verified_at:new Date(start-1000).toISOString()})]);
  const closed=new Date(start+1000).toISOString();
  await catalog.closureEvent({event:"job.closed",data:{id:"one",closed_at:closed}},start+2000);
  await seed(catalog,[job("one",{verified_at:new Date(start).toISOString()})],start+3000);
  assert.equal((await catalog.activeIds(["one"])).size,0);
  await seed(catalog,[job("one",{verified_at:new Date(start+4000).toISOString()})],start+5000);
  assert.equal((await catalog.activeIds(["one"])).size,1);
  await catalog.closureEvent({event:"job.closed",data:{id:"one",closed_at:new Date(start+2000).toISOString()}},start+6000);
  assert.equal((await catalog.activeIds(["one"])).size,1);
});

test("country arrays, canonical cities and normalized regions retain multi-country and state matches", async t => {
  const catalog=await setup(t);
  await seed(catalog,[job("multi",{country_code:"US",country_codes:["US","IN"],normalized_city:"New York",normalized_region:"US-NY",state_code:"New York"}),
    job("local",{normalized_city:"Bangalore",normalized_region:"IN-KA",state_code:"Karnataka",location:"Bengaluru, KA"})]);
  const plans=[{titles:["Frontend Developer"],countryCode:"IN",technologies:[],technologyStage:"all",cities:["Bengaluru"],state:"Karnataka",stateCode:"KA"}];
  const page=await catalog.searchBatch(plans,{pending:[{planIndex:0,cursor:""}],cutoff:new Date(start+1).toISOString()});
  assert.equal(page.jobs.length,1);
  assert.equal(page.jobs[0].job.id,"local");
  const nationwide=await catalog.searchBatch([{...plans[0],cities:[],state:"",stateCode:""}],{pending:[{planIndex:0,cursor:""}],cutoff:new Date(start+1).toISOString()});
  assert.equal(nationwide.jobs.length,2);
});

test("reconciliation updates edits and explicit closures without treating missing IDs as closed", async t => {
  const catalog=await setup(t);
  await seed(catalog,[job("edit"),job("closed"),job("missing")],start-8*86400000);
  await catalog.syncDemand([scope],start);
  const token=await catalog.acquire(start), run=await catalog.nextReconciliation(token,start), reserved=await catalog.reserve(token,run.id,start);
  assert.equal(run.filters.status,"any");
  assert.equal(run.filters.job_id_or.length,3);
  await catalog.savePage(token,run,reserved,{jobs:[job("edit",{description:"New exact description"}),job("closed",{status:"closed",closed_at:new Date(start-1000).toISOString()})],cursor:"",credits:2},start,start);
  const active=await catalog.activeIds(["edit","closed","missing"]);
  assert.deepEqual([...active].sort(),["edit","missing"]);
  assert.equal((await catalog.pool.query("SELECT raw FROM tt_catalog_jobs WHERE provider_id='edit'")).rows[0].raw.description,"New exact description");
  assert.equal(await catalog.nextReconciliation(token,start),null);
  await catalog.release(token);
});

test("monitors record immediate closures, throttle unknown IDs, and renew membership", async t => {
  const catalog=await setup(t);
  await seed(catalog,[job("open"),job("closed"),job("unknown")]);
  const expires=new Date(start+90*86400000).toISOString();
  await catalog.saveMonitor(["open","closed","unknown"],{id:"monitor",expires_at:expires,already_closed:[{id:"closed",closed_at:new Date(start+1000).toISOString()}],not_found:["unknown"]},start+2000);
  assert.equal((await catalog.activeIds(["closed"])).size,0);
  assert.equal((await catalog.monitorWork(start+3000)).ids.length,0);
  const later=new Date(start+180*86400000).toISOString();
  await catalog.renewedMonitor("monitor",{expires_at:later});
  assert.equal(new Date((await catalog.pool.query("SELECT monitor_until FROM tt_catalog_jobs WHERE provider_id='open'")).rows[0].monitor_until).toISOString(),later);
});

test("provider adapter never buys enrichment and redacts upstream errors", async () => {
  let request;
  const provider=createCatalogProvider("private-key",async(url,options)=>{request={url,...options};return Response.json({data:[job("one")],metadata:{next_cursor:"next",credits_charged:1,technologies_credits_charged:0}});});
  const page=await provider.search({limit:25,include_technologies:true});
  assert.equal(JSON.parse(request.body).include_technologies,false);
  assert.equal(request.headers.Authorization,"Bearer private-key");
  assert.equal(page.credits,1);
  assert.equal(page.cursor,"next");
  const failed=createCatalogProvider("secret",async()=>new Response("leaked credentials",{status:402}));
  await assert.rejects(failed.search({limit:1}),error=>error.code==="PROVIDER_402" && !error.message.includes("secret") && !error.message.includes("leaked"));
});
