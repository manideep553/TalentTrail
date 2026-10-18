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
      description: assessment ? `${aligned} of ${segments.length} checks aligned, ${gaps} gaps, ${unknown} unclear. This is AI-assessed alignment, not a hiring probability.` : "Resume match has not been assessed." };
  }
  const normalize = value => {
    const key=String(value || "").toLowerCase().replace(/[\s._-]/g, "");
    return key === "js" ? "javascript" : key === "ts" ? "typescript" : key === "python3" ? "python" : key.replace(/^(react|vue|node|angular)js$/, "$1");
  };
  function postedTime(job, now = Date.now()) {
    const date = Date.parse(job.postedAt);
    if (Number.isFinite(date)) return date <= now ? date : null;
    const days = /^(\d+)d ago$/.exec(job.posted || "");
    return days ? now-Number(days[1])*86400000 : job.posted === "Today" ? now : null;
  }
  const clamp = value => Number.isFinite(value) ? Math.max(0,Math.min(1,value)) : 0;
  const aligned = dimension => dimension?.status === "aligned" ? 1 : 0;
  function barScores(job) {
    const score=job.matchScore || {}, legacy=summarize(job.assessment);
    const technology=clamp(Number.isFinite(score.technologies) ? score.technologies : legacy.segments[1].value);
    const experience=clamp(Number.isFinite(score.experience) ? score.experience : legacy.segments[0].value);
    const other=Number.isFinite(score.other) ? clamp(score.other) : (experience+aligned(job.assessment?.role)+aligned(job.assessment?.requirements))/3;
    return {technology:Math.round(technology*100),other:Math.round(other*100)};
  }
  function matchScore(job, candidate = {}) {
    const experienceOptions = typeof module !== "undefined" && module.exports ? require("./experience-options") : root.experienceOptions;
    const technologyInput = typeof module !== "undefined" && module.exports ? require("./technology-input") : root.technologyInput;
    const minimum = experienceOptions.minimumYears(job.requiredExperience);
    const years = candidate.yearsOfExperience;
    const experience = minimum !== null && typeof years === "number" && Number.isFinite(years) && years >= 0
      ? Math.max(0, Math.min(1, 1-Math.max(0,minimum-years))) : 0;
    const selected = new Set(technologyInput.terms(candidate.technologies).map(normalize));
    const listed = Array.isArray(job.postingTechnologies) && job.postingTechnologies.length
      ? job.postingTechnologies.flatMap(item=>[item.name || item.slug]).filter(Boolean)
      : technologyInput.detect(job.roleDetails || "");
    const names = [...new Set(listed.map(normalize).filter(Boolean))];
    let technologyMatches = names.filter(name=>selected.has(name)).length;
    let technologies = names.length ? technologyMatches/names.length : 0;
    const checks = Array.isArray(job.assessment?.technologyChecks) ? job.assessment.technologyChecks.filter(item=>item.name && typeof item.matched === "boolean") : [];
    if (checks.length) {
      const unique = new Map(checks.map(item=>[normalize(item.name),item.matched]));
      technologyMatches = [...unique.values()].filter(Boolean).length;
      technologies = technologyMatches/unique.size;
    } else if (job.assessment?.technologies?.status === "gap") {technologies = 0;technologyMatches = 0;}
    const role=aligned(job.assessment?.role), requirements=aligned(job.assessment?.requirements);
    const other=(experience+role+requirements)/3;
    return {version:4, experience, technologies, technologyMatches, role, requirements, other,
      percentage:Math.round(100*(technologies+other)/2)};
  }
  function annotateJob(job, candidate, now) {
    job.matchScore = matchScore(job,candidate,now);
    job.profileMatch = job.matchScore.percentage/100;
    return job;
  }
  function profileScore(job, candidate) { return matchScore(job,candidate).percentage/100; }
  function percentage(job) {
    if (job.matchScore && job.matchScore.version !== 4) {
      const bars=barScores(job);
      return Math.round((bars.technology+bars.other)/2);
    }
    if (Number.isFinite(job.matchScore?.percentage)) return Math.max(0,Math.min(100,job.matchScore.percentage));
    if (Number.isFinite(job.profileMatch)) return Math.round(Math.max(0,Math.min(1,job.profileMatch))*100);
    const bars=barScores(job);
    return Math.round((bars.technology+bars.other)/2);
  }
  function rankJobs(jobs, mode = "best") {
    const experience = typeof module !== "undefined" && module.exports ? require("./experience-options") : root.experienceOptions;
    const years = job => experience?.minimumYears(job.requiredExperience) ?? Infinity;
    const priority = job => Number.isFinite(job.companyPriority) && job.companyPriority > 0 ? job.companyPriority : Infinity;
    const technology = job => job.matchScore?.technologies ?? summarize(job.assessment).segments[1].value;
    const matched = job => job.matchScore?.technologyMatches ?? technology(job);
    const byTechnology = (a,b) => matched(b)-matched(a) || technology(b)-technology(a);
    const now = Date.now();
    const byDate = (a,b,newest=false) => {
      const first=postedTime(a,now), second=postedTime(b,now);
      if (first === null || second === null) return first === second ? 0 : first === null ? 1 : -1;
      return newest ? second-first : first-second;
    };
    return [...jobs].sort((a, b) => (mode === "experience" ? years(a)-years(b) : mode === "oldest" ? byDate(a,b) : mode === "technology" ? byTechnology(a,b) : byDate(a,b,true))
      || byTechnology(a,b)
      || percentage(b)-percentage(a)
      || byDate(a,b,true)
      || (years(a) < years(b) ? -1 : years(a) > years(b) ? 1 : 0)
      || (priority(a) < priority(b) ? -1 : priority(a) > priority(b) ? 1 : 0));
  }
  const api = {summarize,rankJobs,profileScore,matchScore,annotateJob,percentage,barScores};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.fitMeter = api;
})(typeof window !== "undefined" ? window : globalThis);
