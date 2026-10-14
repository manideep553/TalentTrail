const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const os=require("node:os");
const {spawn}=require("node:child_process");
const {createHmac}=require("node:crypto");
test("HTTP billing enforces paid search quotas, validates unauthenticated webhooks and preserves business access",async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),"billing-http-"));
  const log=path.join(directory,"provider.log");
  const child=spawn(process.execPath,["-r",path.join(__dirname,"test-fixtures/grouped-jobspipe.cjs"),"-r",path.join(__dirname,"test-fixtures/razorpay.cjs"),"server.js"],{cwd:__dirname,env:{...process.env,PORT:"4240",APP_DATA_DIR:directory,BILLING_ENFORCED:"1",AUTO_START_OLLAMA:"0",JOBSPIPE_API_KEY:"fixture",TEST_PROVIDER_LOG:log,TEST_AI_LOG:path.join(directory,"ai.log"),RAZORPAY_KEY_ID:"rzp_test_fixture",RAZORPAY_KEY_SECRET:"fixture",RAZORPAY_WEBHOOK_SECRET:"fixture-hook",RAZORPAY_PLAN_STARTER:"plan_starter",RAZORPAY_PLAN_PLUS:"plan_plus"},stdio:["ignore","pipe","pipe"]});
  try {
    await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(new Error("Billing test startup timed out")),10000);child.stdout.on("data",chunk=>{if(chunk.toString().includes("running at")){clearTimeout(timeout);resolve();}});child.once("exit",()=>{clearTimeout(timeout);reject(new Error("Billing server exited"));});});
    const base="http://127.0.0.1:4240";
    async function call(url,headers={},method="GET",body){const response=await fetch(base+url,{method,headers:{"Content-Type":"application/json",...headers},...(body!==undefined?{body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json(),response};}
    async function register(email,role="customer"){
      const result=await call("/api/auth/register",{},"POST",{email,name:"Test",region:"India",role,password:"test-password-123"});
      const headers={Cookie:result.response.headers.get("set-cookie").split(";")[0],"X-CSRF-Token":result.data.csrfToken};
      let id=result.data.customers[0]?.id;
      if(!id)id=(await call("/api/customers",headers,"POST",{name:"Candidate",email:"candidate@example.test",region:"India"})).data.customer.id;
      await call(`/api/customers/${id}`,headers,"PUT",{profile:{technologies:"React",country:"India",countryCode:"IN",jobTitles:"Software Engineer",experienceOverrideYears:"3",experienceOverrideMonths:"0"}});
      return {headers,id};
    }
    const one=await register("one@example.test"),two=await register("two@example.test"),business=await register("business@example.test","business");
    const query=account=>"/api/jobs?"+new URLSearchParams({customerId:account.id,countryCode:"IN",yearsOfExperience:"3",titles:"Software Engineer",technologies:"React"});
    assert.equal((await call(query(one),one.headers)).status,402);
    assert.equal((await call("/api/billing",business.headers)).status,403);
    assert.equal((await call("/api/billing")).status,401);
    assert.equal((await call("/api/billing/checkout",{Cookie:one.headers.Cookie},"POST",{plan:"starter"})).status,403);
    async function activate(account,plan,paymentId){
      const created=await call("/api/billing/checkout",account.headers,"POST",{plan});assert.equal(created.status,200);
      const subscription=(await call("/api/billing",account.headers)).data.subscription;
      const seconds=Math.floor(Date.now()/1000);
      const payload={event:"subscription.charged",payload:{subscription:{entity:{id:subscription.id,plan_id:`plan_${plan}`,quantity:1,current_start:seconds,current_end:seconds+30*86400}},payment:{entity:{id:paymentId,status:"captured",currency:"INR",amount:plan==="starter"?10000:50000}}}};
      const raw=JSON.stringify(payload);
      assert.equal((await call("/api/billing/webhook",{"x-razorpay-signature":"0".repeat(64)},"POST",payload)).status,400);
      const hook=await call("/api/billing/webhook",{"x-razorpay-signature":createHmac("sha256","fixture-hook").update(raw).digest("hex")},"POST",payload);
      assert.equal(hook.status,200);
    }
    await activate(one,"starter","pay_first");
    assert.equal((await call("/api/billing",two.headers)).data.active,false);
    const first=await call(query(one),one.headers);assert.equal(first.status,200);
    assert.equal((await call("/api/billing",one.headers)).data.usage.used,1);
    await call(`/api/jobs/saved?customerId=${one.id}`,one.headers);
    assert.equal((await call("/api/billing",one.headers)).data.usage.used,1);
    const second=await call(`/api/jobs?continuation=${first.data.continuation}`,one.headers);assert.equal(second.status,200);
    assert.equal((await call("/api/billing",one.headers)).data.usage.used,2);
    const providerBefore=await fs.readFile(log,"utf8");
    assert.equal((await call(query(one),one.headers)).status,429);
    assert.equal(await fs.readFile(log,"utf8"),providerBefore);
    assert.equal((await call(`/api/jobs?continuation=${first.data.searchId}`,one.headers)).status,200);
    assert.equal((await call(query(business),business.headers)).status,200);
    await activate(two,"plus","pay_second");
    const failed=query(two).replace("Software+Engineer","Failure");
    assert.equal((await call(failed,two.headers)).status,502);
    assert.equal((await call("/api/billing",two.headers)).data.usage.used,0);
    assert.equal((await call(query(two),two.headers)).status,200);
    assert.equal((await call("/api/billing",two.headers)).data.usage.limit,12);
  } finally {
    if(child.exitCode===null){const done=new Promise(resolve=>child.once("exit",resolve));child.kill();await done;}
    await fs.rm(directory,{recursive:true,force:true});
  }
});
