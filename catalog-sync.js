const { createCatalogProvider } = require("./catalog-provider");

function createCatalogWorker(catalog, { demand, provider = createCatalogProvider(process.env.JOBSPIPE_API_KEY), clock = Date.now, logger = console } = {}) {
  let timer, running, stopping = false, monitorRetry = 0;
  const config = catalog.config;
  async function monitors(token) {
    if (!config.webhookId || !config.webhookSecret || clock() < monitorRetry) return;
    try {
      await catalog.renew(token, clock());
      const work = await catalog.monitorWork(clock());
      if (work.renew) await catalog.renewedMonitor(work.renew.id, await provider.renew(work.renew.id));
      if (work.ids.length) await catalog.saveMonitor(work.ids, await provider.monitor({ type: "job", ids: work.ids, webhook_id: config.webhookId, expires_in_days: 90 }), clock());
    } catch (error) {
      monitorRetry = clock() + 6 * 3600000;
      logger.warn(`Catalog monitors deferred (${error.code || "MONITOR_FAILED"}). Periodic reconciliation remains enabled.`);
    }
  }
  async function collect() {
    if (!config.enabled) return { state: "disabled", pages: 0 };
    const token = await catalog.acquire(clock());
    if (!token) return { state: "another-worker", pages: 0 };
    let pages = 0, jobs = 0, credits = 0;
    try {
      await catalog.syncDemand(await demand(), clock());
      while (!stopping && pages < config.maxPages) {
        await catalog.renew(token, clock());
        // Give edits/closures a bounded share of the same daily budget; new additions come first otherwise.
        const reconcile = pages === 0 || pages % 5 === 4;
        const run = (reconcile ? await catalog.nextReconciliation(token, clock()) : null)
          || await catalog.nextAdditions(token, clock()) || await catalog.nextReconciliation(token, clock());
        if (!run) break;
        const reservation = await catalog.reserve(token, run.id, clock());
        if (!reservation) { await monitors(token); return { state: "budget-paused", pages, jobs, credits }; }
        try {
          const observedAt = clock();
          const result = await provider.search({ ...run.filters, ...(run.cursor ? { cursor: run.cursor } : {}), limit: reservation.limit });
          const saved = await catalog.savePage(token, run, reservation, result, observedAt, clock());
          pages++; jobs += saved.count; credits += saved.credits;
        } catch (error) {
          // Keep the paid request reserved and the old cursor intact if outcome/commit is uncertain.
          await catalog.failed(token, run, error.code, clock());
          logger.warn(`Catalog collection paused (${error.code || "COLLECTION_FAILED"}); checkpoint retained.`);
          return { state: "retry-paused", pages, jobs, credits, error: error.code || "COLLECTION_FAILED" };
        }
      }
      await monitors(token);
      return { state: "complete", pages, jobs, credits };
    } finally { await catalog.release(token); }
  }
  function runOnce() {
    if (!running) running = collect().finally(() => { running = null; });
    return running;
  }
  function schedule(delay) {
    timer = setTimeout(async () => {
      try {
        const result = await runOnce();
        if (result.pages) logger.log(`Job catalog: ${result.pages} pages, ${result.jobs} postings, ${result.credits} credits (${result.state}).`);
      } catch (error) { logger.warn(`Job catalog update unavailable (${error.code || "CATALOG_FAILED"}).`); }
      if (!stopping) schedule(config.tickMs);
    }, delay);
    timer.unref();
  }
  return { runOnce, start() { if (config.enabled && !timer) schedule(2000); }, async stop() { stopping = true; clearTimeout(timer); await running; } };
}
module.exports = { createCatalogWorker };
