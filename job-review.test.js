const test = require("node:test");
const assert = require("node:assert/strict");
const { reviewJob, candidateSnapshot, experienceYears, requiredTechnologies, technologyKey } = require("./job-review");

const profile = { technologies: "ReactJS, TypeScript, Node, Postgres", skills: "Accessibility", roleCategories: "frontend", jobTitles: "",
  education: "B.Tech Computer Science, 2019", certifications: "",
  experiences: [{ title: "Frontend Engineer", company: "Acme", startDate: "2021-01", endDate: "2025-01", details: "Built dashboards with Redux and Jest" }] };
const candidate = candidateSnapshot(profile);
const job = (extra = {}) => ({ title: "Senior Frontend Engineer", requiredExperience: "3+ YOE", roleDetails: "Build React apps.", postingTechnologies: null, ...extra });

test("work history is measured in calendar time and private contact details stay out of the snapshot", () => {
  assert.equal(experienceYears([{ startDate: "2020-01", endDate: "2022-01" }, { startDate: "2021-01", endDate: "2023-01" }]), 3);
  assert.equal(experienceYears([{ startDate: "2020-13" }]), null);
  assert.equal(experienceYears([{ startDate: "2024-01" }], new Date(2025, 0, 1)), 1);
  const snapshot = candidateSnapshot({ firstName: "Private", email: "private@test", mobile: "123", experiences: [{ title: "Developer", startDate: "2020-01", endDate: "2022-01" }] });
  assert.equal(snapshot.yearsOfExperience, 2);
  assert.equal(JSON.stringify(snapshot).includes("private@test"), false);
  assert.deepEqual(candidateSnapshot({ roleCategories: "frontend backend", jobTitles: "Cloud Architect\nFrontend Developer" }).preferences.roles, ["Frontend Developer", "Backend Developer", "Cloud Architect"]);
});

test("technology spellings are treated as the same technology, and similar names are kept apart", () => {
  for (const names of [["ReactJS", "React.js", "react"], ["Node", "NodeJS", "node.js"], ["Postgres", "PostgreSQL"], ["k8s", "Kubernetes"], ["Golang", "Go"]]) {
    assert.equal(new Set(names.map(technologyKey)).size, 1, names.join());
  }
  assert.notEqual(technologyKey("Java"), technologyKey("JavaScript"));
  assert.notEqual(technologyKey("C"), technologyKey("C#"));
});

test("the provider's technology list is checked against the profile, including work history", () => {
  const review = reviewJob(job({ postingTechnologies: [{ name: "React", slug: "react", strength: "required" }, { name: "TypeScript" }, { name: "Redux" }, { name: "GraphQL" }, { name: "Vue", strength: "preferred" }] }), candidate);
  assert.deepEqual(review.technologyChecks, [{ name: "React", matched: true }, { name: "TypeScript", matched: true }, { name: "Redux", matched: true }, { name: "GraphQL", matched: false }]);
  assert.equal(review.technologies.status, "gap");
  assert.match(review.technologies.reason, /^3 of 4 required technologies are on your profile\. Missing: GraphQL\.$/);
  assert.equal(reviewJob(job({ postingTechnologies: [{ name: "React" }, { name: "PostgreSQL" }] }), candidate).technologies.status, "aligned");
});

test("without a provider list, technologies are read from the description and optional ones are skipped", () => {
  const description = "You will go the extra mile for the rest of the team this spring. Requires Java, Spring Boot and REST APIs. We deploy with Docker. Kubernetes is a plus. Nice to have: Rust.";
  const found = requiredTechnologies({ roleDetails: description });
  assert.deepEqual(found.sort(), ["docker", "java", "rest", "spring boot"]);
  assert.equal(requiredTechnologies({ roleDetails: "Strong JavaScript skills." }).includes("java"), false);
  assert.deepEqual(requiredTechnologies({ roleDetails: "Experience with Go and Swift." }).sort(), ["go", "swift"]);
  const none = reviewJob(job({ roleDetails: "Join a friendly team and grow with us." }), candidate);
  assert.equal(none.technologies.status, "unknown");
  assert.deepEqual(none.technologyChecks, []);
});

test("experience, role and other requirements are each judged from stated facts", () => {
  const review = reviewJob(job({ roleDetails: "Bachelor's degree in Computer Science required. Build React apps." }), candidate);
  assert.equal(review.experience.status, "aligned");
  assert.match(review.experience.reason, /asks for 3\+ years.*shows 4\./);
  assert.equal(review.role.status, "aligned");
  assert.equal(review.requirements.status, "aligned");
  assert.equal(review.method, "rules");
  assert.equal(reviewJob(job({ requiredExperience: "6+ YOE" }), candidate).experience.status, "gap");
  assert.equal(reviewJob(job({ requiredExperience: "" }), candidate).experience.status, "unknown");
  assert.equal(reviewJob(job({ title: "Backend Engineer" }), candidate).role.status, "gap");
  assert.equal(reviewJob(job({ title: "Full Stack Developer" }), candidate).role.status, "unknown");
  assert.equal(reviewJob(job({ title: "Software Engineer II" }), candidate).role.status, "unknown");
  assert.equal(reviewJob(job(), candidateSnapshot({ ...profile, roleCategories: "" })).role.status, "unknown");
  const noDegree = candidateSnapshot({ ...profile, education: "" });
  assert.equal(reviewJob(job({ roleDetails: "A degree in engineering is required." }), noDegree).requirements.status, "gap");
  assert.equal(reviewJob(job({ roleDetails: "A degree or equivalent experience." }), noDegree).requirements.status, "unknown");
  assert.equal(reviewJob(job({ roleDetails: "A degree is preferred." }), noDegree).requirements.status, "unknown");
  assert.equal(reviewJob(job({ roleDetails: "AWS certification required." }), candidate).requirements.status, "gap");
  assert.equal(reviewJob(job({ requiredExperience: "6+ YOE" }), candidate).verdict, "Requirements gap");
});

test("the same posting and profile always produce the same review", () => {
  const posting = job({ postingTechnologies: [{ name: "React" }, { name: "AWS" }] });
  assert.deepEqual(reviewJob(posting, candidate), reviewJob(posting, candidate));
});
