const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const os=require("node:os");
const {DatabaseSync,backup}=require("node:sqlite");
const {hostingConfig,allowedOrigin}=require("./hosting-config");
const {createBackupManager}=require("./backups");

test("deployment config requires persistent data and HTTPS public origin while retaining explicit hosts",()=>{
  assert.equal(hostingConfig({}).host,"127.0.0.1");
  assert.throws(()=>hostingConfig({NODE_ENV:"production"}),/Production requires/);
  assert.throws(()=>hostingConfig({NODE_ENV:"production",PUBLIC_ORIGIN:"http://example.test",APP_DATA_DIR:"/data"}),/HTTPS/);
  const config=hostingConfig({NODE_ENV:"production",PUBLIC_ORIGIN:"https://app.example.test",APP_DATA_DIR:"/data"});
  assert.ok(config.allowedHosts.has("app.example.test"));
  assert.ok(!config.allowedHosts.has("evil.test"));
  assert.equal(config.backupDir,"/data/backups");
  assert.equal(hostingConfig({OLLAMA_BASE_URL:"not a url",AI_CONCURRENCY:"0"}).ai,undefined);
  assert.throws(()=>hostingConfig({BACKUP_RETENTION:"0"}),/BACKUP_RETENTION/);
  const request={headers:{host:"app.example.test",origin:"https://app.example.test"},socket:{}};
  assert.equal(allowedOrigin(request,config.publicOrigin),true);
  request.headers.origin="https://evil.test";
  assert.equal(allowedOrigin(request,config.publicOrigin),false);
  request.headers={host:"app.example.test",origin:config.publicOrigin,"sec-fetch-site":"cross-site"};
  assert.equal(allowedOrigin(request,config.publicOrigin),false);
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
