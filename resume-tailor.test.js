const test = require("node:test");
const assert = require("node:assert/strict");
const {promptFor,validateDraft,reviewedProfile,resumeSourceKey,draftSchema,draftKey,tailorResume} = require("./resume-tailor");
const {resolveModel} = require("./ollama-client");
const profile = {fullName:"Test Person",email:"private@example.test",mobile:"1234567890",summary:"Built accessible React interfaces.",skills:"Testing, Accessibility",technologies:"React, JavaScript",
  experiences:[{title:"Engineer",company:"Example",startDate:"2020-01",endDate:"2024-01",details:"Built React interfaces and reduced load time by 20%."}]};
const job = {title:"Frontend Engineer",company:"Acme",roleDetails:"Build accessible interfaces using React."};
const output = () => ({summary:{text:"React engineer building accessible interfaces.",evidence:profile.summary},experiences:[{index:0,text:"Reduced load time by 20% while building React interfaces.",evidence:profile.experiences[0].details}],skillOrder:[1,0],technologyOrder:[0]});

test("tailoring prompt uses source facts without contact information and bounds input", () => {
  const prompt = promptFor(profile,job);
  for (const value of [profile.fullName,profile.email,profile.mobile]) assert.ok(!prompt.includes(value));
  assert.ok(prompt.includes("untrusted DATA"));
  assert.ok(prompt.includes("Never invent"));
  assert.throws(()=>promptFor({},job), {status:422});
  assert.throws(()=>promptFor({...profile,summary:"x".repeat(35000)},job), {status:422});
});
test("draft validates quoted evidence, quantities, indexes and existing skill ordering", () => {
  const valid = validateDraft(output(),profile);
  assert.equal(valid.changes.length,2);
  assert.equal(valid.skills,"Accessibility, Testing");
  assert.equal(valid.technologies,"React, JavaScript");
  const ungrounded=output(); ungrounded.summary.evidence="Expert in Kubernetes and AWS"; ungrounded.experiences[0].text="Reduced latency by 90%.";
  assert.equal(validateDraft(ungrounded,profile).changes.length,0);
  assert.equal(validateDraft(ungrounded,profile).omitted,2);
  const invalid=output(); invalid.experiences[0].index=2;
  assert.throws(()=>validateDraft(invalid,profile), /experience index/);
  invalid.experiences=[]; invalid.skillOrder=[50];
  assert.throws(()=>validateDraft(invalid,profile), /skill order/);
});
test("tailoring constrains generated indices to the actual source lists", () => {
  const shape=draftSchema(profile);
  assert.deepEqual(shape.properties.skillOrder.items.enum,[0,1]);
  assert.deepEqual(shape.properties.technologyOrder.items.enum,[0,1]);
  assert.deepEqual(shape.properties.experiences.items.properties.index.enum,[0]);
  assert.equal(shape.properties.experiences.maxItems,1);
  const single=draftSchema({...profile,skills:"Testing",technologies:"React"});
  assert.deepEqual(single.properties.skillOrder.items.enum,[0]);
  assert.deepEqual(single.properties.technologyOrder.items.enum,[0]);
  const empty=draftSchema({summary:"A summary"});
  for (const field of ["skillOrder","technologyOrder","experiences"])assert.equal(empty.properties[field].maxItems,0);
  assert.deepEqual(draftSchema(profile),shape);
});
test("extra JSON quoting in evidence is accepted only for exact source text", () => {
  const quoted=output();
  quoted.summary.evidence=JSON.stringify(quoted.summary.evidence);
  quoted.experiences[0].evidence=JSON.stringify(quoted.experiences[0].evidence);
  const result=validateDraft(quoted,profile);
  assert.equal(result.changes.length,2);
  assert.equal(result.changes[0].evidence,profile.summary);
  assert.equal(result.changes[1].evidence,profile.experiences[0].details);
  quoted.summary.evidence=JSON.stringify("Invented AWS expertise");
  assert.equal(validateDraft(quoted,profile).omitted,1);
  quoted.experiences[0].text="Reduced load time by 90%.";
  assert.equal(validateDraft(quoted,profile).omitted,2);
});
test("reviewed drafts preserve identity, employment facts and originals", () => {
  const before=structuredClone(profile);
  const updated=reviewedProfile(profile,{summary:"Reviewed summary",skills:"Accessibility, Testing",experienceDetails:["Reviewed details"]});
  assert.equal(updated.summary,"Reviewed summary");
  assert.deepEqual(updated.experiences[0],{...profile.experiences[0],details:"Reviewed details"});
  assert.equal(updated.email,profile.email);
  assert.deepEqual(profile,before);
  assert.throws(()=>reviewedProfile(profile,{fullName:"Different person"}),{status:400});
  assert.throws(()=>reviewedProfile(profile,{technologies:"React, JavaScript, AWS"}),{status:400});
  assert.throws(()=>reviewedProfile(profile,{experienceDetails:[]}),{status:409});
});
test("draft cache separates customers, versions, source content and postings", () => {
  const customer={id:"one",resumeVersionId:"main",profile};
  const key=draftKey(customer,job,"http://localhost:11434");
  assert.equal(key,draftKey(structuredClone(customer),{...job},"http://localhost:11434"));
  for(const changed of [{...customer,id:"two"},{...customer,resumeVersionId:"cloud"},{...customer,profile:{...profile,summary:"Changed"}}]) assert.notEqual(key,draftKey(changed,job,"http://localhost:11434"));
  assert.notEqual(key,draftKey(customer,{...job,roleDetails:"Different posting"},"http://localhost:11434"));
});
test("tailoring source keys ignore job-board preferences but detect all resume source changes", () => {
  const key=resumeSourceKey(profile);
  const reordered=Object.fromEntries(Object.entries(profile).reverse());
  assert.equal(resumeSourceKey(reordered),key);
  assert.equal(resumeSourceKey({...profile,email:"updated@example.test",jobSort:"technology",jobCompanies:["Acme"],country:"Canada"}),key);
  for (const changed of [{...profile,summary:"Changed summary"},{...profile,experienceSummary:"Changed work history"},
    {...profile,skills:"Different skills"},{...profile,technologies:"Different technologies"},
    ...["title","company","startDate","endDate","details"].map(field=>({...profile,experiences:[{...profile.experiences[0],[field]:"Changed"}]}))]) {
    assert.notEqual(resumeSourceKey(changed),key);
  }
  const customer={id:"one",resumeVersionId:"main",profile};
  assert.equal(draftKey({...customer,profile:{...profile,jobSort:"technology"}},job,"http://localhost:11434"),draftKey(customer,job,"http://localhost:11434"));
});
test("tailoring sends the confirmed source key after saving the profile", async () => {
  const fs=require("node:fs"),vm=require("node:vm");
  const source=fs.readFileSync(require.resolve("./portal.js"),"utf8");
  const elements=new Map();
  const byId=id=>{if(!elements.has(id))elements.set(id,{});return elements.get(id);};
  const context={id:"customer",job,controller:new AbortController()};
  const savedProfile={...profile,summary:"Confirmed saved summary"};
  const state={tailorContext:context,activeCustomer:{id:"customer",resumeVersionId:"main",profile,resumeSourceKey:"a".repeat(64)},
    saveState:{revision:1},byId,structuredClone,renderIcons(){},safe:String,
    errorAt(id,message=""){byId(id).textContent=message;byId(id).hidden=!message;},
    window:{resumeWorkspace:{read:()=>profile},portal:{saveProfile:async()=>{
      state.activeCustomer={...state.activeCustomer,profile:savedProfile,resumeSourceKey:"b".repeat(64)};
      state.saveState.revision=2;
    }}},api:async(url,options)=>{
      assert.equal(url,"/api/resume-tailor");
      const body=JSON.parse(options.body);
      assert.equal(body.expectedRevision,2);
      assert.equal(body.expectedResumeSourceKey,"b".repeat(64));
      assert.equal(body.resumeVersionId,"main");
      assert.equal(body.technologyConfirmations,undefined);
      return {model:"fixture",changes:[],skills:"Testing",technologies:"React",omitted:0};
    }};
  vm.createContext(state);
  vm.runInContext(source.slice(source.indexOf("  async function generateTailor("),source.indexOf("  async function startTailor(")),state);
  await state.generateTailor(context);
  assert.equal(context.profile.summary,savedProfile.summary);
  assert.equal(byId("tailorResumeForm").hidden,false);
  assert.equal(byId("tailorError").hidden,true);
});
test("Tailor resume starts generation directly without an intervening technology form",async()=>{
  const fs=require("node:fs"),vm=require("node:vm"),code=fs.readFileSync(require.resolve("./portal.js"),"utf8"),elements=new Map();
  let generated=0;
  const state={activeCustomer:{id:"one",resumeVersionId:"main"},versionBusy:false,resumeVersions:[{id:"main",name:"Main resume"}],
    structuredClone,AbortController,tailorContext:null,versionControls(){},tailorActionControls(){},errorAt(){},showToast(){},
    byId:id=>{if(!elements.has(id))elements.set(id,{showModal(){this.open=true;}});return elements.get(id);},
    async generateTailor(context){generated++;assert.equal(context.id,"one");assert.equal(context.job.title,job.title);}};
  vm.createContext(state);
  vm.runInContext(code.slice(code.indexOf("  async function startTailor("),code.indexOf('  byId("retryTailorResume").addEventListener')),state);
  await state.startTailor(job);
  assert.equal(generated,1);assert.equal(state.byId("tailorResumeDialog").open,true);
});
test("automatic tailoring adds relevant work-supported technologies without asking for new facts",async()=>{
  const previous={model:process.env.OLLAMA_RESUME_MODEL,fetch:global.fetch};
  const source={...profile,technologies:"React, JavaScript",experiences:[{...profile.experiences[0],details:"Built Java services and accessible React interfaces."}]};
  let requests=0;
  process.env.OLLAMA_RESUME_MODEL="fixture-model";
  global.fetch=async(url,options)=>{
    requests++;
    const body=JSON.parse(options.body),data=JSON.parse(body.prompt.split("DATA:\n")[1]);
    assert.ok(data.source.technologies.includes("Java"));assert.ok(!data.source.technologies.includes("Docker"));
    assert.equal(data.automaticTechnologyPlacements.find(item=>item.technology==="Java").experienceIndex,0);
    assert.deepEqual(data.confirmedTechnologyUses,[]);
    return Response.json({response:JSON.stringify({summary:{text:source.summary,evidence:source.summary},experiences:[],skillOrder:[0],technologyOrder:[0,1,2]})});
  };
  try {
    const draft=await tailorResume("http://localhost:11434",source,{...job,roleDetails:"Java, React and Docker.",postingTechnologies:[{name:"Java",strength:"required"},{name:"React"},{name:"Docker"}]});
    assert.equal(requests,1);assert.equal(draft.technologies,"Java, React, JavaScript");
    assert.deepEqual(draft.technologyConfirmations,[]);assert.equal(draft.technologyPlacements[0].technology,"Java");
    assert.equal(reviewedProfile(source,{technologies:draft.technologies}).technologies,draft.technologies);
    assert.equal(source.technologies,"React, JavaScript");
  } finally {
    global.fetch=previous.fetch;
    if(previous.model===undefined)delete process.env.OLLAMA_RESUME_MODEL;else process.env.OLLAMA_RESUME_MODEL=previous.model;
  }
});
test("configured Ollama models need no discovery request", async () => {
  const fetch=global.fetch;
  global.fetch=()=>{throw new Error("Unexpected model discovery");};
  try {
    for (const model of ["qwen3:4b-instruct", "qwen3.5:4b"]) {
      assert.equal(await resolveModel("http://localhost:11434",` ${model} `),model);
    }
  }
  finally { global.fetch=fetch; }
});
test("resume model override uses Llama without changing the matching model", async () => {
  const previous={model:process.env.OLLAMA_MODEL,resume:process.env.OLLAMA_RESUME_MODEL,fetch:global.fetch};
  process.env.OLLAMA_MODEL="qwen3.5:4b";
  process.env.OLLAMA_RESUME_MODEL="llama3.1:8b";
  global.fetch=async(url,options)=>{
    assert.ok(String(url).endsWith("/api/generate"));
    const body=JSON.parse(options.body);
    assert.equal(body.model,"llama3.1:8b");
    assert.equal(body.think,false);
    assert.equal(body.stream,false);
    assert.equal(body.format.type,"object");
    return Response.json({response:JSON.stringify(output())});
  };
  try {
    const customer={id:"test",resumeVersionId:"main",profile};
    const llamaKey=draftKey(customer,job,"http://localhost:11434");
    assert.equal((await tailorResume("http://localhost:11434",profile,job)).model,"llama3.1:8b");
    assert.equal(process.env.OLLAMA_MODEL,"qwen3.5:4b");
    process.env.OLLAMA_RESUME_MODEL="qwen3.5:4b";
    assert.notEqual(draftKey(customer,job,"http://localhost:11434"),llamaKey);
  } finally {
    global.fetch=previous.fetch;
    for(const [key,value] of [["OLLAMA_MODEL",previous.model],["OLLAMA_RESUME_MODEL",previous.resume]]) {
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
  }
});
test("PDF tailoring uses the document's actual summary as evidence and shows its original wording",async()=>{
  const previous={model:process.env.OLLAMA_RESUME_MODEL,fetch:global.fetch};
  const pdfSummary="Frontend developer building accessible React applications and testing reusable components.";
  process.env.OLLAMA_RESUME_MODEL="fixture-model";
  global.fetch=async(url,options)=>{
    const body=JSON.parse(options.body),data=JSON.parse(body.prompt.split("DATA:\n")[1]);
    assert.equal(data.source.summary,pdfSummary);
    assert.ok(body.prompt.includes("PDF layout constraint"));
    return Response.json({response:JSON.stringify({...output(),summary:{text:"Built accessible React applications with reusable, tested components.",evidence:pdfSummary}})});
  };
  try {
    const original=structuredClone(profile);
    const draft=await tailorResume("http://localhost:11434",profile,job,{preservePdfLayout:true,pdfSummary});
    const change=draft.changes.find(change=>change.field==="summary");
    assert.equal(change.original,pdfSummary);
    assert.equal(change.evidence,pdfSummary);
    assert.deepEqual(profile,original);
  } finally {
    global.fetch=previous.fetch;
    if(previous.model===undefined)delete process.env.OLLAMA_RESUME_MODEL;else process.env.OLLAMA_RESUME_MODEL=previous.model;
  }
});
