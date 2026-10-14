const { createHash } = require("node:crypto");

// Bump when prompts, validation, or scoring rules change.
const reviewVersion = "job-fit-content-v1";
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])]));
  return value;
}
function assessmentKey(job, candidate, model, endpoint = "") {
  const posting = { title: job.title || "", company: job.company || "", description: job.roleDetails || "",
    qualifications: job.experienceDetails || "", requiredExperience: job.requiredExperience || "" };
  return createHash("sha256").update(JSON.stringify(canonical({ version: reviewVersion, model, endpoint, posting, candidate }))).digest("hex");
}
module.exports = { assessmentKey };
