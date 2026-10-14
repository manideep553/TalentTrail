const fs=require("node:fs");
let active=0;
global.fetch=async(url,options={})=>{
  if(!String(url).startsWith("https://ai.example.test/api/"))throw new Error("Unexpected external request");
  const authorized=options.headers?.Authorization===`Bearer ${process.env.OLLAMA_API_KEY}`;
  if(!authorized)return new Response("Unauthorized",{status:401});
  if(String(url).endsWith("/api/tags"))return Response.json({models:[{name:"fixture-model"}]});
  active++;
  fs.appendFileSync(process.env.TEST_AI_LOG,JSON.stringify({active,authorized})+"\n");
  await new Promise(resolve=>setTimeout(resolve,100));
  active--;
  return Response.json({response:'{"technologies":"React"}'});
};
