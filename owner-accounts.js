const path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {loadLocalEnv}=require("./hosting-config");
loadLocalEnv(__dirname);
const db=new DatabaseSync(path.join(path.resolve(process.env.APP_DATA_DIR || path.join(__dirname,".data")),"accounts.sqlite"),{readOnly:true});
try {
  console.table(db.prepare("SELECT id,name,email,role FROM users WHERE disabled=0 AND business_owner_id IS NULL").all());
} finally {db.close();}
