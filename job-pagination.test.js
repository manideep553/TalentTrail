const test = require("node:test");
const assert = require("node:assert/strict");
const { pageModel, pageSize } = require("./job-pagination");

test("numbered pages show twenty jobs and clamp empty, partial and exhausted pages", () => {
  assert.equal(pageSize, 20);
  assert.deepEqual(pageModel(45, 2).items, [1, 2, 3]);
  assert.equal(pageModel(45, 2).start, 20);
  assert.equal(pageModel(45, 3).end, 45);
  assert.equal(pageModel(45, 9).page, 3);
  assert.equal(pageModel(0).next, false);
  assert.equal(pageModel(0, 1, true).next, true);
  assert.equal(pageModel(45, 3).next, false);
  assert.equal(pageModel(45, 3, true).next, true);
  assert.equal(pageModel(45, 1).previous, false);
});
test("large page sets use ellipses and do not invent an unknown final page", () => {
  assert.deepEqual(pageModel(500, 1).items, [1, 2, 3, "ellipsis", 25]);
  assert.deepEqual(pageModel(500, 13).items, [1, "ellipsis", 12, 13, 14, "ellipsis", 25]);
  assert.deepEqual(pageModel(45, 1, true).items, [1, 2, 3, "more"]);
});
test("page navigation reuses loaded cards and requests a batch only beyond loaded pages", () => {
  const vm = require("node:vm");
  const fs = require("node:fs");
  const source = fs.readFileSync(require.resolve("./app.js"), "utf8");
  const cards = Array.from({ length: 45 }, (_,index) => ({ hidden: false, dataset:{jobIndex:String(index)} }));
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { children: id === "jobLinks" ? cards : [], querySelectorAll: () => [], scrollIntoView() {} });
    return elements.get(id);
  };
  let fetches = 0;
  const context = vm.createContext({ currentJobsPage: 1, jobRecords:new Map(), currentJobSearch: { jobs: cards, hasMore: true }, loadingMoreJobs: false,
    window: { jobPagination: { pageModel, pageSize }, jobLibrary:require("./job-library") }, $: id=>{const e=element(id);if(id==="jobEmpty")e.querySelector=()=>({textContent:""});return e;}, loadMoreJobs: () => { fetches++; } });
  vm.runInContext(source.slice(source.indexOf("function updateJobPagination("), source.indexOf("async function updateJobSearches(")), context);
  context.goToJobPage(2);
  assert.equal(fetches, 0);
  assert.equal(context.currentJobsPage, 2);
  assert.deepEqual(cards.map((card, i) => card.hidden ? null : i).filter(i => i !== null), Array.from({length:20}, (_,i)=>i+20));
  assert.equal(element("jobPageRange").textContent, "21-40 of 45 jobs+");
  assert.ok(element("jobPageNumbers").innerHTML.includes('aria-current="page"'));
  context.goToJobPage(4);
  assert.equal(fetches, 1);
  context.goToJobPage(1);
  assert.equal(fetches, 1);
  assert.equal(cards.filter(card => !card.hidden).length, 20);
  context.goToJobPage(3);
  assert.equal(cards.filter(card => !card.hidden).length, 5);
});
