const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const os=require("node:os");
const {DatabaseSync,backup}=require("node:sqlite");
const {hostingConfig,aiEndpoint,allowedOrigin}=require("./hosting-config");
const {AIQueue}=require("./ai-queue");
const {createBackupManager}=require("./backups");
const {ollamaFetch}=require("./ollama-client");

test("deployment config requires persistent data and HTTPS public origin while retaining explicit hosts",()=>{
  assert.equal(hostingConfig({}).host,"0.0.0.0");
  assert.throws(()=>hostingConfig({NODE_ENV:"production"}),/Production requires/);
  assert.throws(()=>hostingConfig({NODE_ENV:"production",PUBLIC_ORIGIN:"http://example.test",APP_DATA_DIR:"/data"}),/HTTPS/);
  const config=hostingConfig({NODE_ENV:"production",PUBLIC_ORIGIN:"https://app.example.test",APP_DATA_DIR:"/data"});
  assert.ok(config.allowedHosts.has("app.example.test"));
  assert.ok(!config.allowedHosts.has("evil.test"));
  assert.equal(config.backupDir,"/data/backups");
  assert.throws(()=>hostingConfig({AI_CONCURRENCY:"0"}),/AI_CONCURRENCY/);
  assert.throws(()=>hostingConfig({BACKUP_RETENTION:"0"}),/BACKUP_RETENTION/);
  const request={headers:{host:"app.example.test",origin:"https://app.example.test"},socket:{}};
  assert.equal(allowedOrigin(request,config.publicOrigin),true);
  request.headers.origin="https://evil.test";
  assert.equal(allowedOrigin(request,config.publicOrigin),false);
  request.headers={host:"app.example.test",origin:config.publicOrigin,"sec-fetch-site":"cross-site"};
  assert.equal(allowedOrigin(request,config.publicOrigin),false);
});
test("remote AI requires authenticated TLS and secrets cannot follow redirects",async()=>{
  for(const url of ["http://ai.example.test","https://user:pass@ai.example.test","https://ai.example.test/?key=secret","https://ai.example.test/path"])
    assert.throws(()=>aiEndpoint(url,"fixture-token"));
  assert.throws(()=>aiEndpoint("https://ai.example.test"),/HTTPS/);
  assert.equal(aiEndpoint("http://127.0.0.1:11434").local,true);
  const previous=process.env.OLLAMA_API_KEY;
  process.env.OLLAMA_API_KEY="fixture-secret";
  try {
    let observed;
    await ollamaFetch("https://ai.example.test","/api/tags",{},async(url,options)=>{observed={url,options};return Response.json({models:[]});});
    assert.equal(observed.options.headers.Authorization,"Bearer fixture-secret");
    assert.equal(observed.options.redirect,"error");
    assert.ok(!observed.url.includes("fixture-secret"));
  } finally {if(previous===undefined)delete process.env.OLLAMA_API_KEY;else process.env.OLLAMA_API_KEY=previous;}
});
test("shared AI queue bounds parallelism, shares duplicate work and drains after failures",async()=>{
  const queue=new AIQueue({concurrency:2,maxPending:4,waitMs:1000});
  let active=0,peak=0,calls=0;
  const work=async()=>{active++;peak=Math.max(peak,active);calls++;await new Promise(resolve=>setTimeout(resolve,10));active--;return calls;};
  const first=queue.run(work,{key:"customer:content"});
  assert.equal(queue.run(work,{key:"customer:content"}),first);
  await Promise.all([first,...Array.from({length:4},()=>queue.run(work))]);
  assert.equal(peak,2);assert.equal(calls,5);
  await assert.rejects(queue.run(()=>{throw new Error("inference failed");}),/inference failed/);
  assert.equal(await queue.run(()=>"recovered"),"recovered");
  queue.close();
  await assert.rejects(queue.run(work),{status:503});
});
test("AI queue rejects overflow, times out waiting work and closes pending work",async()=>{
  const queue=new AIQueue({concurrency:1,maxPending:1,waitMs:10});
  let release;
  const running=queue.run(()=>new Promise(resolve=>{release=resolve;}));
  const pending=queue.run(()=>"never");
  const expired=assert.rejects(pending,{status:429});
  await assert.rejects(queue.run(()=>"overflow"),{status:429});
  await expired;
  const stopped=queue.run(()=>"closed");
  const rejected=assert.rejects(stopped,{status:503});
  queue.close();await rejected;release();await running;
});
test("live database backups restore data, retain owned snapshots and preserve unrelated files",async()=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),"talenttrail-backup-"));
  const db=new DatabaseSync(path.join(directory,"source.sqlite"));
  const backups=path.join(directory,"backups");
  try {
    db.exec("CREATE TABLE sample (id INTEGER); INSERT INTO sample VALUES (1)");
    const manager=createBackupManager({directory:backups,retention:2,backupDatabase:file=>backup(db,file)});
    const first=await manager.run();
    assert.equal((await fs.stat(first)).mode & 0o777,0o600);
    await fs.writeFile(path.join(backups,"unrelated.txt"),"keep");
    db.exec("INSERT INTO sample VALUES (2)");
    await manager.run();
    const latest=await manager.run();
    const restored=new DatabaseSync(latest,{readOnly:true});
    assert.equal(restored.prepare("SELECT count(*) AS n FROM sample").get().n,2);restored.close();
    assert.equal((await fs.readdir(backups)).filter(name=>name.endsWith(".sqlite")).length,2);
    assert.equal(await fs.readFile(path.join(backups,"unrelated.txt"),"utf8"),"keep");
    await manager.stop();
    const broken=createBackupManager({directory:backups,backupDatabase:()=>{throw new Error("disk unavailable");}});
    await assert.rejects(broken.run(),/disk unavailable/);
    assert.equal((await fs.readdir(backups)).some(name=>name.endsWith(".part")),false);
  } finally {db.close();await fs.rm(directory,{recursive:true,force:true});}
});
