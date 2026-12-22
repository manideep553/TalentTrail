const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const source = fs.readFileSync(require.resolve("./app.js"), "utf8");
const slice = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));

test("resume text cleanup keeps camel-cased technology names intact", () => {
  const context = vm.createContext({});
  vm.runInContext(slice("function cleanResumeText(", "const scriptPromises"), context);
  const cleaned = context.cleanResumeText("Skills: JavaScript, TypeScript, GitHub, PostgreSQL\n\u2022 Built APIs");
  for (const name of ["JavaScript", "TypeScript", "GitHub", "PostgreSQL"]) assert.ok(cleaned.includes(name), name);
  assert.ok(cleaned.includes("- Built APIs"));
});

test("autofill never blanks fields the resume did not provide", () => {
  const context = vm.createContext({});
  vm.runInContext(slice("function mergeResumeData(", "let autofillRunning"), context);
  const current = { summary: "Typed by hand", email: "me@example.test", skills: "", experiences: [{ title: "Kept role" }] };
  const merged = context.mergeResumeData(current, { summary: "", email: "new@example.test", skills: "SQL", experiences: [{ title: "", company: "", startDate: "", details: "" }] });
  assert.equal(merged.summary, "Typed by hand");
  assert.equal(merged.email, "new@example.test");
  assert.equal(merged.skills, "SQL");
  assert.equal(merged.experiences[0].title, "Kept role");
  assert.equal(context.mergeResumeData(current, { experiences: [{ title: "Engineer" }] }).experiences[0].title, "Engineer");
});

test("resume preview keeps every bullet line whole and adds no generated wording", () => {
  const context = vm.createContext({ window: { roleOptions: require("./role-options"), safeLinks: require("./safe-links") }, escapeHtml: String });
  vm.runInContext(slice("function splitList(", "function renderResumeHtml(") + slice("function resumeLinks(", "function escapeHtml(") + slice("function getResumeHeadline(", "function buildJobApiPayload(")
    + "function renderResumeHtml() { return ''; } function uniqueItems(items) { return [...new Set(items)]; }", context);
  const result = context.buildResume({ fullName: "A B", firstName: "A", lastName: "B", email: "a@example.test", mobile: "", summary: "Short.", skills: "SQL", technologies: "React",
    roleCategories: "", jobTitles: "", packageDetails: "20 LPA", links: "linkedin.com/in/ab\njavascript:alert(1)", education: "B.Tech, 2019", experiences: [{ title: "Engineer", company: "Acme", startDate: "2022-01", endDate: "", details: "Led onboarding, increasing activation by 18%\n- Mentored two interns" }] });
  assert.ok(result.text.includes("- Led onboarding, increasing activation by 18%"));
  assert.ok(result.text.includes("- Mentored two interns"));
  assert.equal(result.text.includes("Especially strong"), false);
  assert.equal(result.text.includes("Your Name"), false);
  assert.equal(result.text.includes("20 LPA"), false);
  assert.ok(result.text.includes("linkedin.com/in/ab"));
  assert.equal(result.text.includes("alert"), false);
  assert.ok(result.text.includes("EDUCATION\n- B.Tech, 2019"));
  assert.ok(result.text.split("\n")[1] === "Engineer");
  assert.ok(result.strength.missing.some(item => item.label === "Add a phone number"));
  assert.ok(result.strength.score > 0 && result.strength.score < 100);
});

test("resume date ranges are read in word and numeric forms", () => {
  const context = vm.createContext({});
  vm.runInContext(slice("function parseDateRange(", "function uniqueItems("), context);
  const range = line => JSON.parse(JSON.stringify(context.parseDateRange(line)));
  assert.deepEqual(range("Engineer | Jan 2021 - Mar 2023"), { startDate: "2021-01", endDate: "2023-03" });
  assert.deepEqual(range("03/2021 - 05/2023"), { startDate: "2021-03", endDate: "2023-05" });
  assert.deepEqual(range("2021-03 to Present"), { startDate: "2021-03", endDate: "" });
  assert.deepEqual(range("2019 \u2013 2021"), { startDate: "2019-01", endDate: "2021-01" });
  assert.equal(context.parseDateRange("Built 3 services"), null);
});

test("resume autofill reads every profile field from differently laid out resumes without AI", () => {
  const path = require("node:path");
  const context = vm.createContext({});
  vm.runInContext(slice("function profileNameFields(", "function writeForm(") + slice("function cleanResumeText(", "const scriptPromises") + slice("// ---- Resume reading", "function uniqueItems(")
    + slice("function uniqueItems(", "function getLocalServerBase(") + slice("function emptyExperience(", "function readExperienceEntries("), context);
  const read = name => JSON.parse(JSON.stringify(context.inferProfileFromResume(context.cleanResumeText(fs.readFileSync(path.join(__dirname, "test-fixtures/resumes", name), "utf8")))));
  const roles = profile => profile.experiences.map(item => [item.title, item.company, item.startDate, item.endDate, item.details.split("\n").length]);

  const a = read("a.txt");
  assert.deepEqual([a.firstName, a.lastName, a.email, a.mobile], ["Priya", "Raman", "priya.raman@example.test", "+91 98765 43210"]);
  assert.equal(a.links, "https://linkedin.com/in/priyaraman\nhttps://github.com/priyaraman");
  assert.match(a.summary, /^Frontend engineer with 6 years/);
  assert.equal(a.skills, "Accessibility, Design systems, Mentoring");
  for (const name of ["JavaScript", "TypeScript", "React", "Next.js", "Node.js", "Docker", "AWS"]) assert.ok(a.technologies.split(", ").includes(name), name);
  assert.deepEqual(roles(a), [["Senior Frontend Engineer", "Finlytics Pvt Ltd", "2023-02", "", 2], ["Software Engineer", "Bluepeak Labs", "2021-01", "2023-01", 2]]);
  assert.equal(a.education, "B.Tech Computer Science, Anna University, 2016 - 2020\nCGPA 8.6");
  assert.match(a.certifications, /^AWS Certified Developer/);
  assert.equal(a.jobTitles, "Senior Frontend Engineer\nSoftware Engineer");

  const b = read("b.txt");
  assert.deepEqual([b.firstName, b.lastName, b.mobile], ["John", "A. Carter", "(415) 555-0134"]);
  assert.equal(b.summary, "Backend developer seeking a platform role.");
  assert.deepEqual(roles(b), [["Backend Developer", "Acme Corporation", "2019-03", "2022-08", 2], ["Junior Software Developer", "Globex Inc.", "2017-01", "2019-01", 2]]);
  assert.equal(b.skills, "Problem solving, Agile");
  assert.match(b.experienceSummary, /rate limiter/);
  assert.match(b.education, /^Bachelor of Science/);

  const c = read("c.txt");
  assert.equal(c.mobile, "9876543210");
  assert.deepEqual(roles(c), [["QA Automation Engineer", "Tata Digital", "2022-06", "", 2], ["Test Engineer", "Infosys Limited", "2020-08", "2022-05", 1]]);
  assert.equal(c.skills, "Test planning, API testing");
  assert.equal(c.certifications, "ISTQB Foundation Level");

  const d = read("d.txt");
  assert.deepEqual([d.firstName, d.lastName], ["Sara", "Thomas"]);
  assert.match(d.summary, /^I turn messy operational data/);
  assert.deepEqual(roles(d), [["Senior Data Analyst", "Northwind Logistics", "2021-04", "", 2], ["Data Analyst", "Kochi Retail Group", "2019-01", "2021-01", 1]]);
  assert.equal(d.jobTitles.split("\n")[0], "Data Analyst");

  const empty = read("../no-network.cjs");
  assert.equal(empty.firstName, "");
});
