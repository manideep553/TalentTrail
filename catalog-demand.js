const { resolveGeography } = require("./locations");
const { searchTitles } = require("./role-options");

function catalogDemand(db) {
  const profiles = db.prepare(`SELECT c.profile FROM customers c JOIN users u ON u.id=COALESCE(c.business_id,c.user_id) WHERE u.disabled=0
    UNION ALL SELECT r.profile FROM resume_versions r JOIN customers c ON c.id=r.customer_id JOIN users u ON u.id=COALESCE(c.business_id,c.user_id) WHERE u.disabled=0`).all();
  const scopes = [];
  for (const row of profiles) {
    try {
      const profile = JSON.parse(row.profile), titles = searchTitles(profile.roleCategories, profile.jobTitles);
      const geography = resolveGeography({ countryCode:profile.countryCode, country:profile.country });
      if (titles.length) scopes.push({ country:geography.countryCode, titles });
    } catch { /* Incomplete profiles do not create collection scopes. */ }
  }
  return scopes;
}
module.exports = { catalogDemand };
