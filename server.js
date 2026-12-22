const http = require("http");
const fs = require("fs");
const path = require("path");
const { createAccounts } = require("./accounts");
const { parseCompanies, prioritizeJobs, companyMatches } = require("./company-preferences");
const { securityHeaders, createRateLimiter, readJsonBody, clientAddress } = require("./security");
const { postingUrl, contactEmail } = require("./safe-links");
const { searchLocations, resolveGeography } = require("./locations");
const { searchJobsPipeBatch, technologySearchPlans, technologyGroup, nextTechnologyPage } = require("./jobspipe");
const { candidateSnapshot, reviewJob } = require("./job-review");
const { createJobReader } = require("./job-reader");
const { createGroqRewriter } = require("./groq-rewriter");
const { cleanStoredJob, searchStoredJobs } = require("./job-store");
const { randomUUID } = require("node:crypto");
const { matches: experienceFits, group: experienceGroup, estimateLabel } = require("./experience-options");
const zlib = require("node:zlib");
const { createHash } = require("node:crypto");

const { rankJobs, profileScore } = require("./fit-meter");
const {hostingConfig,loadLocalEnv} = require("./hosting-config");
const {createBackupManager} = require("./backups");
const jobSearchSessions = new Map();
const maxSearchSessions = 100;
function rememberSearchSession(id, state) {
  if (!jobSearchSessions.has(id)) while (jobSearchSessions.size >= maxSearchSessions) jobSearchSessions.delete(jobSearchSessions.keys().next().value);
  jobSearchSessions.set(id, state);
}

const root = __dirname;
loadLocalEnv(root);
const config = hostingConfig();

const port = config.port;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".txt": "text/plain; charset=utf-8"
};

function sendJson(response, status, data) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(data));
}

function estimateExperienceLabel(job) {
  return estimateLabel([job.job_title, job.description].filter(Boolean).join(". "));
}

function formatPostedDate(value) {
  if (!value) return "Recently posted";
  const posted = new Date(value);
  if (Number.isNaN(posted.getTime())) return "Recently posted";
  const days = Math.max(0, Math.round((Date.now() - posted.getTime()) / 86400000));
  if (days === 0) return "Today";
  if (days === 1) return "1d ago";
  return `${days}d ago`;
}

function normalizeJobsPipeJob(job) {
  const requiredExperience = estimateExperienceLabel(job);
  const description = String(job.description || "");
  const sources = Array.isArray(job.sources) ? job.sources.filter(source => source && typeof source === "object") : [];
  const direct = sources.find(source => ["greenhouse", "workday", "ashby", "lever", "workable", "smartrecruiters", "recruitee", "personio"].includes(source.provider) && postingUrl(source.url));
  return {
    id: randomUUID(),
    providerId: String(job.id ?? ""),
    recruiterEmails: Array.isArray(job.recruiter_emails) ? [...new Map(job.recruiter_emails.map(contactEmail).filter(Boolean).map(email => [email.toLowerCase(), email])).values()].slice(0, 5) : [],
    title: job.job_title || "Untitled role",
    company: job.company || job.company_object?.name || "Company",
    source: direct?.provider || sources[0]?.provider || "JobsPipe",
    location: job.location || job.long_location || [job.normalized_city, job.state_code, job.country || job.country_code].filter(Boolean).join(", ") || (job.remote ? "Remote" : "Location not listed"),
    workMode: job.work_arrangement === "hybrid" || job.hybrid ? "Hybrid" : job.remote || job.work_arrangement === "remote" ? "Remote" : job.work_arrangement === "onsite" ? "On-site" : "Not specified",
    requiredExperience,
    matchedSkills: [],
    postingTechnologies: Array.isArray(job.technologies) ? job.technologies.filter(item => item && typeof item.name === "string").map(item => ({ name: item.name, slug: String(item.slug || ""), strength: String(item.strength || ""), confidence: String(item.confidence || "") })) : null,
    roleDetails: description || "No job description provided by the source.",
    roleDetailsLabel: "Job Description",
    experienceDetails: requiredExperience ? `Estimated requirement: ${requiredExperience}.` : "The posting does not state a minimum number of years.",
    posted: formatPostedDate(job.date_posted),
    postedAt: typeof job.date_posted === "string" ? job.date_posted : "",
    url: postingUrl(direct?.url) || postingUrl(job.url) || postingUrl(job.source_url) || sources.map(source => postingUrl(source.url)).find(Boolean),
    applyLabel: "Apply"
  };
}

function uniqueJobs(jobs) {
  const seen = new Set();
  return jobs.filter((job) => {
    const key = [job.title, job.company, job.url].join("|").toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}


function readJobsQuery(request) {
  const requestUrl = new URL(request.url, `http://${request.headers.host}`);
  const params = requestUrl.searchParams;
  return {
    customerId: params.get("customerId") || "",
    title: params.get("title") || "",
    titles: params.getAll("titles"),
    country: params.get("country") || "",
    countryCode: params.get("countryCode") || "",
    state: params.get("state") || "",
    stateCode: params.get("stateCode") || "",
    cities: JSON.parse(params.get("cities") || "[]"),
    location: params.get("location") || "",
    technologies: params.getAll("technologies"),
    skills: params.getAll("skills"),
    preferredCompanies: parseCompanies(params.getAll("preferredCompanies")),
    preferredCompaniesOnly: params.get("preferredCompaniesOnly") === "true",
    yearsOfExperience: params.get("yearsOfExperience") || "",
    resumeVersionId: params.get("resumeVersionId") || "",
    remoteOnly: params.get("remoteOnly") === "true"
  };
}

// Reviews compare the profile with the posting by rules, so they are instant and are recomputed
// whenever a search is loaded. Where a stored AI reading of the posting exists it supplies the
// posting's requirements; postings without one are queued to be read once in the background.
// By default a posting is queued when the page shows it (the page asks through /api/jobs/readings).
// AI_READ_AHEAD=1 also queues every posting a search returns, which keeps a small server busy for hours.
const readAhead = process.env.AI_READ_AHEAD === "1";
function reviewWithReadings(jobs, reviewer, { queue = readAhead, urgent = false } = {}) {
  const readings = jobReader.stored(jobs);
  const states = queue ? jobReader.request(jobs.filter(job => !readings.has(job.providerId)), { urgent }) : new Map();
  for (const job of jobs) {
    const reading = readings.get(job.providerId) || null;
    job.assessment = reviewJob(job, reviewer, reading);
    job.reading = reading ? "stored" : states.get(job.providerId) || (jobReader.enabled && !queue && job.providerId && String(job.roleDetails || "").trim() ? "pending" : "off");
  }
}
function searchReviewer(state) {
  const typed = Number(state.body?.yearsOfExperience);
  const fallbackYears = state.body?.yearsOfExperience !== "" && Number.isFinite(typed) ? typed : null;
  if (state.candidate) return { ...state.candidate, technologies: state.candidate.technologies || (state.body?.technologies || []).join(", "), yearsOfExperience: state.candidate.yearsOfExperience ?? fallbackYears };
  return { yearsOfExperience: fallbackYears, experienceSource: "experience", skills: "", technologies: (state.body?.technologies || []).join(", "),
    summary: "", experienceSummary: "", education: "", certifications: "", preferences: { roles: state.body?.titles || [] } };
}
function reviewJobs(state) {
  const shown = state.result?.jobs || [];
  if (!shown.length) return;
  state.result.aiReading = jobReader.enabled;
  reviewWithReadings(shown, searchReviewer(state));
  const reviewed = new Map(shown.map(job => [job.id, job]));
  for (const job of state.rawJobs || []) if (reviewed.has(job.id)) { job.assessment = reviewed.get(job.id).assessment; job.reading = reviewed.get(job.id).reading; }
}

function recoverSearchSession(request, token) {
  const user = accounts.currentUser(request);
  let state = jobSearchSessions.get(token);
  if (!state || state.expires < Date.now()) {
    const saved = accounts.getJobSearchById(request, token);
    if (!saved) return null;
    state = { ...saved.state, userId: user.id, result: saved.result };
    if (state.candidate && state.profile) state.candidate.preferences.roles = candidateSnapshot(state.profile).preferences.roles;
  }
  if (state.userId !== user.id) return null;
  if (state.body.customerId && (state.resumeVersionId || "default") !== accounts.getCustomer(request, state.body.customerId).resumeVersionId) return null;
  reviewJobs(state);
  state.expires = Date.now() + 30 * 60000;
  rememberSearchSession(token, state);
  return state;
}

// Used when no country is chosen: nothing is filtered by place.
const anywhere = { country: "", countryCode: "", state: "", stateCode: "", cities: [] };

// showAll lists every stored posting, whatever the profile says. It is what the page opens with.
async function handleJobs(request, response, { showAll = false } = {}) {
  const apiKey = process.env.JOBSPIPE_API_KEY;
  // JOB_SOURCE=database, or no JobsPipe key, answers searches from our own job table only.
  const storeOnly = process.env.JOB_SOURCE === "database" || !apiKey;
  const fromStore = storeOnly || showAll;
  if (showAll && !accounts.storedJobCount()) return sendJson(response, 200, { ok: true, storeOnly, jobs: [] });
  if (fromStore && !accounts.storedJobCount()) {
    sendJson(response, 503, { ok: false, jobs: [], error: "No job postings are stored yet. Import postings before searching." });
    return;
  }

  try {
    const user = accounts.currentUser(request);
    const token = new URL(request.url, `http://${request.headers.host}`).searchParams.get("continuation");
    for (const [id, cached] of jobSearchSessions) if (cached.expires < Date.now()) jobSearchSessions.delete(id);
    let state = token ? recoverSearchSession(request, token) : null;
    if (token && (!state || state.userId !== user.id)) {
      sendJson(response, 410, { ok: false, error: "This search has expired. Run Find jobs again." }); return;
    }
    // Never spend credits restarting page one when a cursor is already exhausted.
    if (token && !state.pending?.length && state.result) return sendJson(response, 200, state.result);
    const body = state?.body || readJobsQuery(request);
    if (showAll) Object.assign(body, { title: "", titles: [], country: "", countryCode: "", state: "", stateCode: "", cities: [], location: "", preferredCompaniesOnly: false, remoteOnly: false });
    const customer = body.customerId ? accounts.getCustomer(request, body.customerId) : null;
    if (body.resumeVersionId && body.resumeVersionId !== customer?.resumeVersionId) return sendJson(response, 409, {ok:false, error:"Selected resume changed. Reload before searching."});
    const profile = state?.profile || customer?.profile || {};
    const candidate = state?.candidate || (body.customerId ? candidateSnapshot(profile) : null);
    const geography = state?.geography || (fromStore && !body.country && !body.countryCode ? { ...anywhere } : resolveGeography(body));
    const typedYears = body.yearsOfExperience === "" || body.yearsOfExperience === "null" ? null : Number(body.yearsOfExperience);
    const targetYears = candidate?.yearsOfExperience ?? typedYears;
    // Our own table can be searched with any detail left blank: a blank detail filters nothing.
    const yearsKnown = targetYears !== null && Number.isFinite(targetYears) && targetYears >= 0;
    if (!yearsKnown && (!fromStore || targetYears !== null)) {
      return sendJson(response, 400, { ok: false, error: "Add dated experience or an experience override before searching." });
    }
    const preferredCompanies = body.preferredCompanies;
    const plans = state?.plans || technologySearchPlans(body, geography);
    const planIndex = state?.pending?.[0]?.planIndex || 0;
    const plan = fromStore ? { ...plans[planIndex], titles: body.titles } : plans[planIndex];
    const cursor = state?.pending?.[0]?.cursor || "";
    let page = { jobs: [], cursor: "", warning: "" };
    let fresh;
    let collected;
    if (fromStore) {
      // One pass over our own table answers the whole search, so there are no further pages.
      fresh = searchStoredJobs(accounts.storedJobs(), plan, geography, formatPostedDate);
      collected = { errors: [], continuations: [], companySearches: preferredCompanies.map(company => ({ company, completed: 1, failed: 0 })) };
    } else {
      try { page = await searchJobsPipeBatch(apiKey, plan, { cursor, limit:Math.min(200, 500 - (state?.rawJobs?.length || 0)) }); }
      catch (error) { error.status = error.upstreamStatus === 429 ? 429 : 502; throw error; }
      const accepted = page.jobs.map(job => ({ job, group: technologyGroup(job, plan) })).filter(item => item.group);
      collected = { errors: plan.technologyStage && plan.technologyStage !== "all" && page.jobs.some(job => !Array.isArray(job.technologies))
        ? ["JobsPipe omitted technology data for some postings; those postings could not be classified."] : [],
        continuations: nextTechnologyPage(plans, planIndex, page.cursor, cursor),
        companySearches: preferredCompanies.map(company => ({ company, completed: 1, failed: 0 })) };
      fresh = accepted.map(({ job, group }) => ({ ...normalizeJobsPipeJob(job), technologyGroup: group })).filter(job => job.url);
      // Everything received is kept in our own job table for later searches.
      try { accounts.storeJobs(fresh.map(cleanStoredJob).filter(Boolean), plan.countryCode); } catch (error) { console.error(`Could not store postings: ${error.message}`); }
    }
    const allRawJobs = uniqueJobs([...(state?.rawJobs || []), ...fresh]);
    const resultLimitReached = allRawJobs.length >= 500;
    const rawJobs = allRawJobs.slice(0, 500);
    const usedQuery = body.titles.length ? body.titles.join(" / ") : fromStore ? "All jobs" : String(body.title || "job");
    const queryErrors = collected.errors;
    if (page.warning) queryErrors.push(page.warning);

    if (!rawJobs.length && queryErrors.length) {
      sendJson(response, 502, {
        ok: false,
        jobs: [],
        error: queryErrors[0] || "JobsPipe did not return results."
      });
      return;
    }

    const scopedJobs = body.preferredCompaniesOnly ? rawJobs.filter(job => preferredCompanies.some(company => companyMatches(job.company, company))) : rawJobs;
    const strictJobs = showAll || !yearsKnown ? scopedJobs : scopedJobs.filter((job) => experienceFits(job.requiredExperience, targetYears));
    const relaxed = false;
    for (const job of strictJobs) {
      if (yearsKnown) job.experienceGroup = experienceGroup(job.requiredExperience, targetYears);
      job.profileMatch = profileScore(job, { ...(candidate || { technologies:body.technologies.join(",") }), yearsOfExperience: yearsKnown ? targetYears : undefined });
    }
    let jobs = rankJobs(prioritizeJobs(strictJobs, preferredCompanies), "best");
    const reviewer = candidate ? { ...candidate, yearsOfExperience: candidate.yearsOfExperience ?? targetYears, technologies: candidate.technologies || body.technologies.join(", ") } : { yearsOfExperience: targetYears, experienceSource: "experience", experiences: [], skills: "", technologies: body.technologies.join(", "),
      summary: "", experienceSummary: "", education: "", certifications: "", preferences: { roles: body.titles } };
    reviewWithReadings(jobs, reviewer);
    const reviewed = new Map(jobs.map(job => [job.id, job]));
    for (const job of rawJobs) if (reviewed.has(job.id)) { job.assessment = reviewed.get(job.id).assessment; job.reading = reviewed.get(job.id).reading; }
    jobs = rankJobs(jobs, "best");
    const summaries = new Map((state?.companySearches || []).map(item => [item.company, { ...item }]));
    for (const item of collected.companySearches) {
      const previous = summaries.get(item.company) || { company: item.company, completed: 0, failed: 0 };
      summaries.set(item.company, { company: item.company, completed: previous.completed + item.completed, failed: item.failed });
    }
    const searchToken = token || randomUUID();
    state = { userId: user.id, resumeVersionId:customer?.resumeVersionId || "default", candidate, profile, body, geography, plans, rawJobs, pending: resultLimitReached ? [] : collected.continuations, relaxed,
      companySearches: [...summaries.values()], expires: Date.now() + 30 * 60000 };
    if (!token) {
      const owned = [...jobSearchSessions.entries()].filter(([, cached]) => cached.userId === user.id);
      while (owned.length >= 5) jobSearchSessions.delete(owned.shift()[0]);
    }
    // The opening list is rebuilt each time, so it is kept only when AI readings may still arrive for it.
    if (!showAll || jobReader.enabled) rememberSearchSession(searchToken, state);

    const result = {
      ok: true,
      storeOnly,
      showAll,
      searchId: searchToken,
      query: usedQuery,
      experienceGroups: !yearsKnown ? undefined : { lower:{ min:0, max:targetYears, count:jobs.filter(job => job.experienceGroup === "lower").length }, current:{ min:targetYears, max:targetYears + 1, count:jobs.filter(job => job.experienceGroup === "current").length },
        unstated:{ count:jobs.filter(job => job.experienceGroup === "unstated").length } },
      technologyStage: plan.technologyStage || "all",
      technologyCounts: { matched: jobs.filter(job => job.technologyGroup === "matched").length, unspecified: jobs.filter(job => job.technologyGroup === "unspecified").length },
      geography,
      aiReading: jobReader.enabled,
      jobs,
      hasMore: state.pending.length > 0,
      continuation: state.pending.length ? searchToken : "",
      resultLimitReached,
      warning: queryErrors.length ? queryErrors[0] : "",
      companySearches: preferredCompanies.map(company => {
        const summary = summaries.get(company);
        const found = rawJobs.filter(job => companyMatches(job.company, company)).length;
        const count = jobs.filter(job => job.preferredCompany === company).length;
        return { company, count, found, excludedByExperience: Math.max(0, found - count),
          status: !summary || !summary.completed ? "failed" : summary.failed ? "partial" : "complete" };
      }),
      relaxedExperienceFilter: relaxed && rawJobs.length > strictJobs.length
    };
    state.result = result;
    if (body.customerId && !showAll) accounts.saveJobSearch(request, body.customerId, { state, result }, token || undefined);
    sendJson(response, 200, result);
  } catch (error) {
    sendJson(response, error.status || (error instanceof SyntaxError ? 400 : 500), { ok: false, jobs: [], error: error.status ? error.message : "Job search failed. Please check the selected locations and try again." });
  }
}

// The page asks about the postings it is showing. Those move to the front of the reading queue,
// and any reading that has arrived since comes back as an updated fit check.
function handleJobReadings(request, response) {
  try {
    const params = new URL(request.url, `http://${request.headers.host}`).searchParams;
    const state = recoverSearchSession(request, params.get("searchId") || "");
    if (!state) return sendJson(response, 410, { ok: false, error: "This search has expired. Run Find jobs again." });
    const wanted = new Set((params.get("ids") || "").split(",").filter(id => /^[a-f0-9-]{36}$/.test(id)).slice(0, 40));
    const jobs = (state.result?.jobs || []).filter(job => wanted.has(job.id));
    reviewWithReadings(jobs, searchReviewer(state), { queue: true, urgent: true });
    sendJson(response, 200, { ok: true, aiReading: jobReader.enabled, jobs: jobs.map(job => ({ id: job.id, reading: job.reading, assessment: job.assessment })) });
  } catch (error) {
    sendJson(response, error.status || 500, { ok: false, error: error.status ? error.message : "Unable to check job readings." });
  }
}

function handleSavedJobs(request, response) {
  try {
    const id = new URL(request.url, `http://${request.headers.host}`).searchParams.get("customerId");
    const saved = accounts.getJobSearch(request, id);
    if (!saved) return sendJson(response, 200, { ok: true, search: null });
    if ((saved.state.resumeVersionId || "default") !== accounts.getCustomer(request, id).resumeVersionId) return sendJson(response, 200, {ok:true, search:null});
    const state = { ...saved.state, result: saved.result, userId: accounts.currentUser(request).id, expires: Date.now() + 30 * 60000 };
    if (state.candidate && state.profile) state.candidate.preferences.roles = candidateSnapshot(state.profile).preferences.roles;
    reviewJobs(state);
    accounts.saveJobSearch(request, id, { state, result: state.result }, saved.result.searchId);
    rememberSearchSession(saved.result.searchId, state);
    sendJson(response, 200, { ok: true, search: saved.result, profile: state.profile });
  } catch (error) {
    sendJson(response, error.status || 500, { ok: false, error: error.status ? error.message : "Unable to restore saved jobs." });
  }
}

function serveStatic(request, response) {
  const requestUrl = new URL(request.url, `http://${request.headers.host}`);
  const rawPath = requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname;
  if (!["/index.html", "/launch.js", "/styles.css", "/app.js", "/portal.js", "/location-selectors.js", "/role-options.js", "/job-description.js", "/fit-meter.js", "/experience-options.js", "/job-pagination.js", "/job-library.js", "/company-preferences.js", "/safe-links.js", "/skill-terms.js", "/resume-tailor.js", "/resume-templates.js", "/on-device-ai.js", "/tailor-ui.js", "/resume-templates.css", "/third-party-notices.txt", "/lucide.min.js", "/pdf.min.js", "/pdf.worker.min.js", "/mammoth.browser.min.js"].includes(rawPath)) {
    response.writeHead(404);
    response.end("Not found");
    return;
  }
  const filePath = path.normalize(path.join(root, rawPath));
  if (!filePath.startsWith(root)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }
  fs.stat(filePath, (statError, stats) => {
    if (statError) { response.writeHead(404); response.end("Not found"); return; }
    let entry = staticCache.get(filePath);
    const send = () => {
      const headers = { "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream",
        // "no-cache" lets the browser keep a copy but revalidate it, so an edit is picked up at once.
        "Cache-Control": "no-cache", ETag: entry.etag, Vary: "Accept-Encoding" };
      if (request.headers["if-none-match"] === entry.etag) { response.writeHead(304, headers); response.end(); return; }
      const gzip = /\bgzip\b/.test(request.headers["accept-encoding"] || "");
      if (gzip) headers["Content-Encoding"] = "gzip";
      response.writeHead(200, headers);
      response.end(request.method === "HEAD" ? undefined : gzip ? entry.gzip : entry.raw);
    };
    if (entry && entry.mtimeMs === stats.mtimeMs && entry.size === stats.size) return send();
    fs.readFile(filePath, (error, content) => {
      if (error) { response.writeHead(404); response.end("Not found"); return; }
      entry = { mtimeMs: stats.mtimeMs, size: stats.size, raw: content, gzip: zlib.gzipSync(content),
        etag: `"${createHash("sha256").update(content).digest("hex").slice(0, 32)}"` };
      staticCache.set(filePath, entry);
      send();
    });
  });
}
const staticCache = new Map();

const accounts = createAccounts({
  directory: config.dataDir, sendJson, readJsonBody
});
const backups = createBackupManager({directory:config.backupDir,retention:config.backupRetention,intervalHours:config.backupHours,passphrase:config.backupPassphrase,
  backupDatabase:file=>accounts.backup(file),onError:()=>console.error("Database backup failed. Check persistent storage and backup permissions.")});
// Postings shipped with the app (seed-jobs.json) are loaded into our job table at start-up.
try {
  const seedFile = path.join(root, "seed-jobs.json");
  if (fs.existsSync(seedFile)) {
    const seed = JSON.parse(fs.readFileSync(seedFile, "utf8"));
    let loaded = 0;
    for (const group of Array.isArray(seed.groups) ? seed.groups : []) loaded += accounts.storeJobs((group.jobs || []).map(cleanStoredJob).filter(Boolean), group.countryCode);
    console.log(`Job table: ${accounts.storedJobCount()} postings (${loaded} checked from seed-jobs.json).`);
  }
} catch (error) { console.error(`seed-jobs.json could not be loaded: ${error.message}`); }
let jobReader;
try { jobReader = createJobReader({ store: accounts, log: message => console.error(message) }); }
catch (error) { console.error(`AI settings are not valid: ${error.message}`); process.exit(1); }
const rewriter = createGroqRewriter({ log: message => console.error(message) });
const allowRequest = createRateLimiter();
const allowAddress = createRateLimiter();
const activeRequests = new Set();

const server = http.createServer((request, response) => {
  securityHeaders(response);
  // A ceiling for any one address, so a script cannot tie up the server or scrape it.
  if (!allowAddress(clientAddress(request), 600, 60000)) {
    response.setHeader("Retry-After", "60");
    sendJson(response, 429, { ok: false, error: "Too many requests. Wait a minute and try again." }); return;
  }
  if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].includes(request.method)) {
    response.setHeader("Allow", "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS");
    sendJson(response, 405, { ok: false, error: "Method not allowed." }); return;
  }
  if (!config.allowedHosts.has(request.headers.host)) {
    sendJson(response, 403, { ok: false, error: "Host is not allowed." });
    return;
  }
  let requestUrl;
  try { requestUrl = new URL(request.url, `http://${request.headers.host}`); } catch {
    sendJson(response, 400, { ok: false, error: "Invalid request URL." }); return;
  }
  if (request.url.length > 8192) {
    sendJson(response, 414, { ok: false, error: "Request URL is too long." }); return;
  }
  try { accounts.checkOrigin(request); } catch (error) {
    sendJson(response, error.status, { ok: false, error: error.message }); return;
  }
  if (request.method === "OPTIONS") {
    sendJson(response, 200, { ok: true });
    return;
  }
  if (requestUrl.pathname === "/healthz" && request.method === "GET") {sendJson(response,200,{ok:true});return;}
  // Tells the "How we use AI" page what runs on this server. Holds nothing about any user.
  if (requestUrl.pathname === "/api/ai-info" && request.method === "GET") { sendJson(response, 200, { ok: true, jobReading: jobReader.enabled, model: jobReader.enabled ? jobReader.model : "", onlineRewording: rewriter.enabled }); return; }
  if (requestUrl.pathname.startsWith("/api/auth/") || requestUrl.pathname.startsWith("/api/customers") || requestUrl.pathname.startsWith("/api/employees")) {
    accounts.route(request, response, requestUrl.pathname);
    return;
  }
  if (requestUrl.pathname.startsWith("/api/")) {
    const user = accounts.currentUser(request);
    if (!user) {
      sendJson(response, 401, { ok: false, error: "Please sign in to continue." });
      return;
    }
    try { accounts.checkCsrf(request); } catch (error) {
      sendJson(response, error.status, { ok: false, error: error.message });
      return;
    }
    const expensive = requestUrl.pathname === "/api/jobs";
    if (expensive) {
      const key = `${user.id}:${requestUrl.pathname}`;
      if (activeRequests.has(key) || !allowRequest(key, 20, 600000)) {
        response.setHeader("Retry-After", "60");
        sendJson(response, 429, { ok: false, error: "Please wait before starting another search or extraction." }); return;
      }
      activeRequests.add(key);
      response.once("finish", () => activeRequests.delete(key));
      response.once("close", () => activeRequests.delete(key));
    }
  }
  if (requestUrl.pathname === "/api/ai/reword" && request.method === "POST") {
    readJsonBody(request).then(body => rewriter.reword(accounts.currentUser(request)?.id, body))
      .then(result => sendJson(response, 200, { ok: true, ...result }))
      .catch(error => sendJson(response, error.status || 500, { ok: false, error: error.status ? error.message : "The online AI did not finish. Your line is unchanged." }));
    return;
  }
  if (requestUrl.pathname === "/api/jobs/readings" && request.method === "GET") {
    handleJobReadings(request, response);
    return;
  }
  if (requestUrl.pathname === "/api/jobs/all" && request.method === "GET") {
    handleJobs(request, response, { showAll: true });
    return;
  }
  if (requestUrl.pathname === "/api/jobs/saved" && request.method === "GET") {
    handleSavedJobs(request, response);
    return;
  }
  if (requestUrl.pathname === "/api/jobs" && request.method === "GET") {
    handleJobs(request, response);
    return;
  }
  if (requestUrl.pathname === "/api/locations" && request.method === "GET") {
    try { sendJson(response, 200, searchLocations(requestUrl.searchParams)); }
    catch (error) { sendJson(response, error.status || 500, { ok: false, error: error.message }); }
    return;
  }
  if (requestUrl.pathname.startsWith("/api/")) { sendJson(response, 404, { ok: false, error: "Not found." }); return; }
  if (!["GET", "HEAD"].includes(request.method)) {
    response.setHeader("Allow", "GET, HEAD");
    sendJson(response, 405, { ok: false, error: "Method not allowed." }); return;
  }
  serveStatic(request, response);
});
// Limits that stop slow or hoarded connections from starving real visitors.
server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.keepAliveTimeout = 5000;
server.maxHeadersCount = 50;
server.maxRequestsPerSocket = 200;
server.maxConnections = 1000;
server.on("clientError", (error, socket) => { if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"); });
// A bug must not leave the server half-alive. Log it without request data, then let the
// service manager restart a clean process.
process.on("unhandledRejection", error => console.error(`Unhandled error: ${error?.message || error}`));
process.on("uncaughtException", error => { console.error(`Fatal error: ${error?.stack || error}`); process.exit(1); });
if (config.production && process.getuid?.() === 0) console.error("Warning: running as root. Run TalentTrail as its own unprivileged user.");

let shuttingDown=false;
async function shutdown() {
  if(shuttingDown)return;
  shuttingDown=true;
  server.close();
  await backups.stop();
  process.exit(0);
}
process.on("SIGINT",shutdown);
process.on("SIGTERM",shutdown);

async function startServer() {
  server.on("error", (error) => {
    console.error(`Server failed to start: ${error.message}`);
    process.exit(1);
  });
  server.listen(port, config.host, () => {
    backups.start();
    console.log(`TalentTrail running at http://127.0.0.1:${port}`);
  });
}

startServer();
