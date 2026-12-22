// Tailors a resume to one job by rules. Nothing here invents text: it chooses, orders and
// checks what the person already wrote.
//
// Portions adapted from Resume Matcher (https://github.com/srbhr/Resume-Matcher),
// licensed under the Apache License, Version 2.0. See third-party-notices.txt.
// Changes: ported from Python to JavaScript; bullets are ranked by keyword rules only; the best
// bullets move to the top of each role; keywords match alternative spellings; the match score
// leaves out date consistency, adds years of experience, uses its own weights and runs from 25 to 100.
//   keyword scores ............ services/bullet_scoring.py  (keyword_scores)
//   choosing and page fitting . services/bullet_selector.py (trim_order, fit_to_page_limit)
//   writing checks, fact check  services/writing_quality.py (check_writing, fact_violations)
//   match score ............... services/ats.py             (weights, title match)
(function (root) {
const terms = typeof module !== "undefined" && module.exports ? require("./skill-terms") : root.skillTerms;
const { technologyKey, squash, names, knownTechnologies, careerSkills } = terms;

const splitList = value => String(value ?? "").split(/[\n,]/).map(item => item.trim()).filter(Boolean);
const bulletLines = value => String(value ?? "").split("\n").map(line => line.trim().replace(/^[-*\u2022]\s*/, "")).filter(Boolean);
const optional = /prefer|optional|nice|bonus|plus/i;

// ---- What the job asks for ----
function jobKeywords(job, data = {}) {
  const found = new Map();
  const add = (name, required) => {
    const label = String(name || "").trim();
    const key = technologyKey(label);
    if (!key || label.length > 60) return;
    if (!found.has(key)) found.set(key, { name: label, key, required }); else if (required) found.get(key).required = true;
  };
  const details = `${job.title || ""}\n${job.roleDetails || ""}`;
  for (const check of job.assessment?.technologyChecks || []) add(check.name, true);
  for (const item of job.postingTechnologies || []) if (item && typeof item.name === "string") add(item.name, !optional.test(item.strength || ""));
  if (!found.size) for (const name of knownTechnologies) if (names(details, name)) add(name, true);
  // Everyday skills in the posting, and anything the person lists that the posting also names.
  for (const name of [...splitList(data.skills), ...splitList(data.technologies)]) if (name.length > 1 && names(details, name)) add(name, false);
  // A posting that lists several technologies is a technical job: general words there usually describe the company.
  let extra = [...found.values()].filter(item => item.required).length >= 3 ? 10 : 0;
  for (const name of careerSkills) if (extra < 10 && names(details, name) && !found.has(technologyKey(name))) { add(name, false); extra += 1; }
  return [...found.values()].slice(0, 30);
}

function historyText(data) {
  return [data.summary, data.experienceSummary, data.education, data.certifications, ...(data.experiences || []).map(item => `${item.title || ""}\n${item.details || ""}`)].filter(Boolean).join("\n");
}
function hasKeyword(data, keyword) {
  if ([...splitList(data.skills), ...splitList(data.technologies)].some(item => technologyKey(item) === keyword.key)) return true;
  return names(historyText(data), keyword.name);
}

// ---- Headline ----
const seniority = /\b(?:senior|sr|junior|jr|lead|principal|staff(?!\s+nurse)|associate|intern|trainee|head|chief|manager|director|vp)\b\.?/i;
// The job's title without notes in brackets, team names or a level the person has not held.
function cleanTitle(title, data = {}) {
  let text = String(title || "").replace(/[([{][^)\]}]*[)\]}]/g, " ").split(/\s[-\u2013\u2014|:]\s*|\s*[-\u2013\u2014|:]\s|,|\u00a0-/)[0].replace(/\b\d+\s*(?:-\s*\d+)?\s*\+?\s*(?:years?|yrs?)\b.*$/i, " ");
  text = text.replace(/\s+(?:[IVX]+|\d+)\s*$/, "").replace(/\s+/g, " ").trim();
  const level = text.match(seniority)?.[0];
  const held = (data.experiences || []).map(item => item.title || "").join(" ");
  const plain = level?.toLowerCase().replace(/\.$/, "");
  const same = { sr: "sr|senior", senior: "sr|senior", jr: "jr|junior", junior: "jr|junior" }[plain] || plain;
  if (level && !new RegExp(`\\b(?:${same})\\b`, "i").test(held)) text = text.replace(seniority, " ").replace(/\s+/g, " ").trim();
  // One leftover word such as "Tech" or "Specialist" is not a job title.
  if (!/\s/.test(text) && (!/(?:er|or|ist|ant|yst|ect|se)$/i.test(text) || /^specialist$/i.test(text))) return "";
  return text.length >= 3 && text.length <= 80 ? text : "";
}

// ---- Writing checks (English rules) ----
const weakOpeners = ["responsible for", "helped with", "helped to", "helped", "assisted with", "assisted in", "assisted", "involved in", "participated in", "worked on", "tasked with", "duties included", "in charge of"];
const weakOpener = new RegExp(`^\\W*(?:${weakOpeners.join("|")})\\b`, "i");
const firstPerson = /\bI\b|\b(?:[Mm]e|[Mm]y|[Mm]ine|[Mm]yself)\b/;
function writingTips(text) {
  const tips = [];
  if (weakOpener.test(text)) tips.push("Weak opening. Start with what you did, such as Built, Led or Reduced.");
  if (firstPerson.test(text)) tips.push("Leave out I, me and my.");
  if (text.split(/\s+/).length > 35) tips.push("Long. Aim for under 35 words.");
  if (!/\d/.test(text)) tips.push("No number. Add a size, count or result if you have one.");
  return tips;
}

// ---- Fact check for a reworded line ----
const wordPattern = /[\p{L}\p{N}][\p{L}\p{N}_+#./&-]*/gu;
const wordsOf = text => [...String(text).matchAll(wordPattern)].map(match => ({ word: match[0].replace(/[.\-/]+$/, ""), index: match.index }));
const numbersOf = text => new Set((String(text).match(/\d+(?:[.,]\d+)*/g) || []).map(number => number.replace(/,/g, "")));
function factTokens(text) {
  const tokens = new Set();
  for (const { word, index } of wordsOf(text)) {
    if (word.length < 2) continue;
    const before = text.slice(0, index);
    const startsSentence = /^\W*$/u.test(before) || /[.!?;:\n]\s*["'(]*$/.test(before);
    const toolLike = /[\d+#]|[\p{L}\p{N}][./][\p{L}\p{N}]/u.test(word);
    const acronym = word === word.toUpperCase() && /\p{L}/u.test(word);
    if (toolLike || acronym || (/^\p{Lu}/u.test(word) && !startsSentence)) tokens.add(word.toLowerCase());
  }
  return tokens;
}
// Why "after" is not a faithful rewording of "before". Empty when it is safe to offer.
function factProblems(before, after, knownSkills = []) {
  const problems = [];
  const old = numbersOf(before), now = numbersOf(after);
  if ([...now].some(number => !old.has(number))) problems.push("adds a number");
  if ([...old].some(number => !now.has(number))) problems.push("drops a number");
  const oldWords = new Set(wordsOf(before).map(item => item.word.toLowerCase())), newWords = new Set(wordsOf(after).map(item => item.word.toLowerCase()));
  const added = [...factTokens(after)].filter(token => !oldWords.has(token));
  const dropped = [...factTokens(before)].filter(token => !newWords.has(token));
  if (added.length) problems.push(`adds ${added.join(", ")}`);
  if (dropped.length) problems.push(`drops ${dropped.join(", ")}`);
  for (const skill of knownSkills) {
    const had = names(before, skill), has = names(after, skill);
    if (has && !had) problems.push(`adds ${skill}`);
    if (had && !has) problems.push(`drops ${skill}`);
  }
  return [...new Set(problems)];
}

// ---- Bullets ----
function scoreBullet(text, keywords) {
  const hits = keywords.filter(keyword => names(text, keyword.name));
  const score = Math.min(100, 20 * hits.length) + (/\d/.test(text) ? 10 : 0) - (weakOpener.test(text) ? 5 : 0);
  return { score, keywords: hits.map(keyword => keyword.name) };
}
function rankedRoles(data, keywords) {
  return (data.experiences || []).map((role, roleIndex) => ({ ...role, roleIndex,
    bullets: bulletLines(role.details).map((text, index) => ({ id: `${roleIndex}.${index}`, index, text, tips: writingTips(text), ...scoreBullet(text, keywords) }))
      .sort((a, b) => b.score - a.score || a.index - b.index) })).filter(role => role.title || role.company || role.bullets.length);
}
// The order to leave bullets out in: least relevant role first, never the last one of a role.
function trimOrder(roles, locked = new Set()) {
  const left = new Map(roles.map(role => [role.roleIndex, role.bullets.length]));
  const relevance = role => role.bullets.reduce((sum, bullet) => sum + bullet.score, 0) / (role.bullets.length || 1);
  const candidates = roles.flatMap(role => role.bullets.map(bullet => ({ role, bullet, relevance: relevance(role) })));
  candidates.sort((a, b) => a.relevance - b.relevance || a.bullet.score - b.bullet.score || b.role.roleIndex - a.role.roleIndex || b.bullet.index - a.bullet.index);
  const order = [];
  for (const { role, bullet } of candidates) {
    if (left.get(role.roleIndex) <= 1 || locked.has(bullet.id)) continue;
    left.set(role.roleIndex, left.get(role.roleIndex) - 1);
    order.push(bullet.id);
  }
  return order;
}
// Leaves out the fewest bullets that make the resume fit. measure(drops) returns a page count.
// When even the shortest version is too long, nothing is dropped.
function fitToPages(order, measure, maxPages) {
  const pagesFor = count => measure(new Set(order.slice(0, count)));
  const base = pagesFor(0);
  if (!maxPages || base <= maxPages) return { drops: new Set(), pages: base, status: "fits" };
  if (!order.length || pagesFor(order.length) > maxPages) return { drops: new Set(), pages: base, status: "over" };
  let low = 0, high = order.length;
  while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (pagesFor(middle) <= maxPages) high = middle; else low = middle; }
  return { drops: new Set(order.slice(0, high)), pages: pagesFor(high), status: "trimmed" };
}

// ---- Skills: the job's first, in the job's spelling ----
function orderSkills(value, keywords, changes) {
  const byKey = new Map(keywords.map(keyword => [keyword.key, keyword]));
  const seen = new Set();
  const items = splitList(value).filter(item => { const key = technologyKey(item); if (seen.has(key)) return false; seen.add(key); return true; });
  const matched = [], rest = [];
  for (const item of items) {
    const keyword = byKey.get(technologyKey(item));
    if (!keyword) { rest.push(item); continue; }
    if (squash(keyword.name) !== squash(item)) changes.push(`Wrote ${item} as ${keyword.name}, the way the job does`);
    matched.push(squash(keyword.name) === squash(item) ? item : keyword.name);
  }
  if (matched.length && rest.length && items.slice(0, matched.length).some(item => !byKey.has(technologyKey(item)))) changes.push(`Moved ${matched.slice(0, 4).join(", ")}${matched.length > 4 ? ` and ${matched.length - 4} more` : ""} to the front`);
  return [...matched, ...rest];
}

// A first summary made only of facts on the profile, for people who have not written one.
function draftSummary(data, headline, years, keywords = []) {
  const skills = keywords.filter(keyword => hasKeyword(data, keyword)).map(keyword => keyword.name);
  const list = (skills.length ? skills : [...splitList(data.technologies), ...splitList(data.skills)]).slice(0, 4);
  if (!headline || !list.length) return "";
  const whole = Math.floor(years || 0);
  const joined = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0];
  return `${headline}${whole >= 1 ? ` with ${whole} ${whole === 1 ? "year" : "years"} of experience` : ""} skilled in ${joined}.`;
}

// Builds the tailored profile. The profile passed in is never changed.
function tailorResume(data, job, options = {}) {
  const keywords = options.keywords || (job ? jobKeywords(job, data) : []);
  const changes = [];
  const edits = options.edits || {};
  const excluded = options.excluded || new Set();
  const confirmed = new Set(options.confirmed || []);
  const roles = rankedRoles(data, keywords).map(role => ({ ...role, bullets: job ? role.bullets : [...role.bullets].sort((a, b) => a.index - b.index) }));
  const experiences = roles.map(role => ({ title: role.title || "", company: role.company || "", startDate: role.startDate || "", endDate: role.endDate || "",
    details: role.bullets.filter(bullet => !excluded.has(bullet.id)).map(bullet => edits[bullet.id] || bullet.text).join("\n") }));
  const technologies = orderSkills(data.technologies, keywords, changes);
  const skills = orderSkills(data.skills, keywords, changes);
  const listed = new Set([...technologies, ...skills].map(technologyKey));
  const history = historyText(data);
  const evidenced = keywords.filter(keyword => !listed.has(keyword.key) && names(history, keyword.name)).map(keyword => keyword.name);
  if (evidenced.length) changes.push(`Listed ${evidenced.join(", ")}, which your work history already mentions`);
  const extra = keywords.filter(keyword => confirmed.has(keyword.key) && !listed.has(keyword.key) && !evidenced.includes(keyword.name)).map(keyword => keyword.name);
  if (extra.length) changes.push(`Added ${extra.join(", ")}, which you confirmed`);
  const moved = roles.filter(role => role.bullets.some((bullet, position) => bullet.index !== position)).length;
  if (moved) changes.push(`Put the most relevant points first in ${moved} ${moved === 1 ? "role" : "roles"}`);
  const dropped = roles.reduce((sum, role) => sum + role.bullets.filter(bullet => excluded.has(bullet.id)).length, 0);
  if (dropped) changes.push(`Left out ${dropped} ${dropped === 1 ? "point" : "points"}`);
  const reworded = Object.keys(edits).length;
  if (reworded) changes.push(`Reworded ${reworded} ${reworded === 1 ? "point" : "points"} with your approval`);
  const headline = options.headline ?? data.resumeHeadline ?? "";
  const summary = options.summary ?? data.summary ?? "";
  return { profile: { ...data, technologies: [...extra, ...evidenced, ...technologies].join(", "), skills: skills.join(", "), experiences, summary, resumeHeadline: headline }, roles, keywords, changes };
}

// ---- Resume score for one job, 25 to 100 ----
// 25 is the lowest score, for a resume that shares nothing with the job yet.
const lowestScore = 25;
// Keywords carry most of it, so a tidy resume for the wrong job stays low.
const weights = { keywords: 0.5, skills: 0.25, title: 0.1, sections: 0.05, experience: 0.1 };
const fillers = new Set(["a", "an", "and", "the", "of", "for", "in", "to", "at"]);
const titleWords = text => new Set((String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(word => !fillers.has(word)));
function matchScore(data, job, keywords, headline = data.resumeHeadline || "", years = null) {
  const required = keywords.filter(keyword => keyword.required);
  const share = list => (list.length ? 100 * list.filter(keyword => hasKeyword(data, keyword)).length / list.length : null);
  const title = cleanTitle(job.title, data);
  let titleScore = null;
  if (title) {
    const wanted = titleWords(title), have = titleWords(headline);
    titleScore = squash(headline).includes(squash(title)) ? 100 : squash(data.summary).includes(squash(title)) ? 75 : 50 * [...wanted].filter(word => have.has(word)).length / (wanted.size || 1);
  }
  const sections = [data.fullName, data.email, data.mobile, data.summary, (data.experiences || []).some(item => item.title), data.education, splitList(data.skills).length || splitList(data.technologies).length];
  const minimum = job.assessment?.minimumYears;
  const experience = typeof minimum === "number" && minimum > 0 && typeof years === "number" ? Math.min(100, 100 * years / minimum) : null;
  const parts = { experience, keywords: share(keywords), skills: share(required), title: titleScore, sections: 100 * sections.filter(Boolean).length / sections.length };
  let total = 0, weight = 0;
  for (const [key, value] of Object.entries(parts)) if (value !== null) { total += value * weights[key]; weight += weights[key]; }
  return { score: Math.round(lowestScore + (total / weight) * (100 - lowestScore) / 100), parts, matched: keywords.filter(keyword => hasKeyword(data, keyword)), missing: keywords.filter(keyword => !hasKeyword(data, keyword)) };
}

const api = { jobKeywords, hasKeyword, cleanTitle, writingTips, factProblems, scoreBullet, rankedRoles, trimOrder, fitToPages, orderSkills, draftSummary, tailorResume, matchScore, splitList, bulletLines };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.resumeTailor = api;
})(typeof window !== "undefined" ? window : globalThis);
