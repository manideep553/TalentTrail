const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const source=fs.readFileSync(require.resolve("./app.js"),"utf8");

test("title filters reject resume sentences in custom titles and experience fallbacks",()=>{
  const context=vm.createContext({window:{roleOptions:require("./role-options")}});
  vm.runInContext(source.slice(source.indexOf("function getPrimaryJobTitle("),source.indexOf("function buildJobSearches(")),context);
  const sentence="Connected user-facing components to scalable backend services and optimized data fetching across complex business workflows.";
  assert.deepEqual(Array.from(context.getSearchTitles({jobTitles:sentence,experiences:[{title:sentence}]})),["Role title needed"]);
  assert.deepEqual(Array.from(context.getSearchTitles({roleCategories:"fullstack frontend backend",jobTitles:sentence})),["Full Stack Developer","Frontend Developer","Backend Developer"]);
  assert.deepEqual(Array.from(context.getSearchTitles({experiences:[{title:"Software Engineer II"}]})),["Software Engineer II"]);
});

test("AI extraction cannot populate job preferences with responsibility paragraphs",()=>{
  const context=vm.createContext({window:{roleOptions:require("./role-options"),profileNames:require("./profile-names"),technologyInput:require("./technology-input")},
    migrateContactDetails(){},emptyExperience:()=>({})});
  vm.runInContext(source.slice(source.indexOf("function normalizeOllamaResumeData("),source.indexOf("async function autofillFromResume(")),context);
  const result=context.normalizeOllamaResumeData({jobTitles:["Built React components and connected them to Java backend services","Frontend Developer"]});
  assert.equal(result.jobTitles,"Frontend Developer");
});

test("displayed and requested experience use the backend's month and overlap calculation",()=>{
  const options=require("./experience-options");
  const context=vm.createContext({window:{experienceOptions:options}});
  vm.runInContext(source.slice(source.indexOf("function calculateTotalExperience("),source.indexOf("function jobExperienceRange(")),context);
  for(const experiences of [[{startDate:"2021-01",endDate:"2021-12"}],
    [{startDate:"2020-01",endDate:"2022-01"},{startDate:"2021-01",endDate:"2023-01"}],
    [{startDate:"2023-01",endDate:"2023-01"}]]) {
    const text=context.calculateTotalExperience(experiences);
    assert.equal(context.experienceYearsNumber(text),require("./job-fit").candidateSnapshot({experiences}).yearsOfExperience);
  }
  assert.equal(context.calculateTotalExperience([{startDate:"2021-01",endDate:"2021-12"}]),"11 months");
});

test("Find jobs uses the latest confirmed save instead of the snapshot from before saving",async()=>{
  const initial={country:"India",technologies:"React",experienceOverrideYears:"3"};
  const latest={country:"United States",technologies:"Python",experienceOverrideYears:"6"};
  const elements=new Map(),renders=[];
  const element=id=>{
    if(!elements.has(id))elements.set(id,{value:"",disabled:false,hidden:false,classList:{add(){},remove(){}},setAttribute(){},scrollIntoView(){},replaceChildren(){},
      querySelector(){return {textContent:""};}});
    return elements.get(id);
  };
  let requested;
  const context=vm.createContext({workspaceGeneration:1,jobSearchVersion:0,currentJobSearchData:null,currentJobSearch:null,currentJobsPage:1,
    $:element,readForm:()=>initial,getSearchTitles:()=>["Engineer"],getPrimaryJobTitle:()=>"Engineer",escapeHtml:String,
    showToast:message=>{throw new Error(message);},renderJobSearchResults:result=>renders.push(result),
    fetchRealJobs:async data=>{requested=data;return {jobs:[{id:"fixture"}]};},
    window:{experienceOptions:require("./experience-options"),matchMedia:()=>({matches:true}),
      companyPreferences:require("./company-preferences"),portal:{saveProfile:async profile=>{assert.equal(profile,initial);return {profile:latest,revision:7};}}}});
  vm.runInContext(source.slice(source.indexOf("async function updateJobSearches("),source.indexOf("async function loadMoreJobs(")),context);
  await context.updateJobSearches();
  assert.equal(requested,latest);
  assert.equal(context.currentJobSearchData,latest);
  assert.equal(renders.length,1);
  assert.equal(element("findJobsBtn").disabled,false);
});

test("new search requests carry updated criteria and the saved profile revision",async()=>{
  let requested;
  const payload={title:"Cloud Engineer",titles:["Cloud Engineer"],location:"Toronto",country:"Canada",countryCode:"CA",state:"Ontario",stateCode:"ON",
    cities:[{name:"Toronto"}],technologies:["Azure"],skills:[],preferredCompanies:["Microsoft"],preferredCompaniesOnly:true,yearsOfExperience:6.5,remoteOnly:true};
  const context=vm.createContext({URLSearchParams,Number,buildJobApiPayload:()=>payload,getLocalServerBase:()=>"http://localhost:4173",
    window:{portal:{customerId:()=>"test-customer",resumeVersionId:()=>"cloud",profileRevision:()=>7}},
    fetch:async url=>{requested=new URL(url);return {ok:true,json:async()=>({ok:true,jobs:[]})};},jobSearchFromResponse:result=>result});
  vm.runInContext(source.slice(source.indexOf("async function fetchRealJobs("),source.indexOf("function jobSearchFromResponse(")),context);
  await context.fetchRealJobs({});
  for(const [key,value] of Object.entries({countryCode:"CA",stateCode:"ON",technologies:"Azure",titles:"Cloud Engineer",yearsOfExperience:"6.5",profileRevision:"7",resumeVersionId:"cloud"})) assert.equal(requested.searchParams.get(key),value);
  assert.deepEqual(JSON.parse(requested.searchParams.get("cities")),[{name:"Toronto"}]);
  await context.fetchRealJobs({},"saved-search",["Microsoft","Google"],"Hybrid");
  assert.equal(requested.searchParams.get("continuation"),"saved-search");
  assert.deepEqual(requested.searchParams.getAll("companies"),["Microsoft","Google"]);
  assert.equal(requested.searchParams.get("workMode"),"Hybrid");
  assert.equal(requested.searchParams.has("titles"),false);
});
