const test = require("node:test");
const assert = require("node:assert/strict");
const { groupedSearchPlan, technologySearchPlans, technologyGroup, nextTechnologyPage, searchFilters, searchJobsPipe, searchTechnologyBatch, technologyTerms } = require("./jobspipe");
const { collectJobs } = require("./job-search");
const { locationSearchPlans, resolveGeography } = require("./locations");
test("first batch fetches both technology streams and keeps their cursors separately", async () => {
  const plans=technologySearchPlans({title:"Engineer",technologies:["React"]},resolveGeography({countryCode:"IN"}));
  const calls=[];
  const fetchImpl=async(url,options)=>{
    const filters=JSON.parse(options.body);calls.push(filters);
    const matched=Boolean(filters.description_or), cursor=Number(filters.cursor || 0);
    return Response.json({data:[{id:`${matched}-${cursor}`,technologies:matched?[{name:"React"}]:[],description:matched?"React required":"Build software"}],metadata:{next_cursor:String(cursor+1)}});
  };
  const batch=await searchTechnologyBatch("fixture",plans,{},fetchImpl);
  assert.equal(calls.length,8);
  assert.equal(batch.jobs.filter(item=>item.group==="matched").length,4);
  assert.equal(batch.jobs.filter(item=>item.group==="unspecified").length,4);
  assert.deepEqual(batch.pending,[{planIndex:0,cursor:"4"},{planIndex:1,cursor:"4"}]);
  const resumed=await searchTechnologyBatch("fixture",plans,{pending:batch.pending,limit:40},fetchImpl);
  assert.equal(calls.length,16);
  assert.deepEqual(resumed.pending,[{planIndex:0,cursor:"8"},{planIndex:1,cursor:"8"}]);
  assert.ok(calls.slice(8).every(call=>call.limit<=20));
});

test("a failed technology stream preserves the other batch and can be retried without restarting it", async () => {
  const plans=technologySearchPlans({title:"Engineer",technologies:["React"]},resolveGeography({countryCode:"IN"}));
  const batch=await searchTechnologyBatch("fixture",plans,{},async(url,options)=>{
    const filters=JSON.parse(options.body);
    return filters.description_or ? Response.json({data:[{id:"one",technologies:[{name:"React"}]}],metadata:{}}) : new Response("",{status:429});
  });
  assert.equal(batch.jobs.length,1);
  assert.match(batch.warning,/rate limit/);
  assert.deepEqual(batch.pending,[{planIndex:1,cursor:""}]);
});

test("resume paragraphs become technology names rather than invalid oversized search terms", () => {
  const {terms, detect} = require("./technology-input");
  const prose = "- Technologies: - Guided developers through ReactJS architecture and wrote JUnit tests while improving platform reliability and Jenkins CI/CD automation across the application.";
  assert.deepEqual(terms(prose), ["React", "JUnit", "Jenkins"]);
  assert.deepEqual(technologyTerms([prose, "Spring Data JPA", "C++", ".NET", "react"]), ["React", "ReactJS", "React.js", "JUnit", "Jenkins", "Spring Data JPA", "C++", ".NET"]);
  assert.deepEqual(detect("JavaScript and Type Script, plus a Java service"), ["JavaScript", "TypeScript", "Java"]);
  assert.deepEqual(detect("JavaScript and TypeScript"), ["JavaScript", "TypeScript"]);
  assert.deepEqual(detect("Vue.js and Node.js"), ["Vue", "Node.js"]);
  assert.deepEqual(terms(["Languages: - Java, Python-3", "Frameworks: - ReactJS; Spring Boot", "Canada) Feb 2022 to Dec 2024", "improving onboarding time and platform reliability"]), ["Java", "Python-3", "ReactJS", "Spring Boot"]);
  assert.deepEqual(terms("Built a successful engineering team and improved onboarding processes."), []);
});

test("200-posting batches follow plan-capped cursors without exceeding the requested limit", async () => {
  const { searchJobsPipeBatch } = require("./jobspipe");
  const requests = [];
  const batch = await searchJobsPipeBatch("fixture", {title:"Engineer",countryCode:"IN"}, {}, async (url, options) => {
    const filters = JSON.parse(options.body); requests.push(filters);
    return Response.json({data:Array.from({length:25},(_,i)=>({id:`${requests.length}-${i}`})),metadata:{next_cursor:`page-${requests.length}`}});
  });
  assert.equal(batch.jobs.length,200);
  assert.equal(requests.length,8);
  assert.equal(requests[0].limit,200);
  assert.equal(requests[7].limit,25);
  assert.equal(batch.cursor,"page-8");
});
test("batches stop on exhausted/repeated cursors and preserve partial results on failure", async () => {
  const { searchJobsPipeBatch } = require("./jobspipe");
  let calls = 0;
  const batch = await searchJobsPipeBatch("fixture", {title:"Engineer",countryCode:"IN"}, {}, async () => ++calls === 1
    ? Response.json({data:[{id:"one"}],metadata:{next_cursor:"retry"}}) : new Response("",{status:429}));
  assert.equal(batch.jobs.length,1); assert.equal(batch.cursor,"retry"); assert.match(batch.warning,/Partial batch/);
  calls = 0;
  const repeated = await searchJobsPipeBatch("fixture", {title:"Engineer",countryCode:"IN"}, {}, async () => {
    calls++; return Response.json({data:[],metadata:{next_cursor:"same"}});
  });
  assert.equal(calls,2); assert.equal(repeated.cursor,"");
});

test("recruiter emails reject injected links, headers and invalid source values", () => {
  const { contactEmail } = require("./safe-links");
  assert.equal(contactEmail(" recruiter+jobs@example.com "), "recruiter+jobs@example.com");
  for (const email of [null, {}, "javascript:alert(1)", "hr@example.com?bcc=other@example.com", "hr@example.com\r\nSubject:hello", "<hr@example.com>"]) assert.equal(contactEmail(email), "");
});

test("JobsPipe filters preserve country scope, cities, states, company aliases and remote intent", () => {
  const body = { title: "Software Engineer", preferredCompanies: ["TCS"], preferredCompaniesOnly: true, remoteOnly: true };
  const plan = locationSearchPlans(body, resolveGeography({ countryCode: "IN", stateCode: "KA", cities: [{ name: "Bengaluru", stateCode: "KA" }] }))[0];
  const filters = searchFilters(plan, "opaque-cursor");
  assert.deepEqual(filters.job_country_code_or, ["IN"]);
  assert.deepEqual(filters.city_or, ["Bengaluru"]);
  assert.deepEqual(filters.job_location_or, ["Karnataka"]);
  assert.ok(filters.company_name_or.includes("TCS"));
  assert.ok(filters.company_name_or.includes("Tata Consultancy Services"));
  assert.equal(filters.remote, true);
  assert.equal(filters.cursor, "opaque-cursor");
  assert.equal(filters.include_technologies, undefined);
  assert.ok(filters.job_title_or.includes("Software Development Engineer"));
  assert.ok(filters.job_title_or.includes("Software Engineer"));
  const nationwide = searchFilters({ title: "Engineer", countryCode: "IN" });
  assert.equal(nationwide.city_or, undefined);
  assert.equal(nationwide.job_location_or, undefined);
  assert.equal(nationwide.company_name_or, undefined);
  assert.deepEqual(searchFilters({ title: "Engineer", countryCode: "US", state: "California", stateCode: "CA" }).region_or, ["US-CA"]);
});

test("all selected roles, companies and cities become one grouped search without cross-state restriction", () => {
  const geography = resolveGeography({ countryCode: "IN", cities: [{ name: "Hyderabad", stateCode: "TG" }, { name: "Bengaluru", stateCode: "KA" }] });
  const plan = groupedSearchPlan({ titles: ["Software Engineer", "Frontend Developer", "Full Stack Developer"], preferredCompanies: ["Microsoft", "Google", "TCS"], preferredCompaniesOnly: true }, geography);
  const filters = searchFilters(plan);
  assert.deepEqual(filters.city_or, ["Hyderabad", "Bengaluru"]);
  assert.deepEqual(filters.job_country_code_or, ["IN"]);
  assert.equal(filters.job_location_or, undefined);
  assert.ok(filters.job_title_or.includes("Software Engineer"));
  assert.ok(filters.job_title_or.includes("Front-End Engineer"));
  assert.ok(filters.job_title_or.includes("Fullstack Engineer"));
  assert.equal(new Set(filters.job_title_or).size, filters.job_title_or.length);
  assert.ok(filters.company_name_or.includes("Microsoft"));
  assert.ok(filters.company_name_or.includes("Google"));
  assert.ok(filters.company_name_or.includes("TCS"));
  const priorityOnly = searchFilters(groupedSearchPlan({ titles: ["Engineer"], preferredCompanies: ["Microsoft"] }, geography));
  assert.equal(priorityOnly.company_name_or, undefined);
  assert.throws(() => groupedSearchPlan({ titles: Array.from({ length: 9 }, (_,i) => `Role ${i}`) }, geography), { status: 400 });
  assert.throws(() => groupedSearchPlan({ preferredCompaniesOnly: true }, geography), { status: 400 });
});

test("base grouped plan retains aliases and arbitrary technology names", () => {
  const geography = resolveGeography({ countryCode: "IN" });
  const plan = groupedSearchPlan({ titles: ["Frontend Developer"], technologies: ["ReactJS", "Type Script", "Spring Data JPA", "C++", "reactjs", ""] }, geography);
  const filters = searchFilters(plan, "next-page");
  assert.deepEqual(plan.technologies, ["React", "ReactJS", "React.js", "TypeScript", "Type Script", "Spring Data JPA", "C++"]);
  assert.equal(filters.description_or, undefined);
  assert.equal(filters.skills_or, undefined);
  assert.equal(filters.include_technologies, undefined);
  assert.equal(filters.description_and, undefined);
  assert.equal(filters.cursor, "next-page");
  assert.deepEqual(filters.job_country_code_or, ["IN"]);
  assert.equal(searchFilters(groupedSearchPlan({ titles: ["Engineer"], technologies: [] }, geography)).description_or, undefined);
  assert.deepEqual(technologyTerms("Python, python\nKubernetes"), ["Python", "Kubernetes"]);
  assert.throws(() => technologyTerms(Array.from({length:33}, (_,i) => `Technology ${i}`)), { status: 400 });
});
test("Amazon filters keep all three roles and any selected technology, not resume prose",()=>{
  const sentence="- Connected user-facing Visual Builder/JET components to scalable backend services (MySQL/Oracle), optimizing data fetching and state management across complex lead and opportunity management flows.";
  const geography=resolveGeography({countryCode:"IN"});
  const body={titles:["Full Stack Developer","Frontend Developer","Backend Developer",sentence],preferredCompanies:["Amazon"],preferredCompaniesOnly:true,
    technologies:["Java","JavaScript","TypeScript","Vue.js","ReactJS","Spring Boot","MySQL","Git Hub","Bitbucket","JUnit"]};
  const plans=technologySearchPlans(body,geography),filters=searchFilters(plans[0]);
  assert.deepEqual(plans[0].titles,["Full Stack Developer","Frontend Developer","Backend Developer"]);
  assert.deepEqual(filters.company_name_or,["Amazon","Amazon.com"]);
  for(const title of ["Fullstack Engineer","Front-End Engineer","Backend Engineer"]) assert.ok(filters.job_title_or.includes(title));
  assert.ok(filters.description_or.includes("Java"));assert.ok(filters.description_or.includes("ReactJS"));
  assert.equal(filters.job_title_or.includes(sentence),false);
  assert.throws(()=>groupedSearchPlan({...body,titles:[sentence]},geography),{status:400});
});
test("selectable software roles use existing grouped aliases without duplicate provider terms",()=>{
  const titles=require("./role-options").searchTitles("software-developer software-engineer","");
  const filters=searchFilters(groupedSearchPlan({titles},resolveGeography({countryCode:"IN"})));
  for(const title of ["Software Developer","Software Engineer","Software Development Engineer","SDE"]) assert.ok(filters.job_title_or.includes(title));
  assert.equal(filters.job_title_or.length,new Set(filters.job_title_or).size);
});

test("structured technology search uses a matched phase followed by an unspecified phase", () => {
  const plans = technologySearchPlans({ titles: ["Frontend Developer"], technologies: ["ReactJS", "Python"] }, resolveGeography({ countryCode: "IN" }));
  assert.deepEqual(plans.map(plan => plan.technologyStage), ["matched", "unspecified"]);
  const matched = searchFilters(plans[0]);
  const unspecified = searchFilters(plans[1]);
  assert.equal(matched.include_technologies, true);
  assert.equal(unspecified.include_technologies, true);
  assert.deepEqual(matched.description_or, ["React", "ReactJS", "React.js", "Python"]);
  assert.deepEqual(unspecified.description_not, matched.description_or);
  assert.equal(unspecified.description_or, undefined);
  assert.deepEqual(unspecified.job_title_or, matched.job_title_or);
  assert.deepEqual(unspecified.job_country_code_or, ["IN"]);
  assert.deepEqual(nextTechnologyPage(plans, 0, "page2", "page1"), [{planIndex:0,cursor:"page2"}]);
  assert.deepEqual(nextTechnologyPage(plans, 0, ""), [{planIndex:1,cursor:""}]);
  assert.deepEqual(nextTechnologyPage(plans, 1, "page2"), [{planIndex:1,cursor:"page2"}]);
  assert.deepEqual(nextTechnologyPage(plans, 1, ""), []);
  assert.deepEqual(nextTechnologyPage(plans, 1, "same", "same"), []);
  assert.equal(technologySearchPlans({ title:"Engineer" }, resolveGeography({countryCode:"IN"})).length, 1);
});

test("empty technology detection is distinct from missing data or known nonmatching technologies", () => {
  const matched = { technologyStage:"matched", technologies:["React", "Python"] };
  const unspecified = { ...matched, technologyStage:"unspecified" };
  assert.equal(technologyGroup({ technologies:[{name:"React.js",slug:"react"}] },matched), "matched");
  assert.equal(technologyGroup({ technologies:[{name:"Python"}] },matched), "matched");
  assert.equal(technologyGroup({ technologies:[{name:"Java"}] },matched), null);
  assert.equal(technologyGroup({ technologies:[],description:"React experience" },matched), "matched");
  assert.equal(technologyGroup({ technologies:[] },unspecified), "unspecified");
  assert.equal(technologyGroup({ technologies:[],technology_slugs:["java"] },unspecified), null);
  assert.equal(technologyGroup({ technologies:[{name:"Java"}] },unspecified), null);
  assert.equal(technologyGroup({},unspecified), null);
  assert.equal(technologyGroup({ technologies:null },unspecified), null);
  assert.equal(technologyGroup({ technologies:[] },matched), null);
  assert.equal(technologyGroup({ technologies:[],description:"JavaScript" },{...matched,technologies:["Java"]}), null);
});

test("JobsPipe uses server-side Bearer POST and metadata cursor without altering posting data", async () => {
  const job = { id: "123", job_title: "Software Engineer II", company: "Microsoft", description: "Full original\nrequirements", source_url: "https://example.test/jobs/123" };
  const result = await searchJobsPipe("private-test-key", { title: "Engineer", countryCode: "IN" }, { cursor: "next" }, async (url, options) => {
    assert.equal(url, "https://api.jobspipe.dev/v1/jobs/search");
    assert.equal(options.method, "POST");
    assert.equal(options.headers.Authorization, "Bearer private-test-key");
    assert.equal(options.redirect, "error");
    assert.equal(JSON.parse(options.body).cursor, "next");
    assert.equal(options.body.includes("private-test-key"), false);
    return Response.json({ data: [job], metadata: { next_cursor: "page-three" } });
  });
  assert.deepEqual(result, { jobs: [job], cursor: "page-three" });
});

test("JobsPipe error handling distinguishes authentication, credits, rate limits and malformed data", async () => {
  for (const [status, pattern] of [[401, /authentication/], [402, /credits/], [429, /rate limit/], [400, /filters/], [502, /502/]]) {
    await assert.rejects(searchJobsPipe("secret", { title: "Engineer", countryCode: "IN" }, {}, async () => Response.json({ error: "secret" }, { status })), error => error.upstreamStatus === status && pattern.test(error.message) && !error.message.includes("secret"));
  }
  await assert.rejects(searchJobsPipe("secret", { title: "Engineer", countryCode: "IN" }, {}, async () => Response.json({ data: {} })), /unexpected/);
});

test("company verification uses JobsPipe company fields and exhausted credits stop further requests", async () => {
  const plan = { company: "Microsoft", query: "Microsoft Engineer" };
  const result = await collectJobs([plan], async () => ({ jobs: [{ company: "Microsoft Corp" }, { company: "Microsoft consultants" }], cursor: "" }));
  assert.equal(result.jobs.length, 1);
  let calls = 0;
  await collectJobs([plan, plan], async () => { calls++; throw Object.assign(new Error("Out of credits"), { upstreamStatus: 402 }); });
  assert.equal(calls, 1);
});
