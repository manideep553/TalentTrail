const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize, rankJobs } = require("./fit-meter");
test("best-match ordering puts lower-experience jobs first and ranks within each group", () => {
  const jobs = [{id:"current",experienceGroup:"current",profileMatch:1}, {id:"lower-low",experienceGroup:"lower",profileMatch:0.2}, {id:"lower-high",experienceGroup:"lower",profileMatch:0.8}];
  assert.deepEqual(rankJobs(jobs,"best").map(job=>job.id),["lower-high","lower-low","current"]);
});
test("best profile match favors technology coverage and nearby experience, then uses AI evidence", () => {
  const { profileScore } = require("./fit-meter");
  const profile={technologies:"ReactJS, Node.js",yearsOfExperience:3};
  const good={id:"good",requiredExperience:"3+ YOE",postingTechnologies:[{name:"React"},{name:"NodeJS"}]};
  const poor={id:"poor",requiredExperience:"2+ YOE",postingTechnologies:[{name:"Java"}]};
  good.profileMatch=profileScore(good,profile); poor.profileMatch=profileScore(poor,profile);
  assert.equal(good.profileMatch,1);
  assert.deepEqual(rankJobs([poor,good],"best").map(job=>job.id),["good","poor"]);
  poor.assessment={experience:{status:"aligned"},technologies:{status:"aligned"},technologyChecks:[{matched:true}]};
  good.assessment={experience:{status:"aligned"},technologies:{status:"gap"},technologyChecks:[{matched:false}]};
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
test("role and requirements no longer contribute to health or ranking", () => {
  const result = summarize({ experience: { status: "aligned" }, technologies: { status: "aligned" }, requirements: { status: "aligned" } });
  assert.equal(result.label, "2 / 2 checks aligned");
  assert.equal(result.segments.find(item => item.key === "role"), undefined);
  assert.equal(result.segments.find(item => item.key === "requirements"), undefined);
  const a = { assessment: { experience: { status: "aligned" }, role: { status: "gap" } } };
  const b = { assessment: { experience: { status: "aligned" }, role: { status: "aligned" }, requirements: { status: "aligned" } } };
  assert.deepEqual(rankJobs([a, b]), [a, b]);
});

test("each check renders its own labeled binary health bar in one row", () => {
  const fs = require("node:fs");
  const vm = require("node:vm");
  const source = fs.readFileSync(require.resolve("./app.js"), "utf8");
  const context = vm.createContext({ window: { fitMeter: { summarize } }, escapeHtml: String });
  vm.runInContext(source.slice(source.indexOf("function resumeMatchMarkup("), source.indexOf("function showJobAssessment(")), context);
  const html = context.resumeMatchMarkup({ assessment: { experience: { status: "aligned" }, technologies: { status: "gap" }, role: { status: "unknown" }, requirements: { status: "aligned" } } });
  assert.equal((html.match(/role="meter"/g) || []).length, 2);
  assert.equal((html.match(/data-matched="true"/g) || []).length, 1);
  assert.equal((html.match(/data-matched="false"/g) || []).length, 1);
  for (const label of ["YOE", "Technologies"]) assert.ok(html.includes(`aria-label="${label}"`));
  for (const label of ["Role", "Requirements"]) assert.equal(html.includes(`aria-label="${label}"`), false);
  assert.equal(html.includes("Gap / not demonstrated"), false);
  assert.equal(html.includes("Requirements gap"), false);
  const pending = context.resumeMatchMarkup({ fitPending: true });
  assert.equal((pending.match(/data-matched="false"/g) || []).length, 2);
  assert.ok(pending.includes('aria-busy="true"'));
  const proportional = context.resumeMatchMarkup({ assessment: { technologies: { status: "gap" }, technologyChecks: [{ matched: true }, { matched: true }, { matched: false }] } });
  assert.ok(proportional.includes('value="0.6666666666666666"'));
  assert.ok(proportional.includes('aria-valuetext="2 of 3 required technologies matched"'));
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
  assert.deepEqual(rankJobs(jobs).map(job=>job.id), ["matched", "supplemental"]);
});

test("lower required YOE comes first across all groups, with health breaking equal-YOE ties", () => {
  const aligned = { experience:{status:"aligned"},technologies:{status:"aligned"} };
  const jobs = [
    {id:"five",requiredExperience:"5+ YOE",assessment:aligned,technologyGroup:"matched"},
    {id:"three-low",requiredExperience:"3-5 YOE",assessment:null,technologyGroup:"matched"},
    {id:"two",requiredExperience:"2 YOE",assessment:null,technologyGroup:"matched"},
    {id:"three-high",requiredExperience:"3+ YOE",assessment:aligned,technologyGroup:"matched"},
    {id:"unknown",assessment:aligned,technologyGroup:"matched"},
    {id:"supplemental",requiredExperience:"0 YOE",assessment:aligned,technologyGroup:"unspecified"}
  ];
  assert.deepEqual(rankJobs(jobs).map(job=>job.id), ["supplemental","two","three-high","three-low","five","unknown"]);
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
