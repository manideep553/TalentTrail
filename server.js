const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { createAccounts } = require("./accounts");
const { parseCompanies, prioritizeJobs, companyMatches } = require("./company-preferences");
const { securityHeaders, createRateLimiter, readJsonBody, readRawBody } = require("./security");
const { postingUrl, contactEmail } = require("./safe-links");
const { searchLocations, resolveGeography } = require("./locations");
const { searchTechnologyBatch, technologySearchPlans, searchFilters } = require("./jobspipe");
const { collectMatchingJobs } = require("./job-search");
const { candidateSnapshot, assessJob, applyExperienceRule, generationOptions } = require("./job-fit");
const { randomUUID } = require("node:crypto");
const { matches: experienceFits, group: experienceGroup } = require("./experience-options");
const { assessmentKey } = require("./assessment-cache");
const { rankJobs, annotateJob } = require("./fit-meter");
const {hostingConfig,loadLocalEnv} = require("./hosting-config");
const {AIQueue} = require("./ai-queue");
const {ollamaFetch,keepAlive} = require("./ollama-client");
const {createBackupManager} = require("./backups");
const {createBilling} = require("./billing");
const {cleanJob,companyKey,companySelection,companySearchKey} = require("./job-library");
const {draftKey, tailorResume, resumeSourceKey} = require("./resume-tailor");
const {readUploadedPdfSummary}=require("./uploaded-resume");
const {confirmUses:confirmTechnologyUses}=require("./resume-technologies");
const {catalogConfig} = require("./catalog-config");
const {JobCatalog} = require("./job-catalog");
const {createCatalogWorker} = require("./catalog-sync");
const {verifyWebhook} = require("./catalog-provider");
const {isPlatformOwner} = require("./owner-stats");
const {technologyKey} = require("./catalog-posting");
const {salaryLabel} = require("./job-salary");
const jobSearchSessions = new Map();
const resumeDraftCache = new Map();

const root = __dirname;
loadLocalEnv(root);
const config = hostingConfig();
const catalogSettings = catalogConfig();
const catalog = catalogSettings.mode === "catalog" ? new JobCatalog(catalogSettings) : null;
let catalogReady = false;
let catalogRetryTimer;
const aiQueue = new AIQueue({concurrency:config.aiConcurrency,maxPending:config.aiQueueSize,waitMs:config.aiWaitMs});

const port = config.port;
const ollamaBase = config.ai.origin;
let managedOllamaProcess = null;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8"
};

function sendJson(response, status, data) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  response.end(JSON.stringify(data));
}

async function handleOllamaModels(response) {
  try {
    const ollamaResponse = await ollamaFetch(ollamaBase,"/api/tags");
    if (!ollamaResponse.ok) {
      sendJson(response, 502, { ok: false, models: [], error: "Ollama is not reachable." });
      return;
    }
    const data = await ollamaResponse.json();
    sendJson(response, 200, {
      ok: true,
      models: (data.models || []).map((model) => model.name).filter(Boolean),
      defaultModel: process.env.OLLAMA_MODEL || ""
    });
  } catch (error) {
    sendJson(response, 502, { ok: false, models: [], error: "Ollama is not reachable." });
  }
}

async function isOllamaReachable() {
  try {
    const response = await ollamaFetch(ollamaBase,"/api/tags");
    return response.ok;
  } catch (error) {
    return false;
  }
}

function canAutoStartOllama() {
  if (config.production) return false;
  if (process.env.AUTO_START_OLLAMA === "0") return false;
  try {
    const url = new URL(ollamaBase);
    return ["127.0.0.1", "localhost", "::1"].includes(url.hostname);
  } catch (error) {
    return false;
  }
}

function buildOllamaEnv() {
  const url = new URL(ollamaBase);
  const host = url.hostname === "localhost" ? "127.0.0.1" : url.hostname;
  return {
    ...process.env,
    OLLAMA_HOST: `${host}:${url.port || "11434"}`,
    OLLAMA_MAX_LOADED_MODELS: process.env.OLLAMA_MAX_LOADED_MODELS || "1",
    OLLAMA_NUM_PARALLEL: process.env.OLLAMA_NUM_PARALLEL || "1"
  };
}

async function startOllamaIfNeeded() {
  if (!canAutoStartOllama()) return;
  if (await isOllamaReachable()) {
    console.log(`Ollama is already running at ${ollamaBase}`);
    return;
  }

  console.log("Starting Ollama...");
  managedOllamaProcess = spawn("ollama", ["serve"], {
    env: buildOllamaEnv(),
    stdio: ["ignore", "pipe", "pipe"]
  });

  managedOllamaProcess.stdout.on("data", (chunk) => {
    const message = chunk.toString().trim();
    if (message) console.log(`[ollama] ${message}`);
  });
  managedOllamaProcess.stderr.on("data", (chunk) => {
    const message = chunk.toString().trim();
    if (message) console.error(`[ollama] ${message}`);
  });
  managedOllamaProcess.on("error", () => {
    console.error("Could not start Ollama. Install it and make sure the `ollama` command is available.");
  });

  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (await isOllamaReachable()) {
      console.log(`Ollama is ready at ${ollamaBase}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  console.warn("Ollama did not respond yet. The app will still start, and resume autofill will work once Ollama is ready.");
}

async function handleOllamaExtract(request, response) {
  try {
    const body = await readJsonBody(request);
    const model = String(process.env.OLLAMA_MODEL || body.model || "").trim();
    const prompt = String(body.prompt || "").trim();
    if (!model || !prompt) {
      sendJson(response, 400, { ok: false, error: "Model and prompt are required." });
      return;
    }
    const {ollamaResponse,data} = await aiQueue.run(async()=>{
      if (!accounts.currentUser(request)) throw Object.assign(new Error("Please sign in to continue."),{status:401});
      const ollamaResponse = await ollamaFetch(ollamaBase,"/api/generate", {
      signal: AbortSignal.timeout(120000),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt,
        keep_alive: keepAlive(),
        stream: false,
        think: false,
        format: "json",
        options: { ...generationOptions(prompt,2400), temperature: 0.1 }
      })
      });
      return {ollamaResponse,data:await ollamaResponse.json()};
    });
    if (!ollamaResponse.ok) {
      sendJson(response, 502, { ok: false, error: "AI generation failed. Check the server's AI configuration." });
      return;
    }
    sendJson(response, 200, { ok: true, response: data.response || "" });
  } catch (error) {
    sendJson(response, error.status || 502, { ok: false, error: error.status ? error.message : "Resume extraction is unavailable. Please try again." });
  }
}


function estimateExperienceLabel(job) {
  const text = [
    job.job_title,
    job.description
  ].filter(Boolean).join(" ");
  const range = text.match(/\b(\d{1,2})\s*(?:\+|-\s*(\d{1,2}))?\s*(?:years?|yrs?)\b/i);
  if (!range) return "";
  return range[2] ? `${range[1]}-${range[2]} YOE` : `${range[1]}+ YOE`;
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
    id: job.catalogId || randomUUID(),
    providerId: String(job.id ?? ""),
    recruiterEmails: Array.isArray(job.recruiter_emails) ? [...new Map(job.recruiter_emails.map(contactEmail).filter(Boolean).map(email => [email.toLowerCase(), email])).values()].slice(0, 5) : [],
    title: job.job_title || "Untitled role",
    company: job.company || job.company_object?.name || "Company",
    source: direct?.provider || sources[0]?.provider || "JobsPipe",
    location: job.location || job.long_location || [job.normalized_city, job.state_code, job.country || job.country_code].filter(Boolean).join(", ") || (job.remote ? "Remote" : "Location not listed"),
    workMode: job.work_arrangement === "hybrid" || job.hybrid ? "Hybrid" : job.remote || job.work_arrangement === "remote" ? "Remote" : job.work_arrangement === "onsite" ? "On-site" : "Not specified",
    requiredExperience,
    matchedSkills: [],
    postingTechnologies: Array.isArray(job.technologies) ? job.technologies.filter(item => item && typeof item.name === "string").map(item => ({ name: item.name, slug: String(item.slug || ""), strength: String(item.strength || ""), confidence: String(item.confidence || "") }))
      : job.catalogId && Array.isArray(job.technology_slugs) ? job.technology_slugs.map(name=>({name,slug:technologyKey(name),strength:"",confidence:""})) : null,
    roleDetails: description || "No job description provided by the source.",
    roleDetailsLabel: "Job Description",
    experienceDetails: requiredExperience ? `Estimated requirement: ${requiredExperience}.` : "Experience requirement was not clearly listed.",
    posted: formatPostedDate(job.date_posted),
    postedAt: typeof job.date_posted === "string" ? job.date_posted : "",
    salary: salaryLabel(job),
    url: postingUrl(direct?.url) || postingUrl(job.url) || postingUrl(job.source_url) || sources.map(source => postingUrl(source.url)).find(Boolean),
    applyLabel: "Apply"
  };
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
    profileRevision:params.get("profileRevision"),
    remoteOnly: params.get("remoteOnly") === "true"
  };
}

function updateSavedExperience(state) {
  const candidate = {...state.candidate,yearsOfExperience:state.candidate?.yearsOfExperience ?? Number(state.body?.yearsOfExperience),technologies:state.candidate?.technologies || state.body?.technologies?.join(",") || ""};
  for (const job of [...(state.rawJobs || []), ...(state.result?.jobs || [])]) {
    if (job.assessment?.cacheKey && job.assessment.cacheKey !== assessmentKey(job, state.candidate, process.env.OLLAMA_MODEL || "auto", ollamaBase)) {
      delete job.assessment;
    }
    if (job.assessment) applyExperienceRule(job.assessment, job, state.candidate);
    annotateJob(job,candidate);
  }
  if (state.result) {
    const companies=state.body?.preferredCompanies || [];
    const scoped=(state.rawJobs || state.result.jobs).filter(job=>!state.body?.preferredCompaniesOnly || companies.some(company=>companyMatches(job.company,company)));
    const eligible=scoped.filter(job=>experienceFits(job.requiredExperience,candidate.yearsOfExperience));
    eligible.forEach(job=>{job.experienceGroup=experienceGroup(job.requiredExperience,candidate.yearsOfExperience);});
    state.result.jobs=rankJobs(prioritizeJobs(eligible,companies),"best");
    state.result.includeUnspecifiedExperience=true;
    state.result.experienceGroups=experienceGroups(eligible,candidate.yearsOfExperience);
    state.result.technologyCounts={matched:eligible.filter(job=>job.technologyGroup==="matched").length,unspecified:eligible.filter(job=>job.technologyGroup==="unspecified").length};
    state.result.companySearches=(state.result.companySearches || []).map(item=>{
      const found=scoped.filter(job=>companyMatches(job.company,item.company)).length;
      const count=eligible.filter(job=>companyMatches(job.company,item.company)).length;
      return {...item,found,count,excludedByExperience:found-count};
    });
  }
}

function experienceGroups(jobs,years) {
  return {lower:{min:Math.max(0,years-1),max:years,count:jobs.filter(job=>job.experienceGroup==="lower").length},
    current:{min:years,max:years+1,count:jobs.filter(job=>job.experienceGroup==="current").length},
    unspecified:{count:jobs.filter(job=>job.experienceGroup==="unspecified").length}};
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
  updateSavedExperience(state);
  state.expires = Date.now() + 30 * 60000;
  if (jobSearchSessions.size >= 20 && !jobSearchSessions.has(token)) jobSearchSessions.delete(jobSearchSessions.keys().next().value);
  jobSearchSessions.set(token, state);
  return state;
}

async function handleJobs(request, response) {
  let quotaReservation=null;
  const apiKey = process.env.JOBSPIPE_API_KEY;
  if (catalog && !catalogReady) return sendJson(response,503,{ok:false,jobs:[],error:"The shared job database is unavailable. No paid search was started."});
  if (!catalog && !apiKey) {
    sendJson(response, 503, { ok: false, jobs: [], error: "JobsPipe API key is not configured." });
    return;
  }

  try {
    const user = accounts.currentUser(request);
    const params=new URL(request.url, `http://${request.headers.host}`).searchParams;
    const token = params.get("continuation");
    for (const [id, cached] of jobSearchSessions) if (cached.expires < Date.now()) jobSearchSessions.delete(id);
    let state = token ? recoverSearchSession(request, token) : null;
    if (token && (!state || state.userId !== user.id)) {
      sendJson(response, 410, { ok: false, error: "This search has expired. Run Find jobs again." }); return;
    }
    if (state && (state.source || "live") !== catalogSettings.mode) return sendJson(response,410,{ok:false,error:"Job search storage has changed. Click Find jobs to start a catalog search."});
    if (state?.source === "catalog") await refreshCatalogState(state);
    const companyValues=params.getAll("companies"),workMode=params.get("workMode") || "all";
    if(companyValues.length && (!token || companyValues.length>2000 || companyValues.some(name=>!companyKey(name) || name.length>500) || !["all","Remote","Hybrid","On-site"].includes(workMode)))return sendJson(response,400,{ok:false,error:"Invalid company continuation. Select companies from the loaded results."});
    const companies=companySelection(companyValues),scopeKey=companies.length ? companySearchKey(companies,workMode) : "";
    if(scopeKey && companies.some(name=>!state.result.jobs.some(job=>companyKey(job.company)===companyKey(name))))return sendJson(response,400,{ok:false,error:"Select companies from the loaded results before fetching more jobs."});
    const companyBatches={...state?.companyBatches},companyBatch=companyBatches[scopeKey];
    // Exhausted cursors stay exhausted; company searches have independent cursors.
    if(token && state.result && (state.result.resultLimitReached || (scopeKey ? companyBatch && !companyBatch.pending.length : !state.pending?.length)))return sendJson(response,200,state.result);
    const body = state?.body || readJobsQuery(request);
    const customer = body.customerId ? accounts.getCustomer(request, body.customerId) : null;
    if(!token && body.profileRevision!==null && body.profileRevision!==undefined) {
      if(!/^\d+$/.test(body.profileRevision) || !customer) return sendJson(response,400,{ok:false,error:"Invalid profile revision. Save the profile and retry."});
      if(Number(body.profileRevision)!==customer.revision) return sendJson(response,409,{ok:false,error:"Profile changed before the search started. Click Find jobs again to use the latest details."});
    }
    if (body.resumeVersionId && body.resumeVersionId !== customer?.resumeVersionId) return sendJson(response, 409, {ok:false, error:"Selected resume changed. Reload before searching."});
    const profile = state?.profile || customer?.profile || {};
    const candidate = state?.candidate || (body.customerId ? candidateSnapshot(profile) : null);
    const geography = state?.geography || resolveGeography(body);
    const targetYears = candidate?.yearsOfExperience ?? (body.yearsOfExperience !== "" ? Number(body.yearsOfExperience) : null);
    if (targetYears === null || !Number.isFinite(targetYears) || targetYears < 0) {
      return sendJson(response, 400, { ok: false, error: "Add dated experience or an experience override before searching." });
    }
    const preferredCompanies = body.preferredCompanies;
    const plans = state?.plans || technologySearchPlans(body, geography);
    const catalogCutoff = state?.catalogCutoff || new Date().toISOString();
    const requestPlans=scopeKey ? plans.map(plan=>({...plan,companies,remoteOnly:plan.remoteOnly || workMode==="Remote"})) : plans;
    let pending = scopeKey ? companyBatch?.pending || requestPlans.map((_,planIndex)=>({planIndex,cursor:""})) : state?.pending || plans.map((_,planIndex)=>({planIndex,cursor:""}));
    if (state && state.pipelineVersion !== 2 && state.result?.technologyStage === "matched" && !pending.some(entry=>entry.planIndex===1) && plans[1]) pending=[...pending,{planIndex:1,cursor:""}];
    let page;
    quotaReservation=billing.reserve(user);
    const selectedKeys=new Set(companies.map(companyKey));
    const eligible=job=>experienceFits(job.requiredExperience,targetYears) && (!body.preferredCompaniesOnly || preferredCompanies.some(company=>companyMatches(job.company,company))) &&
      (!scopeKey || (selectedKeys.has(companyKey(job.company)) && (workMode==="all" || job.workMode===workMode)));
    const previousCount=(state?.rawJobs || []).filter(eligible).length;
    try { page = await accounts.businessSearchBatch(request,fetchCachedPage=>collectMatchingJobs({
      initial:state?.rawJobs || [],pending,eligible,...(scopeKey ? {target:50,batchSize:50,maxRounds:40,accept:job=>selectedKeys.has(companyKey(job.company)) && (workMode==="all" || job.workMode===workMode)} : {}),
      normalize:({job,group})=>({...normalizeJobsPipeJob(job),technologyGroup:group}),
      fetchPage:(entries,batchLimit,deadline)=>fetchCachedPage({provider:catalog ? "shared-catalog-v1" : "jobspipe-merged-v3",...(catalog ? {catalogCutoff} : {}),filters:entries.map(entry=>searchFilters(requestPlans[entry.planIndex],entry.cursor,Math.floor(batchLimit/entries.length))),batchLimit},
        ()=>catalog ? catalog.searchBatch(requestPlans,{pending:entries,limit:batchLimit,cutoff:catalogCutoff}) : searchTechnologyBatch(apiKey,requestPlans,{pending:entries,limit:batchLimit,deadline}))
    })); }
    catch (error) { error.status = error.status || (error.upstreamStatus === 429 ? 429 : 502); throw error; }
    const collected = { errors:[],
      continuations:page.pending,
      companySearches: preferredCompanies.map(company => ({ company, completed: 1, failed: 0 })) };
    let rawJobs = page.jobs;
    if (catalog) {
      const active = await catalog.activeIds(rawJobs.map(job=>job.providerId));
      rawJobs = rawJobs.filter(job=>active.has(job.providerId));
    }
    const resultLimitReached = rawJobs.length >= 2000;
    if(scopeKey)companyBatches[scopeKey]={pending:resultLimitReached ? [] : page.pending};
    const usedQuery = body.titles.length ? body.titles.join(" / ") : String(body.title || "job");
    const queryErrors = collected.errors;
    if (page.warning) queryErrors.push(page.warning);

    if (!rawJobs.length && queryErrors.length) {
      billing.finish(quotaReservation,false);
      sendJson(response, 502, {
        ok: false,
        jobs: [],
        error: queryErrors[0] || "JobsPipe did not return results."
      });
      return;
    }

    const scopedJobs = body.preferredCompaniesOnly ? rawJobs.filter(job => preferredCompanies.some(company => companyMatches(job.company, company))) : rawJobs;
    const strictJobs = scopedJobs.filter((job) => experienceFits(job.requiredExperience, targetYears));
    const scoringCandidate = {...candidate,technologies:candidate?.technologies || plans[0].technologies.join(","),yearsOfExperience:targetYears};
    const relaxed = false;
    for (const job of strictJobs) {
      job.experienceGroup = experienceGroup(job.requiredExperience, targetYears);
      annotateJob(job,scoringCandidate);
    }
    let jobs = rankJobs(prioritizeJobs(strictJobs, preferredCompanies), "best");
    if (body.customerId && candidate) {
      const keys = new Map(rawJobs.map(job => [job, assessmentKey(job, candidate, process.env.OLLAMA_MODEL || "auto", ollamaBase)]));
      const assessments = accounts.getAssessments(request, body.customerId, [...keys.values()]);
      for (const job of rawJobs) {
        const cached = assessments.get(keys.get(job));
        if (job.assessment?.cacheKey && job.assessment.cacheKey !== keys.get(job)) delete job.assessment;
        if (cached) job.assessment = cached;
      }
      const originals = new Map(rawJobs.map(job => [job.id, job]));
      for (const job of jobs) {
        const original = originals.get(job.id);
        if (original?.assessment) job.assessment = original.assessment;
      }
    }
    jobs.forEach(job=>annotateJob(job,scoringCandidate));
    jobs = rankJobs(jobs, "best");
    const summaries = new Map((state?.companySearches || []).map(item => [item.company, { ...item }]));
    for (const item of collected.companySearches) {
      const previous = summaries.get(item.company) || { company: item.company, completed: 0, failed: 0 };
      summaries.set(item.company, { company: item.company, completed: previous.completed + item.completed, failed: item.failed });
    }
    const searchToken = token || randomUUID();
    const broadPending=scopeKey ? state.pending : collected.continuations;
    state = { pipelineVersion:2,source:catalogSettings.mode,...(catalog ? {catalogCutoff} : {}),userId: user.id, resumeVersionId:customer?.resumeVersionId || "default", candidate, profile, body, geography, plans, rawJobs, pending: resultLimitReached ? [] : broadPending, relaxed,
      ...(Object.keys(companyBatches).length ? {companyBatches} : {}),
      companySearches: [...summaries.values()], expires: Date.now() + 30 * 60000 };
    if (!token) {
      const owned = [...jobSearchSessions.entries()].filter(([, cached]) => cached.userId === user.id);
      while (owned.length >= 5) jobSearchSessions.delete(owned.shift()[0]);
    }
    if (jobSearchSessions.size >= 20 && !jobSearchSessions.has(searchToken)) jobSearchSessions.delete(jobSearchSessions.keys().next().value);
    jobSearchSessions.set(searchToken, state);

    const result = {
      ok: true,
      ...(catalog ? {source:"catalog"} : {}),
      searchId: searchToken,
      query: usedQuery,
      matchCandidate:{yearsOfExperience:targetYears,technologies:scoringCandidate.technologies},
      experienceRange: { min:Math.max(0, targetYears - 1), max:targetYears + 1 },
      includeUnspecifiedExperience:true,
      experienceGroups:experienceGroups(jobs,targetYears),
      technologyStage: plans.length > 1 ? "combined" : "all",
      technologyCounts: { matched: jobs.filter(job => job.technologyGroup === "matched").length, unspecified: jobs.filter(job => job.technologyGroup === "unspecified").length },
      geography,
      jobs,
      hasMore: state.pending.length > 0,
      continuation: state.pending.length ? searchToken : "",
      ...(Object.keys(companyBatches).length ? {companyContinuations:Object.fromEntries(Object.entries(companyBatches).map(([key,batch])=>[key,Boolean(batch.pending.length) && !resultLimitReached]))} : {}),
      ...(scopeKey ? {companyBatch:{companies,workMode,target:50,added:rawJobs.filter(eligible).length-previousCount,hasMore:companyBatches[scopeKey].pending.length>0}} : {}),
      resultLimitReached,
      warning: queryErrors.length ? queryErrors[0] : catalog && !jobs.length ? "No matching jobs are stored yet. Shared collection runs in the background when enabled; no paid per-customer search was made." : "",
      companySearches: preferredCompanies.map(company => {
        const summary = summaries.get(company);
        const found = rawJobs.filter(job => companyMatches(job.company, company)).length;
        const count = jobs.filter(job => job.preferredCompany === company).length;
        return { company, count, found, excludedByExperience: found - count,
          status: !summary || !summary.completed ? "failed" : summary.failed ? "partial" : "complete" };
      }),
      relaxedExperienceFilter: relaxed && rawJobs.length > strictJobs.length
    };
    state.result = result;
    if (body.customerId) accounts.saveJobSearch(request, body.customerId, { state, result }, token || undefined);
    if (body.customerId) accounts.recordBusinessWork(request,body.customerId,"search");
    billing.finish(quotaReservation,true);
    sendJson(response, 200, result);
  } catch (error) {
    billing.finish(quotaReservation,false);
    sendJson(response, error.status || (error instanceof SyntaxError ? 400 : 500), { ok: false, jobs: [], error: error.status ? error.message : "Job search failed. Please check the selected locations and try again." });
  }
}

async function refreshCatalogState(state) {
  if (!catalog || !catalogReady) throw Object.assign(new Error("The shared job database is unavailable."),{status:503});
  const active = await catalog.activeIds((state.rawJobs || []).map(job=>job.providerId));
  state.rawJobs = (state.rawJobs || []).filter(job=>active.has(job.providerId));
  if (state.result) state.result.jobs = state.result.jobs.filter(job=>active.has(job.providerId));
  updateSavedExperience(state);
}

async function handleSavedJobs(request, response) {
  try {
    const id = new URL(request.url, `http://${request.headers.host}`).searchParams.get("customerId");
    const saved = accounts.getJobSearch(request, id);
    if (!saved) return sendJson(response, 200, { ok: true, search: null });
    if ((saved.state.resumeVersionId || "default") !== accounts.getCustomer(request, id).resumeVersionId) return sendJson(response, 200, {ok:true, search:null});
    const state = { ...saved.state, result: saved.result, userId: accounts.currentUser(request).id, expires: Date.now() + 30 * 60000 };
    if (state.source === "catalog") await refreshCatalogState(state);
    if (state.candidate && state.profile) state.candidate.preferences.roles = candidateSnapshot(state.profile).preferences.roles;
    updateSavedExperience(state);
    accounts.saveJobSearch(request, id, { state, result: state.result }, saved.result.searchId);
    if (jobSearchSessions.size >= 20) jobSearchSessions.delete(jobSearchSessions.keys().next().value);
    jobSearchSessions.set(saved.result.searchId, state);
    sendJson(response, 200, { ok: true, search: saved.result, profile: state.profile });
  } catch (error) {
    sendJson(response, error.status || 500, { ok: false, error: error.status ? error.message : "Unable to restore saved jobs." });
  }
}

async function handleJobFit(request, response) {
  try {
    const { searchId, jobId } = await readJsonBody(request);
    const state = jobSearchSessions.get(searchId);
    if (!state || state.expires < Date.now() || state.userId !== accounts.currentUser(request).id) {
      return sendJson(response, 410, { ok: false, error: "Search expired. Find jobs again." });
    }
    // Recheck ownership in case the customer was removed after the search.
    if (state.body.customerId && (state.resumeVersionId || "default") !== accounts.getCustomer(request, state.body.customerId).resumeVersionId) {
      return sendJson(response, 410, {ok:false, error:"Selected resume changed. Find jobs again before assessing fit."});
    }
    const job = state.rawJobs.find(item => item.id === jobId);
    if (!job || !state.candidate) return sendJson(response, 400, { ok: false, error: "Save a customer profile and search again before assessing fit." });
    const key = assessmentKey(job, state.candidate, process.env.OLLAMA_MODEL || "auto", ollamaBase);
    if (job.assessment?.cacheKey !== key) {
      const cached = state.body.customerId ? accounts.getAssessment(request, state.body.customerId, key) : null;
      job.assessment = cached || { ...await aiQueue.run(async()=>{
        const active=accounts.currentUser(request);
        if (!active) throw Object.assign(new Error("Please sign in to continue."),{status:401});
        if (state.body.customerId && accounts.getCustomer(request,state.body.customerId).resumeVersionId !== (state.resumeVersionId || "default")) throw Object.assign(new Error("Selected resume changed. Search again."),{status:410});
        return assessJob(ollamaBase,job,state.candidate);
      },{key:`${state.body.customerId || state.userId}:${key}`}), cacheKey: key };
      if (!cached && state.body.customerId) accounts.saveAssessment(request, state.body.customerId, key, job.assessment);
      if (state.result) {
        const resultJob = state.result.jobs.find(item => item.id === jobId);
        annotateJob(job,{...state.candidate,yearsOfExperience:state.candidate.yearsOfExperience ?? Number(state.body.yearsOfExperience)});
        if (resultJob) Object.assign(resultJob,{assessment:job.assessment,matchScore:job.matchScore,profileMatch:job.profileMatch});
        state.result.jobs = rankJobs(state.result.jobs,"best");
        if (state.body.customerId) accounts.saveJobSearch(request, state.body.customerId, { state, result: state.result }, searchId);
      }
    }
    sendJson(response, 200, { ok: true, jobId, assessment: job.assessment,matchScore:job.matchScore });
  } catch (error) { sendJson(response, error.status || 503, { ok: false, error: error.message }); }
}

function serveStatic(request, response) {
  const requestUrl = new URL(request.url, `http://${request.headers.host}`);
  const rawPath = requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname;
  if (!["/index.html", "/launch.js", "/styles.css", "/app.js", "/portal.js", "/business-admin-ui.js", "/location-selectors.js", "/role-options.js", "/job-description.js", "/fit-meter.js", "/experience-options.js", "/job-pagination.js", "/job-library.js", "/company-preferences.js", "/profile-names.js", "/technology-input.js", "/resume-technologies.js", "/safe-links.js", "/lucide.min.js", "/pdf.min.js", "/pdf.worker.min.js", "/mammoth.browser.min.js"].includes(rawPath)) {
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
  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    response.writeHead(200, { "Content-Type": mimeTypes[path.extname(filePath)] || "application/octet-stream" });
    response.end(content);
  });
}

const accounts = createAccounts({
  directory: config.dataDir, sendJson, readJsonBody, cancelCustomerBilling:id=>billing.cancelForRemoval(id)
});
const billing=createBilling({directory:config.dataDir});
const catalogWorker = catalog ? createCatalogWorker(catalog,{demand:()=>accounts.catalogDemand()}) : null;
const backups = createBackupManager({directory:config.backupDir,retention:config.backupRetention,intervalHours:config.backupHours,
  backupDatabase:file=>accounts.backup(file),onError:()=>console.error("Database backup failed. Check persistent storage and backup permissions.")});
const allowRequest = createRateLimiter();
const activeRequests = new Set();

async function handleResumeTailor(request, response) {
  try {
    const body = await readJsonBody(request);
    if (typeof body.customerId !== "string" || typeof body.resumeVersionId !== "string" || !Number.isInteger(body.expectedRevision)) {
      throw Object.assign(new Error("Select a saved customer resume before generating a draft."), {status:400});
    }
    let expectedSourceKey = body.expectedResumeSourceKey;
    let expectedFileKey = body.expectedResumeFileKey;
    if (expectedSourceKey !== undefined && (typeof expectedSourceKey !== "string" || !/^[a-f0-9]{64}$/.test(expectedSourceKey))) {
      throw Object.assign(new Error("Invalid resume source. Reload the page and try again."), {status:400});
    }
    if(expectedFileKey!==undefined && (typeof expectedFileKey!=="string" || (expectedFileKey!=="" && !/^[a-f0-9]{64}$/.test(expectedFileKey))))throw Object.assign(new Error("Invalid uploaded resume source."),{status:400});
    const current = () => {
      const customer = accounts.getCustomer(request, body.customerId);
      // Autosaves and job-board filters may change the record revision without changing the resume.
      if (customer.resumeVersionId !== body.resumeVersionId || (expectedFileKey!==undefined && (customer.uploadedResume?.key || "")!==expectedFileKey) || (expectedSourceKey ? resumeSourceKey(customer.profile) !== expectedSourceKey : customer.revision !== body.expectedRevision)) {
        throw Object.assign(new Error("The resume changed. Close this draft and generate a new one."), {status:409});
      }
      return customer;
    };
    const customer = current();
    expectedSourceKey = resumeSourceKey(customer.profile);
    expectedFileKey=customer.uploadedResume?.key || "";
    let job;
    try { job = cleanJob(body.job); } catch (error) { throw Object.assign(error, {status:400}); }
    if (!job.roleDetails.trim()) throw Object.assign(new Error("This posting has no description to tailor against."), {status:422});
    const technologyConfirmations=confirmTechnologyUses(customer.profile,body.technologyConfirmations || [],job);
    const key = draftKey(customer, job, ollamaBase,technologyConfirmations);
    for (const [entry, value] of resumeDraftCache) if (value.expires <= Date.now()) resumeDraftCache.delete(entry);
    const cached = resumeDraftCache.get(key);
    const draft = cached?.draft || await aiQueue.run(async () => {
      current();
      const pdf=accounts.getUploadedPdf(request,customer.id,customer.resumeVersionId);
      const pdfSummary=pdf ? await readUploadedPdfSummary(pdf) : null;
      current();
      return tailorResume(ollamaBase, customer.profile, job,{technologyConfirmations,preservePdfLayout:!!pdf,pdfSummary});
    }, {key:`resume-tailor:${key}`});
    const latest = current();
    if (!cached) {
      if (resumeDraftCache.size >= 32) resumeDraftCache.delete(resumeDraftCache.keys().next().value);
      resumeDraftCache.set(key, {draft, expires:Date.now() + 15 * 60000});
    }
    sendJson(response, 200, {ok:true, ...draft, cached:!!cached, sourceRevision:latest.revision, sourceResumeVersionId:latest.resumeVersionId,sourceResumeFileKey:expectedFileKey});
  } catch (error) {
    sendJson(response, error.status || 503, {ok:false, error:error.status ? error.message : "Ollama could not create a valid draft. Check that your configured model is running, then try again."});
  }
}

const server = http.createServer((request, response) => {
  securityHeaders(response);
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
  if (requestUrl.pathname === "/healthz" && request.method === "GET") {sendJson(response,200,{ok:true,...(catalog ? {jobCatalog:catalogReady ? "ready" : "unavailable"} : {})});return;}
  if(requestUrl.pathname==="/api/jobs/closure-webhook" && request.method==="POST") {
    if(!catalog || !catalogReady || !catalogSettings.webhookSecret)return sendJson(response,503,{ok:false,error:"Job closure webhook is not configured."});
    if(!allowRequest(`jobs-webhook:${request.socket.remoteAddress}`,300,60000))return sendJson(response,429,{ok:false,error:"Webhook rate limit reached."});
    (async()=>{
      try {
        const raw = await readRawBody(request,100000);
        if(!verifyWebhook(raw,request.headers,catalogSettings.webhookSecret))return sendJson(response,401,{ok:false,error:"Invalid webhook signature."});
        const event = JSON.parse(raw.toString("utf8"));
        if(!event || typeof event!=="object" || Array.isArray(event))return sendJson(response,400,{ok:false,error:"Invalid closure event."});
        if(event.event!=="job.closed")return sendJson(response,200,{ok:true,ignored:true});
        await catalog.closureEvent(event);
        sendJson(response,200,{ok:true});
      } catch(error) {sendJson(response,error instanceof SyntaxError || error.code==="INVALID_CLOSURE_EVENT" ? 400 : 503,{ok:false,error:"Job closure event could not be processed."});}
    })();return;
  }
  if(requestUrl.pathname==="/api/billing/webhook" && request.method==="POST") {
    if(!allowRequest(`billing-webhook:${request.socket.remoteAddress}`,300,60000)){response.setHeader("Retry-After","60");sendJson(response,429,{ok:false,error:"Webhook rate limit reached."});return;}
    billing.webhook(request,response,sendJson);return;
  }
  if (requestUrl.pathname.startsWith("/api/auth/") || requestUrl.pathname.startsWith("/api/business/") || requestUrl.pathname.startsWith("/api/customers") || requestUrl.pathname.startsWith("/api/employees") || requestUrl.pathname.startsWith("/api/owner/accounts")) {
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
    const expensive = ["/api/jobs", "/api/ollama-extract", "/api/job-fit", "/api/resume-tailor"].includes(requestUrl.pathname);
    if (expensive) {
      const key = `${user.id}:${requestUrl.pathname}`;
      const unlimitedLocalSearch = !config.production && process.env.BILLING_ENFORCED === "0" && requestUrl.pathname === "/api/jobs";
      if (activeRequests.has(key) || (!unlimitedLocalSearch && !allowRequest(key, requestUrl.pathname === "/api/job-fit" ? 120 : 20, 600000))) {
        response.setHeader("Retry-After", "60");
        sendJson(response, 429, { ok: false, error: "Please wait before starting another search or extraction." }); return;
      }
      activeRequests.add(key);
      response.once("finish", () => activeRequests.delete(key));
      response.once("close", () => activeRequests.delete(key));
    }
  }
  if(requestUrl.pathname==="/api/owner/statistics") {
    if(request.method!=="GET"){sendJson(response,405,{ok:false,error:"Method not allowed."});return;}
    try {sendJson(response,200,accounts.ownerStatistics(request));}
    catch(error){sendJson(response,error.status || 500,{ok:false,error:error.status?error.message:"Statistics could not be loaded."});}
    return;
  }
  if(requestUrl.pathname==="/api/owner/job-catalog") {
    if(!isPlatformOwner(accounts.currentUser(request)))return sendJson(response,403,{ok:false,error:"Platform owner access is required."});
    if(!catalog || !catalogReady)return sendJson(response,503,{ok:false,error:"The shared job database is unavailable or disabled."});
    (async()=>{
      try {
        if(request.method==="GET")return sendJson(response,200,{ok:true,...await catalog.status()});
        if(request.method!=="POST")return sendJson(response,405,{ok:false,error:"Method not allowed."});
        if(!allowRequest("catalog-manual-sync",1,60000))return sendJson(response,429,{ok:false,error:"A catalog update was recently requested."});
        sendJson(response,200,{ok:true,...await catalogWorker.runOnce()});
      }catch{sendJson(response,503,{ok:false,error:"The catalog operation could not be completed."});}
    })();return;
  }
  if (requestUrl.pathname === "/api/job-fit" && request.method === "POST") {
    handleJobFit(request, response);
    return;
  }
  if (requestUrl.pathname === "/api/resume-tailor") {
    if (request.method !== "POST") { sendJson(response, 405, {ok:false, error:"Method not allowed."}); return; }
    handleResumeTailor(request, response);
    return;
  }
  if(requestUrl.pathname.startsWith("/api/billing")) {
    const user=accounts.currentUser(request);
    const key=`billing:${user.id}`;
    if(!allowRequest(key,20,600000)){sendJson(response,429,{ok:false,error:"Please wait before another billing request."});return;}
    (async()=>{
      try {
        if(requestUrl.pathname==="/api/billing" && request.method==="GET")return sendJson(response,200,billing.status(user));
        if(requestUrl.pathname==="/api/billing/checkout" && request.method==="POST")return sendJson(response,200,await billing.checkout(user,(await readJsonBody(request)).plan));
        if(requestUrl.pathname==="/api/billing/cancel" && request.method==="POST")return sendJson(response,200,await billing.cancel(user));
        sendJson(response,404,{ok:false,error:"Billing route not found."});
      }catch(error){sendJson(response,error.status || 500,{ok:false,error:error.status?error.message:"Billing request failed."});}
    })();return;
  }
  if (requestUrl.pathname === "/api/ollama-models" && request.method === "GET") {
    handleOllamaModels(response);
    return;
  }
  if (requestUrl.pathname === "/api/ollama-extract" && request.method === "POST") {
    handleOllamaExtract(request, response);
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
  serveStatic(request, response);
});
server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.maxHeadersCount = 50;

function stopManagedOllama() {
  if (managedOllamaProcess && !managedOllamaProcess.killed) {
    managedOllamaProcess.kill();
  }
}

let shuttingDown=false;
async function shutdown() {
  if(shuttingDown)return;
  shuttingDown=true;
  clearTimeout(catalogRetryTimer);
  aiQueue.close();
  stopManagedOllama();
  server.close();
  if(catalogWorker)await catalogWorker.stop();
  if(catalog)await catalog.close();
  await backups.stop();
  process.exit(0);
}
process.on("SIGINT",shutdown);
process.on("SIGTERM",shutdown);

async function initializeCatalog() {
  if(!catalog || shuttingDown)return;
  try {
    await catalog.migrate();catalogReady=true;console.log("Shared PostgreSQL job catalog is ready.");
    if(server.listening)catalogWorker.start();
  } catch(error) {
    console.error(`Shared job database is unavailable (${error.code || "CONNECTION_FAILED"}); paid fallback is disabled.`);
    catalogRetryTimer=setTimeout(initializeCatalog,60000);catalogRetryTimer.unref();
  }
}

async function startServer() {
  await initializeCatalog();
  await startOllamaIfNeeded();
  server.on("error", (error) => {
    console.error(`Server failed to start: ${error.message}`);
    stopManagedOllama();
    process.exit(1);
  });
  server.listen(port, config.host, () => {
    backups.start();
    if(catalogReady)catalogWorker.start();
    console.log(`TalentTrail running at http://127.0.0.1:${port}`);
    console.log(`Proxying Ollama at ${ollamaBase}`);
  });
}

startServer();
