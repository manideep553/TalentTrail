(function (root) {
  const statuses = ["opened", "applied", "interview", "offer", "rejected"];
  const isApplied = record => statuses.includes(record?.status) && record.status !== "opened";
  function progress(records) {
    const totals = { saved:0, hidden:0, opened:0, applied:0, interview:0, offer:0, rejected:0 };
    for (const record of records) {
      if (record.saved) totals.saved += 1;
      if (record.hidden) totals.hidden += 1;
      if (statuses.includes(record.status)) totals[record.status] += 1;
    }
    return totals;
  }
  function postingKey(job) {
    try {
      const url = new URL(job.url);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
      url.hash = "";
      for (const key of [...url.searchParams.keys()]) if (/^utm_|^(trk|trackingId|refId)$/i.test(key)) url.searchParams.delete(key);
      url.searchParams.sort();
      return url.href;
    } catch { return ""; }
  }
  function cleanJob(input) {
    if (!input || typeof input !== "object" || !postingKey(input)) throw new Error("A valid job posting is required.");
    const job = {};
    for (const key of ["id", "providerId", "title", "company", "url", "source", "location", "workMode", "requiredExperience", "experienceDetails", "posted", "postedAt", "salary", "technologyGroup"]) {
      job[key] = typeof input[key] === "string" ? input[key].slice(0, key === "url" ? 4096 : 500) : "";
    }
    if (!job.title || !job.company) throw new Error("Job title and company are required.");
    job.roleDetails = typeof input.roleDetails === "string" ? input.roleDetails.slice(0, 60000) : "";
    if (Number.isFinite(input.profileMatch)) job.profileMatch = Math.max(0, Math.min(1, input.profileMatch));
    if (["lower", "current", "unspecified"].includes(input.experienceGroup)) job.experienceGroup = input.experienceGroup;
    if (Array.isArray(input.postingTechnologies)) job.postingTechnologies = input.postingTechnologies.filter(item=>item && typeof item.name === "string").slice(0,64)
      .map(item=>({name:item.name.slice(0,100),slug:String(item.slug || "").slice(0,100)}));
    if (typeof input.resumeVersionId === "string") job.resumeVersionId = input.resumeVersionId.slice(0,100);
    job.matchedSkills = Array.isArray(input.matchedSkills) ? input.matchedSkills.filter(item => typeof item === "string").slice(0, 30).map(item => item.slice(0, 100)) : [];
    if (input.assessment && typeof input.assessment === "object" && !Array.isArray(input.assessment)) {
      const assessment = {};
      for (const key of ["experience", "technologies", "role", "requirements"]) {
        const item = input.assessment[key];
        if (item && ["aligned", "gap", "unknown"].includes(item.status)) assessment[key] = { status:item.status,
          reason:String(item.reason || "").slice(0,700), jobEvidence:String(item.jobEvidence || "").slice(0,600), candidateEvidence:String(item.candidateEvidence || "").slice(0,600) };
      }
      assessment.technologyChecks = Array.isArray(input.assessment.technologyChecks) ? input.assessment.technologyChecks.filter(item => item && typeof item.matched === "boolean").slice(0,100).map(item => ({name:String(item.name || "").slice(0,100),matched:item.matched})) : [];
      job.assessment = assessment;
    }
    return job;
  }
  function mergeJobs(jobs, records) {
    const result = jobs.filter(job => !job.libraryJob);
    const keys = new Set(result.map(postingKey));
    for (const record of records.values()) if ((record.saved || record.hidden || isApplied(record)) && !keys.has(record.key)) {
      result.push({ ...record.job, matchedSkills: record.job.matchedSkills || [], libraryJob: true });
      keys.add(record.key);
    }
    return result;
  }
  const companyKey = value => typeof value === "string" ? value.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase() : "";
  function companySelection(value) {
    const companies=new Map();
    for(const name of Array.isArray(value) ? value : [value]) {
      const key=companyKey(name);
      if(key && !companies.has(key))companies.set(key,name.trim().replace(/\s+/g," "));
    }
    return [...companies.values()];
  }
  const companySearchKey = (companies,workMode="all") => JSON.stringify([companySelection(companies).map(companyKey).sort(),workMode]);
  function canLoadMore(search,companies=[],workMode="all") {
    if(search.resultLimitReached)return false;
    if(companySelection(companies).length && search.searchId)return search.companyContinuations?.[companySearchKey(companies,workMode)]!==false;
    return Boolean(search.hasMore);
  }
  function companyFacets(jobs) {
    const companies=new Map();
    for (const job of jobs) {
      const key=companyKey(job.company);
      if(!key)continue;
      const entry=companies.get(key) || {name:job.company.trim().replace(/\s+/g," "),count:0};
      entry.count++;
      companies.set(key,entry);
    }
    return [...companies.values()].sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:"base"}));
  }
  function filterJobs(jobs, records, view = "results", workMode = "all", companies = []) {
    const selectedCompanies=new Set(companySelection(companies).map(companyKey));
    return jobs.filter(job => {
      const state = records.get(postingKey(job));
      const visible = view === "applied" ? isApplied(state) : view === "hidden" ? state?.hidden : view === "saved" ? state?.saved && !state.hidden : !job.libraryJob && !state?.hidden;
      return visible && (workMode === "all" || job.workMode === workMode) && (!selectedCompanies.size || selectedCompanies.has(companyKey(job.company)));
    });
  }
  const api = { postingKey, cleanJob, statuses, isApplied, progress, mergeJobs, filterJobs, companyKey, companySelection, companySearchKey, canLoadMore, companyFacets };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.jobLibrary = api;
})(typeof window !== "undefined" ? window : globalThis);
