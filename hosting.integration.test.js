const test=require("node:test");
const assert=require("node:assert/strict");
const {spawn}=require("node:child_process");
const fs=require("node:fs/promises");
const path=require("node:path");
const os=require("node:os");
const http=require("node:http");
test("production HTTP supports TLS proxy origins, private secrets, automated backups and global AI limits",async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),"talenttrail-hosted-"));
  const log=path.join(directory,"ai.log");
  const child=spawn(process.execPath,["-r",path.join(__dirname,"test-fixtures/hosted-ai.cjs"),"server.js"],{cwd:__dirname,env:{...process.env,NODE_ENV:"production",HOST:"0.0.0.0",PORT:"4235",PUBLIC_ORIGIN:"https://app.example.test",APP_DATA_DIR:directory,BACKUP_DIR:path.join(directory,"backups"),AUTO_START_OLLAMA:"0",OLLAMA_BASE_URL:"https://ai.example.test",OLLAMA_API_KEY:"fixture-private-token-never-public",OLLAMA_MODEL:"fixture-model",JOBSPIPE_API_KEY:"fixture-job-secret-never-public",AI_CONCURRENCY:"1",AI_QUEUE_MAX:"2",TEST_AI_LOG:log},stdio:["ignore","pipe","pipe"]});
  try {
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Hosted test server startup timed out")),10000);child.stdout.on("data",chunk=>{if(chunk.toString().includes("running at")){clearTimeout(timer);resolve();}});child.once("exit",()=>{clearTimeout(timer);reject(new Error("Hosted test server exited"));});});
    const base="http://127.0.0.1:4235";
    const headers={Host:"app.example.test",Origin:"https://app.example.test","Content-Type":"application/json"};
    assert.equal((await fetch(base+"/healthz",{headers})).status,200);
    const hostStatus=host=>new Promise((resolve,reject)=>{const request=http.get(base+"/healthz",{headers:{Host:host}},response=>{response.resume();resolve(response.statusCode);});request.on("error",reject);});
    assert.equal(await hostStatus("app.example.test"),200);
    assert.equal(await hostStatus("evil.test"),403);
    assert.equal((await fetch(base+"/healthz",{headers:{...headers,Origin:"https://evil.test"}})).status,403);
    for(const file of ["/.env","/render.yaml","/backups/accounts.sqlite","/ollama-client.js","/hosting-config.js"])
      assert.equal((await fetch(base+file,{headers})).status,404);
    const credentials=[];
    for(let i=0;i<2;i++){
      const response=await fetch(base+"/api/auth/register",{method:"POST",headers,body:JSON.stringify({name:"Test",region:"India",email:`hosted-${i}@example.test`,role:"customer",password:"test-password-123"})});
      assert.equal(response.status,200);
      assert.match(response.headers.get("set-cookie"),/; Secure/);
      assert.ok(response.headers.get("strict-transport-security"));
      const data=await response.json();
      credentials.push({...headers,Cookie:response.headers.get("set-cookie").split(";")[0],"X-CSRF-Token":data.csrfToken});
    }
    const results=await Promise.all(credentials.map(headers=>fetch(base+"/api/ollama-extract",{method:"POST",headers,body:JSON.stringify({model:"fixture-model",prompt:"Extract synthetic resume"})})));
    for(const response of results){assert.equal(response.status,200);assert.equal((await response.json()).ok,true);}
    const activity=(await fs.readFile(log,"utf8")).trim().split("\n").map(JSON.parse);
    assert.equal(activity.length,2);assert.ok(activity.every(item=>item.active===1 && item.authorized));
    const frontend=await (await fetch(base+"/app.js",{headers})).text();
    assert.ok(!frontend.includes("fixture-private-token-never-public"));
    assert.ok(!frontend.includes("fixture-job-secret-never-public"));
    let backups=[];
    for(let i=0;i<20;i++){backups=(await fs.readdir(path.join(directory,"backups"))).filter(file=>file.endsWith(".sqlite"));if(backups.length)break;await new Promise(resolve=>setTimeout(resolve,25));}
    assert.equal(backups.length,1);
  } finally {
    if(child.exitCode===null){const done=new Promise(resolve=>child.once("exit",resolve));child.kill();await done;}
    await fs.rm(directory,{recursive:true,force:true});
  }
});
