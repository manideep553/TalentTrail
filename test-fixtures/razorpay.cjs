const previous=global.fetch;
let counter=0;
global.fetch=async(url,options={})=>{
  if(String(url).startsWith("https://api.razorpay.com/v1/")) {
    if(String(url).includes("/plans/")){const id=String(url).split("/").at(-1);return Response.json({id,period:"monthly",interval:1,item:{currency:"INR",amount:id==="plan_starter"?10000:50000}});}
    if(String(url).endsWith("/sub_fail/cancel"))return new Response("",{status:502});
    if(String(url).endsWith("/cancel"))return Response.json({id:String(url).split("/").at(-2),status:"cancelled"});
    const body=JSON.parse(options.body);
    return Response.json({id:`sub_fixture${++counter}`,plan_id:body.plan_id,status:"created",short_url:`https://rzp.io/rzp/fixture${counter}`});
  }
  if(String(url)==="https://api.jobspipe.dev/v1/jobs/search" && JSON.parse(options.body).job_title_or?.includes("Failure"))return new Response("",{status:502});
  return previous(url,options);
};
