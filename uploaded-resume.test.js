const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {PDFDocument}=require("pdfkit");
const {changesFor,updateUploadedPdf,readUploadedPdfSummary}=require("./uploaded-resume");
const {fragmentedPdf,summaryLines}=require("./test-fixtures/fragmented-pdf.cjs");
const {categorizedPdf,rows:skillRows}=require("./test-fixtures/categorized-pdf.cjs");
const pdfText=require("./test-fixtures/pdf-text.cjs");
const profile={fullName:"Jordan Lee",summary:"Frontend developer building accessible React applications.",skills:"Testing, Accessibility",technologies:"React, JavaScript",experiences:[{title:"Engineer",company:"Example",details:"Built React dashboards for customers."}]};
function originalPdf({duplicate=false}={}) {
  return new Promise((resolve,reject)=>{
    const doc=new PDFDocument({size:"A4",margin:48}),chunks=[];
    doc.on("data",chunk=>chunks.push(chunk));doc.on("end",()=>resolve(Buffer.concat(chunks)));doc.on("error",reject);
    doc.rect(24,24,6,780).fill("#326b8b");
    doc.font("Helvetica-Bold").fontSize(24).fillColor("#326b8b").text("Jordan Lee",48,48);
    doc.font("Helvetica").fontSize(10).fillColor("#222222").text("jordan@example.test",48,88);
    doc.font("Helvetica-Bold").fontSize(12).text("PROFILE",48,125);
    doc.font("Helvetica").fontSize(11).text(profile.summary,48,150,{width:490});
    doc.font("Helvetica-Bold").fontSize(12).text("EXPERIENCE",48,205);
    doc.font("Helvetica").fontSize(11).text("Engineer at Example | 2020 - 2023",48,230);
    doc.text(profile.experiences[0].details,48,255,{width:490});
    doc.text("Testing, Accessibility",48,310);
    doc.text("React, JavaScript",48,335);
    doc.font("Helvetica-Bold").fontSize(12).text("EDUCATION AND CERTIFICATIONS",48,400);
    doc.font("Helvetica").fontSize(11).text("Example University - Bachelor of Engineering",48,425);
    doc.text("AWS Certified Developer - 2025",48,450);
    doc.text("Portfolio: https://example.test/jordan",48,500,{link:"https://example.test/jordan"});
    if(duplicate)doc.text(profile.summary,48,550);
    doc.end();
  });
}
test("uploaded PDF changes contain only reviewed fields and keep individual experience bullets",()=>{
  const source={...profile,experiences:[{details:"- First source bullet.\n- Second source bullet."}]};
  const updated={...source,experiences:[{details:"- First source bullet.\n- Updated second bullet."}]};
  assert.deepEqual(changesFor(source,updated),[{label:"Experience 1, bullet 2",before:"Second source bullet.",after:"Updated second bullet."}]);
  assert.throws(()=>changesFor(source,{...updated,summary:""}),/cannot be added or removed/);
  assert.throws(()=>changesFor(source,{...updated,experiences:[{details:"Merged bullet"}]}),/same number/);
});
test("uploaded PDF edits replace real text while retaining custom design and unmodeled sections",async()=>{
  const original=await originalPdf(),updated={...profile,summary:"React developer building accessible web applications.",experiences:[{...profile.experiences[0],details:"Built accessible React dashboards."}]};
  const bytes=await updateUploadedPdf(original,profile,updated);
  const before=await pdfText(original),after=await pdfText(bytes),text=after.map(page=>page.text).join(" ");
  assert.equal(after.length,before.length);
  assert.ok(text.includes(updated.summary));assert.ok(!text.includes(profile.summary));
  assert.ok(text.includes(updated.experiences[0].details));assert.ok(!text.includes(profile.experiences[0].details));
  for(const value of ["Jordan Lee","Example University - Bachelor of Engineering","AWS Certified Developer - 2025","Portfolio: https://example.test/jordan"]) {
    assert.ok(text.includes(value));
    const old=before[0].items.find(item=>item.str===value),now=after[0].items.find(item=>item.str===value);
    assert.deepEqual(now.transform,old.transform);
  }
  assert.deepEqual(await updateUploadedPdf(original,profile,profile),original);
  if(process.env.TEST_PDF_OUTPUT) {
    fs.mkdirSync(process.env.TEST_PDF_OUTPUT,{recursive:true});
    fs.writeFileSync(path.join(process.env.TEST_PDF_OUTPUT,"original.pdf"),original);
    fs.writeFileSync(path.join(process.env.TEST_PDF_OUTPUT,"tailored.pdf"),bytes);
  }
});
test("unsafe PDF edits refuse missing, ambiguous and oversized replacements without a fallback template",async()=>{
  const original=await originalPdf();
  const missing={...profile,experiences:[{...profile.experiences[0],details:"This source does not occur in the PDF."}]};
  await assert.rejects(updateUploadedPdf(original,missing,{...missing,experiences:[{...missing.experiences[0],details:"Updated work details for this role."}]}),/identified safely/);
  await assert.rejects(updateUploadedPdf(await originalPdf({duplicate:true}),profile,{...profile,summary:"Updated summary for this role."}),/identified safely/);
  await assert.rejects(updateUploadedPdf(original,profile,{...profile,summary:"A very long replacement that cannot fit. ".repeat(100)}),/does not fit/);
});
test("a unique PDF Summary section recovers paraphrased profile wording and fragmented scaled text",async()=>{
  const original=await fragmentedPdf({sidebar:true}),source={...profile,summary:"A paraphrased saved profile, not the PDF's original wording."};
  assert.equal((await readUploadedPdfSummary(original)).replace(/\s+/g," "),summaryLines.join(" "));
  const summary="React developer building accessible applications and testing reusable components.";
  const bytes=await updateUploadedPdf(original,source,{...source,summary});
  const before=(await pdfText(original))[0],after=(await pdfText(bytes))[0];
  assert.ok(after.text.replace(/\s+/g," ").includes(summary));
  const plain=value=>value.replace(/[^a-z]/gi,"").toLowerCase();
  assert.ok(!plain(after.text).includes(plain(summaryLines.join(" "))));
  const education="Example University - Bachelor of Engineering";
  assert.deepEqual(after.items.find(item=>item.str===education).transform,before.items.find(item=>item.str===education).transform);
  const sidebar=page=>page.items.filter(item=>item.str && item.transform[4]>=369 && item.transform[5]>650).map(({str,transform})=>({str,transform:transform.map(value=>Math.round(value*100)/100)}));
  assert.ok(sidebar(before).length>0);assert.deepEqual(sidebar(after),sidebar(before));
  const inserted=after.items.find(item=>item.str.includes("React developer"));
  assert.ok(inserted.height<=10.1,"Preserve the effective scaled font size, not the PDF's unscaled font size");
  if(process.env.TEST_PDF_OUTPUT) {
    fs.writeFileSync(path.join(process.env.TEST_PDF_OUTPUT,"fragmented-original.pdf"),original);
    fs.writeFileSync(path.join(process.env.TEST_PDF_OUTPUT,"fragmented-tailored.pdf"),bytes);
  }
});
test("layout-aware exact matching edits fragmented experience text without a section fallback",async()=>{
  const bytes=await updateUploadedPdf(await fragmentedPdf(),profile,{...profile,experiences:[{...profile.experiences[0],details:"Built accessible React dashboards."}]});
  assert.ok((await pdfText(bytes))[0].text.includes("Built accessible React dashboards."));
});
test("a summary edit targets the labeled section, never an identical sentence in work history",async()=>{
  const source={...profile,summary:profile.experiences[0].details},summary="React developer building accessible web applications.";
  const bytes=await updateUploadedPdf(await originalPdf(),source,{...source,summary});
  const text=(await pdfText(bytes))[0].text;
  assert.ok(text.includes(summary));assert.ok(text.includes(profile.experiences[0].details));
  assert.ok(!text.includes(profile.summary));
});
test("summary recovery refuses missing headings and repeated sections instead of guessing",async()=>{
  for(const options of [{heading:false},{duplicateHeading:true}]) {
    const original=await fragmentedPdf(options);
    assert.equal(await readUploadedPdfSummary(original),null);
    const source={...profile,summary:"Saved profile wording that differs from the uploaded document."};
    await assert.rejects(updateUploadedPdf(original,source,{...source,summary:"Updated summary for this role."}),/identified safely/);
  }
});
test("automatic additions can expand a uniquely identifiable short technology list",async()=>{
  const original=await fragmentedPdf({technologies:"JavaScript"}),source={...profile,technologies:"JavaScript"};
  const bytes=await updateUploadedPdf(original,source,{...source,technologies:"React, JavaScript"});
  assert.ok((await pdfText(bytes))[0].text.includes("React, JavaScript"));
  // A short name inside another text object must not be used as the editable list.
  await assert.rejects(updateUploadedPdf(await originalPdf(),source,{...source,technologies:"React, JavaScript"}),/clearly bounded Skills/);
});
test("confirmed technology additions reach the uploaded PDF's technology list and correct work entry",async()=>{
  const {reviewedProfile}=require("./resume-tailor");
  const approved=reviewedProfile(profile,{technologies:"React, JavaScript, Docker",
    technologyConfirmations:[{technology:"Docker",experienceIndex:0,evidence:"Built Docker images for React dashboards.",confirmed:true}],
    experienceDetails:["Built React dashboards using Docker."]});
  const bytes=await updateUploadedPdf(await originalPdf(),profile,approved);
  const text=(await pdfText(bytes))[0].text;
  assert.ok(text.includes("React, JavaScript, Docker"));
  assert.ok(text.includes("Built React dashboards using Docker."));
  assert.ok(text.includes("AWS Certified Developer - 2025"));
  assert.ok(!text.includes(profile.experiences[0].details));
  if(process.env.TEST_PDF_OUTPUT)fs.writeFileSync(path.join(process.env.TEST_PDF_OUTPUT,"technology-tailored.pdf"),bytes);
});
test("categorized PDF skills retain their original rows and merge missing technologies from both profile lists",async()=>{
  const original=await categorizedPdf(),source={skills:"Java, JavaScript, TypeScript, ReactJS, Git Hub, JUnit",technologies:"Oracle Visual Builder, Vue.js, HTML, CSS"};
  const updated={skills:"ReactJS, TypeScript, JavaScript, Java, Git Hub, JUnit",technologies:"Oracle Visual Builder, Oracle Cloud Infrastructure, React, Vue.js, HTML, CSS"};
  const bytes=await updateUploadedPdf(original,source,updated),before=(await pdfText(original))[0],after=(await pdfText(bytes))[0];
  assert.ok(after.text.includes("Additional: Oracle Visual Builder, Oracle Cloud Infrastructure, HTML, CSS"));
  assert.ok(!after.text.includes("Additional: React"));
  for(const value of [...skillRows.flat(),"EXPERIENCE","Engineer at Example | 2020 - 2023","Example University - Bachelor of Engineering"]) {
    const previous=before.items.find(item=>item.str===value),next=after.items.find(item=>item.str===value);
    assert.ok(previous && next,value);
    previous.transform.forEach((number,index)=>assert.ok(Math.abs(next.transform[index]-number)<0.01,value));
  }
  if(process.env.TEST_PDF_OUTPUT) {
    fs.writeFileSync(path.join(process.env.TEST_PDF_OUTPUT,"categorized-original.pdf"),original);
    fs.writeFileSync(path.join(process.env.TEST_PDF_OUTPUT,"categorized-tailored.pdf"),bytes);
  }
});
test("categorized lists already containing every requested skill keep their category order and exact original bytes",async()=>{
  const original=await categorizedPdf(),source={technologies:"JavaScript, ReactJS, Vue.js, Git Hub, TypeScript"};
  const updated={technologies:"TypeScript, GitHub, React, Vue, JavaScript"};
  assert.deepEqual(await updateUploadedPdf(original,source,updated),original);
});
test("a missing profile technology field can add supported terms to an existing PDF skills section",async()=>{
  const bytes=await updateUploadedPdf(await categorizedPdf(),{technologies:""},{technologies:"Docker, JavaScript"});
  assert.ok((await pdfText(bytes))[0].text.includes("Additional: Docker"));
});
test("categorized skill additions reject ambiguous sections, occupied gaps and excessive text",async()=>{
  const source={technologies:"Oracle Visual Builder"},updated={technologies:"Oracle Visual Builder, Docker"};
  for(const options of [{heading:false},{duplicate:true}])await assert.rejects(updateUploadedPdf(await categorizedPdf(options),source,updated),/clearly bounded Skills/);
  await assert.rejects(updateUploadedPdf(await categorizedPdf({occupied:true}),source,updated),/space.*occupied/);
  await assert.rejects(updateUploadedPdf(await categorizedPdf({crowded:true}),source,updated),/space|fit/);
  const tooMany={technologies:Array.from({length:100},(_,index)=>`Very long supported technology ${index}`).join(", ")};
  await assert.rejects(updateUploadedPdf(await categorizedPdf(),source,tooMany),/does not fit/);
});
test("uploaded PDF tailoring is private, saves the edited file per version and preserves the original",async()=>{
  const os=require("node:os"),{Readable}=require("node:stream"),{createAccounts}=require("./accounts");
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"uploaded-pdf-accounts-")),tokens=new Map();
  const options={directory,sendJson(response,status,data){response.status=status;response.data=data;},async readJsonBody(request){let body="";for await(const chunk of request)body+=chunk;return JSON.parse(body);}};
  let accounts=createAccounts(options);
  async function call(url,method="GET",body={},cookie="",headers={}) {
    const request=Readable.from([Buffer.isBuffer(body) ? body : JSON.stringify(body)]);
    Object.assign(request,{method,headers:{host:"localhost:4173",cookie,"x-csrf-token":tokens.get(cookie)||"",...headers},socket:{remoteAddress:"127.0.0.1"}});
    const response={headers:{},setHeader(key,value){this.headers[key]=value;},writeHead(status,headers){this.status=status;Object.assign(this.headers,headers);},end(bytes){this.bytes=bytes;}};
    await accounts.route(request,response,url);
    response.cookie=response.headers["Set-Cookie"]?.split(";")[0];if(response.cookie)tokens.set(response.cookie,response.data.csrfToken);
    return response;
  }
  try {
    const register=email=>call("/api/auth/register","POST",{name:"Jordan",email,region:"India",role:"customer",password:"test-password-123"});
    const owner=await register("uploaded-owner@example.test"),other=await register("uploaded-other@example.test");
    const base=`/api/customers/${owner.data.customers[0].id}`;
    let customer=(await call(base,"PUT",{profile,expectedRevision:0},owner.cookie)).data.customer;
    const original=await originalPdf(),filePath=base+"/resume-file/default",headers={"content-type":"application/octet-stream","x-resume-name":"Original.pdf"};
    const uploaded=await call(filePath,"PUT",original,owner.cookie,headers);
    assert.equal(uploaded.status,200);assert.equal(uploaded.data.uploadedResume.name,"Original.pdf");
    customer=(await call(base,"GET",{},owner.cookie)).data.customer;
    const body={name:"Tailored frontend",expectedRevision:customer.revision,expectedResumeSourceKey:customer.resumeSourceKey,expectedResumeFileKey:customer.uploadedResume.key,
      tailoring:{summary:"React developer building accessible web applications."}};
    const url=base+"/resume-versions/default/draft-pdf";
    assert.equal((await call(url,"POST",body,other.cookie)).status,404);
    assert.equal((await call(url,"POST",body,owner.cookie,{"x-csrf-token":""})).status,403);
    assert.equal((await call(url,"POST",{...body,expectedResumeFileKey:"outdated"},owner.cookie)).status,409);
    const draft=await call(url,"POST",body,owner.cookie);
    assert.equal(draft.status,200);assert.equal(draft.headers["X-Resume-Source"],"uploaded-pdf");
    assert.ok((await pdfText(draft.bytes))[0].text.includes("AWS Certified Developer - 2025"));
    assert.equal((await call(base+"/resume-versions","GET",{},owner.cookie)).data.versions.length,1);
    const failed=await call(base+"/resume-versions","POST",{...body,name:"Too long",tailoring:{summary:"Too much text. ".repeat(300)}},owner.cookie);
    assert.equal(failed.status,422);
    assert.equal((await call(base+"/resume-versions","GET",{},owner.cookie)).data.versions.length,1);
    const saved=await call(base+"/resume-versions","POST",body,owner.cookie);
    assert.equal(saved.status,201);assert.notEqual(saved.data.customer.uploadedResume.key,customer.uploadedResume.key);
    const versionId=saved.data.customer.resumeVersionId;
    accounts.close();accounts=createAccounts(options);
    const exported=await call(base+`/resume-versions/${versionId}/pdf`,"GET",{},owner.cookie);
    assert.equal(exported.status,200);
    const text=(await pdfText(exported.bytes))[0].text;
    assert.ok(text.includes(body.tailoring.summary));assert.ok(!text.includes(profile.summary));
    assert.ok(text.includes("Example University - Bachelor of Engineering"));
    const file=(await call(base+`/resume-file/${versionId}`,"GET",{},owner.cookie)).data.file;
    assert.deepEqual(Buffer.from(file.data,"base64"),exported.bytes);
    assert.deepEqual(Buffer.from((await call(filePath,"GET",{},owner.cookie)).data.file.data,"base64"),original);
    await call(base+"/resume-versions/default","PUT",{activate:true,expectedRevision:saved.data.customer.revision},owner.cookie);
    await call(filePath,"PUT",await originalPdf({duplicate:true}),owner.cookie,headers);
    assert.equal((await call(url,"POST",body,owner.cookie)).status,409);
    customer=(await call(base,"GET",{},owner.cookie)).data.customer;
    const categorizedProfile={...profile,technologies:"Oracle Visual Builder, Vue.js",experiences:[{...profile.experiences[0],details:"Built React dashboards using Docker."}]};
    customer=(await call(base,"PUT",{profile:categorizedProfile,expectedRevision:customer.revision},owner.cookie)).data.customer;
    const grouped=await categorizedPdf();
    await call(filePath,"PUT",grouped,owner.cookie,headers);
    customer=(await call(base,"GET",{},owner.cookie)).data.customer;
    const groupedBody={name:"Categorized skills",expectedRevision:customer.revision,expectedResumeSourceKey:customer.resumeSourceKey,expectedResumeFileKey:customer.uploadedResume.key,
      tailoring:{technologies:"Vue.js, Oracle Visual Builder, Docker"}};
    assert.equal((await call(url,"POST",groupedBody,other.cookie)).status,404);
    assert.equal((await call(url,"POST",{...groupedBody,tailoring:{technologies:"Vue.js, Oracle Visual Builder, Kubernetes"}},owner.cookie)).status,400);
    const groupedDraft=await call(url,"POST",groupedBody,owner.cookie);
    assert.equal(groupedDraft.status,200);
    assert.ok((await pdfText(groupedDraft.bytes))[0].text.includes("Additional: Oracle Visual Builder, Docker"));
    const groupedSaved=await call(base+"/resume-versions","POST",groupedBody,owner.cookie);
    assert.equal(groupedSaved.status,201);
    const groupedExport=await call(base+`/resume-versions/${groupedSaved.data.customer.resumeVersionId}/pdf`,"GET",{},owner.cookie);
    assert.ok((await pdfText(groupedExport.bytes))[0].text.includes("Additional: Oracle Visual Builder, Docker"));
    assert.deepEqual(Buffer.from((await call(filePath,"GET",{},owner.cookie)).data.file.data,"base64"),grouped);
  } finally {accounts.close();fs.rmSync(directory,{recursive:true,force:true});}
});
