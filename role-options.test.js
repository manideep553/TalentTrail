const test = require("node:test");
const assert = require("node:assert/strict");
const { selectedIds, searchTitles } = require("./role-options");
const { resolveGeography, locationSearchPlans } = require("./locations");

test("role categories become separate searches and combine with additional job titles", () => {
  assert.deepEqual(searchTitles("fullstack\nfrontend\nbackend\ncloud", ""), ["Full Stack Developer", "Frontend Developer", "Backend Developer", "Cloud Engineer"]);
  assert.deepEqual(searchTitles("fullstack\nfrontend", "Fullstack Developer\nFront-end Developer\nPlatform Engineer"), ["Full Stack Developer", "Frontend Developer", "Platform Engineer"]);
  assert.deepEqual(selectedIds("backend\nunknown\nbackend"), ["backend"]);
});
test("Software Developer and Software Engineer are separately selectable and reach AI matching",()=>{
  const {options}=require("./role-options");
  const categories="software-developer\nsoftware-engineer";
  assert.deepEqual(options.filter(option=>selectedIds(categories).includes(option.id)).map(option=>option.label),["Software Developer","Software Engineer"]);
  assert.deepEqual(searchTitles(categories,""),["Software Developer","Software Engineer"]);
  assert.deepEqual(searchTitles(categories,"Software Engineer\nSoftware Developer"),["Software Developer","Software Engineer"]);
  assert.deepEqual(require("./job-fit").candidateSnapshot({roleCategories:categories}).preferences.roles,["Software Developer","Software Engineer"]);
});
test("resume responsibilities cannot silently become job-title filters",()=>{
  const sentence="- Connected user-facing Visual Builder/JET components to scalable backend services (MySQL/Oracle), optimizing data fetching and state management across complex lead and opportunity management flows.";
  assert.deepEqual(searchTitles("fullstack frontend backend",sentence),["Full Stack Developer","Frontend Developer","Backend Developer"]);
  assert.deepEqual(searchTitles([], [sentence,"Built React applications","Professional Experience Oracle - Application Developer 3","x".repeat(121),{},null]),[]);
  assert.deepEqual(searchTitles([], ["- Software Engineer II","Senior Cloud Security Engineer","C++ Developer","D\u00e9veloppeur Logiciel","MTS-3"]),["Software Engineer II","Senior Cloud Security Engineer","C++ Developer","D\u00e9veloppeur Logiciel","MTS-3"]);
});
test("every role is searched within every selected city, retaining company priority", () => {
  const geography = resolveGeography({ countryCode: "IN", cities: [{ name: "Bengaluru", stateCode: "KA" }, { name: "Mumbai", stateCode: "MH" }] });
  const titles = searchTitles("frontend\nbackend", "");
  const plans = locationSearchPlans({ titles, preferredCompanies: ["Microsoft"] }, geography);
  assert.equal(plans.length, 8);
  for (const title of titles) for (const city of geography.cities) {
    assert.ok(plans.some(plan => plan.company === "Microsoft" && plan.query.includes(title) && plan.query.includes(city.name)));
    assert.ok(plans.some(plan => !plan.company && plan.query.includes(title) && plan.query.includes(city.name)));
  }
});
test("provider synonyms cover common spellings without changing custom titles or seniority", () => {
  const { searchAliases } = require("./role-options");
  assert.ok(searchAliases("Full Stack Developer").includes("Full-Stack Engineer"));
  assert.ok(searchAliases("Frontend Developer").includes("Front-End Engineer"));
  assert.ok(searchAliases("Software Development Engineer").includes("Software Engineer"));
  assert.deepEqual(searchAliases("Senior Cloud Security Engineer"), ["Senior Cloud Security Engineer"]);
});
