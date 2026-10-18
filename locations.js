const { Country, State, City } = require("country-state-city");
const { parseCompanies, companySearchName } = require("./company-preferences");
const { searchTitles } = require("./role-options");
const countries = Country.getAllCountries();
const fold = value => String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const aliases = { usa: "us", uk: "gb", "united states of america": "us", bangalore: "bengaluru", gurgaon: "gurugram", bombay: "mumbai", madras: "chennai" };
const normalize = value => aliases[fold(value)] || fold(value);
const countryFor = value => countries.find(country => [normalize(country.name), fold(country.isoCode)].includes(normalize(value)));
const error = message => Object.assign(new Error(message), { status: 400 });

function searchLocations(params) {
  const kind = params.get("kind") || "countries";
  const query = normalize(params.get("q"));
  let options;
  if (kind === "countries") options = countries.map(country => ({ id: country.isoCode, name: country.name, label: country.name, countryCode: country.isoCode }));
  else {
    const country = countryFor(params.get("country"));
    if (!country) throw error("Select a country first.");
    const state = params.get("state") || "";
    if (state && !State.getStateByCodeAndCountry(state, country.isoCode)) throw error("Select a valid state.");
    if (kind === "states") options = State.getStatesOfCountry(country.isoCode).map(item => ({ id: item.isoCode, name: item.name, label: item.name, countryCode: country.isoCode }));
    else if (kind === "cities") {
      const states = new Map(State.getStatesOfCountry(country.isoCode).map(item => [item.isoCode, item.name]));
      const cities = state ? City.getCitiesOfState(country.isoCode, state) : City.getCitiesOfCountry(country.isoCode);
      options = cities.map(item => ({ id: `${item.stateCode}:${item.name}`, name: item.name, label: `${item.name}, ${states.get(item.stateCode) || item.stateCode}`, stateCode: item.stateCode, countryCode: item.countryCode }));
    } else throw error("Invalid location type.");
  }
  const filtered = options.filter(item => !query || normalize(item.label).includes(query) || normalize(item.name).includes(query) || fold(item.id) === query);
  filtered.sort((a, b) => Number(normalize(b.name).startsWith(query)) - Number(normalize(a.name).startsWith(query)) || a.label.localeCompare(b.label));
  return { ok: true, options: filtered.slice(0, 50), total: filtered.length };
}

function resolveGeography(body) {
  const country = countryFor(body.countryCode || body.country);
  if (!country) throw error("Select a country from the list.");
  const states = State.getStatesOfCountry(country.isoCode);
  const state = body.stateCode || body.state ? states.find(item => item.isoCode === body.stateCode || normalize(item.name) === normalize(body.state)) : null;
  if ((body.stateCode || body.state) && !state) throw error("Select a valid state for this country.");
  let selected = body.cities || [];
  if (!Array.isArray(selected) || selected.length > 10) throw error("Select up to 10 cities.");
  if (!selected.length && body.location && normalize(body.location) !== "remote") selected = String(body.location).split(/[,\n]/).map(name => ({ name: name.trim() }));
  if (selected.length > 10) throw error("Select up to 10 cities.");
  const available = state ? City.getCitiesOfState(country.isoCode, state.isoCode) : City.getCitiesOfCountry(country.isoCode);
  const cities = selected.map(item => {
    if (!item || typeof item.name !== "string") throw error("Select a valid city.");
    if (item.countryCode && item.countryCode !== country.isoCode) throw error("Selected cities must belong to the country.");
    const city = available.find(candidate => normalize(candidate.name) === normalize(item.name) && (!item.stateCode || candidate.stateCode === item.stateCode));
    if (!city) throw error(`Select ${String(item.name).slice(0, 100)} again from the city list.`);
    return { name: city.name, stateCode: city.stateCode, countryCode: country.isoCode };
  }).filter((item, index, all) => all.findIndex(other => other.name === item.name && other.stateCode === item.stateCode) === index);
  return { country: country.name, countryCode: country.isoCode, state: state?.name || "", stateCode: state?.isoCode || "", cities };
}

function locationSearchPlans(body, geography) {
  const scopes = geography.cities.length ? geography.cities.map(city => [city.name, State.getStateByCodeAndCountry(city.stateCode, geography.countryCode)?.name, geography.country].filter(Boolean).join(", "))
    : [[geography.state, geography.country].filter(Boolean).join(", ")];
  const titles = searchTitles([], body.titles?.length ? body.titles : [body.title || "job"]);
  if (titles.length > 8) throw error("Choose up to 8 roles and job titles.");
  const companies = parseCompanies(body.preferredCompanies);
  if (body.preferredCompaniesOnly && !companies.length) throw error("Add a preferred company first.");
  const plans = scopes.flatMap((scope, scopeIndex) => titles.flatMap(title => [
    ...companies.map(company => ({ company, query: [companySearchName(company).replace(/["\\]/g, " "), title, "jobs in", scope, body.remoteOnly ? "remote" : ""].filter(Boolean).join(" ") })),
    ...(body.preferredCompaniesOnly ? [] : [{ company: "", query: [title, "in", scope, body.remoteOnly ? "remote" : ""].filter(Boolean).join(" ") }])
  ].map(plan => ({ ...plan, title, countryCode: geography.countryCode, city: geography.cities[scopeIndex]?.name || "",
    state: geography.state || (geography.cities[scopeIndex] ? State.getStateByCodeAndCountry(geography.cities[scopeIndex].stateCode, geography.countryCode)?.name : "") || "",
    stateCode: geography.stateCode || geography.cities[scopeIndex]?.stateCode || "", remoteOnly: Boolean(body.remoteOnly) }))));
  if (plans.length > 60) throw error("Too many search combinations. Select fewer roles, cities, or companies.");
  return plans;
}
function locationQueries(body, geography) { return [...new Set(locationSearchPlans(body, geography).map(plan => plan.query))]; }
module.exports = { searchLocations, resolveGeography, locationQueries, locationSearchPlans, normalizeLocation:normalize };
