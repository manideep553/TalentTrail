const test = require("node:test");
const assert = require("node:assert/strict");
const { experienceYears, candidateSnapshot, validateAssessment, generationOptions, applyExperienceRule } = require("./job-fit");

test("inference reserves smaller contexts for short prompts without squeezing long profiles", () => {
  assert.equal(generationOptions("short posting").num_ctx, 4096);
  assert.equal(generationOptions("a".repeat(12000)).num_ctx, 8192);
  assert.equal(generationOptions("a".repeat(24000)).num_ctx, 16384);
  assert.equal(generationOptions("技".repeat(4000)).num_ctx, 8192);
  assert.equal(generationOptions("test").num_predict, 1600);
});

test("low-memory inference limits context without silently cutting input and unloads on request", () => {
  const previous = {context:process.env.OLLAMA_MAX_CONTEXT, keepAlive:process.env.OLLAMA_KEEP_ALIVE};
  const {keepAlive} = require("./ollama-client");
  try {
    process.env.OLLAMA_MAX_CONTEXT = "8192";
    process.env.OLLAMA_KEEP_ALIVE = "0";
    assert.equal(keepAlive(), 0);
    const options = generationOptions("short resume",2400);
    assert.equal(options.num_ctx,4096);
    assert.equal(options.num_predict,2400);
    assert.equal(options.num_batch,128);
    assert.equal(generationOptions("a".repeat(12000)).num_ctx,8192);
    assert.throws(()=>generationOptions("a".repeat(24000)), {status:422});
    assert.throws(()=>generationOptions("a".repeat(11000),2400), {status:422});
    process.env.OLLAMA_KEEP_ALIVE = "2m";
    assert.equal(keepAlive(),"2m");
  } finally {
    for (const [key,value] of [["OLLAMA_MAX_CONTEXT",previous.context],["OLLAMA_KEEP_ALIVE",previous.keepAlive]]) {
      if(value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("experience counts overlapping roles once and rejects invalid dates", () => {
  assert.equal(experienceYears([{ startDate: "2020-01", endDate: "2022-01" }, { startDate: "2021-01", endDate: "2023-01" }]), 3);
  assert.equal(experienceYears([{ startDate: "2020-13" }]), null);
  assert.equal(experienceYears([{ startDate: "2024-01" }], new Date(2025, 0, 1)), 1);
});
const job = { title: "Backend engineer", roleDetails: "Requires 5 years of experience. Python is mandatory. Kubernetes certification required.", experienceDetails: "" };
const candidate = { yearsOfExperience: 2, skills: "Python", experiences: [] };
function assessment() {
  return { experience: { status: "aligned", reason: "Years overlap", jobEvidence: "5 years of experience", candidateEvidence: "2" },
    technologies: { status: "aligned", reason: "Python listed", jobEvidence: "Python is mandatory", candidateEvidence: "Python" },
    requirements: { status: "gap", reason: "Certification not demonstrated", jobEvidence: "Kubernetes certification required", candidateEvidence: "" },
    minimumYears: 5, minimumYearsEvidence: "5 years of experience" };
}
test("verified experience shortfall and mandatory gaps cannot receive a match label", () => {
  const result = validateAssessment(assessment(), job, candidate);
  assert.equal(result.experience.status, "gap");
  assert.equal(result.verdict, "Requirements gap");
});
test("YOE turns green at or above the required minimum even if the AI disagrees", () => {
  for (const years of [5, 6, 12]) {
    const input = assessment();
    input.experience.status = "gap";
    const result = validateAssessment(input, job, { ...candidate, yearsOfExperience: years });
    assert.equal(result.experience.status, "aligned");
    assert.equal(result.requirements.status, "gap");
  }
});
test("saved posting YOE uses the lower bound, not an upper cap, and handles missing values", () => {
  for (const requiredExperience of ["3+ YOE", "3-5 YOE", "3 YOE"]) {
    assert.equal(applyExperienceRule(assessment(), { requiredExperience }, { yearsOfExperience: 6 }).experience.status, "aligned");
    assert.equal(applyExperienceRule(assessment(), { requiredExperience }, { yearsOfExperience: 3 }).experience.status, "aligned");
    assert.equal(applyExperienceRule(assessment(), { requiredExperience }, { yearsOfExperience: 2.9 }).experience.status, "gap");
    assert.equal(applyExperienceRule(assessment(), { requiredExperience }, { yearsOfExperience: null }).experience.status, "unknown");
  }
  assert.equal(applyExperienceRule({ ...assessment(), minimumYears: null }, {}, { yearsOfExperience: 6 }).experience.status, "unknown");
});
test("fabricated posting or candidate evidence becomes unknown", () => {
  const input = assessment();
  input.requirements.jobEvidence = "Invented qualification";
  input.technologies.candidateEvidence = "Java";
  input.minimumYears = null;
  input.experience.jobEvidence = "Invented experience";
  const result = validateAssessment(input, job, candidate);
  assert.equal(result.verdict, "Needs review");
  assert.equal(result.technologies.status, "unknown");
  assert.equal(result.requirements.status, "unknown");
  assert.throws(() => validateAssessment({}, job, candidate));
});
test("candidate snapshot excludes identifiers and derives years from history", () => {
  const result = candidateSnapshot({ firstName: "Private", email: "private@test", mobile: "123", totalExperience: "99 years", experiences: [{ title: "Developer", startDate: "2020-01", endDate: "2022-01" }] });
  assert.equal(result.yearsOfExperience, 2);
  assert.equal(result.experiences[0].title, "Developer");
  assert.equal(JSON.stringify(result).includes("private@test"), false);
});

test("unrelated technology evidence cannot establish an aligned fit", () => {
  const input = assessment();
  input.technologies.candidateEvidence = "React";
  const result = validateAssessment(input, job, { ...candidate, skills: "React" });
  assert.equal(result.technologies.status, "unknown");
});

test("role preferences combine selected categories and custom titles without exposing identifiers", () => {
  const snapshot = candidateSnapshot({ roleCategories: "frontend backend", jobTitles: "Cloud Architect\nFrontend Developer" });
  assert.deepEqual(snapshot.preferences.roles, ["Frontend Developer", "Backend Developer", "Cloud Architect"]);
});

test("role alignment requires evidence from selected roles, not past roles", () => {
  const input = assessment();
  input.role = { status: "aligned", reason: "Selected specialty matches", jobEvidence: "Backend engineer", candidateEvidence: "Backend Developer" };
  const matching = { ...candidate, preferences: { roles: ["Frontend Developer", "Backend Developer"] } };
  assert.equal(validateAssessment(input, job, matching).role.status, "aligned");
  const different = { ...candidate, experiences: [{ title: "Backend Developer" }], preferences: { roles: ["Frontend Developer"] } };
  assert.equal(validateAssessment(input, job, different).role.status, "unknown");
  assert.equal(validateAssessment(input, job, candidate).role.status, "unknown");
  input.role.jobEvidence = "Invented specialty";
  assert.equal(validateAssessment(input, job, matching).role.status, "unknown");
});

test("verified role mismatch affects the verdict and legacy assessment leaves role unknown", () => {
  const input = assessment();
  input.role = { status: "gap", reason: "Different specialty than selected frontend role", jobEvidence: "Backend engineer", candidateEvidence: "" };
  const result = validateAssessment(input, job, { ...candidate, preferences: { roles: ["Frontend Developer"] } });
  assert.equal(result.role.status, "gap");
  assert.equal(result.verdict, "Requirements gap");
  delete input.role;
  assert.equal(validateAssessment(input, job, candidate).role.status, "unknown");
});

test("required technologies are counted individually with verified profile evidence", () => {
  const input = assessment();
  input.technologyChecks = [
    { name: "Python", jobEvidence: "Python is mandatory", candidateEvidence: "Python" },
    { name: "python", jobEvidence: "Python is mandatory", candidateEvidence: "Python" },
    { name: "Java", jobEvidence: "Java and SQL are required", candidateEvidence: "Java" },
    { name: "SQL", jobEvidence: "Java and SQL are required", candidateEvidence: "" },
    { name: "Invented", jobEvidence: "Invented is required", candidateEvidence: "Invented" }
  ];
  const result = validateAssessment(input, { ...job, roleDetails: `${job.roleDetails} Java and SQL are required.` }, { ...candidate, technologies: "Java" });
  assert.deepEqual(result.technologyChecks.map(item => [item.name, item.matched]), [["Python", true], ["Java", true], ["SQL", false]]);
  assert.equal(result.technologies.status, "gap");
  const all = validateAssessment(input, { ...job, roleDetails: `${job.roleDetails} Java and SQL are required.` }, { ...candidate, technologies: "Java, SQL" });
  assert.equal(all.technologies.status, "gap"); // SQL has no quoted evidence from the model yet.
  input.technologyChecks[3].candidateEvidence = "SQL";
  assert.equal(validateAssessment(input, { ...job, roleDetails: `${job.roleDetails} Java and SQL are required.` }, { ...candidate, technologies: "Java, SQL" }).technologies.status, "aligned");
});

test("technology matches cannot come from preferences, fabricated quotes, or JavaScript for Java", () => {
  const input = assessment();
  input.technologyChecks = [{ name: "Java", jobEvidence: "Java is required", candidateEvidence: "JavaScript" }];
  const posting = { ...job, roleDetails: "Java is required" };
  assert.equal(validateAssessment(input, posting, { ...candidate, technologies: "JavaScript" }).technologyChecks[0].matched, false);
  input.technologyChecks[0].candidateEvidence = "Java";
  assert.equal(validateAssessment(input, posting, { ...candidate, technologies: "JavaScript" }).technologyChecks[0].matched, false);
  assert.equal(validateAssessment(input, posting, { yearsOfExperience: 2, preferences: { roles: ["Java developer"] } }).technologyChecks[0].matched, false);
  input.technologyChecks = [];
  assert.equal(validateAssessment(input, posting, candidate).technologies.status, "unknown");
});
