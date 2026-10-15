const test = require("node:test");
const assert = require("node:assert/strict");
const {promptFor,validateDraft,reviewedProfile,draftKey,tailorResume} = require("./resume-tailor");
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
test("configured Ollama models need no discovery request", async () => {
  const fetch=global.fetch;
  global.fetch=()=>{throw new Error("Unexpected model discovery");};
  try { assert.equal(await resolveModel("http://localhost:11434"," qwen3:4b-instruct "),"qwen3:4b-instruct"); }
  finally { global.fetch=fetch; }
});
test("resume model override uses Llama without changing the matching model", async () => {
  const previous={model:process.env.OLLAMA_MODEL,resume:process.env.OLLAMA_RESUME_MODEL,fetch:global.fetch};
  process.env.OLLAMA_MODEL="qwen3:4b-instruct";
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
    assert.equal(process.env.OLLAMA_MODEL,"qwen3:4b-instruct");
    process.env.OLLAMA_RESUME_MODEL="qwen3:4b-instruct";
    assert.notEqual(draftKey(customer,job,"http://localhost:11434"),llamaKey);
  } finally {
    global.fetch=previous.fetch;
    for(const [key,value] of [["OLLAMA_MODEL",previous.model],["OLLAMA_RESUME_MODEL",previous.resume]]) {
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
  }
});
