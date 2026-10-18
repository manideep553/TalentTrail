const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize, rankJobs, matchScore, annotateJob, percentage, barScores } = require("./fit-meter");
test("technology and profile fit are independent of posting freshness", () => {
  const now=Date.UTC(2026,9,15), profile={yearsOfExperience:4,technologies:"ReactJS, Node.js, JS"};
  const job={requiredExperience:"4+ YOE",postedAt:"2026-10-15",postingTechnologies:[{name:"React"},{name:"NodeJS"},{name:"JavaScript"}]};
  assert.equal(matchScore(job,profile,now).percentage,67);
  assert.deepEqual(barScores({matchScore:matchScore(job,profile,now)}),{technology:100,other:33});
  const partial={...job,postingTechnologies:[{name:"React"},{name:"Java"}]};
  assert.equal(matchScore(partial,profile,now).percentage,42);
  assert.equal(matchScore({...job,requiredExperience:"5 YOE"},profile,now).percentage,50);
  assert.equal(matchScore({...job,requiredExperience:"3 YOE"},profile,now).percentage,67);
  for (const postedAt of ["","2026-09-01","2027-01-01"]) assert.deepEqual(matchScore({...job,postedAt},profile,now),matchScore(job,profile,now));
  assert.equal(matchScore({...job,postingTechnologies:[]},{...profile,technologies:""},now).technologies,0);
  assert.equal(matchScore(job,{...profile,yearsOfExperience:null},now).experience,0);
  assert.equal(matchScore({...job,requiredExperience:""},profile,now).experience,0);
  assert.equal(matchScore({...job,postingTechnologies:[{name:"JavaScript"}]},{...profile,technologies:"Java"},now).technologies,0);
});

test("verified AI technology checks refine only the technology bar", () => {
  const now=Date.UTC(2026,9,15), profile={yearsOfExperience:3,technologies:"React, NodeJS"};
  const job={requiredExperience:"3 YOE",postedAt:"2026-10-15",postingTechnologies:[{name:"React"},{name:"NodeJS"}]};
  const before=matchScore(job,profile,now);
  job.assessment={technologyChecks:[{name:"React",matched:true},{name:"ReactJS",matched:true},{name:"Node.js",matched:false}]};
  const after=matchScore(job,profile,now);
  assert.equal(after.technologies,0.5); assert.equal(after.percentage,42);
  assert.equal(after.experience,before.experience); assert.equal(after.other,before.other);
});

test("profile fit equally combines experience, role and requirements without technology credit",()=>{
  const profile={yearsOfExperience:3.75,technologies:"React"};
  const job={requiredExperience:"4 YOE",postingTechnologies:[{name:"React"}],assessment:{role:{status:"aligned"},requirements:{status:"gap"}}};
  const score=matchScore(job,profile);
  assert.deepEqual(barScores({matchScore:score}),{technology:100,other:58});
  const missingTechnology=matchScore({...job,postingTechnologies:[{name:"Java"}]},profile);
  assert.equal(missingTechnology.technologies,0);assert.equal(missingTechnology.other,score.other);
  const complete=matchScore({...job,requiredExperience:"3 YOE",assessment:{role:{status:"aligned"},requirements:{status:"aligned"}}},profile);
  assert.deepEqual(barScores({matchScore:complete}),{technology:100,other:100});
  const unknown=matchScore({...job,requiredExperience:"",assessment:{}},profile);
  assert.deepEqual(barScores({matchScore:unknown}),{technology:100,other:0});
});

test("legacy freshness percentages never become either bar",()=>{
  const job={matchScore:{version:3,percentage:96,posted:0.92,technologies:0.5,experience:1}};
  assert.deepEqual(barScores(job),{technology:50,other:33});
  assert.equal(percentage(job),42);
  assert.deepEqual(barScores({profileMatch:0.96}),{technology:0,other:0});
});

test("default ranking prioritizes newest postings, then number of shared technologies", () => {
  const now=Date.UTC(2026,9,15), profile={yearsOfExperience:3,technologies:"React"};
  const jobs=[{id:"recent",requiredExperience:"3 YOE",postingTechnologies:[{name:"React"}],postedAt:"2026-10-14"},
    {id:"earliest",requiredExperience:"3 YOE",postingTechnologies:[{name:"React"}],postedAt:"2026-09-01"},
    {id:"unknown",requiredExperience:"3 YOE",postingTechnologies:[{name:"React"}],postedAt:""}];
  jobs.forEach(job=>annotateJob(job,profile,now));
  assert.deepEqual(rankJobs(jobs,"best").map(job=>job.id),["recent","earliest","unknown"]);
  assert.deepEqual(rankJobs(jobs,"oldest").map(job=>job.id),["earliest","recent","unknown"]);
  assert.deepEqual(rankJobs(jobs,"newest").map(job=>job.id),["recent","earliest","unknown"]);
  const overlap=[{id:"one",postedAt:"2026-10-14",matchScore:{technologyMatches:1,technologies:1,percentage:99}},
    {id:"three",postedAt:"2026-10-14",matchScore:{technologyMatches:3,technologies:0.75,percentage:70}},
    {id:"old-perfect",postedAt:"2026-10-13",matchScore:{technologyMatches:5,technologies:1,percentage:100}},
    {id:"latest",postedAt:"2026-10-15",matchScore:{technologyMatches:0,technologies:0,percentage:50}}];
  assert.deepEqual(rankJobs(overlap).map(job=>job.id),["latest","three","one","old-perfect"]);
});

test("best-match ordering follows the displayed percentage across experience groups", () => {
  const jobs = [{id:"current",experienceGroup:"current",profileMatch:1}, {id:"lower-low",experienceGroup:"lower",profileMatch:0.2}, {id:"lower-high",experienceGroup:"lower",profileMatch:0.8}];
  assert.deepEqual(rankJobs(jobs,"best").map(job=>job.id),["current","lower-high","lower-low"]);
});
test("best profile match favors technology coverage and nearby experience, then uses AI evidence", () => {
  const { profileScore } = require("./fit-meter");
  const profile={technologies:"ReactJS, Node.js",yearsOfExperience:3};
  const good={id:"good",requiredExperience:"3+ YOE",postingTechnologies:[{name:"React"},{name:"NodeJS"}]};
  const poor={id:"poor",requiredExperience:"2+ YOE",postingTechnologies:[{name:"Java"}]};
  good.profileMatch=profileScore(good,profile); poor.profileMatch=profileScore(poor,profile);
  assert.equal(good.profileMatch,0.67);
  assert.deepEqual(rankJobs([poor,good],"best").map(job=>job.id),["good","poor"]);
  poor.assessment={experience:{status:"aligned"},technologies:{status:"aligned"},technologyChecks:[{name:"Java",matched:true}]};
  good.assessment={experience:{status:"aligned"},technologies:{status:"gap"},technologyChecks:[{name:"React",matched:false}]};
  annotateJob(poor,profile); annotateJob(good,profile);
  assert.equal(rankJobs([good,poor],"best")[0].id,"poor");
});

test("match bar represents AI checks, not keyword overlap or hiring odds", () => {
  const result = summarize({ experience: { status: "aligned" }, technologies: { status: "aligned" }, role: { status: "aligned" }, requirements: { status: "gap" } });
  assert.equal(result.aligned, 2);
  assert.equal(result.gaps, 0);
  assert.equal(result.unknown, 0);
  assert.equal(result.label, "2 / 2 checks aligned");
  assert.equal(result.total, 2);
  assert.match(result.description, /not a hiring probability/);
  assert.deepEqual(result.segments.map(item => item.status), ["aligned", "aligned"]);
});
test("missing, partial and malformed assessments never become positive matches", () => {
  assert.equal(summarize(null).assessed, false);
  assert.equal(summarize(null).label, "Not assessed");
  assert.equal(summarize(null).unknown, 2);
  const partial = summarize({ experience: { status: "aligned" }, technologies: { status: "invented" } });
  assert.equal(partial.aligned, 1);
  assert.equal(partial.unknown, 1);
  assert.equal(summarize({}).aligned, 0);
});
test("role and requirements contribute to Profile fit without changing legacy summaries", () => {
  const result = summarize({ experience: { status: "aligned" }, technologies: { status: "aligned" }, requirements: { status: "aligned" } });
  assert.equal(result.label, "2 / 2 checks aligned");
  assert.equal(result.segments.find(item => item.key === "role"), undefined);
  assert.equal(result.segments.find(item => item.key === "requirements"), undefined);
  const a = { assessment: { experience: { status: "aligned" }, role: { status: "gap" } } };
  const b = { assessment: { experience: { status: "aligned" }, role: { status: "aligned" }, requirements: { status: "aligned" } } };
  assert.deepEqual(barScores(a),{technology:0,other:33});
  assert.deepEqual(barScores(b),{technology:0,other:100});
  assert.deepEqual(rankJobs([a, b]), [b, a]);
});

test("job health shows two accessible labeled percentage bars in the shared row", () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const source = fs.readFileSync(require.resolve("./app.js"), "utf8");
  const context = vm.createContext({ window: { fitMeter: { barScores } }, escapeHtml: String });
  vm.runInContext(source.slice(source.indexOf("function resumeMatchMarkup("), source.indexOf("function showJobAssessment(")), context);
  const html = context.resumeMatchMarkup({matchScore:{technologies:0.75,other:1/3}});
  assert.equal((html.match(/role="meter"/g) || []).length, 2);
  assert.ok(html.includes('value="75" max="100"'));
  assert.ok(html.includes('aria-label="Technology match"'));
  assert.ok(html.includes('aria-label="Profile fit"'));
  assert.ok(html.includes('>Profile fit</span>'));
  assert.equal(html.includes('Other fit'),false);
  assert.ok(html.includes('aria-valuetext="75% match"'));
  assert.ok(html.includes('>75%</span>'));assert.ok(html.includes('>33%</span>'));
  for (const text of ["AI review","Reviewing","Profile match"]) assert.equal(html.includes(text),false);
  const pending = context.resumeMatchMarkup({ fitPending: true });
  assert.ok(pending.includes('>0%</span>'));
  assert.equal(pending.includes("Reviewing"),false);
  const css=fs.readFileSync(require.resolve("./styles.css"),"utf8");
  assert.match(css,/\.job-health\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});

test("technology bar grows proportionally without changing the other binary checks", () => {
  for (let matched = 0; matched <= 5; matched++) {
    const result = summarize({ technologies: { status: matched === 5 ? "aligned" : "gap" },
      technologyChecks: Array.from({ length: 5 }, (_, i) => ({ matched: i < matched })), experience: { status: "aligned" } });
    assert.equal(result.segments.find(item => item.key === "technologies").value, matched / 5);
    assert.equal(result.segments.find(item => item.key === "experience").value, 1);
  }
  assert.equal(summarize({ technologies: { status: "unknown" }, technologyChecks: [] }).segments[1].value, 0);
});

test("higher combined health outranks company preference and partial technology coverage counts", () => {
  const partial = count => ({ experience: { status: "aligned" }, role: { status: "aligned" },
    technologyChecks: Array.from({ length: 4 }, (_, i) => ({ matched: i < count })) });
  const jobs = [{ id: "low", companyPriority: 1, assessment: partial(1) },
    { id: "pending", assessment: null }, { id: "high", companyPriority: 2, assessment: partial(3) }];
  assert.deepEqual(rankJobs(jobs).map(job => job.id), ["high", "low", "pending"]);
  assert.equal(jobs[0].id, "low");
  jobs[1].assessment = { ...partial(4), requirements: { status: "aligned" } };
  assert.equal(rankJobs(jobs)[0].id, "pending");
});

test("equal health uses company priority, then preserves original order", () => {
  const assessment = { experience: { status: "aligned" } };
  const jobs = [{ id: "first", assessment }, { id: "second", assessment },
    { id: "priority2", assessment, companyPriority: 2 }, { id: "priority1", assessment, companyPriority: 1 }];
  assert.deepEqual(rankJobs(jobs).map(job => job.id), ["priority1", "priority2", "first", "second"]);
});

test("equal-YOE technology matches precede the supplemental no-detection group", () => {
  const jobs = [{ id:"supplemental", technologyGroup:"unspecified", assessment:{experience:{status:"aligned"},technologies:{status:"aligned"}} },
    { id:"matched", technologyGroup:"matched", assessment:null }];
  for (const job of jobs) {
    job.requiredExperience="3 YOE";
    job.assessment=null;
    job.postingTechnologies=job.id === "matched" ? [{name:"React"}] : [];
    annotateJob(job,{yearsOfExperience:3,technologies:"React"});
  }
  assert.deepEqual(rankJobs(jobs).map(job=>job.id), ["matched", "supplemental"]);
});

test("explicit experience sort keeps lower required YOE first with health breaking ties", () => {
  const aligned = { experience:{status:"aligned"},technologies:{status:"aligned"} };
  const jobs = [
    {id:"five",requiredExperience:"5+ YOE",assessment:aligned,technologyGroup:"matched"},
    {id:"three-low",requiredExperience:"3-5 YOE",assessment:null,technologyGroup:"matched"},
    {id:"two",requiredExperience:"2 YOE",assessment:null,technologyGroup:"matched"},
    {id:"three-high",requiredExperience:"3+ YOE",assessment:aligned,technologyGroup:"matched"},
    {id:"unknown",assessment:aligned,technologyGroup:"matched"},
    {id:"supplemental",requiredExperience:"0 YOE",assessment:aligned,technologyGroup:"unspecified"}
  ];
  assert.deepEqual(rankJobs(jobs,"experience").map(job=>job.id), ["supplemental","two","three-high","three-low","five","unknown"]);
  assert.equal(jobs[0].id,"five");
});
test("newest and technology sort modes override the default experience order", () => {
  const jobs=[{id:"old",requiredExperience:"1 YOE",postedAt:"2026-01-01",assessment:{technologyChecks:[{matched:false}]}},
    {id:"new",requiredExperience:"5 YOE",postedAt:"2026-10-10",assessment:{technologyChecks:[{matched:true}]}},
    {id:"unknown",requiredExperience:"3 YOE"}];
  assert.equal(rankJobs(jobs,"newest")[0].id,"new");
  assert.equal(rankJobs(jobs,"technology")[0].id,"new");
  assert.equal(rankJobs(jobs,"experience")[0].id,"old");
  assert.equal(rankJobs(jobs,"newest")[2].id,"unknown");
});

test("sorting existing cards preserves job indices and expansion state when more pages arrive", () => {
  const vm = require("node:vm");
  const fs = require("node:fs");
  const source = fs.readFileSync(require.resolve("./app.js"), "utf8");
  const jobs = [{ assessment: null }, { assessment: { experience: { status: "aligned" } } },
    { assessment: { experience: { status: "aligned" }, technologies: { status: "aligned" } } }];
  const cards = jobs.map((_, index) => ({ dataset: { jobIndex: String(index) }, expanded: index === 0 }));
  const container = { children: [...cards], contains: () => false, insertBefore(card, before) {
    this.children.splice(this.children.indexOf(card), 1);
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, card);
  } };
  const context = vm.createContext({ $: () => container, document: { activeElement: null }, window: { fitMeter: { rankJobs } } });
  vm.runInContext(source.slice(source.indexOf("function sortJobCards("), source.indexOf("function renderJobSearchResults(")), context);
  context.sortJobCards({ jobs });
  assert.deepEqual(container.children.map(card => card.dataset.jobIndex), ["2", "1", "0"]);
  assert.equal(cards[0].expanded, true);
  assert.equal(jobs[0].assessment, null);
});
