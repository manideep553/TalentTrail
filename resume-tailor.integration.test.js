const test=require("node:test");
const assert=require("node:assert/strict");
const {spawn}=require("node:child_process");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const pdfText=require("./test-fixtures/pdf-text.cjs");

test("resume drafts require access, cache unchanged requests, reject stale saves and preserve source versions", async()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"resume-tailor-"));
  const log=path.join(directory,"ai.log");
  const child=spawn(process.execPath,["-r",path.join(__dirname,"test-fixtures/grouped-jobspipe.cjs"),"server.js"],{cwd:__dirname,
    env:{...process.env,PORT:"4247",HOST:"127.0.0.1",APP_DATA_DIR:directory,AUTO_START_OLLAMA:"0",OLLAMA_MODEL:"fixture-model",OLLAMA_RESUME_MODEL:"fixture-model",TEST_AI_LOG:log,TEST_TAILOR_DELAY:"200",BILLING_ENFORCED:"0"},stdio:["ignore","pipe","pipe"]});
  const base="http://127.0.0.1:4247";
  try {
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error("Startup timed out")),10000);child.stdout.on("data",chunk=>{if(chunk.toString().includes("running at")){clearTimeout(timer);resolve();}});child.once("exit",()=>{clearTimeout(timer);reject(new Error("Server exited"));});});
    async function register(email) {
      const response=await fetch(base+"/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:"Test",email,region:"India",role:"customer",password:"test-password-123"})});
      const data=await response.json();
      return {customer:data.customers[0],headers:{Cookie:response.headers.get("set-cookie").split(";")[0],"Content-Type":"application/json","X-CSRF-Token":data.csrfToken}};
    }
    const owner=await register("tailor@example.test"), other=await register("other-tailor@example.test");
    const call=async(url,method,body,headers=owner.headers)=>{
      const response=await fetch(base+url,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
      return {status:response.status,...await response.json()};
    };
    const url=`/api/customers/${owner.customer.id}`;
    const profile={firstName:"Test",lastName:"Person",fullName:"Test Person",email:"tailor@example.test",mobile:"9998887777",summary:"Built accessible React interfaces.",skills:"Testing, Accessibility",technologies:"React, JavaScript",experiences:[{title:"Engineer",company:"Example",startDate:"2020-01",endDate:"2024-01",details:"Built React interfaces and improved accessibility."}]};
    let customer=(await call(url,"PUT",{profile,expectedRevision:owner.customer.revision})).customer;
    const request={customerId:customer.id,resumeVersionId:customer.resumeVersionId,expectedRevision:customer.revision,job:{title:"Frontend Engineer",company:"Acme",url:"https://example.test/job/1",roleDetails:"Build accessible React interfaces."}};
    assert.equal((await call("/api/resume-tailor","POST",request,{})).status,401);
    assert.equal((await call("/api/resume-tailor","POST",request,{...owner.headers,"X-CSRF-Token":""})).status,403);
    assert.equal((await call("/api/resume-tailor","POST",request,other.headers)).status,404);
    assert.equal((await call("/api/resume-tailor","POST",{...request,expectedRevision:-1})).status,409);
    assert.equal((await call("/api/resume-tailor","POST",{...request,job:{...request.job,roleDetails:""}})).status,422);
    const draft=await call("/api/resume-tailor","POST",request);
    assert.equal(draft.status,200); assert.equal(draft.cached,false); assert.equal(draft.changes.length,2);
    assert.equal((await call("/api/resume-tailor","POST",request)).cached,true);
    assert.equal(fs.readFileSync(log,"utf8").trim().split("\n").length,1);
    assert.deepEqual((await call(url,"GET")).customer.profile,customer.profile);
    assert.equal((await call(url+"/resume-versions","POST",{name:"Invalid",expectedRevision:customer.revision,tailoring:{technologies:"React, JavaScript, AWS"}})).status,400);
    const tailoring={summary:draft.changes[0].text,skills:draft.skills,technologies:draft.technologies,experienceDetails:["Reviewed accessible interface work."]};
    const draftPdfUrl=url+"/resume-versions/"+customer.resumeVersionId+"/draft-pdf";
    const draftBody={name:"Unsaved frontend draft",expectedResumeSourceKey:customer.resumeSourceKey,tailoring};
    assert.equal((await call(draftPdfUrl,"POST",draftBody,{})).status,401);
    assert.equal((await call(draftPdfUrl,"POST",draftBody,{...owner.headers,"X-CSRF-Token":""})).status,403);
    assert.equal((await call(draftPdfUrl,"POST",draftBody,other.headers)).status,404);
    assert.equal((await call(draftPdfUrl,"GET")).status,405);
    assert.equal((await call(draftPdfUrl,"POST",{...draftBody,expectedResumeSourceKey:"invalid"})).status,400);
    assert.equal((await call(draftPdfUrl,"POST",{...draftBody,expectedResumeSourceKey:"0".repeat(64)})).status,409);
    assert.equal((await call(draftPdfUrl,"POST",{...draftBody,tailoring:{...tailoring,technologies:"React, JavaScript, AWS"}})).status,400);
    const draftPdf=await fetch(base+draftPdfUrl,{method:"POST",headers:owner.headers,body:JSON.stringify(draftBody)});
    assert.equal(draftPdf.status,200);
    assert.match(draftPdf.headers.get("cache-control"),/no-store/);
    const draftText=(await pdfText(await draftPdf.arrayBuffer()))[0].text;
    assert.ok(draftText.includes(tailoring.summary));
    assert.ok(draftText.includes(tailoring.experienceDetails[0]));
    assert.ok(draftText.includes(profile.email));
    assert.equal((await call(url+"/resume-versions","GET")).versions.length,1);
    assert.deepEqual((await call(url,"GET")).customer,customer);
    assert.equal(fs.readFileSync(log,"utf8").trim().split("\n").length,1);
    const saved=await call(url+"/resume-versions","POST",{name:"Acme frontend",expectedRevision:draft.sourceRevision,tailoring});
    assert.equal(saved.status,201); assert.notEqual(saved.customer.resumeVersionId,customer.resumeVersionId);
    assert.equal(saved.customer.profile.summary,tailoring.summary);
    assert.equal(saved.customer.profile.email,profile.email);
    assert.equal(saved.customer.profile.experiences[0].company,"Example");
    assert.equal(saved.customer.profile.experiences[0].details,tailoring.experienceDetails[0]);
    assert.equal((await call(draftPdfUrl,"POST",draftBody)).status,409);
    const pdfUrl=url+"/resume-versions/"+saved.customer.resumeVersionId+"/pdf";
    assert.equal((await fetch(base+pdfUrl)).status,401);
    assert.equal((await fetch(base+pdfUrl,{headers:other.headers})).status,404);
    assert.equal((await fetch(base+pdfUrl,{method:"POST",headers:owner.headers})).status,405);
    assert.equal((await fetch(base+url+"/resume-versions/missing/pdf",{headers:owner.headers})).status,404);
    const pdf=await fetch(base+pdfUrl,{headers:owner.headers});
    assert.equal(pdf.status,200);assert.equal(pdf.headers.get("content-type"),"application/pdf");
    assert.match(pdf.headers.get("cache-control"),/no-store/);
    assert.match(pdf.headers.get("content-disposition"),/Acme%20frontend.pdf/);
    assert.ok((await pdfText(await pdf.arrayBuffer()))[0].text.includes(tailoring.summary));
    const originalPdf=await fetch(base+url+"/resume-versions/"+customer.resumeVersionId+"/pdf",{headers:owner.headers});
    const originalText=(await pdfText(await originalPdf.arrayBuffer()))[0].text;
    assert.ok(originalText.includes(profile.summary));assert.ok(!originalText.includes(tailoring.summary));
    assert.equal((await call(url+"/resume-versions","POST",{name:"Stale",expectedRevision:draft.sourceRevision,tailoring})).status,409);
    const restored=await call(url+"/resume-versions/"+customer.resumeVersionId,"PUT",{activate:true,expectedRevision:saved.customer.revision});
    assert.deepEqual(restored.customer.profile,customer.profile);
    customer=restored.customer;
    // Autosaves and job-board preferences do not change the source resume.
    const unchanged={...request,expectedRevision:customer.revision,expectedResumeSourceKey:customer.resumeSourceKey,
      job:{...request.job,roleDetails:"Build React interfaces during an unchanged resume save."}};
    const sameSource=call("/api/resume-tailor","POST",unchanged);
    await new Promise(resolve=>setTimeout(resolve,70));
    customer=(await call(url,"PUT",{profile:customer.profile,expectedRevision:customer.revision})).customer;
    customer=(await call(url,"PUT",{profile:{...customer.profile,jobSort:"technology",jobCompanies:["Acme"]},expectedRevision:customer.revision})).customer;
    const resumed=await sameSource;
    assert.equal(resumed.status,200);
    assert.equal(resumed.sourceRevision,customer.revision);
    assert.equal((await call("/api/resume-tailor","POST",unchanged)).status,200);
    assert.equal((await call("/api/resume-tailor","POST",{...unchanged,expectedResumeSourceKey:"invalid"})).status,400);
    const technologyUse={technology:"Docker",experienceIndex:0,evidence:"Built Docker images for React applications.",confirmed:true};
    const technologyRequest={...unchanged,expectedRevision:customer.revision,job:{...request.job,roleDetails:"Build React applications and Docker images."},technologyConfirmations:[technologyUse]};
    assert.equal((await call("/api/resume-tailor","POST",{...technologyRequest,technologyConfirmations:[{...technologyUse,confirmed:false}]})).status,400);
    assert.equal((await call("/api/resume-tailor","POST",{...technologyRequest,technologyConfirmations:[{...technologyUse,experienceIndex:9}]})).status,400);
    const technologyDraft=await call("/api/resume-tailor","POST",technologyRequest);
    assert.equal(technologyDraft.status,200);
    assert.ok(technologyDraft.technologies.includes("Docker"));
    assert.deepEqual(technologyDraft.technologyConfirmations,[technologyUse]);
    assert.ok(technologyDraft.changes.some(change=>change.field==="experience" && change.index===0 && change.text.includes(technologyUse.evidence)));
    assert.equal((await call("/api/resume-tailor","POST",technologyRequest)).cached,true);
    assert.equal((await call(url,"GET")).customer.profile.technologies,customer.profile.technologies);
    const technologyTailoring={technologies:technologyDraft.technologies,technologyConfirmations:technologyDraft.technologyConfirmations,
      experienceDetails:customer.profile.experiences.map((item,index)=>technologyDraft.changes.find(change=>change.field==="experience" && change.index===index)?.text || item.details)};
    const technologySaved=await call(url+"/resume-versions","POST",{name:"Confirmed Docker usage",expectedRevision:technologyDraft.sourceRevision,tailoring:technologyTailoring});
    assert.equal(technologySaved.status,201);
    assert.ok(technologySaved.customer.profile.technologies.includes("Docker"));
    assert.ok(technologySaved.customer.profile.experiences[0].details.includes(technologyUse.evidence));
    customer=(await call(url+"/resume-versions/"+customer.resumeVersionId,"PUT",{activate:true,expectedRevision:technologySaved.customer.revision})).customer;
    assert.ok(!customer.profile.technologies.includes("Docker"));
    // Skills supported by the summary are included automatically, not attributed to an employer.
    customer=(await call(url,"PUT",{profile:{...customer.profile,summary:"Built React and TypeScript applications."},expectedRevision:customer.revision})).customer;
    const automaticDraft=await call("/api/resume-tailor","POST",{...request,expectedRevision:customer.revision,expectedResumeSourceKey:customer.resumeSourceKey,
      job:{...request.job,roleDetails:"Build React and TypeScript applications with Kubernetes."}});
    assert.equal(automaticDraft.status,200);assert.deepEqual(automaticDraft.technologyConfirmations,[]);
    assert.ok(automaticDraft.technologies.includes("TypeScript"));assert.ok(!automaticDraft.technologies.includes("Kubernetes"));
    assert.equal(automaticDraft.technologyPlacements.find(item=>item.technology==="TypeScript").section,"summary");
    const autoSaved=await call(url+"/resume-versions","POST",{name:"Automatic skill focus",expectedRevision:automaticDraft.sourceRevision,tailoring:{technologies:automaticDraft.technologies}});
    assert.equal(autoSaved.status,201);assert.ok(autoSaved.customer.profile.technologies.includes("TypeScript"));
    assert.equal(autoSaved.customer.profile.experiences[0].details,customer.profile.experiences[0].details);
    customer=(await call(url+`/resume-versions/${customer.resumeVersionId}`,"PUT",{activate:true,expectedRevision:autoSaved.customer.revision})).customer;
    // A profile edited while inference is running must not receive an obsolete draft.
    const pending=call("/api/resume-tailor","POST",{...request,expectedRevision:customer.revision,expectedResumeSourceKey:customer.resumeSourceKey,job:{...request.job,roleDetails:"A different frontend role."}});
    await new Promise(resolve=>setTimeout(resolve,70));
    assert.equal((await call(url,"PUT",{profile:{...profile,summary:"Updated summary"},expectedRevision:customer.revision})).status,200);
    assert.equal((await pending).status,409);
    assert.equal((await call("/api/resume-tailor","POST",unchanged)).status,409);
    customer=(await call(url,"GET")).customer;
    const switching=call("/api/resume-tailor","POST",{...request,expectedRevision:customer.revision,expectedResumeSourceKey:customer.resumeSourceKey,
      job:{...request.job,roleDetails:"A frontend role while the selected version changes."}});
    await new Promise(resolve=>setTimeout(resolve,70));
    assert.equal((await call(url+"/resume-versions","POST",{name:"Another source",expectedRevision:customer.revision})).status,201);
    assert.equal((await switching).status,409);
    // A paraphrased profile summary must not prevent editing the actual uploaded PDF.
    customer=(await call(url,"GET")).customer;
    customer=(await call(url,"PUT",{expectedRevision:customer.revision,profile:{...customer.profile,summary:"A shortened saved summary.",technologies:"JavaScript",
      experiences:customer.profile.experiences.map(item=>({...item,details:"Improved accessible web interfaces."}))}})).customer;
    const {fragmentedPdf,summaryLines}=require("./test-fixtures/fragmented-pdf.cjs");
    const original=await fragmentedPdf({technologies:"JavaScript",experienceDetails:customer.profile.experiences[0].details});
    const upload=await fetch(base+url+`/resume-file/${customer.resumeVersionId}`,{method:"PUT",headers:{...owner.headers,"Content-Type":"application/octet-stream","X-Resume-Name":"Fragmented.pdf"},body:original});
    assert.equal(upload.status,200);
    customer=(await call(url,"GET")).customer;
    const pdfRequest={...request,resumeVersionId:customer.resumeVersionId,expectedRevision:customer.revision,expectedResumeSourceKey:customer.resumeSourceKey,expectedResumeFileKey:customer.uploadedResume.key};
    const pdfDraft=await call("/api/resume-tailor","POST",pdfRequest);
    assert.equal(pdfDraft.status,200);
    const summaryChange=pdfDraft.changes.find(change=>change.field==="summary");
    assert.equal(summaryChange.original.replace(/\s+/g," "),summaryLines.join(" "));
    assert.equal(summaryChange.evidence,summaryChange.original);
    assert.ok(pdfDraft.technologies.includes("React"));assert.deepEqual(pdfDraft.technologyConfirmations,[]);
    assert.equal(pdfDraft.technologyPlacements.find(item=>item.technology==="React").section,"summary");
    const pdfTailoring={summary:summaryChange.text,technologies:pdfDraft.technologies};
    const previewBody={name:"PDF summary recovery",expectedResumeSourceKey:customer.resumeSourceKey,expectedResumeFileKey:customer.uploadedResume.key,tailoring:pdfTailoring};
    const pdfPreview=await fetch(base+url+`/resume-versions/${customer.resumeVersionId}/draft-pdf`,{method:"POST",headers:owner.headers,body:JSON.stringify(previewBody)});
    assert.equal(pdfPreview.status,200,pdfPreview.ok ? undefined : await pdfPreview.text());
    const recoveredText=(await pdfText(await pdfPreview.arrayBuffer()))[0].text.replace(/\s+/g," ");
    assert.ok(recoveredText.includes(summaryChange.text.replace(/\s+/g," ")));
    const pdfSaved=await call(url+"/resume-versions","POST",{...previewBody,expectedRevision:pdfDraft.sourceRevision});
    assert.equal(pdfSaved.status,201);
    const originalFile=await call(url+`/resume-file/${customer.resumeVersionId}`,"GET");
    assert.deepEqual(Buffer.from(originalFile.file.data,"base64"),original);
    assert.equal((await call(url+"/resume-versions/"+pdfSaved.customer.resumeVersionId+"/draft-pdf","POST",previewBody,other.headers)).status,404);
    assert.equal((await fetch(base+"/resume-tailor.js")).status,404);
  } finally {
    if(child.exitCode===null){const exited=new Promise(resolve=>child.once("exit",resolve));child.kill();await exited;}
    fs.rmSync(directory,{recursive:true,force:true});
  }
});
