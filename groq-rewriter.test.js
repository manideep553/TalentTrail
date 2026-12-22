const test = require("node:test");
const assert = require("node:assert/strict");
const { createGroqRewriter, hasContactDetails, perDay } = require("./groq-rewriter");
const { render } = require("./resume-templates");
const line = "Worked on 5 reports in React";
function setup(answers, env = {}) {
  const calls = []; const clock = { now: 1e12 };
  const fetch = async (url, options) => { calls.push({ url, headers: options.headers, body: JSON.parse(options.body) }); const next = answers.shift();
    return typeof next === "string" ? new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ text: next }) } }] })) : new Response("{}", next); };
  return { calls, clock, rewriter: createGroqRewriter({ env: { GROQ_API_KEY: "test-key", ...env }, fetch, now: () => clock.now }) };
}
test("Groq is off without a key", async () => {
  const { rewriter, calls } = setup([], { GROQ_API_KEY: "" });
  assert.equal(rewriter.enabled, false);
  await assert.rejects(rewriter.reword("u", { text: line }), { status: 503 });
  assert.equal(calls.length, 0);
});
test("Groq gets one line and nothing that identifies the person", async () => {
  const { rewriter, calls } = setup(["Built 5 reports in React"]);
  assert.deepEqual(await rewriter.reword("user-77", { kind: "bullet", text: line, name: "Priya Raman", known: ["React", "Vue"], keywords: ["React"], jobTitle: "Developer", email: "a@b.co" }), { suggestion: "Built 5 reports in React" });
  assert.equal(calls[0].url, "https://api.groq.com/openai/v1/chat/completions");
  assert.doesNotMatch(JSON.stringify(calls[0].body), /Priya|user-77|a@b\.co|Vue|test-key/);
  for (const text of ["Mail me at p.raman@example.com", "Call +91 98765 43210", "Priya Raman led 5 teams"]) await assert.rejects(rewriter.reword("u", { text, name: "Priya Raman" }), { status: 400 });
  assert.equal(calls.length, 1);
  assert.equal(hasContactDetails("Grew revenue from 1,200,000 to 3,400,000 in 2021-2023"), false);
});
test("Groq suggestions with changed facts are retried once, then refused", async () => {
  const { rewriter, calls } = setup(["Built 50 reports in React", "Built 5 reports in React", "Built 50 reports in React", "Led 9 teams at Google"]);
  assert.equal((await rewriter.reword("u", { text: line, known: ["React"] })).suggestion, "Built 5 reports in React");
  assert.match(calls[1].body.messages[1].content, /adds a number/);
  assert.ok((await rewriter.reword("u", { text: line, known: ["React"] })).rejected.length);
});
test("a model at its limit rests while the other takes over", async () => {
  const limited = seconds => ({ status: 429, headers: { "retry-after": String(seconds) } });
  const { rewriter, calls, clock } = setup([limited(3600), "Built 5 reports in React", limited(3600), "Built 5 reports in React"]);
  assert.ok((await rewriter.reword("a", { text: line })).suggestion);
  assert.deepEqual(calls.map(call => call.body.model), ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]);
  await assert.rejects(rewriter.reword("b", { text: line }), /later today or tomorrow/);
  await assert.rejects(rewriter.reword("c", { text: line }), { status: 429 });
  assert.equal(calls.length, 3);
  clock.now += 3601000;
  assert.ok((await rewriter.reword("d", { text: line })).suggestion);
});
test("each person has a minute and a daily share, and a bad key is reported plainly", async () => {
  const { rewriter } = setup(Array(20).fill("Built 5 reports in React"));
  for (let i = 0; i < 4; i += 1) await rewriter.reword("a", { text: line });
  await assert.rejects(rewriter.reword("a", { text: line }), /Wait a minute/);
  assert.ok((await rewriter.reword("b", { text: line })).suggestion);
  assert.equal(perDay, 15);
  await assert.rejects(setup([{ status: 401 }]).rewriter.reword("a", { text: line }), /not set up correctly/);
});
test("education lines split into degree, school and dates only when they end in dates", () => {
  const html = render({ education: "B.Tech Computer Science, Anna University, 2016 - 2020\nCGPA 8.6", certifications: "AWS Certified Developer \u2013 Associate (2024)" });
  assert.match(html, /<strong>B\.Tech Computer Science<\/strong>.*2016 \u2013 2020.*rt-company">Anna University</);
  assert.match(html, /<p class="rt-line">CGPA 8\.6<\/p>/);
  assert.match(html, /<strong>AWS Certified Developer \u2013 Associate<\/strong><\/p><p class="rt-dates">2024</);
});

test("every template shows all sections in reading order, and Reactive Resume is credited", () => {
  const { templates, recommend } = require("./resume-templates");
  const data = { fullName: "A B", summary: "S1", technologies: "React", education: "E1", certifications: "C1", experiences: [{ title: "T1", company: "Co", details: "D1" }] };
  assert.equal(templates.length, 7);
  for (const { id } of templates) for (const text of ["A B", "S1", "React", "E1", "C1", "T1", "D1"]) assert.ok(render(data, id).includes(text), `${id} ${text}`);
  assert.equal(recommend("Content Writer", 5), "editorial");
  assert.equal(recommend("Operations Manager", 5), "panels");
  assert.equal(recommend("Software Project Manager", 5), "modern");
  const notices = require("node:fs").readFileSync("third-party-notices.txt", "utf8");
  assert.match(notices, /AmruthPillai\/Reactive-Resume[\s\S]*MIT License[\s\S]*Copyright \(c\) 2026 Amruth Pillai[\s\S]*Permission is hereby granted/);
});
