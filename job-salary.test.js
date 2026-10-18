const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const { salaryLabel } = require("./job-salary");
const { posting } = require("./catalog-posting");
const { cleanJob } = require("./job-library");

test("salary retains the source's advertised amount and pay period", () => {
  for (const value of ["INR 18,00,000 - 24,00,000 a year", "$60 - $80 an hour", "GBP 4,000 per month", "12-18 LPA"]) {
    assert.equal(salaryLabel({salary_string:value,salary_type:"observed"}),value);
  }
  assert.equal(salaryLabel({salary_string:"  $100,000\n a year  "}),"$100,000 a year");
});

test("salary is blank for missing pay, placeholders and provider estimates", () => {
  for (const value of [undefined,null,""," ","N/A","Not disclosed","Competitive","Unknown","0"]) assert.equal(salaryLabel({salary_string:value}),"");
  assert.equal(salaryLabel({salary_type:"estimated",salary_string:"$100,000 - $120,000 a year",min_annual_salary:100000,salary_currency:"USD"}),"");
  assert.equal(salaryLabel({estimated_min_annual_salary_usd:100000,estimated_max_annual_salary_usd:150000}),"");
});

test("observed structured pay uses only the original currency and explicit annual amounts", () => {
  assert.equal(salaryLabel({salary_currency:"INR",min_annual_salary:1200000,max_annual_salary:1800000}),"INR 1,200,000 - 1,800,000 / year");
  assert.equal(salaryLabel({salary_currency:"USD",min_annual_salary:120000,max_annual_salary:120000}),"USD 120,000 / year");
  assert.equal(salaryLabel({salary_currency:"GBP",min_annual_salary:60000}),"From GBP 60,000 / year");
  assert.equal(salaryLabel({salary_currency:"EUR",max_annual_salary:80000}),"Up to EUR 80,000 / year");
  assert.equal(salaryLabel({salary_currency:"USD",min_annual_salary:"100000"}),"From USD 100,000 / year");
  assert.equal(salaryLabel({salary_currency:"INVALID",min_annual_salary:100000}),"");
  assert.equal(salaryLabel({min_annual_salary:100000}),"");
  assert.equal(salaryLabel({salary_currency:"USD",min_annual_salary:150000,max_annual_salary:100000}),"");
  assert.equal(salaryLabel({salary_currency:"USD",min_annual_salary:Infinity,max_annual_salary:NaN}),"");
  assert.equal(salaryLabel({min_annual_salary_usd:100000,max_annual_salary_usd:120000}),"");
});

test("salary metadata survives catalog storage and saved job normalization", () => {
  const raw={id:"salary",job_title:"Frontend Developer",description:"Build React applications",company:"Example",country_code:"IN",url:"https://example.test/jobs/salary",
    salary_string:"INR 12-18 LPA",salary_currency:"INR",min_annual_salary:1200000,max_annual_salary:1800000,salary_type:"observed",salary_source:"description"};
  const stored=posting(raw).raw;
  for(const key of ["salary_string","salary_currency","min_annual_salary","max_annual_salary","salary_type","salary_source"])assert.equal(stored[key],raw[key]);
  const saved=cleanJob({title:raw.job_title,company:raw.company,url:raw.url,salary:salaryLabel(stored)});
  assert.equal(saved.salary,"INR 12-18 LPA");
  assert.equal(cleanJob({title:raw.job_title,company:raw.company,url:raw.url}).salary,"");
});

test("provider normalization includes advertised salary without using estimated fields", () => {
  const source=fs.readFileSync(require.resolve("./server.js"),"utf8");
  const context=vm.createContext({salaryLabel,randomUUID:()=>"test",...require("./safe-links"),technologyKey:require("./catalog-posting").technologyKey});
  vm.runInContext(source.slice(source.indexOf("function estimateExperienceLabel("),source.indexOf("function readJobsQuery(")),context);
  assert.equal(context.normalizeJobsPipeJob({id:"one",salary_string:"$120K - $150K a year"}).salary,"$120K - $150K a year");
  assert.equal(context.normalizeJobsPipeJob({id:"two",estimated_min_annual_salary_usd:150000}).salary,"");
});

test("job cards show pay directly after the posted date, with no placeholder or separator when absent", () => {
  const source=fs.readFileSync(require.resolve("./app.js"),"utf8");
  const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const context=vm.createContext({escapeHtml});
  vm.runInContext(source.slice(source.indexOf("function postedDetailsMarkup("),source.indexOf("function appliedTimeMarkup(")),context);
  const paid=context.postedDetailsMarkup({posted:"2d ago",salary:"INR 12-18 LPA"});
  assert.match(paid,/<span class="job-posted-date">2d ago<\/span><span class="job-salary">INR 12-18 LPA<\/span>/);
  for(const salary of [undefined,null,"", " ", {}])assert.equal(context.postedDetailsMarkup({posted:"Today",salary}),'<span class="job-posted-compensation"><span class="job-posted-date">Today</span></span>');
  const unsafe=context.postedDetailsMarkup({posted:"Today",salary:'USD 100,000 <img src=x onerror="alert(1)">'});
  assert.ok(!unsafe.includes("<img"));
  assert.ok(unsafe.includes("&lt;img"));
  assert.ok(source.includes("${postedDetailsMarkup(job)}"));
});
