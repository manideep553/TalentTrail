const fs=require("node:fs");
// Any outbound request during this test is a failure: it is logged and rejected.
global.fetch=async url=>{fs.appendFileSync(process.env.TEST_NETWORK_LOG,String(url)+"\n");throw new Error("Unexpected external request");};
