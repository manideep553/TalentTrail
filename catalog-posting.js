const { createHash } = require("node:crypto");
const { detect } = require("./technology-input");
const { Country, State } = require("country-state-city");
const { normalizeLocation } = require("./locations");

const fields = ["id", "job_title", "description", "company", "company_object", "sources", "url", "source_url", "location", "long_location",
  "normalized_city", "normalized_region", "state_code", "country", "country_code", "country_codes", "countries", "cities", "remote", "hybrid", "work_arrangement", "date_posted",
  "discovered_at", "last_seen_at", "verified_at", "status", "closed_at", "closed_reason", "technology_slugs", "technologies", "recruiter_emails",
  "salary_string", "salary_currency", "min_annual_salary", "max_annual_salary", "salary_source", "salary_type"];
const aliases = { js: "javascript", ts: "typescript", reactjs: "react", vuejs: "vue", angularjs: "angular", node: "nodejs", typescript: "typescript", python3: "python", postgres: "postgresql", k8s: "kubernetes", golang: "go", amazonwebservices: "aws", googlecloud: "gcp", github: "github" };
function technologyKey(value) {
  const key = String(value || "").toLowerCase().replace(/[^a-z0-9+#]/g, "");
  return aliases[key] || key;
}
function iso(value) {
  if (!value) return null;
  const text = String(value);
  const date = new Date(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(text) ? text.replace(" ", "T") + "Z" : text);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
function posting(job, country = "") {
  if (!job || typeof job !== "object" || !["string", "number"].includes(typeof job.id) || !String(job.id).trim()) throw new Error("JobsPipe returned a posting without a provider ID.");
  if (typeof job.id === "number" && !Number.isSafeInteger(job.id)) throw new Error("JobsPipe returned an unsafe numeric provider ID.");
  const raw = Object.fromEntries(fields.filter(key => Object.hasOwn(job, key)).map(key => [key, job[key]]));
  raw.id = String(job.id);
  const technologies = [...new Set([
    ...(Array.isArray(raw.technology_slugs) ? raw.technology_slugs : []),
    ...(Array.isArray(raw.technologies) ? raw.technologies.flatMap(item => [item?.name, item?.slug]) : []),
    ...detect(`${raw.job_title || ""} ${raw.description || ""}`)
  ].map(technologyKey).filter(Boolean))];
  const code = String(raw.country_code || "").toUpperCase();
  const countryCode = Country.getCountryByCode(code)?.isoCode || Country.getAllCountries().find(item => item.name.toLowerCase() === String(raw.country || "").toLowerCase())?.isoCode || country;
  const countries = [...new Set([countryCode,...(Array.isArray(raw.country_codes) ? raw.country_codes : [])].map(code=>String(code).toUpperCase()).filter(code=>Country.getCountryByCode(code)))];
  const state = State.getStatesOfCountry(countryCode).find(state=>[normalizeLocation(state.name),normalizeLocation(state.isoCode),normalizeLocation(`${countryCode}-${state.isoCode}`)].includes(normalizeLocation(raw.normalized_region || raw.state_code)));
  const company = typeof raw.company === "string" ? raw.company : String(raw.company_object?.name || "");
  const status = raw.status === "closed" || raw.closed_at ? "closed" : "active";
  return { id: raw.id, raw, technologies, country: countryCode, countries, title: String(raw.job_title || ""), company,
    city: normalizeLocation(raw.normalized_city || raw.cities?.[0] || ""), state: state?.isoCode || String(raw.state_code || ""), location: String(raw.long_location || raw.location || ""),
    remote: raw.remote === true || raw.work_arrangement === "remote", status, posted: iso(raw.date_posted), closed: iso(raw.closed_at),
    verified:iso(raw.verified_at || raw.last_seen_at),
    hash: createHash("sha256").update(JSON.stringify(raw)).digest("hex") };
}

module.exports = { posting, technologyKey, iso };
