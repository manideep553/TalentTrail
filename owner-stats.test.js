const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {spawn}=require("node:child_process");
const {scryptSync}=require("node:crypto");
const {createAccounts}=require("./accounts");
const {createBilling}=require("./billing");
const {isPlatformOwner,ownerStatistics}=require("./owner-stats");

function fixture(){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"owner-stats-"));
  const accounts=createAccounts({directory,sendJson(){},readJsonBody(){}});
  const billing=createBilling({directory,env:{}});
  const db=new DatabaseSync(path.join(directory,"accounts.sqlite"));
  for(const [id,role,business] of [["owner","business",null],["customer","customer",null],["employee","business","owner"]])db.prepare("INSERT INTO users(id,name,email,role,salt,password_hash,business_owner_id) VALUES(?,?,?,?,?,?,?)").run(id,id,`${id}@example.test`,role,"test-salt",scryptSync("test-password-123","test-salt",64).toString("hex"),business);
  return {directory,db,close(){db.close();billing.close();accounts.close();fs.rmSync(directory,{recursive:true,force:true});}};
}

test("owner access requires explicit server account IDs, not admin roles or client flags",()=>{
  assert.equal(isPlatformOwner({id:"owner",isOwner:true,isAdmin:true},{}),false);
  assert.equal(isPlatformOwner({id:"other",role:"business"},{PLATFORM_OWNER_IDS:"owner"}),false);
  assert.equal(isPlatformOwner({id:"owner"},{PLATFORM_OWNER_IDS:" , owner, other "}),true);
  assert.equal(isPlatformOwner(null,{PLATFORM_OWNER_IDS:"owner"}),false);
  const data=fixture();
  try{assert.throws(()=>ownerStatistics(data.db,{id:"customer",isOwner:true},{env:{PLATFORM_OWNER_IDS:"owner"}}),{status:403});}finally{data.close();}
});

test("statistics aggregate verified payments, distinct paid customers, IST usage and job activity without PII",()=>{
  const data=fixture(),now=Date.parse("2026-10-14T19:00:00Z");
  try {
    const db=data.db;
    db.prepare("INSERT INTO customers(id,user_id,name,email,region) VALUES('profile','customer','Private Name','private@example.test','India')").run();
    db.prepare("INSERT INTO customer_job_records(customer_id,posting_key,job,saved,viewed,status,updated_at) VALUES('profile','job','{}',1,1,'applied','2026-10-15')").run();
    for(const [id,plan,status,end] of [["sub1","starter","cancelled",now+10000],["sub2","starter","active",now+10000],["sub3","plus","expired",now-1]])db.prepare("INSERT INTO billing_subscriptions(id,user_id,plan_key,plan_id,status,checkout_url,paid_until,created_at) VALUES(?,'customer',?,'plan',?,'',?,?)").run(id,plan,status,end,now);
    for(const [id,sub] of [["pay1","sub1"],["pay2","sub3"]])db.prepare("INSERT INTO billing_payments VALUES(?,?,?)").run(id,sub,now+10000);
    db.prepare("INSERT INTO billing_revocations VALUES('pay2',?)").run(now);
    db.prepare("INSERT INTO search_daily_usage VALUES('customer','2026-10-15',2)").run();
    const result=ownerStatistics(db,{id:"owner"},{env:{PLATFORM_OWNER_IDS:"owner",RAZORPAY_KEY_ID:"rzp_test_fixture"},now});
    assert.deepEqual(result.accounts,{customers:1,businesses:1,employees:1,profiles:1,resumes:0});
    assert.equal(result.subscriptions.activeCustomers,1);assert.equal(result.subscriptions.plans[0].active,1);
    assert.deepEqual(result.money,{captured:60000,revoked:50000,payments:2});
    assert.equal(result.searches.length,14);assert.deepEqual(result.searches.at(-1),{day:"2026-10-15",total:2});
    assert.equal(result.activity.applied,1);assert.equal(result.paymentMode,"test");
    assert.doesNotMatch(JSON.stringify(result),/private@example|Private Name|pay1|sub1|test-salt|password_hash/);
  } finally{data.close();}
});

test("HTTP statistics require login and owner allowlisting; public signup cannot grant access",async()=>{
  const data=fixture();
  const child=spawn(process.execPath,["server.js"],{cwd:__dirname,env:{...process.env,PORT:"4241",APP_DATA_DIR:data.directory,PLATFORM_OWNER_IDS:"owner",AUTO_START_OLLAMA:"0"},stdio:["ignore","pipe","pipe"]});
  try {
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Owner test startup timeout")),10000);child.stdout.on("data",chunk=>{if(chunk.toString().includes("running at")){clearTimeout(timer);resolve();}});child.once("exit",()=>{clearTimeout(timer);reject(new Error("Owner test server exited"));});});
    const base="http://127.0.0.1:4241";
    const call=async(url,options={})=>{const response=await fetch(base+url,options);return {response,data:await response.json()};};
    assert.equal((await call("/api/owner/statistics")).response.status,401);
    for(const id of ["owner","customer","employee"]){
      const signed=await call("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:`${id}@example.test`,role:id==="customer"?"customer":"business",password:"test-password-123",isOwner:true})});
      assert.equal(signed.data.user.isOwner,id==="owner");
      const headers={Cookie:signed.response.headers.get("set-cookie").split(";")[0]};
      assert.equal((await call("/api/owner/statistics",{headers})).response.status,id==="owner"?200:403);
      const directory=await call("/api/owner/accounts",{headers});
      assert.equal(directory.response.status,id==="owner"?200:403);
      if(id==="owner"){
        assert.equal(directory.data.accounts.find(account=>account.id==="employee").businessEmail,"owner@example.test");
        assert.doesNotMatch(JSON.stringify(directory.data),/password_hash|test-salt|token_hash/);
      }
    }
    const signup=await call("/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"Not Owner",email:"notowner@example.test",role:"business",password:"test-password-123",isOwner:true})});
    assert.equal(signup.data.user.isOwner,false);
    assert.equal((await call("/api/owner/statistics",{headers:{Cookie:signup.response.headers.get("set-cookie").split(";")[0]}})).response.status,403);
  } finally {
    if(child.exitCode===null){const done=new Promise(resolve=>child.once("exit",resolve));child.kill();await done;}
    data.close();
  }
});

test("owner account removal reauthenticates, cancels billing, cascades business access, audits and restores safely",async()=>{
  const data=fixture();
  for(const [id,parent] of [["business2",null],["employee2","business2"]])data.db.prepare("INSERT INTO users(id,name,email,role,salt,password_hash,business_owner_id) VALUES(?,?,?,'business','test-salt',?,?)").run(id,id,`${id}@example.test`,scryptSync("test-password-123","test-salt",64).toString("hex"),parent);
  data.db.prepare("INSERT INTO customers(id,business_id,name,email,region) VALUES('managed','business2','Candidate','candidate@example.test','India')").run();
  const child=spawn(process.execPath,["-r",path.join(__dirname,"test-fixtures/razorpay.cjs"),"server.js"],{cwd:__dirname,env:{...process.env,PORT:"4242",APP_DATA_DIR:data.directory,PLATFORM_OWNER_IDS:"owner",AUTO_START_OLLAMA:"0",RAZORPAY_KEY_ID:"rzp_test_fixture",RAZORPAY_KEY_SECRET:"fixture",RAZORPAY_WEBHOOK_SECRET:"fixture",RAZORPAY_PLAN_STARTER:"plan_starter",RAZORPAY_PLAN_PLUS:"plan_plus"},stdio:["ignore","pipe","pipe"]});
  try {
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Owner management startup timeout")),10000);child.stdout.on("data",chunk=>{if(chunk.toString().includes("running at")){clearTimeout(timer);resolve();}});child.once("exit",()=>{clearTimeout(timer);reject(new Error("Owner server exited"));});});
    const base="http://127.0.0.1:4242";
    const call=async(url,headers={},method="GET",body)=>{const response=await fetch(base+url,{method,headers:{"Content-Type":"application/json",...headers},...(body?{body:JSON.stringify(body)}:{})});return {status:response.status,data:await response.json(),response};};
    const login=async(id)=>{const signed=await call("/api/auth/login",{},"POST",{email:`${id}@example.test`,role:id==="customer"?"customer":"business",password:"test-password-123"});return {signed,headers:{Cookie:signed.response.headers.get("set-cookie")?.split(";")[0],"X-CSRF-Token":signed.data.csrfToken}};};
    const owner=await login("owner"),customer=await login("customer"),business=await login("business2"),employee=await login("employee2");
    const body=id=>({email:`${id}@example.test`,password:"test-password-123"});
    const change=(id,action="remove",overrides={})=>call(`/api/owner/accounts/${id}/${action}`,owner.headers,"POST",{...body(id),...overrides});
    assert.equal((await call("/api/owner/accounts")).status,401);
    assert.equal((await call("/api/owner/accounts/business2/remove",customer.headers,"POST",body("business2"))).status,403);
    assert.equal((await call("/api/owner/accounts/customer/remove",{Cookie:owner.headers.Cookie},"POST",body("customer"))).status,403);
    assert.equal((await change("customer","remove",{password:"wrong-password"})).status,403);
    assert.equal((await change("customer","remove",{email:"other@example.test"})).status,400);
    assert.equal((await change("owner")).status,400);
    data.db.prepare("INSERT INTO billing_subscriptions(id,user_id,plan_key,plan_id,status,checkout_url,created_at) VALUES('sub_fail','customer','starter','plan_starter','created','',?)").run(Date.now());
    assert.equal((await change("customer")).status,502);
    assert.equal(data.db.prepare("SELECT disabled FROM users WHERE id='customer'").get().disabled,0);
    data.db.prepare("UPDATE billing_subscriptions SET id='sub_success' WHERE id='sub_fail'").run();
    assert.equal((await change("customer")).status,200);
    assert.equal(data.db.prepare("SELECT status FROM billing_subscriptions WHERE id='sub_success'").get().status,"cancelled");
    assert.equal((await call("/api/auth/session",customer.headers)).data.user,null);
    assert.equal((await login("customer")).signed.status,401);
    assert.equal((await change("customer","restore")).status,200);
    assert.equal((await login("customer")).signed.status,200);
    assert.equal((await call("/api/auth/session",customer.headers)).data.user,null);
    assert.equal((await change("business2")).status,200);
    for(const account of [business,employee])assert.equal((await call("/api/auth/session",account.headers)).data.user,null);
    assert.equal(data.db.prepare("SELECT COUNT(*) total FROM customers WHERE id='managed'").get().total,1);
    assert.equal((await change("employee2","restore")).status,409);
    assert.equal((await change("business2","restore")).status,200);
    assert.equal((await login("employee2")).signed.status,401);
    assert.equal((await change("employee2","restore")).status,200);
    assert.equal((await login("employee2")).signed.status,200);
    const listing=await call("/api/owner/accounts?q=employee2",owner.headers);
    assert.equal(listing.data.total,1);
    assert.ok(listing.data.history.some(row=>row.target_email==="business2@example.test" && row.action==="removed" && row.affected===2));
    const profiles=await call("/api/owner/accounts?view=profiles",owner.headers);
    assert.equal(profiles.data.accounts[0].email,"candidate@example.test");
    assert.equal(profiles.data.accounts[0].canRemove,false);
  } finally {
    if(child.exitCode===null){const done=new Promise(resolve=>child.once("exit",resolve));child.kill();await done;}
    data.close();
  }
});
