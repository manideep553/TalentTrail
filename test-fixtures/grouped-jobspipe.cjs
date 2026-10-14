const fs = require("node:fs");
global.fetch = async (url, options) => {
  if (String(url).endsWith("/api/tags")) return Response.json({ models: [{ name: "fixture-model" }] });
  if (String(url).endsWith("/api/generate")) {
    fs.appendFileSync(process.env.TEST_AI_LOG, "generation\n");
    const dimension = { status: "unknown", reason: "Insufficient evidence", jobEvidence: "", candidateEvidence: "" };
    return Response.json({ response: JSON.stringify({ experience: dimension, technologies: dimension, role: dimension, requirements: dimension,
      minimumYears: 3, minimumYearsEvidence: "3 years of experience", technologyChecks: [] }) });
  }
  if (String(url) !== "https://api.jobspipe.dev/v1/jobs/search") throw new Error("Unexpected external request in test");
  const filters = JSON.parse(options.body);
  fs.appendFileSync(process.env.TEST_PROVIDER_LOG, JSON.stringify(filters) + "\n");
  const job = (id, company, title) => ({ id, company, job_title: title, description: "Build React services. Requires 3 years of experience.",
    technologies: [{ name: "React", slug: "react", strength: "required", confidence: "high" }],
    location: "Hyderabad, India", country_code: "IN", url: `https://example.test/jobs/${id}`, sources: [] });
  if (filters.description_not) {
    const unspecified = (id, company) => ({ ...job(id, company, "Software Engineer"), description: "Build software services. Requires 3 years of experience.", technologies: [], technology_slugs: [] });
    return Response.json({ data: filters.cursor
      ? [unspecified("5", "Google"), unspecified("8", "Microsoft")]
      : [job("1", "Microsoft", "Software Engineer II"), unspecified("5", "Google"),
        { ...job("6", "Microsoft", "Java Engineer"), technologies: [{ name: "Java", slug: "java" }] },
        { ...job("7", "Microsoft", "Engineer"), technologies: undefined }],
      metadata: { next_cursor: filters.cursor ? null : "opaque-unspecified-page" } });
  }
  return Response.json({ data: filters.cursor
    ? [job("1", "Microsoft", "Software Engineer II"), job("4", "Google", "Frontend Engineer")]
    : [job("1", "Microsoft", "Software Engineer II"), job("2", "Google", "Backend Engineer"), job("3", "Microsoft consultants", "Software Engineer")],
  metadata: { next_cursor: filters.cursor ? null : "opaque-second-page" } });
};
