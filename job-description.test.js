const test = require("node:test");
const assert = require("node:assert/strict");
const { highlights } = require("./job-description");

test("concise highlights prioritize requirements and responsibilities without rewriting", () => {
  const text = "Welcome to Example. We love our team. We have offices globally. Build Python APIs. Minimum 5 years of backend experience required. AWS is mandatory. Design scalable services. We are an equal opportunity employer.";
  assert.deepEqual(highlights(text), ["Build Python APIs.", "Minimum 5 years of backend experience required.", "AWS is mandatory.", "Design scalable services."]);
});
test("highlights handle empty, duplicate, technical and very long descriptions", () => {
  assert.deepEqual(highlights(""), []);
  assert.deepEqual(highlights("React is required. React is required."), ["React is required."]);
  assert.equal(highlights("Develop .NET and Node.js APIs.")[0], "Develop .NET and Node.js APIs.");
  assert.ok(highlights("Required " + "technology ".repeat(100))[0].length <= 240);
});
