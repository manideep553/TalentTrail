const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const tailor = require("./resume-tailor");
const { templates, recommend, render } = require("./resume-templates");

const data = { fullName: "Priya Raman", email: "p@example.test", mobile: "+91 90000 00000", summary: "Frontend engineer.", skills: "Mentoring, Accessibility", technologies: "Python, ReactJS, TypeScript", education: "B.Tech, Anna University", certifications: "",
  experiences: [
    { title: "Software Engineer", company: "Finlytics", startDate: "2023-02", endDate: "", details: "Responsible for documentation\nMentored two interns\nBuilt the onboarding flow in React for 40k merchants" },
    { title: "Developer", company: "Bluepeak", startDate: "2021-01", endDate: "2023-01", details: "Wrote release notes\nShipped dashboards in GraphQL" }] };
const job = { title: "Senior Frontend Engineer (3+ years) - Payments", company: "Acme", roleDetails: "You will use React, TypeScript, GraphQL and Docker. Stakeholder management matters.", postingTechnologies: [{ name: "React" }, { name: "TypeScript" }, { name: "GraphQL" }, { name: "Docker", strength: "preferred" }] };

test("tailoring only reorders and selects what the person wrote", () => {
  const before = JSON.stringify(data);
  const { profile, changes } = tailor.tailorResume(data, job);
  assert.equal(JSON.stringify(data), before);
  assert.equal(profile.experiences[0].details.split("\n")[0], "Built the onboarding flow in React for 40k merchants");
  assert.deepEqual([...profile.experiences[0].details.split("\n")].sort(), data.experiences[0].details.split("\n").sort());
  // GraphQL is in the work history but was not listed; Docker is nowhere, so it is never added.
  assert.equal(profile.technologies, "GraphQL, React, TypeScript, Python");
  assert.ok(!JSON.stringify(profile).includes("Docker"));
  assert.ok(changes.some(item => item.includes("ReactJS as React")));
  const docker = tailor.jobKeywords(job, data).find(item => item.name === "Docker");
  assert.equal(docker.required, false);
  assert.ok(tailor.tailorResume(data, job, { confirmed: [docker.key] }).profile.technologies.startsWith("Docker, "));
});

test("the headline never claims a level the person has not held", () => {
  assert.equal(tailor.cleanTitle(job.title, data), "Frontend Engineer");
  assert.equal(tailor.cleanTitle(job.title, { experiences: [{ title: "Senior Developer" }] }), "Senior Frontend Engineer");
  assert.equal(tailor.cleanTitle("Sr. Engineer Java", { experiences: [{ title: "Senior Developer" }] }), "Sr. Engineer Java");
  assert.equal(tailor.cleanTitle("Tech Lead - Java", data), "");
  assert.equal(tailor.cleanTitle("Staff Nurse", {}), "Staff Nurse");
});

test("page fitting drops the fewest, weakest points and keeps one per role", () => {
  const roles = tailor.rankedRoles(data, tailor.jobKeywords(job, data));
  const order = tailor.trimOrder(roles);
  assert.equal(order.length, 3);
  assert.equal(order[0], "0.0");
  const fit = tailor.fitToPages(order, drops => (drops.size >= 2 ? 1 : 2), 1);
  assert.deepEqual([fit.status, fit.drops.size, fit.pages], ["trimmed", 2, 1]);
  assert.deepEqual([...tailor.fitToPages(order, () => 3, 1).drops], []);
  assert.equal(tailor.fitToPages(order, () => 3, 1).status, "over");
  assert.ok(!tailor.trimOrder(roles, new Set(["1.0"])).includes("1.0"));
});

test("the fact check refuses added or lost numbers, names and skills", () => {
  const line = "Built the onboarding flow in React for 40k merchants at Finlytics";
  assert.deepEqual(tailor.factProblems(line, "Developed the React onboarding flow for 40k merchants at Finlytics", ["React", "Docker"]), []);
  for (const bad of ["Built the onboarding flow in React for 50k merchants at Finlytics", "Built the onboarding flow for 40k merchants at Finlytics", "Built the onboarding flow in React and Docker for 40k merchants at Finlytics", "Built the onboarding flow in React for 40k merchants at Google"]) {
    assert.ok(tailor.factProblems(line, bad, ["React", "Docker"]).length, bad);
  }
});

test("resume scores stay between 25 and 100", () => {
  const nothing = { fullName: "", email: "", mobile: "", summary: "", skills: "", technologies: "", education: "", experiences: [] };
  const scored = { ...job, assessment: { minimumYears: 5 } };
  assert.equal(tailor.matchScore(nothing, scored, tailor.jobKeywords(scored, nothing), "", 0).score, 25);
  const full = { ...data, technologies: "React, TypeScript, GraphQL, Docker" };
  const keywords = tailor.jobKeywords(scored, full);
  assert.equal(tailor.matchScore(full, scored, keywords, "Frontend Engineer", 6).score, 100);
  assert.ok(tailor.matchScore(full, scored, keywords, "Frontend Engineer", 1).score < 100);
});

test("jobs outside software get keywords from their own field", () => {
  const found = tailor.jobKeywords({ title: "Accountant", roleDetails: "Handle GST returns, payroll and bank reconciliation in Tally. Strong Excel." }, {}).map(item => item.name);
  for (const name of ["gst", "payroll", "reconciliation", "tally", "excel"]) assert.ok(found.includes(name), name);
});

test("match score rises only with real matches", () => {
  const keywords = tailor.jobKeywords(job, data);
  const before = tailor.matchScore(data, job, keywords, "Python Developer");
  const { profile } = tailor.tailorResume(data, job, { keywords, headline: "Frontend Engineer" });
  const after = tailor.matchScore(profile, job, keywords, "Frontend Engineer");
  assert.ok(after.score > before.score);
  assert.ok(after.score < 100);
  assert.ok(after.missing.some(item => item.name === "Docker"));
});

test("templates suit different fields, escape text and use standard section names", () => {
  assert.equal(recommend("Backend Developer", 6), "modern");
  assert.equal(recommend("Application Developer, Banking", 6), "modern");
  for (const title of ["Senior Accountant", "Staff Nurse", "Primary School Teacher", "HR Executive", "Legal Associate"]) assert.equal(recommend(title, 6), "classic", title);
  assert.equal(recommend("Accountant", 1), "first");
  for (const { id } of templates) {
    const html = render({ ...data, resumeHeadline: "<img src=x onerror=alert(1)>", links: "javascript:alert(1)\ngithub.com/priya" }, id);
    assert.ok(!html.includes("<img") && !/href="javascript/i.test(html));
    for (const name of ["Summary", "Skills", "Work Experience", "Education"]) assert.ok(html.includes(`<h2>${name}</h2>`), `${id} ${name}`);
    assert.ok(!/<table|style=/.test(html));
  }
});

test("the on-device AI keeps the original when it invents facts, and works offline", async () => {
  const replies = [];
  const prompts = [];
  globalThis.LanguageModel = { availability: async () => "available", create: async () => ({ prompt: async text => { prompts.push(text); return JSON.stringify({ text: replies.shift() }); } }) };
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("no network allowed"); };
  try {
    const ai = require("./on-device-ai");
    const check = (a, b) => tailor.factProblems(a, b, ["React"]);
    const line = "Worked on 5 reports in React";
    replies.push("Built 5 reports in React");
    assert.deepEqual(await ai.reword("bullet", line, { check }), { suggestion: "Built 5 reports in React" });
    replies.push("Built 50 reports in React", "Built 5 reports in React \u2014 fast");
    assert.deepEqual(await ai.reword("bullet", line, { check }), { suggestion: "Built 5 reports in React, fast" });
    assert.match(prompts.at(-1), /adds a number/);
    replies.push("Built 50 reports in React", "Led 9 teams at Google");
    const refused = await ai.reword("bullet", line, { check });
    assert.ok(refused.rejected.length && !refused.suggestion);
  } finally { globalThis.fetch = realFetch; delete globalThis.LanguageModel; }
});

test("Resume Matcher is credited with its full licence", () => {
  const notices = fs.readFileSync("third-party-notices.txt", "utf8");
  assert.match(notices, /github\.com\/srbhr\/Resume-Matcher/);
  assert.match(notices, /TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION/);
  for (const file of ["resume-tailor.js", "resume-templates.js", "resume-templates.css"]) assert.match(fs.readFileSync(file, "utf8"), /Resume Matcher[\s\S]{0,400}Apache License/);
});
