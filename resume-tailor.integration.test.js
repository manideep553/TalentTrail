const test=require("node:test");
const assert=require("node:assert/strict");
const {spawn}=require("node:child_process");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");

test("resume drafts require access, cache unchanged requests, reject stale saves and preserve source versions", async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"resume-tailor-"));
  const log=path.join(directory,"ai.log");
  const child=spawn(process.execPath,["-r",path.join(__dirname,"test-fixtures/grouped-jobspipe.cjs"),"server.js"],{cwd:__dirname,
    env:{...process.env,PORT:"4247",HOST:"127.0.0.1",APP_DATA_DIR:directory,AUTO_START_OLLAMA:"0",OLLAMA_MODEL:"fixture-model",OLLAMA_RESUME_MODEL:"fixture-model",TEST_AI_LOG:log,TEST_TAILOR_DELAY:"200",BILLING_ENFORCED:"0"},stdio:["ignore","pipe","pipe"]});
  const base="http://127.0.0.1:4247";
  try {
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Startup timed out")),10000);child.stdout.on("data",chunk=>{if(chunk.toString().includes("running at")){clearTimeout(timer);resolve();}});child.once("exit",()=>{clearTimeout(timer);reject(new Error("Server exited"));});});
    async function register(email) {
      const response=await fetch(base+"/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"Test",email,region:"India",role:"customer",password:"test-password-123"})});
      const data=await response.json();
      return {customer:data.customers[0],headers:{Cookie:response.headers.get("set-cookie").split(";")[0],"Content-Type":"application/json","X-CSRF-Token":data.csrfToken}};
    }
    const owner=await register("tailor@example.test"), other=await register("other-tailor@example.test");
    const call=async(url,method,body,headers=owner.headers)=>{
      const response=await fetch(base+url,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
      return {status:response.status,...await response.json()};
    };
    const url=`/api/customers/${owner.customer.id}`;
    const profile={firstName:"Test",lastName:"Person",fullName:"Test Person",email:"tailor@example.test",mobile:"9998887777",summary:"Built accessible React interfaces.",skills:"Testing, Accessibility",technologies:"React, JavaScript",experiences:[{title:"Engineer",company:"Example",startDate:"2020-01",endDate:"2024-01",details:"Built React interfaces and improved accessibility."}]};
    let customer=(await call(url,"PUT",{profile,expectedRevision:owner.customer.revision})).customer;
    const request={customerId:customer.id,resumeVersionId:customer.resumeVersionId,expectedRevision:customer.revision,job:{title:"Frontend Engineer",company:"Acme",url:"https://example.test/job/1",roleDetails:"Build accessible React interfaces."}};
    assert.equal((await call("/api/resume-tailor","POST",request,{})).status,401);
    assert.equal((await call("/api/resume-tailor","POST",request,{...owner.headers,"X-CSRF-Token":""})).status,403);
    assert.equal((await call("/api/resume-tailor","POST",request,other.headers)).status,404);
    assert.equal((await call("/api/resume-tailor","POST",{...request,expectedRevision:-1})).status,409);
    assert.equal((await call("/api/resume-tailor","POST",{...request,job:{...request.job,roleDetails:""}})).status,422);
    const draft=await call("/api/resume-tailor","POST",request);
    assert.equal(draft.status,200); assert.equal(draft.cached,false); assert.equal(draft.changes.length,2);
    assert.equal((await call("/api/resume-tailor","POST",request)).cached,true);
    assert.equal(fs.readFileSync(log,"utf8").trim().split("\n").length,1);
    assert.deepEqual((await call(url,"GET")).customer.profile,customer.profile);
    assert.equal((await call(url+"/resume-versions","POST",{name:"Invalid",expectedRevision:customer.revision,tailoring:{technologies:"React, JavaScript, AWS"}})).status,400);
    const tailoring={summary:draft.changes[0].text,skills:draft.skills,technologies:draft.technologies,experienceDetails:["Reviewed accessible interface work."]};
    const saved=await call(url+"/resume-versions","POST",{name:"Acme frontend",expectedRevision:draft.sourceRevision,tailoring});
    assert.equal(saved.status,201); assert.notEqual(saved.customer.resumeVersionId,customer.resumeVersionId);
    assert.equal(saved.customer.profile.summary,tailoring.summary);
    assert.equal(saved.customer.profile.email,profile.email);
    assert.equal(saved.customer.profile.experiences[0].company,"Example");
    assert.equal(saved.customer.profile.experiences[0].details,tailoring.experienceDetails[0]);
    assert.equal((await call(url+"/resume-versions","POST",{name:"Stale",expectedRevision:draft.sourceRevision,tailoring})).status,409);
    const restored=await call(url+"/resume-versions/"+customer.resumeVersionId,"PUT",{activate:true,expectedRevision:saved.customer.revision});
    assert.deepEqual(restored.customer.profile,customer.profile);
    customer=restored.customer;
    // A profile edited while inference is running must not receive an obsolete draft.
    const pending=call("/api/resume-tailor","POST",{...request,expectedRevision:customer.revision,job:{...request.job,roleDetails:"A different frontend role."}});
    await new Promise(resolve=>setTimeout(resolve,70));
    assert.equal((await call(url,"PUT",{profile:{...profile,summary:"Updated summary"},expectedRevision:customer.revision})).status,200);
    assert.equal((await pending).status,409);
    assert.equal((await fetch(base+"/resume-tailor.js")).status,404);
  } finally {
    if(child.exitCode===null){const exited=new Promise(resolve=>child.once("exit",resolve));child.kill();await exited;}
    fs.rmSync(directory,{recursive:true,force:true});
  }
});
