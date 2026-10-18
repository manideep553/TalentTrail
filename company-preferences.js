(function (root) {
  function normalizeCompany(value) {
    return String(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
      .replace(/(?:\s+(?:incorporated|inc|limited|ltd|llc|corporation|corp|plc|private|pvt))+$/, "");
  }
  const aliases = [
    ["Amazon", "Amazon.com"],
    ["Meta", "Meta Platforms"],
    ["Tata Consultancy Services", "TCS"],
    ["International Business Machines", "IBM"],
    ["HCL Technologies", "HCLTech", "HCL Tech"],
    ["Ernst & Young", "EY", "Ernst and Young"],
    ["PricewaterhouseCoopers", "PwC"],
    ["Amazon Web Services", "AWS"]
  ];
  function companyIdentity(value) {
    let normalized = normalizeCompany(value);
    let previous;
    do {
      previous = normalized;
      normalized = normalizeCompany(normalized.replace(/\s+(?:india|united states|usa|us|united kingdom|uk|canada|australia|germany|singapore)$/, ""));
    } while (normalized !== previous);
    const group = aliases.find(names => names.some(name => normalizeCompany(name) === normalized));
    return group ? normalizeCompany(group[0]) : normalized;
  }
  function companyMatches(employer, preferred) {
    const actual = companyIdentity(employer);
    const expected = companyIdentity(preferred);
    return Boolean(actual && expected && actual === expected);
  }
  function companySearchName(value) {
    const identity = companyIdentity(value);
    return aliases.find(names => normalizeCompany(names[0]) === identity)?.[0] || String(value).trim();
  }
  function companySearchNames(value) {
    const identity = companyIdentity(value);
    const names = aliases.find(group => group.some(name => companyIdentity(name) === identity)) || [];
    return [...new Set([companySearchName(value), ...names, String(value).trim()])];
  }

  function parseCompanies(value) {
    const names = Array.isArray(value) ? value : String(value || "").split(/\r?\n/);
    const seen = new Set();
    return names.map(name => String(name).trim().slice(0, 100)).filter(name => {
      const normalized = companyIdentity(name);
      if (!normalized || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    }).slice(0, 5);
  }

  function prioritizeJobs(jobs, companies) {
    const priorities = parseCompanies(companies);
    return jobs.map(job => {
      const index = priorities.findIndex(name => companyMatches(job.company, name));
      return { ...job, companyPriority: index < 0 ? null : index + 1, preferredCompany: index < 0 ? "" : priorities[index] };
    }).sort((a, b) => (a.companyPriority ?? Infinity) - (b.companyPriority ?? Infinity));
  }

  const api = { parseCompanies, prioritizeJobs, companyMatches, companySearchName, companySearchNames };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.companyPreferences = api;
})(typeof window !== "undefined" ? window : globalThis);
