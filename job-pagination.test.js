const test = require("node:test");
const assert = require("node:assert/strict");
const { pageModel, pageSize } = require("./job-pagination");

test("numbered pages show twenty jobs and clamp empty, partial and exhausted pages", () => {
  assert.equal(pageSize, 20);
  assert.deepEqual(pageModel(45, 2).items, [1, 2, 3]);
  assert.equal(pageModel(45, 2).start, 20);
  assert.equal(pageModel(45, 3).end, 45);
  assert.equal(pageModel(45, 9).page, 3);
  assert.equal(pageModel(0).next, false);
  assert.equal(pageModel(0, 1, true).next, true);
  assert.equal(pageModel(45, 3).next, false);
  assert.equal(pageModel(45, 3, true).next, true);
  assert.equal(pageModel(45, 1).previous, false);
});
test("large page sets use ellipses and do not invent an unknown final page", () => {
  assert.deepEqual(pageModel(500, 1).items, [1, 2, 3, "ellipsis", 25]);
  assert.deepEqual(pageModel(400, 1).items, [1, 2, 3, "ellipsis", 20]);
  assert.deepEqual(pageModel(500, 13).items, [1, "ellipsis", 12, 13, 14, "ellipsis", 25]);
  assert.deepEqual(pageModel(45, 1, true).items, [1, 2, 3, "more"]);
});
test("page navigation reuses loaded cards and requests a batch only beyond loaded pages", () => {
  const vm = require("node:vm");
  const fs = require("node:fs");
  const source = fs.readFileSync(require.resolve("./app.js"), "utf8");
  const cards = Array.from({ length: 45 }, (_,index) => ({ hidden: false, dataset:{jobIndex:String(index)} }));
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { children: id === "jobLinks" ? cards : [], querySelectorAll: () => [], scrollIntoView() {} });
    return elements.get(id);
  };
  let fetches = 0;
  const context = vm.createContext({ currentJobsPage: 1, selectedJobCompanies:[], jobRecords:new Map(), currentJobSearch: { jobs: cards, hasMore: true }, loadingMoreJobs: false,
    window: { jobPagination: { pageModel, pageSize }, jobLibrary:require("./job-library") }, $: id=>{const e=element(id);if(id==="jobEmpty")e.querySelector=()=>({textContent:""});return e;}, loadMoreJobs: () => { fetches++; } });
  vm.runInContext(source.slice(source.indexOf("function updateJobPagination("), source.indexOf("async function updateJobSearches(")), context);
  context.goToJobPage(2);
  assert.equal(fetches, 0);
  assert.equal(context.currentJobsPage, 2);
  assert.deepEqual(cards.map((card, i) => card.hidden ? null : i).filter(i => i !== null), Array.from({length:20}, (_,i)=>i+20));
  assert.equal(element("jobPageRange").textContent, "21-40 of 45 jobs+");
  assert.ok(element("jobPageNumbers").innerHTML.includes('aria-current="page"'));
  context.goToJobPage(4);
  assert.equal(fetches, 1);
  context.goToJobPage(1);
  assert.equal(fetches, 1);
  assert.equal(cards.filter(card => !card.hidden).length, 20);
  context.goToJobPage(3);
  assert.equal(cards.filter(card => !card.hidden).length, 5);
});
test("Next requests a selected-company batch only after its last loaded page, even when broad paging ended",()=>{
  const vm=require("node:vm"),fs=require("node:fs"),source=fs.readFileSync(require.resolve("./app.js"),"utf8");
  const jobs=Array.from({length:50},(_,i)=>({company:i<45 ? "Microsoft" : "Google"}));
  const elements=new Map(),element=id=>{
    if(!elements.has(id))elements.set(id,{value:"",disabled:false,children:id==="jobLinks" ? jobs.map((_,i)=>({dataset:{jobIndex:String(i)}})) : [],querySelector:()=>({}),querySelectorAll:()=>[],scrollIntoView(){}});
    return elements.get(id);
  };
  let fetches=0;
  const context=vm.createContext({$:element,currentJobsPage:1,selectedJobCompanies:["Microsoft"],jobRecords:new Map(),currentJobSearch:{searchId:"root",jobs,hasMore:false},loadingMoreJobs:false,
    window:{jobLibrary:require("./job-library"),jobPagination:{pageModel,pageSize}},loadMoreJobs:()=>fetches++});
  vm.runInContext(source.slice(source.indexOf("function updateJobPagination("),source.indexOf("async function updateJobSearches(")),context);
  context.goToJobPage(3);assert.equal(fetches,0);assert.equal(context.currentJobsPage,3);
  context.goToJobPage(4);assert.equal(fetches,1);
  context.currentJobSearch.companyContinuations={[require("./job-library").companySearchKey(["Microsoft"])]:false};
  context.updateJobPagination(context.currentJobSearch);assert.equal(element("nextJobsPageBtn").disabled,true);
});

test("company batch loading preserves existing jobs, deduplicates postings and keeps failed batches retryable",async()=>{
  const vm=require("node:vm"),fs=require("node:fs"),source=fs.readFileSync(require.resolve("./app.js"),"utf8"),library=require("./job-library");
  const original={providerId:"one",company:"Microsoft",url:"https://example.test/jobs/one"},newJobs=Array.from({length:50},(_,i)=>({providerId:String(i+2),company:"Microsoft",url:`https://example.test/jobs/${i+2}`}));
  const elements=new Map(),element=id=>{if(!elements.has(id))elements.set(id,{value:"",disabled:false,scrollIntoView(){}});return elements.get(id);};
  const requests=[];
  const context=vm.createContext({$:element,currentJobsPage:1,selectedJobCompanies:["Microsoft"],workspaceGeneration:1,currentJobSearch:{searchId:"root",jobs:[original],hasMore:false},currentJobSearchData:{country:"India"},loadingMoreJobs:false,
    window:{jobLibrary:library,jobPagination:{pageSize}},updateJobPagination(){},
    renderJobSearchResults:search=>{context.currentJobSearch=search;},
    fetchRealJobs:async(...args)=>{requests.push(args);return {searchId:"root",jobs:[{...original,url:original.url+"?utm_source=test"},...newJobs],companyBatch:{added:50,hasMore:true},hasMore:false};}});
  vm.runInContext(source.slice(source.indexOf("async function loadMoreJobs("),source.indexOf('$("previousJobsPageBtn").addEventListener')),context);
  await context.loadMoreJobs(2);
  assert.equal(requests[0][1],"root");assert.deepEqual(Array.from(requests[0][2]),["Microsoft"]);
  assert.equal(context.currentJobSearch.jobs.length,51);assert.equal(context.currentJobsPage,2);assert.match(element("jobPagingStatus").textContent,/50 new/);
  context.fetchRealJobs=async()=>{throw new Error("Rate limit. Retry later.");};
  await context.loadMoreJobs(4);
  assert.equal(context.currentJobSearch.jobs.length,51);assert.equal(context.loadingMoreJobs,false);assert.equal(element("findJobsBtn").disabled,false);
  assert.match(element("jobPagingStatus").textContent,/Rate limit/);
});
test("multiple company selections filter all pages, can be removed and never fetch jobs",()=>{
  const vm=require("node:vm"),fs=require("node:fs"),source=fs.readFileSync(require.resolve("./app.js"),"utf8");
  const jobs=Array.from({length:90},(_,i)=>({company:i<45 ? "Microsoft" : i<80 ? "Google" : "Apple"}));
  const cards=jobs.map((_,i)=>({hidden:false,dataset:{jobIndex:String(i)}})),elements=new Map();
  const checkboxes=["","Microsoft","Google","Apple"].map(value=>({value,checked:!value}));
  const element=id=>{
    if(!elements.has(id))elements.set(id,{value:"",children:id==="jobLinks" ? cards : [],querySelectorAll:()=>id==="jobCompanyOptions" ? checkboxes : [],querySelector:()=>({textContent:""}),scrollIntoView(){}});
    return elements.get(id);
  };
  let fetches=0,saves=0;
  const context=vm.createContext({currentJobsPage:3,selectedJobCompanies:[],jobRecords:new Map(),currentJobSearch:{jobs,hasMore:false},loadingMoreJobs:false,$:element,
    window:{jobPagination:{pageModel,pageSize},jobLibrary:require("./job-library")},loadMoreJobs:()=>fetches++,profileChanged:()=>saves++,filterCompanyChoices(){}});
  vm.runInContext(source.slice(source.indexOf("function selectJobCompany("),source.indexOf("function renderJobSearchResults(")),context);
  vm.runInContext(source.slice(source.indexOf("function updateJobPagination("),source.indexOf("async function updateJobSearches(")),context);
  context.selectJobCompany("Microsoft");
  assert.equal(context.currentJobsPage,1);assert.equal(element("jobPageRange").textContent,"1-20 of 45 jobs");
  context.goToJobPage(3);
  assert.equal(cards.filter(card=>!card.hidden).length,5);assert.equal(element("jobPageRange").textContent,"41-45 of 45 jobs");
  assert.ok(cards.filter(card=>!card.hidden).every(card=>jobs[Number(card.dataset.jobIndex)].company==="Microsoft"));
  context.selectJobCompany("Google");
  assert.equal(element("jobPageRange").textContent,"1-20 of 80 jobs");
  assert.deepEqual(checkboxes.map(input=>input.checked),[false,true,true,false]);
  context.goToJobPage(4);
  assert.equal(element("jobPageRange").textContent,"61-80 of 80 jobs");
  assert.ok(cards.filter(card=>!card.hidden).every(card=>["Microsoft","Google"].includes(jobs[Number(card.dataset.jobIndex)].company)));
  context.selectJobCompany("Microsoft",false);context.goToJobPage(2);
  assert.equal(element("jobPageRange").textContent,"21-35 of 35 jobs");
  assert.deepEqual(checkboxes.map(input=>input.checked),[false,false,true,false]);
  context.selectJobCompany("Google",false);
  assert.equal(element("jobPageRange").textContent,"1-20 of 90 jobs");
  assert.equal(checkboxes[0].checked,true);
  context.selectJobCompany("Google");
  context.selectJobCompany("");
  assert.equal(element("jobPageRange").textContent,"1-20 of 90 jobs");
  assert.deepEqual(checkboxes.map(input=>input.checked),[true,false,false,false]);
  assert.equal(fetches,0);assert.equal(saves,6);
});

test("checked companies stay first and visible during search, with alphabetical groups and retained focus",()=>{
  const vm=require("node:vm"),fs=require("node:fs"),source=fs.readFileSync(require.resolve("./app.js"),"utf8");
  const rows=["Apple","Google","Microsoft","Zoho"].map(name=>{
    const input={checked:["Microsoft","Zoho"].includes(name),focus(){document.activeElement=input;}};
    return {dataset:{companyOption:name},hidden:false,querySelector:()=>input};
  });
  const document={activeElement:rows[2].querySelector()},all={name:"All companies"};
  const container={children:[all,...rows],querySelectorAll:()=>rows,contains:input=>rows.some(row=>row.querySelector()===input),
    insertBefore(row,before){this.children.splice(this.children.indexOf(row),1);this.children.splice(before ? this.children.indexOf(before) : this.children.length,0,row);document.activeElement=null;}};
  const elements={jobCompanySearch:{value:"GOO"},jobCompanyOptions:container,jobCompanyEmpty:{hidden:true}};
  const context=vm.createContext({$:id=>elements[id],document,selectedJobCompanies:["Microsoft","Zoho"],window:{jobLibrary:require("./job-library")}});
  vm.runInContext(source.slice(source.indexOf("function filterCompanyChoices("),source.indexOf("function renderJobCompanyFilter(")),context);
  context.filterCompanyChoices();
  assert.deepEqual(container.children,[all,rows[2],rows[3],rows[0],rows[1]]);
  assert.deepEqual(rows.map(row=>row.hidden),[true,false,false,false]);
  assert.deepEqual(context.selectedJobCompanies,["Microsoft","Zoho"]);
  assert.equal(document.activeElement,rows[2].querySelector());
  elements.jobCompanySearch.value="Not present";context.filterCompanyChoices();
  assert.deepEqual(rows.map(row=>row.hidden),[true,true,false,false]);
  rows[2].querySelector().checked=false;context.filterCompanyChoices();
  assert.deepEqual(container.children,[all,rows[3],rows[0],rows[1],rows[2]]);
  assert.equal(rows[2].hidden,true);
  rows[3].querySelector().checked=false;context.filterCompanyChoices();assert.equal(elements.jobCompanyEmpty.hidden,false);
  elements.jobCompanySearch.value="";context.filterCompanyChoices();
  assert.deepEqual(container.children,[all,...rows]);assert.deepEqual(rows.map(row=>row.hidden),[false,false,false,false]);
});

test("company choices render as independently checked boxes and retain absent selections",()=>{
  const vm=require("node:vm"),fs=require("node:fs"),source=fs.readFileSync(require.resolve("./app.js"),"utf8");
  const elements={jobView:{value:"results"},jobWorkMode:{value:"all"},jobCompanyTotal:{},jobCompanyOptions:{}};
  const context=vm.createContext({$:id=>elements[id],selectedJobCompanies:["Microsoft","Google","Apple"],jobRecords:new Map(),
    window:{jobLibrary:require("./job-library")},escapeHtml:String,filterCompanyChoices(){}});
  vm.runInContext(source.slice(source.indexOf("function renderJobCompanyFilter("),source.indexOf("function selectJobCompany(")),context);
  context.renderJobCompanyFilter({jobs:[{company:"Microsoft"},{company:"Google"}]});
  const html=elements.jobCompanyOptions.innerHTML;
  assert.equal((html.match(/type="checkbox"/g)||[]).length,4);
  assert.equal((html.match(/ checked/g)||[]).length,3);
  assert.match(html,/value="Apple" checked/);
  assert.doesNotMatch(html,/type="radio"/);
});

test("profile forms restore multiple companies, migrate legacy selection and preserve them during autofill",()=>{
  const vm=require("node:vm"),fs=require("node:fs"),source=fs.readFileSync(require.resolve("./app.js"),"utf8");
  const context=vm.createContext({fields:[],selectedJobCompanies:[],readExperiences:()=>[],calculateTotalExperience:()=>"0 years",
    profileNameFields:()=>({}),migrateContactDetails(){},renderExperiences(){},normalizeExperiences:()=>[],renderCompanyPreferences(){},renderRoleChoices(){},window:{jobLibrary:require("./job-library")}});
  vm.runInContext(source.slice(source.indexOf("function readForm("),source.indexOf("function profileChanged(")),context);
  vm.runInContext(source.slice(source.indexOf("function writeForm("),source.indexOf("function renderRoleChoices(")),context);
  context.writeForm({jobCompany:"Microsoft"});
  assert.deepEqual(Array.from(context.readForm().jobCompanies),["Microsoft"]);
  context.writeForm({jobCompanies:["Microsoft","Google"]});
  assert.deepEqual(Array.from(context.readForm().jobCompanies),["Microsoft","Google"]);
  context.writeForm({summary:"Updated from resume"});
  assert.deepEqual(Array.from(context.readForm().jobCompanies),["Microsoft","Google"]);
  context.writeForm({jobCompanies:[],jobCompany:"Microsoft"});
  assert.deepEqual(Array.from(context.readForm().jobCompanies),[]);
});

test("job filters and searchable companies live in the left sidebar",()=>{
  const fs=require("node:fs"),html=fs.readFileSync(require.resolve("./index.html"),"utf8");
  const sidebar=html.slice(html.indexOf('<aside class="job-sidebar"'),html.indexOf('</aside>',html.indexOf('<aside class="job-sidebar"')));
  for(const id of ["jobSort","jobView","jobWorkMode","jobCompanySearch","jobCompanyOptions"]) assert.ok(sidebar.includes(`id="${id}"`));
  const css=fs.readFileSync(require.resolve("./styles.css"),"utf8");
  assert.match(css,/\.job-board-layout\s*\{[^}]*grid-template-columns:\s*216px minmax\(0,\s*1fr\)/);
});
