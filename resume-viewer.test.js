const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync(require.resolve("./portal.js"),"utf8");
test("workspace has no bottom resume preview and retains dialog viewing and PDF downloads",()=>{
  const html=fs.readFileSync(require.resolve("./index.html"),"utf8"),app=fs.readFileSync(require.resolve("./app.js"),"utf8");
  assert.ok(!html.includes('id="resumePreview"'));
  for(const id of ["copyBtn","downloadBtn","printBtn"])assert.ok(!html.includes(`id="${id}"`));
  assert.ok(!app.includes('$("resumePreview")'));
  for(const id of ["jobBoard","resumeViewerDialog","viewTailoredResume","downloadTailoredResume"])assert.ok(html.includes(`id="${id}"`));
  for(const id of ["tailorTechnologyForm","editTailorTechnologies","tailorReorder"])assert.ok(!html.includes(`id="${id}"`));
  assert.ok(!source.includes("Where did you use"));
  assert.ok(!source.includes("What did you do with"));
});
function harness() {
  const elements=new Map(),events=[];
  const byId=id=>{if(!elements.has(id))elements.set(id,{open:false,classList:{toggle(){}},showModal(){this.open=true;},close(){this.open=false;},replaceChildren(){this.innerHTML="";}});return elements.get(id);};
  const profile={fullName:"Jordan Lee",summary:"Tailored summary"};
  const state={activeCustomer:{id:"one",resumeVersionId:"tailored",profile},resumeVersions:[{id:"tailored",name:"Frontend - Acme"}],
    csrf:"test-csrf",tailorContext:null,
    versionBusy:false,resumeViewerContext:null,resumeDownloadBusy:false,byId,structuredClone,
    errorAt(id,message=""){byId(id).textContent=message;byId(id).hidden=!message;},showToast:message=>events.push(message),
    window:{portal:{saveProfile:async()=>({profile,revision:4})},resumeTechnologies:require("./resume-technologies"),resumeWorkspace:{read:()=>profile,render:value=>({html:`<p>${value.summary}</p>`})}},
    fetch:async()=>({ok:true,headers:new Headers({"Content-Type":"application/pdf"}),blob:async()=>new Blob(["%PDF-test"])}),
    URL:{createObjectURL:()=>"blob:test",revokeObjectURL:url=>events.push(url)},
    setTimeout:fn=>{events.push(fn);},showSignedOut(){state.activeCustomer=null;},
    document:{body:{append:link=>events.push(link)},createElement:()=>({click(){events.push("download");},remove(){}})}};
  vm.createContext(state);
  vm.runInContext(source.slice(source.indexOf("  function closeResumeViewer("),source.indexOf('  byId("viewSelectedResume").addEventListener')),state);
  return {state,byId,events};
}
function draftHarness() {
  const result=harness(),{state,byId}=result;
  vm.runInContext(source.slice(source.indexOf("  function readTailoring("),source.indexOf('  byId("viewTailoredResume").addEventListener')),state);
  state.tailorContext={id:"one",controller:new AbortController(),sourceKey:"a".repeat(64),
    profile:{fullName:"Jordan Lee",summary:"Original summary",skills:"Testing, Accessibility",technologies:"JavaScript, React",experiences:[{title:"Engineer",company:"Example",details:"Original work"}]},
    draft:{sourceResumeVersionId:"tailored",skills:"Accessibility, Testing",technologies:"React, JavaScript",changes:[{field:"summary"},{field:"experience",index:0}]}};
  const checks=[{checked:true},{checked:false}];
  byId("tailorChanges").querySelector=selector=>checks[Number(selector.match(/"(\d+)"/)[1])];
  byId("tailor-text-0").value="My edited tailored summary";
  byId("tailor-text-1").value="Unchecked rewritten work";
  byId("tailorVersionName").value="Frontend - Acme";
  return {...result,checks};
}
test("resume viewer shows the saved selected version and clears private content when closed",async()=>{
  const {state,byId}=harness();
  await state.openResumeViewer();
  assert.equal(byId("resumeViewerHeading").textContent,"Frontend - Acme");
  assert.equal(byId("viewedResumeDocument").innerHTML,"<p>Tailored summary</p>");
  assert.equal(byId("resumeViewerDialog").open,true);
  state.closeResumeViewer();
  assert.equal(byId("resumeViewerDialog").open,false);
  assert.equal(byId("viewedResumeDocument").innerHTML,"");
  assert.equal(state.resumeViewerContext,null);
});
test("PDF download targets the selected saved version without generating AI again",async()=>{
  const {state,events,byId}=harness();let url;
  state.fetch=async target=>{url=target;return {ok:true,headers:new Headers({"Content-Type":"application/pdf"}),blob:async()=>new Blob(["%PDF-test"])};};
  await state.openResumeViewer();await state.downloadSelectedResume();
  assert.equal(url,"/api/customers/one/resume-versions/tailored/pdf");
  assert.equal(events.find(item=>item?.download)?.download,"Jordan Lee - Frontend - Acme.pdf");
  assert.ok(events.includes("download"));
  assert.equal(byId("resumeViewerStatus").textContent,"PDF downloaded");
  assert.equal(state.resumeDownloadBusy,false);
});
test("PDF downloads reject server errors and never download after a customer switch",async()=>{
  const {state,events,byId}=harness();
  await state.openResumeViewer();
  state.fetch=async()=>({ok:false,status:404,json:async()=>({error:"Resume version not found."})});
  await state.downloadSelectedResume();
  assert.equal(byId("resumeViewerError").textContent,"Resume version not found.");
  assert.ok(!events.includes("download"));
  state.fetch=async()=>({ok:true,headers:new Headers({"Content-Type":"application/pdf"}),blob:async()=>{state.activeCustomer={id:"another",resumeVersionId:"default"};return new Blob(["%PDF-test"]);}});
  await state.downloadSelectedResume();
  assert.ok(!events.includes("download"));
});
test("tailored saves open the viewer and viewer controls exist for customers and business workspaces",()=>{
  const html=fs.readFileSync(require.resolve("./index.html"),"utf8");
  for(const id of ["viewSelectedResume","downloadSelectedResume","resumeViewerDialog","downloadViewedResume","viewedResumeDocument","viewTailoredResume","downloadTailoredResume"])assert.ok(html.includes(`id="${id}"`));
  assert.ok(source.includes("activeCustomer.resumeVersionId===saved.customer.resumeVersionId)await openResumeViewer()"));
  assert.ok(source.slice(source.indexOf("  function showSignedOut("),source.indexOf("  function showSignedOut(")+180).includes("closeResumeViewer()"));
});
test("draft preview uses current edits and checked suggestions without saving a version",()=>{
  const {state,byId}=draftHarness();
  state.window.portal.saveProfile=()=>{throw new Error("A draft must not be saved to preview it");};
  const snapshot=state.tailoredResumeSnapshot();
  state.showResumeViewer(snapshot);
  assert.equal(byId("resumeViewerLabel").textContent,"TAILORED DRAFT");
  assert.equal(byId("viewedResumeDocument").innerHTML,"<p>My edited tailored summary</p>");
  assert.equal(snapshot.profile.experiences[0].details,"Original work");
  assert.equal(snapshot.profile.technologies,"React, JavaScript");
  assert.equal(state.tailorContext.profile.summary,"Original summary");
  assert.equal(snapshot.profile.skills,"Accessibility, Testing");
  state.activeCustomer.resumeVersionId="different";
  assert.throws(()=>state.tailoredResumeSnapshot(),/Selected resume changed/);
});
test("draft download sends reviewed content with CSRF and source checks, without a save or AI request",async()=>{
  const {state,byId,events}=draftHarness();let target,options;
  state.window.portal.saveProfile=()=>{throw new Error("A draft must not be saved to download it");};
  state.versionBusy=true;
  state.fetch=async(url,config)=>{target=url;options=config;return {ok:true,headers:new Headers({"Content-Type":"application/pdf"}),blob:async()=>new Blob(["%PDF-test"])};};
  await state.downloadTailoredResume();
  assert.equal(target,"/api/customers/one/resume-versions/tailored/draft-pdf");
  assert.equal(options.method,"POST");
  assert.equal(options.headers["X-CSRF-Token"],"test-csrf");
  const body=JSON.parse(options.body);
  assert.equal(body.expectedResumeSourceKey,"a".repeat(64));
  assert.equal(body.tailoring.summary,"My edited tailored summary");
  assert.deepEqual(body.tailoring.experienceDetails,["Original work"]);
  assert.ok(events.includes("download"));
  assert.equal(byId("tailorStatus").textContent,"PDF downloaded");
  assert.equal(state.tailorContext.exporting,false);
  for(const id of ["viewTailoredResume","downloadTailoredResume","saveTailoredResume"])assert.equal(byId(id).disabled,false);
});
test("draft PDF errors stay in the dialog and return controls to an editable state",async()=>{
  const {state,byId,events}=draftHarness();
  state.showResumeViewer(state.tailoredResumeSnapshot());
  state.fetch=async()=>({ok:false,status:409,json:async()=>({error:"The resume changed. Close this draft and generate a new one."})});
  await state.downloadTailoredResume(state.resumeViewerContext);
  assert.match(byId("resumeViewerError").textContent,/resume changed/);
  assert.ok(!events.includes("download"));
  assert.equal(byId("downloadViewedResume").disabled,false);
  assert.equal(state.tailorContext.exporting,false);
});
test("uploaded PDF previews render the real document and reuse its bytes for download",async()=>{
  const {state,byId,events}=draftHarness();let reads=0,renders=0;
  state.tailorContext.uploadedResume={name:"Original.pdf",key:"c".repeat(64)};
  state.tailorContext.draft.sourceResumeFileKey="c".repeat(64);
  state.window.resumeWorkspace.render=()=>{throw new Error("Uploaded PDFs must not be rebuilt as a template");};
  state.window.resumeWorkspace.renderPdf=async(blob,container,current)=>{assert.equal(current(),true);renders++;container.innerHTML="Rendered uploaded PDF";};
  state.fetch=async(url,options)=>{reads++;assert.equal(JSON.parse(options.body).expectedResumeFileKey,"c".repeat(64));return {ok:true,headers:new Headers({"Content-Type":"application/pdf"}),blob:async()=>new Blob(["%PDF-test"])};};
  await state.showResumeViewer(state.tailoredResumeSnapshot());
  assert.equal(renders,1);assert.equal(byId("viewedResumeDocument").innerHTML,"Rendered uploaded PDF");
  await state.downloadTailoredResume(state.resumeViewerContext);
  assert.equal(reads,1);assert.ok(events.includes("download"));
});
test("automatically prioritized technologies survive preview and export without an extra checkbox",()=>{
  const {state,byId}=draftHarness();
  state.tailorContext.draft.technologyConfirmations=[{technology:"Docker",experienceIndex:0,evidence:"Built Docker images for production applications.",confirmed:true}];
  state.tailorContext.draft.technologies="Docker, JavaScript, React";
  const snapshot=state.tailoredResumeSnapshot();
  assert.equal(snapshot.profile.technologies,"Docker, JavaScript, React");
  assert.equal(snapshot.tailoring.technologyConfirmations[0].experienceIndex,0);
  assert.equal(state.tailorContext.profile.technologies,"JavaScript, React");
});
