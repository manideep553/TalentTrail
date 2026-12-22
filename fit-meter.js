(function (root) {
  function summarize(assessment) {
    const segments = ["experience", "technologies"].map(key => {
      const status = ["aligned", "gap"].includes(assessment?.[key]?.status) ? assessment[key].status : "unknown";
      const checks = key === "technologies" && Array.isArray(assessment?.technologyChecks) ? assessment.technologyChecks : [];
      const matched = checks.filter(item => item.matched === true).length;
      return { key, status, value: checks.length ? matched / checks.length : status === "aligned" ? 1 : 0,
        detail: checks.length ? `${matched} of ${checks.length} required technologies matched` : "" };
    });
    const aligned = segments.filter(item => item.status === "aligned").length;
    const gaps = segments.filter(item => item.status === "gap").length;
    const unknown = segments.length - aligned - gaps;
    return { segments, total: segments.length, aligned, gaps, unknown, assessed: Boolean(assessment),
      label: assessment ? `${aligned} / ${segments.length} checks aligned` : "Not assessed",
      description: assessment ? `${aligned} of ${segments.length} checks aligned, ${gaps} gaps, ${unknown} unclear. This compares stated requirements with the profile. It is not a hiring probability.` : "Resume match has not been assessed." };
  }
  function profileScore(job, candidate) {
    const normalize = value => String(value).toLowerCase().replace(/[\s._-]/g, "").replace(/js$/, "");
    const skills = String(candidate.technologies || "").split(/[,\n]/).map(normalize).filter(Boolean);
    const required = job.postingTechnologies || [];
    const matched = required.filter(item => skills.some(skill => [item.name, item.slug].filter(Boolean).some(name => normalize(name) === skill))).length;
    const technology = required.length ? matched / required.length : 0;
    const experience = typeof module !== "undefined" && module.exports ? require("./experience-options") : root.experienceOptions;
    const minimum = experience?.minimumYears(job.requiredExperience);
    const years = Number(candidate.yearsOfExperience);
    const yoe = minimum != null && Number.isFinite(years) ? Math.max(0, 1 - Math.abs(minimum - years) / 2) : 0;
    return technology * 0.75 + yoe * 0.25;
  }
  function rankJobs(jobs, mode = "experience") {
    const experience = typeof module !== "undefined" && module.exports ? require("./experience-options") : root.experienceOptions;
    const years = job => experience?.minimumYears(job.requiredExperience) ?? Infinity;
    const health = job => summarize(job.assessment).segments.reduce((total, item) => total + item.value, 0);
    const priority = job => Number.isFinite(job.companyPriority) && job.companyPriority > 0 ? job.companyPriority : Infinity;
    const group = job => job.technologyGroup === "unspecified" ? 1 : 0;
    const technology = job => summarize(job.assessment).segments.find(item => item.key === "technologies").value;
    const best = job => job.assessment ? technology(job) * 0.75 + summarize(job.assessment).segments[0].value * 0.25 : Number(job.profileMatch) || 0;
    const experienceGroup = job => job.experienceGroup === "lower" ? 0 : job.experienceGroup === "current" ? 1 : 2;
    const now = Date.now();
    const posted = job => {
      const date = Date.parse(job.postedAt);
      if (Number.isFinite(date)) return date;
      const days = /^(\d+)d ago$/.exec(job.posted || "");
      return days ? now - Number(days[1]) * 86400000 : job.posted === "Today" ? now : -Infinity;
    };
    return [...jobs].sort((a, b) => (mode === "best" && Number.isFinite(a.resumeScore?.score) && Number.isFinite(b.resumeScore?.score) ? b.resumeScore.score - a.resumeScore.score : mode === "best" ? experienceGroup(a) - experienceGroup(b) || best(b) - best(a) : mode === "newest" ? (posted(a) > posted(b) ? -1 : posted(a) < posted(b) ? 1 : 0) : mode === "technology" ? technology(b) - technology(a) : 0)
      || (years(a) < years(b) ? -1 : years(a) > years(b) ? 1 : 0)
      || group(a) - group(b)
      || health(b) - health(a)
      || Number(Boolean(b.assessment)) - Number(Boolean(a.assessment))
      || (priority(a) < priority(b) ? -1 : priority(a) > priority(b) ? 1 : 0));
  }
  if (typeof module !== "undefined" && module.exports) module.exports = { summarize, rankJobs, profileScore };
  else root.fitMeter = { summarize, rankJobs, profileScore };
})(typeof window !== "undefined" ? window : globalThis);
