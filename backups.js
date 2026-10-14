const fs = require("node:fs/promises");
const path = require("node:path");
const {randomUUID} = require("node:crypto");
const {DatabaseSync,backup} = require("node:sqlite");

function createBackupManager({directory, retention=14, intervalHours=24, backupDatabase, onError=()=>{}}) {
  let running=null;
  let timer=null;
  async function perform() {
    await fs.mkdir(directory,{recursive:true,mode:0o700});
    await fs.chmod(directory,0o700);
    const name=`accounts-${new Date().toISOString().replace(/[:.]/g,"-")}-${randomUUID()}.sqlite`;
    const destination=path.join(directory,name);
    const temporary=destination+".part";
    try {
      await fs.writeFile(temporary,"",{mode:0o600,flag:"wx"});
      await backupDatabase(temporary);
      const check=new DatabaseSync(temporary,{readOnly:true});
      try {if(check.prepare("PRAGMA quick_check").get().quick_check!=="ok")throw new Error("Backup integrity check failed.");} finally {check.close();}
      await fs.chmod(temporary,0o600);
      await fs.rename(temporary,destination);
      const names=(await fs.readdir(directory)).filter(file=>/^accounts-\d{4}-\d{2}-\d{2}T[\d-]+Z-[a-f0-9-]{36}\.sqlite$/.test(file)).sort().reverse();
      const ordered=[name,...names.filter(file=>file!==name)];
      for(const file of ordered.slice(retention))await fs.unlink(path.join(directory,file));
      return destination;
    } catch(error) {await fs.rm(temporary,{force:true});throw error;}
  }
  function run() {
    if (!running) running=perform().finally(()=>{running=null;});
    return running;
  }
  return {run, start(){if(timer)return;run().catch(onError);timer=setInterval(()=>run().catch(onError),intervalHours*3600000);timer.unref();},async stop(){clearInterval(timer);timer=null;await running?.catch(()=>{});}};
}
async function backupOnce() {
  const {hostingConfig,loadLocalEnv}=require("./hosting-config");
  loadLocalEnv(__dirname);
  const config=hostingConfig();
  const db=new DatabaseSync(path.join(config.dataDir,"accounts.sqlite"),{readOnly:true});
  try {return await createBackupManager({directory:config.backupDir,retention:config.backupRetention,backupDatabase:file=>backup(db,file)}).run();} finally {db.close();}
}
if(require.main===module)backupOnce().then(file=>console.log(`Backup created: ${file}`)).catch(()=>{console.error("Backup failed. Check storage permissions and database availability.");process.exitCode=1;});
module.exports={createBackupManager};
