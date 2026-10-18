const { companyMatches } = require("./company-preferences");
const { postingKey } = require("./job-library");

async function collectMatchingJobs({initial = [], pending, fetchPage, normalize, eligible, accept = () => true, target = 400, batchSize = 400, maxRounds = 10, maxJobs = 2000, deadline = Date.now()+60000}) {
  const jobs=[...initial], warnings=new Set(), seen=new Set();
  const keys=job=>[postingKey(job),job.providerId ? `provider:${job.providerId}` : ""].filter(Boolean);
  jobs.forEach(job=>keys(job).forEach(key=>seen.add(key)));
  const goal=jobs.filter(eligible).length+target;
  let scanned=0;
  let round=0;
  for (;pending.length && jobs.length<maxJobs && jobs.filter(eligible).length<goal && round<maxRounds;round++) {
    if (Date.now()>=deadline) {warnings.add("Search time limit reached. More postings can be loaded from the next page.");break;}
    const previous=JSON.stringify(pending);
    let page;
    try {page=await fetchPage(pending,Math.min(batchSize,maxJobs-jobs.length),deadline);}
    catch (error) {if (!jobs.length) throw error;warnings.add(error.message);break;}
    for (const row of page.jobs) {
      const job=normalize(row), identifiers=keys(job);
      if (!job.url || !accept(job) || identifiers.some(key=>seen.has(key))) continue;
      identifiers.forEach(key=>seen.add(key));jobs.push(job);
    }
    scanned+=page.scanned ?? page.jobs.length;
    pending=page.pending;
    if (page.classificationWarning) warnings.add(page.classificationWarning);
    if (page.warning) {warnings.add(page.warning);break;}
    if (pending.length && JSON.stringify(pending)===previous) {warnings.add("The job provider did not advance its results. Try again shortly.");break;}
  }
  if(round>=maxRounds && pending.length && jobs.filter(eligible).length<goal)warnings.add("Batch scan limit reached. Select Next to continue checking more postings.");
  return {jobs,pending,scanned,warning:[...warnings].join(" ")};
}

async function collectJobs(plans, fetchPage, pending = null) {
  const jobs = [];
  const errors = [];
  const summaries = new Map();
  const continuations = [];
  const work = pending || plans.map((plan, planIndex) => ({ planIndex, cursor: "", nextPage: 1 }));
  for (const [workIndex, entry] of work.entries()) {
    const plan = plans[entry.planIndex];
    let summary;
    if (plan.company) {
      if (!summaries.has(plan.company)) summaries.set(plan.company, { company: plan.company, matches: 0, completed: 0, failed: 0 });
      summary = summaries.get(plan.company);
    }
    let cursor = entry.cursor;
    let page = entry.nextPage;
    let hasNext = false;
    try {
      for (let batch = 0; batch < 2; batch += 1) {
        const result = await fetchPage(plan.query, { cursor, page }, plan);
        const matching = plan.company ? result.jobs.filter(job => companyMatches(job.company || job.employer_name, plan.company)) : result.jobs;
        jobs.push(...matching);
        if (summary) summary.matches += matching.length;
        hasNext = Boolean(result.cursor && result.cursor !== cursor);
        if (!hasNext) break;
        cursor = result.cursor;
        page += 1;
      }
      if (hasNext) continuations.push({ planIndex: entry.planIndex, cursor, nextPage: page });
      if (summary) summary.completed += 1;
    } catch (error) {
      errors.push(error.message);
      if (summary) summary.failed += 1;
      continuations.push({ planIndex: entry.planIndex, cursor, nextPage: page });
      if ([401, 402, 403, 429].includes(error.upstreamStatus)) {
        continuations.push(...work.slice(workIndex + 1));
        for (const remainingEntry of work.slice(workIndex + 1)) {
          const remaining = plans[remainingEntry.planIndex];
          if (!remaining.company) continue;
          if (!summaries.has(remaining.company)) summaries.set(remaining.company, { company: remaining.company, matches: 0, completed: 0, failed: 0 });
          summaries.get(remaining.company).failed += 1;
        }
        break;
      }
    }
  }
  return { jobs, errors, companySearches: [...summaries.values()], continuations };
}
module.exports = { collectJobs, collectMatchingJobs };
