const test=require("node:test");
const assert=require("node:assert/strict");
const {documentData,resumeFilename,resumePdf}=require("./resume-export");
const pdfText=require("./test-fixtures/pdf-text.cjs");
const profile={firstName:"Zoe",lastName:"Lee",fullName:"Zo\u00eb Lee",email:"zoe@example.test",mobile:"+91 98765 43210",
  summary:"Builds accessible React interfaces.",skills:"Testing, Accessibility",technologies:"React, JavaScript",roleCategories:"frontend",
  experiences:[{title:"Frontend Engineer",company:"Example",startDate:"2020-01",endDate:"2023-01",details:"Built React dashboards.\n- Tested interfaces and fixed bugs."}]};

test("PDF data contains saved resume facts without search controls or placeholders",()=>{
  const data=documentData({...profile,jobCompanies:["Not part of resume"],totalExperience:"99 years"});
  assert.equal(data.name,"Zo\u00eb Lee");assert.equal(data.headline,"Frontend Developer");
  assert.equal(data.contact,"zoe@example.test | +91 98765 43210");
  assert.equal(data.details,"Experience: 3 years");
  assert.equal(documentData({...profile,experiences:[{startDate:"2020-01",endDate:"2021-02"}]}).details,"Experience: 1 year 1 month");
  assert.equal(data.experiences[0].dates,"Jan 2020 - Jan 2023");
  assert.deepEqual(data.experiences[0].bullets,["Built React dashboards.","Tested interfaces and fixed bugs."]);
  assert.ok(!JSON.stringify(data).includes("Not part of resume"));
  assert.equal(documentData({}).summary,"");
  assert.throws(()=>documentData({summary:"x".repeat(200001)}),{status:422});
});
test("PDF filenames preserve version names without path or header characters",()=>{
  assert.equal(resumeFilename(profile,"Frontend - Acme"),"Zo\u00eb Lee - Frontend - Acme.pdf");
  assert.ok(!/[\\/\r\n]/.test(resumeFilename(profile,"../resume\r\nInjected")));
  assert.ok(resumeFilename(profile,"x".repeat(300)).length<=144);
});
test("PDF export embeds fonts and includes the selected version's exact wording",async()=>{
  const bytes=await resumePdf(profile,"Frontend - Acme");
  assert.equal(bytes.subarray(0,5).toString(),"%PDF-");
  const pages=await pdfText(bytes), text=pages.map(page=>page.text).join(" ");
  assert.equal(pages.length,1);
  for(const value of ["Zo\u00eb Lee",profile.summary,"Frontend Engineer, Example","Jan 2020 - Jan 2023","Tested interfaces and fixed bugs."])assert.ok(text.includes(value),value);
  assert.ok(!text.includes("Your Name"));
  assert.ok(!text.includes("Find jobs"));
  const changed=await pdfText(await resumePdf({...profile,summary:"A reviewed tailored summary."},"Tailored"));
  assert.ok(changed[0].text.includes("A reviewed tailored summary."));
  assert.ok(!changed[0].text.includes(profile.summary));
});
test("long PDF resumes paginate and retain the last bullet within the page margins",async()=>{
  const long={...profile,experiences:Array.from({length:12},(_,index)=>({...profile.experiences[0],company:`Company ${index+1}`,
    details:Array.from({length:8},(_,bullet)=>`Built and tested accessible React dashboards for project ${index+1}, task ${bullet+1}, keeping all original work details.`).join("\n")}))};
  long.experiences.at(-1).details+="\nFinal source fact retained.";
  const pages=await pdfText(await resumePdf(long,"Long resume"));
  assert.ok(pages.length>1);
  assert.ok(pages.at(-1).text.includes("Final source fact retained."));
  for(const page of pages)for(const item of page.items.filter(item=>item.str.trim())) {
    assert.ok(item.transform[4]>=44);
    assert.ok(item.transform[5]>=40);
    assert.ok(item.transform[5]<=page.size[3]-40);
  }
});
test("business PDF exports require the customer's current employee assignment",async()=>{
  const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{Readable}=require("node:stream");
  const {createAccounts}=require("./accounts");
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"resume-export-access-")),tokens=new Map();
  const accounts=createAccounts({directory,sendJson(response,status,data){response.status=status;response.data=data;},
    async readJsonBody(request){let body="";for await(const chunk of request)body+=chunk;return JSON.parse(body);}});
  async function call(url,method="GET",body={},cookie="") {
    const request=Readable.from([JSON.stringify(body)]);
    Object.assign(request,{method,headers:{host:"localhost:4173",cookie,"x-csrf-token":tokens.get(cookie)||""},socket:{remoteAddress:"127.0.0.1"}});
    const response={headers:{},setHeader(key,value){this.headers[key]=value;},writeHead(status,headers){this.status=status;Object.assign(this.headers,headers);},end(bytes){this.bytes=bytes;}};
    await accounts.route(request,response,url);
    response.cookie=response.headers["Set-Cookie"]?.split(";")[0];
    if(response.cookie)tokens.set(response.cookie,response.data.csrfToken);
    return response;
  }
  try {
    const register=email=>call("/api/auth/register","POST",{name:email,email,role:"business",password:"test-password-123"});
    const admin=await register("pdf-admin@example.test"),other=await register("pdf-other@example.test");
    const employee=(await call("/api/employees","POST",{name:"Employee",email:"pdf-employee@example.test",password:"test-password-123"},admin.cookie)).data.employee;
    const login=await call("/api/auth/login","POST",{email:employee.email,password:"test-password-123",role:"business"});
    const customer=(await call("/api/customers","POST",{name:"Candidate",email:"candidate@example.test",region:"India"},admin.cookie)).data.customer;
    const base=`/api/customers/${customer.id}`,url=base+"/resume-versions/default/pdf";
    assert.equal((await call(url,"GET",{},other.cookie)).status,404);
    assert.equal((await call(url,"GET",{},login.cookie)).status,404);
    assert.equal((await call(base+"/assignments","PUT",{employeeIds:[employee.id]},admin.cookie)).status,200);
    for(const cookie of [admin.cookie,login.cookie]) {
      const response=await call(url,"GET",{},cookie);
      assert.equal(response.status,200);assert.equal(response.bytes.subarray(0,5).toString(),"%PDF-");
    }
    assert.equal((await call(base+"/assignments","PUT",{employeeIds:[]},admin.cookie)).status,200);
    assert.equal((await call(url,"GET",{},login.cookie)).status,404);
  } finally {accounts.close();fs.rmSync(directory,{recursive:true,force:true});}
});
