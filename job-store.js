// Job postings kept in our own database.
//
// Every posting the app has ever received is stored once by its job id. A search can then be
// answered from this store alone, with no outside job service.
const { randomUUID } = require("node:crypto");

// Fields worked out for one person's search. They are recalculated on every search, never stored.
const personal = ["id", "matchedSkills", "technologyGroup", "profileMatch", "companyPriority", "preferredCompany", "assessment", "experienceGroup", "reading", "posted"];
function cleanStoredJob(job) {
  if (!job || typeof job !== "object" || !job.providerId || !job.title || !/^https?:\/\//i.test(String(job.url || ""))) return null;
  const copy = { ...job };
  for (const key of personal) delete copy[key];
  return copy;
}

const generic = new Set(["developer", "engineer", "senior", "junior", "lead", "staff", "principal", "associate", "sr", "jr", "i", "ii", "iii", "iv", "the", "of", "and", "a", "an", "in", "for", "job"]);
const joined = text => String(text || "").toLowerCase().replace(/full[\s-]*stack/g, "fullstack").replace(/front[\s-]*end/g, "frontend").replace(/back[\s-]*end/g, "backend")
  .replace(/dev[\s-]*ops/g, "devops").replace(/\bsde\b/g, "software development engineer");
const words = text => joined(text).split(/[^a-z0-9+#.]+/).filter(Boolean);
// A posting matches a searched title when it shares a meaningful word with it, such as
// "frontend" or "software". A title made only of generic words matches any developer or engineer role.
function titleMatches(jobTitle, searched) {
  const have = new Set(words(jobTitle));
  return searched.some(title => {
    const wanted = words(title).filter(word => !generic.has(word));
    return wanted.length ? wanted.some(word => have.has(word)) : [...have].some(word => word === "developer" || word === "engineer");
  });
}
const mentions = (text, term) => new RegExp(`(^|[^a-z0-9])${String(term).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^a-z0-9])`, "i").test(text);

// rows: [{ job, countryCode }]. plan and geography are the same objects the search already builds.
function searchStoredJobs(rows, plan, geography, formatPosted = value => value) {
  const country = String(plan.countryCode || "").toUpperCase();
  const countryName = String(geography?.country || "").toLowerCase();
  const places = [plan.state, ...(plan.cities || [])].filter(Boolean).map(place => String(place).toLowerCase());
  const companies = (plan.companies || []).map(company => String(company).toLowerCase());
  const technologies = plan.technologies || [];
  const found = [];
  for (const { job, countryCode } of rows) {
    const location = String(job.location || "").toLowerCase();
    if (country && String(countryCode || "").toUpperCase() !== country && !(countryName && location.includes(countryName))) continue;
    if (places.length && !places.some(place => location.includes(place)) && job.workMode !== "Remote") continue;
    if (plan.remoteOnly && job.workMode !== "Remote") continue;
    if (companies.length && !companies.some(company => String(job.company || "").toLowerCase().includes(company))) continue;
    if (plan.titles?.length && !titleMatches(job.title, plan.titles)) continue;
    const text = `${job.title} ${job.roleDetails || ""} ${(job.postingTechnologies || []).map(item => item?.name).join(" ")}`;
    const group = !technologies.length ? "all" : technologies.some(term => mentions(text, term)) ? "matched" : (job.postingTechnologies || []).length ? "all" : "unspecified";
    found.push({ ...job, id: randomUUID(), matchedSkills: [], technologyGroup: group, posted: formatPosted(job.postedAt) });
  }
  return found.sort((a, b) => String(b.postedAt || "").localeCompare(String(a.postedAt || ""))).slice(0, 500);
}

module.exports = { cleanStoredJob, searchStoredJobs, titleMatches };
