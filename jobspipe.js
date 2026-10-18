const { companySearchNames, parseCompanies } = require("./company-preferences");
const { searchAliases, searchTitles } = require("./role-options");
const { terms:technologyInputs } = require("./technology-input");

function technologyTerms(value = []) {
  const entries = technologyInputs(value);
  const seen = new Set();
  const terms = entries.filter(item => typeof item === "string").map(item => item.trim()).filter(item => {
    const key = item.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (terms.length > 32 || terms.some(item => item.length > 100)) throw Object.assign(new Error("Enter up to 32 technologies, with at most 100 characters each."), { status: 400 });
  const aliases = [
    ["JavaScript", "JS"], ["TypeScript", "Type Script"],
    ["React", "ReactJS", "React.js"], ["Vue", "VueJS", "Vue.js"],
    ["Node.js", "NodeJS", "Node JS"], ["Spring Boot", "SpringBoot"]
  ];
  return [...new Set(terms.flatMap(term => aliases.find(group => group.some(alias => alias.toLowerCase() === term.toLowerCase())) || [term]))];
}

function groupedSearchPlan(body, geography) {
  const titles = searchTitles([], body.titles?.length ? body.titles : [body.title || "job"]);
  if(!titles.length) throw Object.assign(new Error("Select a role or enter a short job title. Resume descriptions cannot be used as job titles."),{status:400});
  if (titles.length > 8) throw Object.assign(new Error("Choose up to 8 roles and job titles."), { status: 400 });
  const companies = parseCompanies(body.preferredCompanies);
  if (body.preferredCompaniesOnly && !companies.length) throw Object.assign(new Error("Add a preferred company first."), { status: 400 });
  return { titles, technologies: technologyTerms(body.technologies), countryCode: geography.countryCode, cities: geography.cities.map(city => city.name),
    state: geography.state, stateCode: geography.stateCode, remoteOnly: Boolean(body.remoteOnly),
    companies: body.preferredCompaniesOnly ? companies : [] };
}

function technologySearchPlans(body, geography) {
  const plan = { ...groupedSearchPlan(body, geography), enrichTechnologies: true };
  return plan.technologies.length
    ? [{ ...plan, technologyStage: "matched" }, { ...plan, technologyStage: "unspecified" }]
    : [{ ...plan, technologyStage: "all" }];
}

function technologyGroup(job, plan) {
  if (plan.technologyStage === "all" || !plan.technologyStage) return "all";
  if (!Array.isArray(job.technologies)) return null;
  if (plan.technologyStage === "unspecified") {
    return job.technologies.length === 0 && !(job.technology_slugs?.length) ? "unspecified" : null;
  }
  const normalized = value => String(value || "").toLowerCase().replace(/[\s.\-_]/g, "");
  const names = job.technologies.flatMap(item => [item?.name, item?.slug, ...(Array.isArray(item?.terms) ? item.terms : [])]).filter(Boolean).map(normalized);
  const text = `${job.job_title || ""} ${job.description || ""}`;
  const matches = plan.technologies.some(term => names.includes(normalized(term)) || new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i").test(text));
  return matches ? "matched" : null;
}

function nextTechnologyPage(plans, index, cursor, previousCursor = "") {
  if (cursor && cursor !== previousCursor) return [{ planIndex: index, cursor }];
  return index + 1 < plans.length ? [{ planIndex: index + 1, cursor: "" }] : [];
}

function searchFilters(plan, cursor = "", limit = 25) {
  const filters = { job_title_or: [...new Set((plan.titles || [plan.title]).flatMap(searchAliases))], job_country_code_or: [plan.countryCode.toUpperCase()], limit, status: "active", order_by:[{field:"posted_at",desc:true}] };
  if (plan.enrichTechnologies) filters.include_technologies = true;
  if (plan.technologyStage === "matched" && plan.technologies.length) filters.description_or = plan.technologies;
  if (plan.technologyStage === "unspecified" && plan.technologies.length) filters.description_not = plan.technologies;
  const companies = plan.companies || (plan.company ? [plan.company] : []);
  if (companies.length) filters.company_name_or = [...new Set(companies.flatMap(companySearchNames))];
  const cities = plan.cities || (plan.city ? [plan.city] : []);
  if (cities.length) filters.city_or = [...new Set(cities)];
  if (plan.state) {
    if (["US", "CA"].includes(plan.countryCode.toUpperCase()) && plan.stateCode) filters.region_or = [`${plan.countryCode.toUpperCase()}-${plan.stateCode}`];
    else filters.job_location_or = [plan.state];
  }
  if (plan.remoteOnly) filters.remote = true;
  if (cursor) filters.cursor = cursor;
  return filters;
}

async function searchJobsPipe(apiKey, plan, { cursor = "", limit = 25, deadline = Infinity } = {}, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl("https://api.jobspipe.dev/v1/jobs/search", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(Math.max(1,Math.min(30000,deadline-Date.now()))),
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(searchFilters(plan, cursor, limit))
    });
  } catch { throw new Error("JobsPipe could not be reached. Please try again shortly."); }
  if (!response.ok) {
    const message = [401, 403].includes(response.status) ? "JobsPipe authentication failed. Check the server API key and jobs:read permission."
      : response.status === 402 ? "JobsPipe credits are exhausted. Check your JobsPipe plan."
      : response.status === 429 ? "JobsPipe rate limit reached. Please wait before retrying."
      : response.status === 400 ? "JobsPipe rejected the search filters. Please check the selected role and location."
      : `JobsPipe request failed (${response.status}). Please try again.`;
    throw Object.assign(new Error(message), { upstreamStatus: response.status });
  }
  let data;
  try { data = await response.json(); } catch { throw new Error("JobsPipe returned an unreadable response."); }
  if (!Array.isArray(data.data)) throw new Error("JobsPipe returned an unexpected jobs response.");
  return { jobs: data.data.filter(job => job && typeof job === "object"), cursor: typeof data.metadata?.next_cursor === "string" ? data.metadata.next_cursor : "" };
}

async function searchJobsPipeBatch(apiKey, plan, { cursor = "", limit = 200, maxRequests = 8, deadline = Infinity } = {}, fetchImpl = fetch) {
  const jobs = [];
  const seen = new Set();
  let warning = "";
  for (let request = 0; request < Math.min(8, maxRequests) && jobs.length < limit; request += 1) {
    if (Date.now() >= deadline) {warning="Search time limit reached. More postings can be loaded from the next page.";break;}
    const previous = cursor;
    let page;
    try { page = await searchJobsPipe(apiKey, plan, { cursor, limit:limit - jobs.length, deadline }, fetchImpl); }
    catch (error) {
      if (!jobs.length) throw error;
      warning = `Partial batch loaded. ${error.message}`;
      break;
    }
    jobs.push(...page.jobs.slice(0, limit - jobs.length));
    cursor = page.cursor;
    if (!cursor || cursor === previous || seen.has(cursor)) { cursor = ""; break; }
    seen.add(cursor);
  }
  return { jobs, cursor, warning };
}

async function searchTechnologyBatch(apiKey, plans, {pending = null, limit = 400, deadline = Infinity} = {}, fetchImpl = fetch) {
  const work = pending || plans.map((_,planIndex)=>({planIndex,cursor:""}));
  if (!work.length) return {jobs:[],pending:[],warning:""};
  const portions = work.map((entry,index)=>({...entry,limit:Math.floor(limit/work.length)+(index < limit % work.length ? 1 : 0)}));
  const pages = await Promise.allSettled(portions.map(entry => entry.limit
    ? searchJobsPipeBatch(apiKey, plans[entry.planIndex], {...entry,deadline,maxRequests:Math.max(1,Math.floor(8/work.length))}, fetchImpl)
    : Promise.resolve(null)));
  const jobs = [], next = [], warnings = [], classificationWarnings = [];
  let successful = 0, scanned = 0;
  for (let index=0; index<pages.length; index++) {
    const entry=work[index], result=pages[index], plan=plans[entry.planIndex];
    if (result.status === "rejected") {warnings.push(result.reason.message);next.push(entry);continue;}
    if (!result.value) {next.push(entry);continue;}
    successful++;
    const page=result.value;
    scanned+=page.jobs.length;
    for (const job of page.jobs) {
      const group=technologyGroup(job,plan);
      if (group) jobs.push({job,group});
    }
    if (page.jobs.some(job=>!Array.isArray(job.technologies)) && plan.technologyStage !== "all") classificationWarnings.push("JobsPipe omitted technology data for some postings; those postings could not be classified.");
    if (page.warning) warnings.push(page.warning);
    if (page.cursor) next.push({...entry,cursor:page.cursor});
  }
  if (!successful) throw pages.find(result=>result.status === "rejected").reason;
  return {jobs,pending:next,scanned,warning:[...new Set(warnings)].join(" "),classificationWarning:[...new Set(classificationWarnings)].join(" ")};
}

module.exports = { groupedSearchPlan, technologySearchPlans, technologyGroup, nextTechnologyPage, searchFilters, searchJobsPipe, searchJobsPipeBatch, searchTechnologyBatch, technologyTerms };
