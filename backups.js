const fs = require("node:fs/promises");
const path = require("node:path");
const {randomUUID, randomBytes, scrypt, createCipheriv, createDecipheriv} = require("node:crypto");
const {createReadStream, createWriteStream} = require("node:fs");
const {pipeline} = require("node:stream/promises");

// Optional encryption for backups that leave the server. File layout:
// "TTB1" | 16-byte salt | 12-byte nonce | AES-256-GCM ciphertext | 16-byte tag.
const magic = Buffer.from("TTB1");
const backupKey = (passphrase, salt) => new Promise((resolve, reject) => scrypt(passphrase, salt, 32, {N:2**15, r:8, p:1, maxmem:64*1024*1024}, (error, key) => error ? reject(error) : resolve(key)));
async function encryptFile(source, destination, passphrase) {
  const salt = randomBytes(16), nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", await backupKey(passphrase, salt), nonce);
  const output = createWriteStream(destination, {mode:0o600, flags:"wx"});
  output.write(Buffer.concat([magic, salt, nonce]));
  await pipeline(createReadStream(source), cipher, output, {end:false});
  await new Promise((resolve, reject) => output.end(cipher.getAuthTag(), error => error ? reject(error) : resolve()));
}
async function decryptFile(source, destination, passphrase) {
  const handle = await fs.open(source, "r");
  try {
    const {size} = await handle.stat();
    const head = Buffer.alloc(32), tag = Buffer.alloc(16);
    await handle.read(head, 0, 32, 0);
    await handle.read(tag, 0, 16, size - 16);
    if (size < 48 || !head.subarray(0, 4).equals(magic)) throw new Error("This is not an encrypted TalentTrail backup.");
    const decipher = createDecipheriv("aes-256-gcm", await backupKey(passphrase, head.subarray(4, 20)), head.subarray(20, 32));
    decipher.setAuthTag(tag);
    try { await pipeline(createReadStream(source, {start:32, end:size - 17}), decipher, createWriteStream(destination, {mode:0o600, flags:"wx"})); }
    catch (error) { await fs.rm(destination, {force:true}); throw new Error("Wrong passphrase, or the backup file is damaged."); }
  } finally { await handle.close(); }
}
const {DatabaseSync,backup} = require("node:sqlite");

function createBackupManager({directory, retention=14, intervalHours=24, backupDatabase, passphrase="", onError=()=>{}}) {
  let running=null;
  let timer=null;
  async function perform() {
    await fs.mkdir(directory,{recursive:true,mode:0o700});
    await fs.chmod(directory,0o700);
    const name=`accounts-${new Date().toISOString().replace(/[:.]/g,"-")}-${randomUUID()}.sqlite${passphrase ? ".enc" : ""}`;
    const destination=path.join(directory,name);
    const temporary=destination+".part";
    try {
      await fs.writeFile(temporary,"",{mode:0o600,flag:"wx"});
      await backupDatabase(temporary);
      const check=new DatabaseSync(temporary,{readOnly:true});
      try {if(check.prepare("PRAGMA quick_check").get().quick_check!=="ok")throw new Error("Backup integrity check failed.");} finally {check.close();}
      await fs.chmod(temporary,0o600);
      if (passphrase) {
        // The readable copy exists only until the encrypted one is complete.
        await encryptFile(temporary, temporary+".enc", passphrase);
        await fs.rm(temporary);
        await fs.rename(temporary+".enc", destination);
      } else await fs.rename(temporary,destination);
      const names=(await fs.readdir(directory)).filter(file=>/^accounts-\d{4}-\d{2}-\d{2}T[\d-]+Z-[a-f0-9-]{36}\.sqlite(?:\.enc)?$/.test(file)).sort().reverse();
      const ordered=[name,...names.filter(file=>file!==name)];
      for(const file of ordered.slice(retention))await fs.unlink(path.join(directory,file));
      return destination;
    } catch(error) {await fs.rm(temporary,{force:true});await fs.rm(temporary+".enc",{force:true});throw error;}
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
  try {return await createBackupManager({directory:config.backupDir,retention:config.backupRetention,passphrase:config.backupPassphrase,backupDatabase:file=>backup(db,file)}).run();} finally {db.close();}
}
// node backups.js decrypt <backup.sqlite.enc> <restored.sqlite>   (BACKUP_PASSPHRASE must be set)
async function decryptOnce(source, destination) {
  require("./hosting-config").loadLocalEnv(__dirname);
  if (!source || !destination || !process.env.BACKUP_PASSPHRASE) throw new Error("Usage: BACKUP_PASSPHRASE=... node backups.js decrypt <backup.sqlite.enc> <restored.sqlite>");
  await decryptFile(source, destination, process.env.BACKUP_PASSPHRASE);
  const check = new DatabaseSync(destination, {readOnly:true});
  try { if (check.prepare("PRAGMA quick_check").get().quick_check !== "ok") throw new Error("The restored database failed its integrity check."); } finally { check.close(); }
  return destination;
}
if(require.main===module && process.argv[2]==="decrypt")decryptOnce(process.argv[3],process.argv[4]).then(file=>console.log(`Backup restored to: ${file}`)).catch(error=>{console.error(error.message);process.exitCode=1;});
else if(require.main===module)backupOnce().then(file=>console.log(`Backup created: ${file}`)).catch(()=>{console.error("Backup failed. Check storage permissions and database availability.");process.exitCode=1;});
module.exports={createBackupManager, encryptFile, decryptFile};
