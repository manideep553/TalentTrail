const test = require("node:test");
const assert = require("node:assert/strict");
const { searchLocations, resolveGeography, locationQueries } = require("./locations");
test("searchable country/state/city data respects parent selections", () => {
  assert.equal(searchLocations(new URLSearchParams({ q: "India" })).options.some(item => item.id === "IN"), true);
  assert.equal(searchLocations(new URLSearchParams({ kind: "states", country: "IN", q: "Karnataka" })).options[0].id, "KA");
  const cities = searchLocations(new URLSearchParams({ kind: "cities", country: "IN", state: "KA", q: "Bangalore" })).options;
  assert.equal(cities.some(item => item.name === "Bengaluru"), true);
  assert.ok(cities.every(item => item.stateCode === "KA"));
});
test("country-only searches stay nationwide; state searches never fall back to country-only", () => {
  const nationwide = resolveGeography({ country: "India" });
  assert.equal(nationwide.state, "");
  assert.deepEqual(nationwide.cities, []);
  assert.deepEqual(locationQueries({ title: "Engineer" }, nationwide), ["Engineer in India"]);
  const state = resolveGeography({ countryCode: "IN", stateCode: "KA" });
  assert.deepEqual(locationQueries({ title: "Engineer" }, state), ["Engineer in Karnataka, India"]);
});
test("each selected city receives a search, with company priorities and no nationwide fallback", () => {
  const selection = resolveGeography({ countryCode: "IN", cities: [{ name: "Bengaluru", stateCode: "KA" }, { name: "Mumbai", stateCode: "MH" }] });
  const queries = locationQueries({ title: "Engineer", preferredCompanies: ["Google"] }, selection);
  assert.equal(queries.length, 4);
  assert.ok(queries.some(query => query.includes("Bengaluru, Karnataka, India")));
  assert.ok(queries.some(query => query.includes("Mumbai, Maharashtra, India")));
  assert.ok(queries.every(query => query.includes("Bengaluru") || query.includes("Mumbai")));
  assert.throws(() => resolveGeography({ countryCode: "IN", stateCode: "KA", cities: [{ name: "Mumbai", stateCode: "MH" }] }), { status: 400 });
  assert.throws(() => resolveGeography({ countryCode: "US", cities: [{ name: "Mumbai", countryCode: "IN" }] }), { status: 400 });
});

test("company-only searches omit broad queries and retain the selected role and geography", () => {
  const geography = resolveGeography({ countryCode: "IN", stateCode: "KA" });
  const queries = locationQueries({ title: "Software Engineer", preferredCompanies: ["Microsoft"], preferredCompaniesOnly: true }, geography);
  assert.deepEqual(queries, ["Microsoft Software Engineer jobs in Karnataka, India"]);
  assert.throws(() => locationQueries({ title: "Engineer", preferredCompaniesOnly: true }, geography), { status: 400 });
});
