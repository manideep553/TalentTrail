const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { Readable } = require("node:stream");
const { createAccounts } = require("./accounts");

test("uploaded resume files persist across restart, stay separate per version, and enforce customer access", async () => {
  const directory = mkdtempSync(join(tmpdir(), "resume-files-"));
  const options = {
    directory,
    sendJson(response, status, data) { response.status = status; response.data = data; },
    async readJsonBody(request) { let text = ""; for await (const chunk of request) text += chunk; return JSON.parse(text); }
  };
  let accounts = createAccounts(options);
  const tokens = new Map();
  async function call(url, method = "GET", body = {}, cookie = "", headers = {}) {
    const request = Readable.from([Buffer.isBuffer(body) ? body : JSON.stringify(body)]);
    Object.assign(request, {method, headers:{host:"localhost:4173", cookie, "x-csrf-token":tokens.get(cookie) || "", ...headers}, socket:{remoteAddress:"127.0.0.1"}});
    const response = {headers:{}, setHeader(key, value) { this.headers[key] = value; }};
    await accounts.route(request, response, url);
    response.cookie = response.headers["Set-Cookie"]?.split(";")[0];
    if (response.cookie) tokens.set(response.cookie, response.data.csrfToken);
    return response;
  }
  try {
    const register = email => call("/api/auth/register", "POST", {name:"Resume owner", region:"India", email, role:"customer", password:"test-password-123"});
    const owner = await register("resume-owner@example.test"), other = await register("resume-other@example.test");
    const base = `/api/customers/${owner.data.customers[0].id}`;
    const filePath = `${base}/resume-file/default`;
    const bytes = Buffer.from([0x25,0x50,0x44,0x46,0,0xff,0x80,0x0a]);
    const headers = {"content-type":"application/octet-stream", "x-resume-name":encodeURIComponent("Alex resume.pdf")};
    assert.equal((await call(filePath)).status, 401);
    assert.equal((await call(filePath, "GET", {}, other.cookie)).status, 404);
    assert.equal((await call(filePath, "GET", {}, owner.cookie)).data.file, null);
    assert.equal((await call(filePath, "PUT", bytes, owner.cookie, {...headers, "x-csrf-token":"bad"})).status, 403);
    assert.equal((await call(filePath, "PUT", bytes, other.cookie, headers)).status, 404);
    assert.equal((await call(filePath, "PUT", bytes, owner.cookie, {...headers, "content-type":"text/html"})).status, 415);
    for (const name of ["../resume.pdf", "resume.exe", "resume\r\n.pdf", "%invalid", ""]) {
      assert.equal((await call(filePath, "PUT", bytes, owner.cookie, {...headers, "x-resume-name":encodeURIComponent(name)})).status, 400);
    }
    assert.equal((await call(filePath, "PUT", Buffer.alloc(0), owner.cookie, headers)).status, 400);
    assert.equal((await call(filePath, "PUT", Buffer.alloc(10 * 1024 * 1024 + 1), owner.cookie, headers)).status, 413);
    assert.equal((await call(filePath, "PUT", bytes, owner.cookie, headers)).status, 200);
    let restored = (await call(filePath, "GET", {}, owner.cookie)).data.file;
    assert.equal(restored.name, "Alex resume.pdf");
    assert.deepEqual(Buffer.from(restored.data, "base64"), bytes);
    const customer = (await call(base, "GET", {}, owner.cookie)).data.customer;
    const created = await call(base + "/resume-versions", "POST", {name:"Cloud", expectedRevision:customer.revision}, owner.cookie);
    const versionId = created.data.customer.resumeVersionId;
    assert.equal((await call(`${base}/resume-file/${versionId}`, "GET", {}, owner.cookie)).data.file, null);
    assert.equal((await call(filePath, "PUT", bytes, owner.cookie, headers)).status, 409);
    assert.equal((await call(`${base}/resume-file/missing`, "PUT", bytes, owner.cookie, headers)).status, 404);
    const word = Buffer.from([0x50,0x4b,3,4,0,0x80,0xff]);
    const wordPath = `${base}/resume-file/${versionId}`;
    assert.equal((await call(wordPath, "PUT", word, owner.cookie, {...headers, "x-resume-name":encodeURIComponent("Resume cloud.docx")})).status, 200);
    const current = (await call(base, "GET", {}, owner.cookie)).data.customer;
    await call(base, "PUT", {profile:{...current.profile, summary:"Updated summary"}, expectedRevision:current.revision}, owner.cookie);
    accounts.close(); accounts = createAccounts(options);
    restored = (await call(filePath, "GET", {}, owner.cookie)).data.file;
    assert.deepEqual(Buffer.from(restored.data, "base64"), bytes);
    const restoredWord = (await call(wordPath, "GET", {}, owner.cookie)).data.file;
    assert.equal(restoredWord.name, "Resume cloud.docx");
    assert.deepEqual(Buffer.from(restoredWord.data, "base64"), word);
    assert.equal((await call(wordPath, "DELETE", {}, owner.cookie)).status, 405);
  } finally { accounts.close(); rmSync(directory, {recursive:true, force:true}); }
});

test("customer assignments restrict employee access and duplicate applications preserve the original actor",async()=>{
  const directory=mkdtempSync(join(tmpdir(),"customer-assignments-"));
  const options={directory,sendJson(response,status,data){response.status=status;response.data=data;},async readJsonBody(request){let body="";for await(const chunk of request)body+=chunk;return JSON.parse(body);}};
  let accounts=createAccounts(options);const tokens=new Map();
  async function call(url,method="GET",body={},cookie="",csrf=true){
    const request=Readable.from([JSON.stringify(body)]);Object.assign(request,{method,headers:{host:"localhost:4173",cookie,"x-csrf-token":csrf?tokens.get(cookie)||"":""},socket:{remoteAddress:"127.0.0.1"}});
    const response={headers:{},setHeader(key,value){this.headers[key]=value;}};await accounts.route(request,response,url);response.cookie=response.headers["Set-Cookie"]?.split(";")[0];if(response.cookie)tokens.set(response.cookie,response.data.csrfToken);return response;
  }
  try {
    const register=email=>call("/api/auth/register","POST",{name:email,email,role:"business",password:"test-password-123"});
    const admin=await register("admin@example.test"),other=await register("other@example.test");
    const employee=async(name,owner)=>{
      const result=await call("/api/employees","POST",{name,email:`${name}@example.test`,password:"test-password-123"},owner.cookie);
      const login=await call("/api/auth/login","POST",{email:`${name}@example.test`,password:"test-password-123",role:"business"});return {id:result.data.employee.id,cookie:login.cookie};
    };
    const one=await employee("One",admin),two=await employee("Two",admin),foreign=await employee("Foreign",other);
    const customer=(await call("/api/customers","POST",{name:"Candidate",email:"candidate@example.test",region:"India",mobile:"+91 98765 43210"},admin.cookie)).data.customer;
    assert.equal(customer.mobile,"+91 98765 43210");assert.equal(customer.profile.mobile,customer.mobile);
    assert.equal((await call("/api/customers","POST",{name:"Invalid",email:"invalid@example.test",region:"India",mobile:123},admin.cookie)).status,400);
    const path=`/api/customers/${customer.id}`;
    assert.equal((await call("/api/customers","GET",{},one.cookie)).data.customers.length,0);
    for(const suffix of ["","/jobs","/activity","/applications","/resume-versions","/resume-file/default"])assert.equal((await call(path+suffix,"GET",{},one.cookie)).status,404);
    assert.equal((await call(path+"/assignments","PUT",{employeeIds:[one.id]},one.cookie)).status,403);
    assert.equal((await call(path+"/assignments","PUT",{employeeIds:[one.id]},admin.cookie,false)).status,403);
    assert.equal((await call(path+"/assignments","PUT",{employeeIds:[foreign.id]},admin.cookie)).status,400);
    assert.equal((await call(path+"/assignments","PUT",{employeeIds:[one.id,two.id]},admin.cookie)).status,200);
    assert.equal((await call("/api/customers","GET",{},one.cookie)).data.customers.length,1);
    const job={title:"Engineer",company:"Example",url:"https://example.test/jobs/123"};
    const first=await call(path+"/jobs","PUT",{job,status:"applied",appliedBy:"spoofed",appliedName:"Spoofed"},one.cookie);
    assert.equal(first.status,200);assert.equal(first.data.record.appliedBy,one.id);assert.equal(first.data.record.appliedName,"One");
    const again=await call(path+"/jobs","PUT",{job,status:"applied"},two.cookie);
    assert.equal(again.status,409);assert.match(again.data.error,/Already applied by One/);
    assert.equal((await call(path+"/jobs","PUT",{job,status:"opened"},two.cookie)).status,409);
    await call(path+"/applications","POST",job,two.cookie);
    const record=(await call(path+"/jobs","GET",{},admin.cookie)).data.records[0];
    assert.equal(record.appliedBy,one.id);assert.equal(record.appliedAt,first.data.record.appliedAt);
    const otherCustomer=(await call("/api/customers","POST",{name:"Other Candidate",email:"another@example.test",region:"India"},admin.cookie)).data.customer;
    assert.equal((await call(`/api/customers/${otherCustomer.id}/jobs`,"PUT",{job,status:"applied"},admin.cookie)).status,200);
    assert.equal((await call(path+"/jobs","PUT",{job,status:"opened"},admin.cookie)).status,200);
    const race=await Promise.all([call(path+"/jobs","PUT",{job,status:"applied"},one.cookie),call(path+"/jobs","PUT",{job,status:"applied"},two.cookie)]);
    assert.deepEqual(race.map(result=>result.status).sort(),[200,409]);
    accounts.close();accounts=createAccounts(options);
    assert.equal((await call(path,"GET",{},one.cookie)).status,200);
    assert.equal((await call(path,"GET",{},one.cookie)).data.customer.mobile,"+91 98765 43210");
    assert.equal((await call(path+"/assignments","PUT",{employeeIds:[two.id]},admin.cookie)).status,200);
    assert.equal((await call(path,"GET",{},one.cookie)).status,404);
    assert.equal((await call(path+"/resume-file/default","GET",{},one.cookie)).status,404);
    assert.throws(()=>accounts.getCustomer({headers:{cookie:one.cookie}},customer.id),{status:404});
    const made=await call("/api/customers","POST",{name:"Self-created",email:"self@example.test",region:"India"},one.cookie);
    assert.equal(made.status,201);assert.equal(made.data.customer.assignments[0].id,one.id);
    await call(`/api/employees/${two.id}`,"DELETE",{},admin.cookie);
    assert.equal((await call(path+"/assignments","PUT",{employeeIds:[two.id]},admin.cookie)).status,400);
  }finally{accounts.close();rmSync(directory,{recursive:true,force:true});}
});

test("business admins manage employees, employees share only their business, and revocation preserves attribution", async () => {
  const directory=mkdtempSync(join(tmpdir(),"business-employees-"));
  const options={directory,sendJson(response,status,data){response.status=status;response.data=data;},async readJsonBody(request){let body="";for await(const chunk of request)body+=chunk;return JSON.parse(body);}};
  let accounts=createAccounts(options);
  const tokens=new Map();
  async function call(url,method="GET",body={},cookie="",csrf=true){
    const request=Readable.from([JSON.stringify(body)]);
    Object.assign(request,{method,headers:{host:"localhost:4173",cookie,"x-csrf-token":csrf?tokens.get(cookie)||"":""},socket:{remoteAddress:"127.0.0.1"}});
    const response={headers:{},setHeader(key,value){this.headers[key]=value;}};
    await accounts.route(request,response,url);
    response.cookie=response.headers["Set-Cookie"]?.split(";")[0];
    if(response.cookie)tokens.set(response.cookie,response.data.csrfToken);
    return response;
  }
  try {
    const register=(email,role="business")=>call("/api/auth/register","POST",{name:email,region:"India",email,role,password:"test-password-123"});
    const admin=await register("admin@example.test");
    const outsider=await register("outsider@example.test");
    const personal=await register("personal@example.test","customer");
    assert.equal(admin.data.user.isAdmin,true);
    assert.equal((await call("/api/employees","GET",{},personal.cookie)).status,403);
    assert.equal((await call("/api/employees")).status,401);
    const body={name:"Recruiter",email:"recruiter@example.test",password:"employee-password-123",isAdmin:true,business_owner_id:outsider.data.user.id};
    assert.equal((await call("/api/employees","POST",body,admin.cookie,false)).status,403);
    const created=await call("/api/employees","POST",body,admin.cookie);
    assert.equal(created.status,201);
    assert.equal(JSON.stringify(created.data).includes(body.password),false);
    assert.equal((await call("/api/employees","POST",body,admin.cookie)).status,409);
    const loginBody={email:body.email,password:body.password,role:"business"};
    const automatic=await call("/api/auth/login","POST",{email:body.email.toUpperCase(),password:body.password});
    assert.equal(automatic.status,200);assert.equal(automatic.data.user.isAdmin,false);assert.equal(automatic.data.user.businessId,admin.data.user.id);
    const claimedAdmin=await call("/api/auth/login","POST",{email:body.email,password:body.password,role:"customer",isAdmin:true,businessId:outsider.data.user.id});
    assert.equal(claimedAdmin.status,200);assert.equal(claimedAdmin.data.user.role,"business");assert.equal(claimedAdmin.data.user.isAdmin,false);assert.equal(claimedAdmin.data.user.businessId,admin.data.user.id);
    assert.equal((await call("/api/auth/login","POST",{email:body.email,password:"incorrect-password"})).status,401);
    let employee=await call("/api/auth/login","POST",loginBody);
    assert.equal(employee.status,200); assert.equal(employee.data.user.isAdmin,false);
    assert.equal(employee.data.user.businessId,admin.data.user.id);
    for(const method of ["GET","POST","DELETE"])assert.equal((await call(method==="DELETE"?`/api/employees/${created.data.employee.id}`:"/api/employees",method,body,employee.cookie)).status,403);
    const customer=await call("/api/customers","POST",{name:"Candidate",email:"candidate@example.test",region:"India"},employee.cookie);
    const id=customer.data.customer.id;
    assert.equal((await call(`/api/customers/${id}`,"GET",{},admin.cookie)).status,200);
    assert.equal((await call(`/api/customers/${id}`,"GET",{},outsider.cookie)).status,404);
    const job={title:"Engineer",company:"Example",url:"https://example.test/jobs/123"};
    await call(`/api/customers/${id}/jobs`,"PUT",{job,status:"applied"},employee.cookie);
    assert.equal((await call(`/api/customers/${id}/activity`,"GET",{},admin.cookie)).data.activity[0].actorId,created.data.employee.id);
    accounts.close(); accounts=createAccounts(options);
    employee=await call("/api/auth/login","POST",loginBody);
    assert.equal(employee.status,200);
    assert.equal((await call(`/api/employees/${admin.data.user.id}`,"DELETE",{},admin.cookie)).status,404);
    assert.equal((await call(`/api/employees/${created.data.employee.id}`,"DELETE",{},outsider.cookie)).status,404);
    assert.equal((await call(`/api/employees/${created.data.employee.id}`,"DELETE",{},admin.cookie,false)).status,403);
    assert.equal((await call(`/api/employees/${created.data.employee.id}`,"DELETE",{},admin.cookie)).status,200);
    assert.equal((await call("/api/customers","GET",{},employee.cookie)).status,401);
    assert.equal((await call("/api/auth/login","POST",loginBody)).status,401);
    assert.equal((await call("/api/employees","GET",{},admin.cookie)).data.employees[0].active,false);
    const events=(await call(`/api/customers/${id}/activity`,"GET",{},admin.cookie)).data.activity;
    assert.equal(events[0].actorName,"Recruiter"); assert.equal(events[0].actorEmail,body.email);
    assert.equal((await call("/api/employees","GET",{},outsider.cookie)).data.employees.length,0);
    accounts.close(); accounts=createAccounts(options);
    assert.equal((await call("/api/auth/login","POST",loginBody)).status,401);
    assert.equal((await call(`/api/customers/${id}/jobs`,"GET",{},admin.cookie)).data.records[0].status,"applied");
  } finally {accounts.close();rmSync(directory,{recursive:true,force:true});}
});

test("resume versions isolate edits, protect stale saves, enforce ownership and survive restart", async () => {
  const directory = mkdtempSync(join(tmpdir(), "resume-versions-test-"));
  const options = { directory, sendJson(response,status,data) {response.status=status;response.data=data;}, async readJsonBody(request) {let body="";for await(const chunk of request)body+=chunk;return JSON.parse(body);} };
  let accounts = createAccounts(options);
  const tokens = new Map();
  async function call(url, method="GET", body={}, cookie="", csrf=true) {
    const request=Readable.from([JSON.stringify(body)]);
    Object.assign(request,{method,headers:{host:"localhost:4173",cookie,"x-csrf-token":csrf ? tokens.get(cookie) || "" : ""},socket:{remoteAddress:"127.0.0.1"}});
    const response={headers:{},setHeader(key,value){this.headers[key]=value;}};
    await accounts.route(request,response,url);
    response.cookie=response.headers["Set-Cookie"]?.split(";")[0];
    if(response.cookie)tokens.set(response.cookie,response.data.csrfToken);
    return response;
  }
  try {
    const register = email => call("/api/auth/register","POST",{name:"Test",region:"India",email,role:"customer",password:"test-password-123"});
    const owner=await register("versions@example.test");
    const other=await register("other-versions@example.test");
    const id=owner.data.customers[0].id;
    const base=`/api/customers/${id}`;
    const versions=base+"/resume-versions";
    let customer=(await call(base,"GET",{},owner.cookie)).data.customer;
    const main={firstName:"Taylor",lastName:"van Reed",fullName:"Taylor van Reed",email:"versions@example.test",profileRegion:"India",technologies:"React",experiences:[{title:"Frontend Engineer",company:"Example",startDate:"2020-01",endDate:"2024-01"}]};
    customer=(await call(base,"PUT",{profile:main,expectedRevision:customer.revision,expectedResumeVersionId:"default"},owner.cookie)).data.customer;
    assert.equal((await call(versions,"GET",{},owner.cookie)).data.versions[0].name,"Main resume");
    assert.equal((await call(versions,"GET",{},other.cookie)).status,404);
    assert.equal((await call(versions,"POST",{name:"Cloud",expectedRevision:customer.revision},owner.cookie,false)).status,403);
    let created=await call(versions,"POST",{name:"Cloud",expectedRevision:customer.revision},owner.cookie);
    assert.equal(created.status,201);
    customer=created.data.customer;
    const cloudId=customer.resumeVersionId;
    assert.notEqual(cloudId,"default");
    assert.deepEqual(customer.profile,main);
    const cloud={...main,technologies:"AWS, Terraform",experiences:[{...main.experiences[0],title:"Cloud Engineer"}]};
    customer=(await call(base,"PUT",{profile:cloud,expectedRevision:customer.revision,expectedResumeVersionId:cloudId},owner.cookie)).data.customer;
    assert.equal((await call(base,"PUT",{profile:main,expectedRevision:customer.revision,expectedResumeVersionId:"default"},owner.cookie)).status,409);
    assert.equal((await call(versions,"POST",{name:"cloud",expectedRevision:customer.revision},owner.cookie)).status,409);
    assert.equal((await call(versions,"POST",{name:"x".repeat(61),expectedRevision:customer.revision},owner.cookie)).status,400);
    assert.equal((await call(versions+"/"+cloudId,"PUT",{activate:true,expectedRevision:customer.revision},other.cookie)).status,404);
    assert.equal((await call(versions+"/default","PUT",{activate:true,expectedRevision:0},owner.cookie)).status,409);
    customer=(await call(versions+"/default","PUT",{activate:true,expectedRevision:customer.revision},owner.cookie)).data.customer;
    assert.deepEqual(customer.profile,main);
    created=await call(versions+"/"+cloudId,"PUT",{name:"Cloud infrastructure",expectedRevision:customer.revision},owner.cookie);
    assert.equal(created.status,200); customer=created.data.customer;
    assert.equal(customer.resumeVersionId,"default");
    customer=(await call(versions+"/"+cloudId,"PUT",{activate:true,expectedRevision:customer.revision},owner.cookie)).data.customer;
    assert.deepEqual(customer.profile,cloud);
    accounts.close(); accounts=createAccounts(options);
    customer=(await call(base,"GET",{},owner.cookie)).data.customer;
    assert.equal(customer.resumeVersionId,cloudId); assert.deepEqual(customer.profile,cloud);
    assert.deepEqual((await call(versions,"GET",{},owner.cookie)).data.versions.map(version=>version.name),["Main resume","Cloud infrastructure"]);
  } finally { accounts.close(); rmSync(directory,{recursive:true,force:true}); }
});

test("accounts persist, enforce roles and isolate customer profiles and application activity", async () => {
  const directory = mkdtempSync(join(tmpdir(), "resume-accounts-test-"));
  const options = {
    directory,
    sendJson(response, status, data) { response.status = status; response.data = data; },
    async readJsonBody(request) { let body = ""; for await (const chunk of request) body += chunk; return JSON.parse(body); }
  };
  let accounts = createAccounts(options);
  const tokens = new Map();
  const call = async (pathname, method = "GET", body = {}, cookie = "", origin, extraHeaders = {}) => {
    const request = Readable.from([JSON.stringify(body)]);
    request.method = method;
    request.headers = { host: "localhost:4173", cookie, "x-csrf-token": tokens.get(cookie) || "", ...(origin ? { origin } : {}), ...extraHeaders };
    request.socket = { remoteAddress: "127.0.0.1" };
    const response = { headers: {}, setHeader(name, value) { this.headers[name] = value; } };
    await accounts.route(request, response, pathname);
    if (response.data.csrfToken && response.headers["Set-Cookie"]) tokens.set(response.headers["Set-Cookie"].split(";")[0], response.data.csrfToken);
    return { ...response, cookie: response.headers["Set-Cookie"]?.split(";")[0] };
  };
  const register = (email, role) => call("/api/auth/register", "POST", { name: email.split("@")[0], email, password: "test-password-123", role, region: "Bengaluru, India" });
  try {
    const business = await register("business@example.test", "business");
    const otherBusiness = await register("other-business@example.test", "business");
    const customer = await register("customer@example.test", "customer");
    assert.equal(business.status, 200);
    assert.match(business.headers["Set-Cookie"], /HttpOnly; SameSite=Strict/);
    const created = await call("/api/customers", "POST", { name: "Taylor Morgan", region: "London, UK", email: "taylor@example.test" }, business.cookie);
    assert.equal(created.status, 201);
    const id = created.data.customer.id;
    assert.equal((await call(`/api/customers/${id}`, "PUT", { profile: {} }, business.cookie, undefined, { "x-csrf-token": "" })).status, 403);
    assert.equal((await call(`/api/customers/${id}`, "GET", {}, business.cookie, undefined, { "sec-fetch-site": "cross-site" })).status, 403);
    assert.equal((await call(`/api/customers/${id}`, "PUT", { profile: { summary: { malicious: true } } }, business.cookie)).status, 400);
    assert.equal((await call(`/api/customers/${id}`, "PUT", { profile: { experienceOverrideMonths: "12" } }, business.cookie)).status, 400);
    assert.equal((await call("/api/customers")).status, 401);
    assert.equal((await call(`/api/customers/${id}`, "GET", {}, customer.cookie)).status, 404);
    assert.equal((await call(`/api/customers/${id}`, "GET", {}, otherBusiness.cookie)).status, 404);
    assert.equal((await call("/api/customers", "GET", {}, otherBusiness.cookie)).data.customers.length, 0);
    assert.equal((await call("/api/customers", "POST", { name: "Forbidden" }, customer.cookie)).status, 403);
    for(const jobCompanies of ["Microsoft",[null],["A".repeat(501)],Array(2001).fill("Microsoft")])assert.equal((await call(`/api/customers/${id}`,"PUT",{profile:{jobCompanies}},business.cookie)).status,400);
    assert.deepEqual((await call(`/api/customers/${id}`,"PUT",{profile:{jobCompanies:[" Microsoft ","microsoft","Google"]}},business.cookie)).data.customer.profile.jobCompanies,["Microsoft","Google"]);
    const profile = { fullName: "Taylor Morgan", email: "taylor@example.test", profileRegion: "Manchester, UK", technologies: "React", preferredCompanies: "Google\nMicrosoft", jobCompanies:["Microsoft","Google"], experienceOverrideYears: "4", experienceOverrideMonths: "6", experiences: [{ title: "Engineer", company: "Example", startDate: "2020-01", endDate: "2025-01" }] };
    assert.equal((await call(`/api/customers/${id}`, "PUT", { profile }, business.cookie)).status, 200);
    assert.equal((await call(`/api/customers/${id}`, "PUT", { profile: { fullName: "Older edit" }, expectedRevision: 0 }, business.cookie)).status, 409);
    assert.deepEqual((await call(`/api/customers/${id}`, "GET", {}, business.cookie)).data.customer.profile, profile);
    assert.equal((await call(`/api/customers/${id}`, "PUT", { profile }, otherBusiness.cookie)).status, 404);
    assert.equal((await call(`/api/customers/${id}`, "PUT", { profile }, business.cookie, "https://unrelated.example")).status, 403);
    const ownId = customer.data.customers[0].id;
    assert.equal((await call(`/api/customers/${ownId}`, "GET", {}, business.cookie)).status, 404);
    assert.equal((await call(`/api/customers/${id}/applications`, "POST", { title: "Engineer", company: "Example", url: "javascript:alert(1)" }, business.cookie)).status, 400);
    assert.equal((await call(`/api/customers/${id}/applications`, "POST", { title: "Engineer", company: "Example", url: "https://example.com/jobs/123" }, business.cookie)).status, 201);
    assert.equal((await call(`/api/customers/${id}/applications`, "GET", {}, otherBusiness.cookie)).status, 404);
    assert.equal((await call(`/api/customers/${id}/applications`, "GET", {}, business.cookie)).data.applications.length, 1);
    const savedJob = { title:"Engineer",company:"Example",url:"https://example.com/jobs/123",roleDetails:"Build Python services",workMode:"Remote",postedAt:"2026-10-10" };
    const saveJob = changes => call(`/api/customers/${id}/jobs`,"PUT",{job:savedJob,...changes},business.cookie);
    assert.equal((await saveJob({saved:true})).data.record.saved,true);
    assert.equal((await saveJob({viewed:true})).data.record.viewed,true);
    assert.equal((await saveJob({viewed:"true"})).status,400);
    assert.equal((await saveJob({hidden:true})).data.record.hidden,true);
    assert.equal((await saveJob({status:"interview"})).data.record.status,"interview");
    assert.equal((await call(`/api/customers/${id}/jobs`,"GET",{},otherBusiness.cookie)).status,404);
    assert.equal((await call(`/api/customers/${id}/jobs`,"PUT",{job:savedJob,saved:true},otherBusiness.cookie)).status,404);
    assert.equal((await call(`/api/customers/${id}/jobs`,"PUT",{job:savedJob,saved:true},business.cookie,undefined,{"x-csrf-token":""})).status,403);
    assert.equal((await saveJob({hidden:"true"})).status,400);
    assert.equal((await saveJob({status:"submitted-automatically"})).status,400);
    const directoryCustomer=(await call("/api/customers","GET",{},business.cookie)).data.customers.find(item=>item.id===id);
    assert.equal(directoryCustomer.progress.saved,1);
    assert.equal(directoryCustomer.progress.hidden,1);
    assert.equal(directoryCustomer.progress.interview,1);
    assert.equal(directoryCustomer.applications[0].status,"interview");
    assert.equal((await call("/api/customers","GET",{},otherBusiness.cookie)).data.customers.length,0);
    const activityUrl = `/api/customers/${id}/activity`;
    assert.equal((await call(activityUrl,"GET",{},otherBusiness.cookie)).status,404);
    assert.equal((await call(`/api/customers/${ownId}/activity`,"GET",{},customer.cookie)).status,403);
    assert.equal((await call(activityUrl,"PUT",{},business.cookie)).status,405);
    let activity=(await call(activityUrl,"GET",{},business.cookie)).data.activity;
    assert.equal(activity.length,2);
    assert.equal(activity[0].action,"stage_changed");
    assert.equal(activity[0].previousStatus,"opened");
    assert.equal(activity[0].status,"interview");
    assert.equal(activity[1].action,"posting_opened");
    await saveJob({status:"offer",actorId:"spoofed",actorName:"Spoofed",actorEmail:"spoof@example.test"});
    activity=(await call(activityUrl,"GET",{},business.cookie)).data.activity;
    assert.equal(activity.length,3);
    assert.equal(activity[0].actorId,business.data.user.id);
    assert.equal(activity[0].actorName,business.data.user.name);
    assert.equal(activity[0].actorEmail,"business@example.test");
    assert.equal(activity[0].previousStatus,"interview");
    assert.equal(activity[0].status,"offer");
    assert.ok(Number.isFinite(Date.parse(activity[0].createdAt)));
    await saveJob({status:"offer"});
    assert.equal((await call(activityUrl,"GET",{},business.cookie)).data.activity.length,3);
    await saveJob({status:"interview"});
    const persistedActivity=(await call(activityUrl,"GET",{},business.cookie)).data.activity;
    const wrongRole = await call("/api/auth/login", "POST", { email: "business@example.test", password: "test-password-123", role: "customer" });
    assert.equal(wrongRole.status, 200);
    assert.equal(wrongRole.data.user.role,"business");
    const businessRequest = { headers: { cookie: business.cookie } };
    const otherRequest = { headers: { cookie: otherBusiness.cookie } };
    const snapshot = { result: { searchId: "search-1", jobs: [{ id: "job-1", assessment: { verdict: "Potential match" } }] }, state: { pending: [] } };
    const cachedReview = { experience: { status: "aligned" }, technologyChecks: [], model: "fixture" };
    assert.equal(accounts.getAssessment(businessRequest, id, "content-key"), null);
    accounts.saveAssessment(businessRequest, id, "content-key", cachedReview);
    assert.deepEqual(accounts.getAssessment(businessRequest, id, "content-key"), cachedReview);
    assert.deepEqual([...accounts.getAssessments(businessRequest, id, ["content-key", "missing"])], [["content-key", cachedReview]]);
    assert.throws(() => accounts.getAssessments(otherRequest, id, ["content-key"]), { status: 404 });
    assert.throws(() => accounts.getAssessment(otherRequest, id, "content-key"), { status: 404 });
    assert.throws(() => accounts.saveAssessment(otherRequest, id, "content-key", cachedReview), { status: 404 });
    assert.equal(accounts.getAssessment({ headers: { cookie: customer.cookie } }, ownId, "content-key"), null);
    assert.equal(accounts.getJobSearch(businessRequest, id), null);
    accounts.saveJobSearch(businessRequest, id, snapshot);
    assert.deepEqual(accounts.getJobSearchById(businessRequest, "search-1"), snapshot);
    assert.equal(accounts.getJobSearchById(businessRequest, "missing-search"), null);
    assert.throws(() => accounts.getJobSearchById(otherRequest, "search-1"), { status: 404 });
    assert.throws(() => accounts.getJobSearch(otherRequest, id), { status: 404 });
    assert.throws(() => accounts.saveJobSearch(otherRequest, id, snapshot), { status: 404 });
    accounts.saveJobSearch(businessRequest, id, { result: { searchId: "old-search" } }, "old-search");
    assert.deepEqual(accounts.getJobSearch(businessRequest, id), snapshot);
    accounts.close();
    accounts = createAccounts(options);
    assert.deepEqual((await call(activityUrl,"GET",{},business.cookie)).data.activity,persistedActivity);
    const restoredJobs=(await call(`/api/customers/${id}/jobs`,"GET",{},business.cookie)).data.records;
    assert.equal(restoredJobs[0].saved,true);
    assert.equal(restoredJobs[0].viewed,true);
    assert.equal(restoredJobs[0].hidden,true);
    assert.equal(restoredJobs[0].status,"interview");
    assert.equal((await saveJob({hidden:false})).data.record.hidden,false);
    assert.deepEqual(accounts.getAssessment(businessRequest, id, "content-key"), cachedReview);
    assert.deepEqual(accounts.getJobSearch(businessRequest, id), snapshot);
    const replacement = { result: { searchId: "search-2", jobs: [] }, state: {} };
    accounts.saveJobSearch(businessRequest, id, replacement);
    assert.deepEqual(accounts.getJobSearch(businessRequest, id), replacement);
    assert.equal(accounts.getJobSearchById(businessRequest, "search-1"), null);
    assert.equal(accounts.getJobSearch({ headers: { cookie: customer.cookie } }, ownId), null);
    assert.deepEqual((await call(`/api/customers/${id}`, "GET", {}, business.cookie)).data.customer.profile, profile);
    assert.equal((await call("/api/auth/session", "GET", {}, business.cookie)).data.user.role, "business");
    await call("/api/auth/logout", "POST", {}, business.cookie);
    assert.equal((await call("/api/customers", "GET", {}, business.cookie)).status, 401);
    const login = await call("/api/auth/login", "POST", { email: "business@example.test", password: "test-password-123", role: "business" });
    assert.equal(login.status, 200);
    assert.equal(login.data.customers[0].region, "Manchester, UK");
    for (let i = 0; i < 8; i += 1) {
      assert.equal((await call("/api/auth/login", "POST", { email: "absent@example.test", password: "wrong-password", role: "customer" })).status, 401);
    }
    assert.equal((await call("/api/auth/login", "POST", { email: "absent@example.test", password: "wrong-password", role: "customer" })).status, 429);
    const { DatabaseSync } = require("node:sqlite");
    const inspector = new DatabaseSync(join(directory, "accounts.sqlite"));
    try {
      const stored = inspector.prepare("SELECT password_hash FROM users WHERE email = ?").get("business@example.test");
      assert.notEqual(stored.password_hash, "test-password-123");
      assert.equal(stored.password_hash.length, 128);
      inspector.prepare("UPDATE sessions SET last_seen = ?").run(Date.now() - 31 * 60000);
      assert.equal((await call("/api/customers", "GET", {}, login.cookie)).status, 401);
    } finally { inspector.close(); }
  } finally {
    accounts.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
