const test=require("node:test"),assert=require("node:assert/strict");
const {spawn}=require("node:child_process");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");

test("HTTP business search reuses raw postings but matches each resume and enforces employee allowance",async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"business-http-")),log=path.join(directory,"provider.log");
  const child=spawn(process.execPath,["-r",path.join(__dirname,"test-fixtures/grouped-jobspipe.cjs"),"server.js"],{cwd:__dirname,env:{...process.env,PORT:"4236",BILLING_ENFORCED:"0",AUTO_START_OLLAMA:"0",APP_DATA_DIR:directory,JOBSPIPE_API_KEY:"fixture",TEST_PROVIDER_LOG:log,TEST_AI_LOG:path.join(directory,"ai.log")},stdio:["ignore","pipe","pipe"]});
  let stderr="";child.stderr.on("data",chunk=>{stderr+=chunk;});
  try {
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Server timeout")),10000);child.stdout.on("data",chunk=>{if(String(chunk).includes("running at")){clearTimeout(timer);resolve();}});child.once("exit",()=>{clearTimeout(timer);reject(new Error(stderr));});});
    const base="http://127.0.0.1:4236";
    async function call(url,method="GET",body,headers={}) {
      const response=await fetch(base+url,{method,headers:{"Content-Type":"application/json",...headers},body:body?JSON.stringify(body):undefined});
      return {response,status:response.status,data:await response.json()};
    }
    const auth=await call("/api/auth/register","POST",{name:"Business",email:"business@http.test",role:"business",password:"test-password-123"});
    const headers={Cookie:auth.response.headers.get("set-cookie").split(";")[0],"X-CSRF-Token":auth.data.csrfToken};
    const employee=await call("/api/employees","POST",{name:"Recruiter",email:"recruiter@http.test",password:"test-password-123"},headers);
    const ids=[];
    for(const [name,years] of [["First",3],["Second",1]]) {
      const customer=await call("/api/customers","POST",{name,email:`${name}@http.test`,region:"India"},headers);ids.push(customer.data.customer.id);
      await call(`/api/customers/${customer.data.customer.id}`,"PUT",{profile:{fullName:name,technologies:"React",experienceOverrideYears:String(years),experienceOverrideMonths:"0"}},headers);
    }
    await call("/api/business/assignments","PUT",{customerIds:ids,employeeIds:[employee.data.employee.id],mode:"add"},headers);
    await call(`/api/business/employees/${employee.data.employee.id}/limit`,"PUT",{dailyLimit:1},headers);
    const login=await call("/api/auth/login","POST",{email:"recruiter@http.test",role:"business",password:"test-password-123"});
    const employeeHeaders={Cookie:login.response.headers.get("set-cookie").split(";")[0],"X-CSRF-Token":login.data.csrfToken};
    const query=id=>"/api/jobs?"+new URLSearchParams({customerId:id,countryCode:"IN",titles:"Software Engineer",technologies:"React"});
    const first=await call(query(ids[0]),"GET",null,employeeHeaders);assert.equal(first.status,200);assert.ok(first.data.jobs.length>0);
    const count=()=>fs.readFileSync(log,"utf8").trim().split("\n").length;
    const afterFirst=count();
    const second=await call(query(ids[1]),"GET",null,employeeHeaders);assert.equal(second.status,200);assert.equal(second.data.jobs.length,0);assert.equal(count(),afterFirst);
    assert.notEqual(second.data.searchId,first.data.searchId);
    assert.equal((await call(query(ids[0])+"&remoteOnly=true","GET",null,employeeHeaders)).status,429);assert.equal(count(),afterFirst);
    assert.equal((await call("/api/business/dashboard","GET",null,employeeHeaders)).status,403);
    assert.equal((await call(`/api/business/employees/${employee.data.employee.id}/limit`,"PUT",{dailyLimit:5},{Cookie:headers.Cookie})).status,403);
    const dashboard=(await call("/api/business/dashboard","GET",null,headers)).data;
    assert.equal(dashboard.employees[0].used,1);assert.equal(dashboard.employees[0].cacheHits,1);assert.equal(dashboard.customers.filter(c=>c.lastWorkedAt).length,2);
    assert.equal((await fetch(base+"/business-admin-ui.js")).status,200);
  }finally{if(child.exitCode===null){child.kill();await new Promise(resolve=>child.once("exit",resolve));}fs.rmSync(directory,{recursive:true,force:true});}
});
