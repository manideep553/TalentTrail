const { companyMatches } = require("./company-preferences");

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
module.exports = { collectJobs };
