const test=require("node:test");
const assert=require("node:assert/strict");
const {mkdtempSync,rmSync}=require("node:fs");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {Readable}=require("node:stream");
const {DatabaseSync}=require("node:sqlite");
const ExcelJS=require("exceljs");
const {createAccounts}=require("./accounts");
const {readImport,checkDuplicates}=require("./customer-import");
const {createBusinessAdmin,dayKey,searchKey}=require("./business-admin");

async function fixture(t) {
  const directory=mkdtempSync(join(tmpdir(),"business-ops-")),tokens=new Map();
  const options={directory,sendJson(res,status,data){res.status=status;res.data=data;},async readJsonBody(req){let text="";for await(const chunk of req)text+=chunk;return JSON.parse(text);}};
  let accounts=createAccounts(options);
  t.after(()=>{accounts.close();rmSync(directory,{recursive:true,force:true});});
  const request=(cookie,method="GET",body={},url="/")=>Object.assign(Readable.from([JSON.stringify(body)]),{method,url,headers:{host:"localhost:4173",cookie,"x-csrf-token":tokens.get(cookie)||""},socket:{remoteAddress:"127.0.0.1"}});
  async function call(url,method="GET",body={},cookie="") {
    const req=request(cookie,method,body,url),res={headers:{},setHeader(k,v){this.headers[k]=v;}};
    await accounts.route(req,res,url.split("?")[0]);
    res.cookie=res.headers["Set-Cookie"]?.split(";")[0];if(res.cookie)tokens.set(res.cookie,res.data.csrfToken);return res;
  }
  const register=async(email,role="business")=>call("/api/auth/register","POST",{name:email,email,role,region:"India",password:"password-123"});
  const admin=await register("admin@ops.test"),other=await register("other@ops.test"),personal=await register("personal@ops.test","customer");
  const e=await call("/api/employees","POST",{name:"Recruiter",email:"employee@ops.test",password:"password-123"},admin.cookie);
  const employee=await call("/api/auth/login","POST",{email:e.data.employee.email,role:"business",password:"password-123"});
  return {call,request,admin,other,personal,employee,directory,get accounts(){return accounts;},restart(){accounts.close();accounts=createAccounts(options);}};
}
const file=csv=>({name:"customers.csv",file:Buffer.from(csv).toString("base64")});

test("admin dashboard, import, batch assignments and follow-ups enforce tenant and role permissions",async t=>{
  const f=await fixture(t),admin=f.admin.cookie,eid=f.employee.data.user.id;
  const csv=file('Name,Email,Phone,Region\n"Alex, Morgan",alex@example.test,+91 (98765) 43210,India\nDuplicate,ALEX@example.test,,India\nPhone duplicate,dup@example.test,+91-98765-43210,India\nBroken,bad,,India\nSam,sam@example.test,,UK');
  for(const session of [f.employee,f.personal]) {
    assert.equal((await f.call("/api/business/dashboard","GET",{},session.cookie)).status,403);
    assert.equal((await f.call("/api/business/import","POST",csv,session.cookie)).status,403);
    assert.equal((await f.call("/api/business/assignments","PUT",{},session.cookie)).status,403);
  }
  assert.equal((await f.call("/api/business/dashboard")).status,401);
  const preview=await f.call("/api/business/import","POST",csv,admin);
  assert.equal(preview.status,200);assert.equal(preview.data.ready,2);assert.equal(preview.data.skipped,3);
  assert.equal((await f.call("/api/customers","GET",{},admin)).data.customers.length,0);
  assert.equal((await f.call("/api/business/import","POST",{...csv,commit:true,employeeIds:[eid]},admin)).data.created,2);
  assert.equal((await f.call("/api/business/import","POST",{...csv,commit:true},admin)).data.created,0);
  assert.equal((await f.call("/api/business/import","POST",{...csv,commit:true},f.other.cookie)).data.created,2);
  const customers=(await f.call("/api/customers","GET",{},admin)).data.customers;
  assert.equal(customers[0].assignments[0].id,eid);
  const foreign=(await f.call("/api/customers","GET",{},f.other.cookie)).data.customers[0];
  assert.equal((await f.call("/api/business/assignments","PUT",{customerIds:[customers[0].id,foreign.id],employeeIds:[],mode:"replace"},admin)).status,404);
  assert.equal((await f.call(`/api/customers/${customers[0].id}`,"GET",{},f.employee.cookie)).status,200);
  assert.equal((await f.call("/api/business/assignments","PUT",{customerIds:customers.map(c=>c.id),employeeIds:[],mode:"replace"},admin)).status,200);
  assert.equal((await f.call("/api/customers","GET",{},f.employee.cookie)).data.customers.length,0);
  assert.equal((await f.call("/api/business/assignments","PUT",{customerIds:customers.map(c=>c.id),employeeIds:[eid],mode:"add"},admin)).status,200);
  const taskPath=`/api/business/customers/${customers[0].id}/followups`;
  assert.equal((await f.call(taskPath,"POST",{note:"Call about resume",dueAt:new Date(Date.now()-60000).toISOString(),ownerId:eid},admin)).status,200);
  let dashboard=(await f.call("/api/business/dashboard","GET",{},admin)).data;
  assert.equal(dashboard.customers[0].overdue,1);assert.equal(dashboard.customers[0].stale,true);assert.equal(dashboard.customers[0].lastWorkedAt,null);
  assert.ok(dashboard.customers[0].missing.includes("Experience"));assert.equal(dashboard.employees[0].assigned,2);
  assert.equal((await f.call(taskPath,"POST",{note:"Forbidden",dueAt:new Date().toISOString(),ownerId:eid},f.other.cookie)).status,404);
  const task=dashboard.customers[0].followups[0];
  assert.equal((await f.call(`${taskPath}/${task.id}`,"PUT",{completed:true},admin)).status,200);
  dashboard=(await f.call("/api/business/dashboard","GET",{},admin)).data;
  assert.equal(dashboard.customers[0].overdue,0);assert.equal(dashboard.customers[0].stale,false);
  f.restart();
  assert.equal((await f.call("/api/business/dashboard","GET",{},admin)).data.customers[0].followups[0].completedAt!==null,true);
});

test("weekly reports distinguish opened postings from submitted records and profile updates count as work",async t=>{
  t.mock.timers.enable({apis:["Date"],now:Date.UTC(2026,9,15,12)});
  const f=await fixture(t),cookie=f.admin.cookie;
  const customer=(await f.call("/api/customers","POST",{name:"Person",email:"person@ops.test",region:"India"},cookie)).data.customer;
  const path=`/api/customers/${customer.id}`;
  await f.call(path,"PUT",{profile:{fullName:"Person",summary:"Engineer",technologies:"React",experiences:[{title:"Engineer",company:"Example",startDate:"2020-01",details:"Built software"}]}},cookie);
  const one={title:"Engineer",company:"Example",url:"https://example.test/jobs/1"},two={...one,url:"https://example.test/jobs/2"};
  await f.call(path+"/applications","POST",one,cookie);
  await f.call(path+"/jobs","PUT",{job:two,status:"applied"},cookie);
  // Reports use an exclusive cutoff; records must precede the report instant.
  t.mock.timers.tick(1);
  const result=await f.call(`/api/business/customers/${customer.id}/report`,"GET",{},cookie);
  assert.equal(result.status,200);assert.equal(result.data.opened,1);assert.equal(result.data.applications.length,1);assert.equal(result.data.applications[0].url,two.url);assert.equal(result.data.work.profile_updated,1);assert.deepEqual(result.data.missing,[]);
  assert.ok(result.data.lastWorkedAt);
  assert.equal((await f.call(`/api/business/customers/${customer.id}/report?week=2026-02-31`,"GET",{},cookie)).status,400);
  assert.equal((await f.call(`/api/business/customers/${customer.id}/report?week=2020-01-01`,"GET",{},cookie)).data.applications.length,0);
  assert.equal((await f.call(`/api/business/customers/${customer.id}/report`,"GET",{},f.other.cookie)).status,404);
});

test("employee customer assignment replaces only that employee's customers and rejects cross-business changes atomically",async t=>{
  const f=await fixture(t),cookie=f.admin.cookie,eid=f.employee.data.user.id;
  const second=(await f.call("/api/employees","POST",{name:"Second recruiter",email:"second@ops.test",password:"password-123"},cookie)).data.employee;
  const create=(email,session=cookie)=>f.call("/api/customers","POST",{name:email,email,region:"India"},session);
  const first=(await create("first@ops.test")).data.customer,other=(await create("second@ops.test")).data.customer;
  const foreign=(await create("foreign@ops.test",f.other.cookie)).data.customer;
  await f.call("/api/business/assignments","PUT",{customerIds:[first.id],employeeIds:[eid,second.id],mode:"add"},cookie);
  const endpoint=`/api/business/employees/${eid}/customers`;
  assert.equal((await f.call(endpoint,"PUT",{customerIds:[other.id]},f.employee.cookie)).status,403);
  assert.equal((await f.call(endpoint,"PUT",{customerIds:[other.id,foreign.id]},cookie)).status,404);
  assert.deepEqual((await f.call(`/api/customers/${first.id}`,"GET",{},cookie)).data.customer.assignments.map(a=>a.id).sort(),[eid,second.id].sort());
  assert.equal((await f.call(endpoint,"PUT",{customerIds:[other.id]},cookie)).status,200);
  assert.deepEqual((await f.call(`/api/customers/${first.id}`,"GET",{},cookie)).data.customer.assignments.map(a=>a.id),[second.id]);
  assert.deepEqual((await f.call("/api/customers","GET",{},f.employee.cookie)).data.customers.map(c=>c.id),[other.id]);
  f.restart();
  assert.deepEqual((await f.call("/api/customers","GET",{},f.employee.cookie)).data.customers.map(c=>c.id),[other.id]);
  assert.equal((await f.call(endpoint,"PUT",{customerIds:[]},cookie)).status,200);
  assert.equal((await f.call("/api/customers","GET",{},f.employee.cookie)).data.customers.length,0);
});

test("Excel import preserves text phones, validates formulas and rejects excessive rows",async()=>{
  const wb=new ExcelJS.Workbook(),sheet=wb.addWorksheet("Customers");
  sheet.addRows([["First name","Last name","Email","Phone","Region"],["Alex","Morgan","alex@example.test","00919876543210","India"]]);
  const encode=async()=>({name:"customers.xlsx",file:Buffer.from(await wb.xlsx.writeBuffer()).toString("base64")});
  const rows=await readImport(await encode());assert.equal(rows[0].name,"Alex Morgan");assert.equal(rows[0].mobile,"00919876543210");
  assert.match(checkDuplicates(rows,[{name:"Existing",email:"old@example.test",mobile:"+91 98765 43210"}])[0].error,/Duplicate/);
  sheet.getCell("A2").value={formula:'"Alex"',result:"Alex"};await assert.rejects(readImport(await encode()),/formulas/);
  await assert.rejects(readImport(file("Name,Email,Region\n"+Array.from({length:501},(_,i)=>`Name${i},p${i}@example.test,India`).join("\n"))),/500/);
  await assert.rejects(readImport(file("Name,Email\nAlex,alex@example.test")),/Required columns/);
});

test("employee quotas are atomic; raw cached searches deduplicate and isolate businesses and matching",async t=>{
  const f=await fixture(t),cookie=f.admin.cookie,user=f.employee.data.user;
  assert.equal((await f.call(`/api/business/employees/${user.id}/limit`,"PUT",{dailyLimit:1},cookie)).status,200);
  assert.equal((await f.call(`/api/business/employees/${user.id}/limit`,"PUT",{dailyLimit:1},f.other.cookie)).status,400);
  assert.equal((await f.call(`/api/business/employees/${user.id}/limit`,"PUT",{dailyLimit:1.5},cookie)).status,400);
  const req=()=>f.request(f.employee.cookie);
  let calls=0,release;
  const pending=f.accounts.businessSearch(req(),{terms:["React","Node"]},()=>{calls++;return new Promise(resolve=>{release=resolve;});});
  await Promise.resolve();
  const shared=f.accounts.businessSearch(req(),{terms:["Node","React"]},()=>{throw new Error("Should share in-flight search");});
  await assert.rejects(f.accounts.businessSearch(req(),{terms:["Java"]},async()=>({jobs:[]})),{status:429});
  release({jobs:[{job_title:"Engineer",technologies:[]}],cursor:""});
  const [one,two]=await Promise.all([pending,shared]);assert.equal(calls,1);
  one.jobs[0].assessment={score:99};assert.equal(two.jobs[0].assessment,undefined);
  const third=await f.accounts.businessSearch(req(),{terms:["Node","React"]},()=>{throw new Error("Should cache");});assert.equal(third.jobs[0].assessment,undefined);
  const other=await f.accounts.businessSearch(f.request(f.other.cookie),{terms:["Node","React"]},async()=>({jobs:[{job_title:"Other tenant"}]}));assert.equal(other.jobs[0].job_title,"Other tenant");
  const dashboard=(await f.call("/api/business/dashboard","GET",{},cookie)).data;
  assert.equal(dashboard.employees[0].used,1);assert.equal(dashboard.employees[0].cacheHits,2);
  f.restart();
  await assert.rejects(f.accounts.businessSearch(req(),{terms:["Other"]},async()=>({jobs:[]})),{status:429});
  assert.equal((await f.accounts.businessSearch(req(),{terms:["React","Node"]},()=>{throw new Error("persisted cache");})).jobs[0].assessment,undefined);
});

test("failed searches release allowance and cache expires; limits reset on India midnight",async t=>{
  const f=await fixture(t),user=f.employee.data.user;
  const db=new DatabaseSync(join(f.directory,"accounts.sqlite"));t.after(()=>db.close());
  let clock=Date.parse("2026-10-14T18:29:59Z");
  const ops=createBusinessAdmin({db,now:()=>clock});
  db.prepare("INSERT INTO employee_search_limits VALUES(?,?)").run(user.id,1);
  await assert.rejects(ops.search(user,{q:"A"},()=>{throw new Error("Provider unavailable");}),/Provider unavailable/);
  const fetchPage=async()=>({jobs:[],cursor:""});
  await ops.search(user,{q:"A"},fetchPage);
  await assert.rejects(ops.search(user,{q:"B"},fetchPage),{status:429});
  clock+=2000;assert.equal(dayKey(clock),"2026-10-15");
  await ops.search(user,{q:"B"},fetchPage);
  clock+=16*60000;await assert.rejects(ops.search(user,{q:"B"},fetchPage),{status:429});
  assert.equal(searchKey({a:["B","A"],b:1}),searchKey({b:1,a:["A","B"]}));
  assert.notEqual(searchKey({q:"A",cursor:"1"}),searchKey({q:"A",cursor:"2"}));
});

test("a multi-page search uses one allowance and reuses raw pages for another customer",async t=>{
  const f=await fixture(t),req=()=>f.request(f.employee.cookie),eid=f.employee.data.user.id;
  await f.call(`/api/business/employees/${eid}/limit`,"PUT",{dailyLimit:1},f.admin.cookie);
  let calls=0;
  const load=fetchPage=>Promise.all([0,1,2].map(cursor=>fetchPage({q:"Engineer",cursor},async()=>{calls++;return {jobs:[{id:cursor}]};})));
  const pages=await f.accounts.businessSearchBatch(req(),load);
  assert.equal(pages.length,3);assert.equal(calls,3);
  pages[0].jobs[0].assessment={private:true};
  const cached=await f.accounts.businessSearchBatch(req(),load);
  assert.equal(cached[0].jobs[0].assessment,undefined);assert.equal(calls,3);
  const dashboard=(await f.call("/api/business/dashboard","GET",{},f.admin.cookie)).data;
  assert.equal(dashboard.employees[0].used,1);assert.equal(dashboard.employees[0].cacheHits,1);
  await assert.rejects(f.accounts.businessSearchBatch(req(),fetchPage=>fetchPage({q:"New search"},async()=>({jobs:[]}))),{status:429});
});
