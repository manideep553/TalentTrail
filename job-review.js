// Rule-based review of a job posting against a candidate profile.
// No AI model is involved: every result is computed from the posting text, the
// technologies the job provider lists, and what the candidate entered. The same
// inputs always give the same answer, and it runs in well under a millisecond.
const { searchTitles } = require("./role-options");
const { effectiveYears, totalMonths, formatYears, minimumYears } = require("./experience-options");

const dimensions = ["experience", "technologies", "role", "requirements"];

const { technologyAliases, knownTechnologies, squash, technologyKey, spellings, mentions, ambiguous } = require("./skill-terms");
const sentences = text => String(text || "").split(/(?<=[.!?;])\s+|\n+|\s*[\u2022\u25cf\u25aa]\s*/).map(part => part.trim()).filter(Boolean);
const optionalPattern = /nice[\s-]to[\s-]have|good[\s-]to[\s-]have|preferred|\bplus\b|bonus|desirable|desired|optional|advantage|ideally|familiarity with|exposure to/i;

function experienceYears(experiences = [], now = new Date()) {
  const months = totalMonths(experiences, now);
  return months === null ? null : months / 12;
}

function candidateSnapshot(profile) {
  const experiences = (profile.experiences || []).map(({ title, company, startDate, endDate, details }) => ({ title, company, startDate, endDate, details }));
  return { yearsOfExperience: effectiveYears(profile, experienceYears(experiences)), experienceSource: profile.experienceOverrideYears || profile.experienceOverrideMonths ? "user override" : "dated work history", experiences,
    skills: profile.skills || "", technologies: profile.technologies || "",
    summary: profile.summary || "", experienceSummary: profile.experienceSummary || "",
    education: profile.education || "", certifications: profile.certifications || "",
    preferences: { roles: searchTitles(profile.roleCategories, profile.jobTitles), country: profile.country || "", state: profile.state || "", cities: profile.cities || "", remoteOnly: Boolean(profile.remoteOnly), compensation: profile.packageDetails || "" } };
}

function applyExperienceRule(assessment, job, candidate, reading = null) {
  const stated = minimumYears(job.requiredExperience);
  const minimum = typeof reading?.minimumYears === "number" ? reading.minimumYears : stated;
  const years = candidate?.yearsOfExperience;
  const known = typeof years === "number" && Number.isFinite(years) && years >= 0;
  if (minimum !== null && known) {
    assessment.experience = { status: years >= minimum ? "aligned" : "gap",
      reason: `Posting asks for ${formatYears(minimum)}+ years. Your ${candidate.experienceSource || "dated work history"} shows ${formatYears(years)}.`,
      jobEvidence: job.requiredExperience || `${formatYears(minimum)}+ years`, candidateEvidence: `${formatYears(years)} years` };
  } else {
    assessment.experience = { status: "unknown", jobEvidence: "", candidateEvidence: "",
      reason: minimum === null ? "The posting does not state a minimum number of years." : "Add dated roles or an experience override to compare." };
  }
  assessment.minimumYears = minimum;
  const values = dimensions.map(key => assessment[key]?.status || "unknown");
  assessment.verdict = values.includes("gap") ? "Requirements gap" : values.includes("unknown") ? "Needs review" : "Potential match";
  return assessment;
}

// Technologies the posting requires. The provider's own list is used when present;
// otherwise known technology names are picked out of the description, leaving out
// anything in a sentence that marks it as optional.
function requiredTechnologies(job, candidateNames = []) {
  const listed = (job.postingTechnologies || []).filter(item => item && typeof item.name === "string" && item.name.trim());
  const seen = new Set();
  const unique = names => names.filter(name => { const key = technologyKey(name); if (!key || seen.has(key)) return false; seen.add(key); return true; });
  if (listed.length) {
    return unique(listed.filter(item => !/prefer|optional|nice|bonus|plus/i.test(item.strength || "")).map(item => item.name.trim())).slice(0, 15);
  }
  const required = sentences(job.roleDetails).filter(sentence => !optionalPattern.test(sentence)).join("\n");
  const vocabulary = [...knownTechnologies, ...candidateNames.map(squash)];
  const found = name => (ambiguous[technologyKey(name)] ? ambiguous[technologyKey(name)].test(required) : spellings(name).some(spelling => mentions(required, spelling)));
  const names = vocabulary.filter(name => name.length > 1 && found(name));
  // "Spring Boot" should not also count as "Spring", nor "React Native" as "React".
  const partOfLonger = name => names.some(other => other !== name && squash(other).split(" ").length > 1 && squash(other).split(" ").includes(squash(name)));
  return unique(names.filter(name => !partOfLonger(name))).slice(0, 15);
}

function reviewTechnologies(job, candidate, reading = null) {
  const listedByCandidate = `${candidate.technologies}\n${candidate.skills}`.split(/[,;\n|]+/).map(item => item.trim()).filter(Boolean);
  const owned = new Set(listedByCandidate.map(technologyKey));
  const history = [candidate.summary, candidate.experienceSummary, ...(candidate.experiences || []).map(item => `${item.title || ""}\n${item.details || ""}`)].join("\n");
  const seen = new Set();
  const fromReading = (reading?.requiredTechnologies || []).filter(name => { const key = technologyKey(name); if (!key || seen.has(key)) return false; seen.add(key); return true; }).slice(0, 15);
  const required = fromReading.length ? fromReading : requiredTechnologies(job, listedByCandidate);
  const technologyChecks = required.map(name => ({ name, matched: owned.has(technologyKey(name)) || spellings(name).some(spelling => mentions(history, spelling)) }));
  if (!technologyChecks.length) {
    return { technologyChecks, technologies: { status: "unknown", reason: "The posting does not name specific technologies.", jobEvidence: "", candidateEvidence: "" } };
  }
  const matched = technologyChecks.filter(item => item.matched).map(item => item.name);
  const missing = technologyChecks.filter(item => !item.matched).map(item => item.name);
  return { technologyChecks, technologies: { status: missing.length ? "gap" : "aligned",
    reason: `${matched.length} of ${technologyChecks.length} required technologies are on your profile.${missing.length ? ` Missing: ${missing.join(", ")}.` : ""}`,
    jobEvidence: required.join(", "), candidateEvidence: matched.join(", ") } };
}

const roleFamilies = [
  ["Fullstack", /full[\s-]?stack/i], ["Frontend", /front[\s-]?end|\bui\b|\bweb (?:developer|engineer)|react|angular|\bvue\b/i],
  ["Backend", /back[\s-]?end|\bapi\b|server[\s-]side/i], ["DevOps", /devops|\bsre\b|site reliability|platform engineer|infrastructure|release engineer/i],
  ["Cloud", /cloud/i], ["Data", /\bdata\b|machine learning|\bml\b|analytics|\betl\b|\bbi\b|business intelligence/i],
  ["QA", /\bqa\b|quality|test|sdet/i], ["Mobile", /mobile|android|\bios\b|flutter|react native/i]
];
const families = title => roleFamilies.filter(([, pattern]) => pattern.test(title)).map(([name]) => name);
// Fullstack overlaps with both halves, so either side counts as a match.
const related = { Fullstack: ["Frontend", "Backend"], Frontend: ["Fullstack"], Backend: ["Fullstack"], Cloud: ["DevOps"], DevOps: ["Cloud"] };

function reviewRole(job, candidate) {
  const wanted = candidate.preferences?.roles || [];
  const blank = { jobEvidence: job.title || "", candidateEvidence: wanted.join(", ") };
  if (!wanted.length) return { status: "unknown", reason: "Choose a target role on the Search tab to compare.", ...blank };
  const title = String(job.title || "");
  const exact = wanted.find(role => squash(title).includes(squash(role)));
  if (exact) return { status: "aligned", reason: `The title matches your target role ${exact}.`, ...blank };
  const jobFamilies = families(title);
  const wantedFamilies = [...new Set(wanted.flatMap(families))];
  if (!jobFamilies.length) return { status: "unknown", reason: "The title is general. Read the description for the specialty.", ...blank };
  if (!wantedFamilies.length) return { status: "unknown", reason: "Your target roles could not be compared with this title.", ...blank };
  const shared = jobFamilies.filter(name => wantedFamilies.includes(name));
  if (shared.length) return { status: "aligned", reason: `${shared.join(" and ")} role, which is one of your targets.`, ...blank };
  const near = jobFamilies.filter(name => (related[name] || []).some(other => wantedFamilies.includes(other)));
  if (near.length) return { status: "unknown", reason: `${near.join(" and ")} role, close to your ${wantedFamilies.join(" and ")} target. Check the responsibilities.`, ...blank };
  return { status: "gap", reason: `${jobFamilies.join(" and ")} role. Your targets are ${wantedFamilies.join(" and ")}.`, ...blank };
}

function reviewRequirements(job, candidate, reading = null) {
  const required = sentences(job.roleDetails).filter(sentence => !optionalPattern.test(sentence));
  let degree = required.find(sentence => /\b(bachelor'?s?|master'?s?|b\.?\s?tech|m\.?\s?tech|b\.?\s?e\.?|b\.?\s?sc|m\.?\s?sc|mba|ph\.?\s?d|degree|graduate)\b/i.test(sentence));
  let certificate = required.find(sentence => /certif/i.test(sentence));
  if (reading) {
    // The stored reading decides what the posting asks for; the rules above only supply the quote.
    degree = reading.degreeRequired ? `${degree || "A degree is required."}${reading.degreeOrEquivalent ? " Equivalent experience is accepted." : ""}` : "";
    certificate = reading.certifications.length ? `Certification: ${reading.certifications.join(", ")}.` : "";
  }
  const notes = [];
  let gap = false, met = false;
  if (degree) {
    if (String(candidate.education || "").trim()) { met = true; notes.push("The posting asks for a degree and your Education section has an entry."); }
    else if (/equivalent|or relevant experience|or related experience/i.test(degree)) notes.push("The posting asks for a degree or equivalent experience.");
    else { gap = true; notes.push("The posting asks for a degree and your Education section is empty."); }
  }
  if (certificate) {
    if (String(candidate.certifications || "").trim()) notes.push("The posting mentions a certification. Compare it with the ones you listed.");
    else { gap = true; notes.push("The posting mentions a certification and you have none listed."); }
  }
  const other = reading?.otherRequirements || [];
  if (other.length) notes.push(`Also asks for: ${other.join("; ")}. Check these yourself.`);
  return { status: gap ? "gap" : met ? "aligned" : "unknown",
    reason: notes.join(" ") || "No degree or certificate requirement was found in the posting.",
    jobEvidence: [degree, certificate, ...other].filter(Boolean).join(" ").slice(0, 600), candidateEvidence: [candidate.education, candidate.certifications].filter(Boolean).join("; ").slice(0, 600) };
}

// "reading" is the stored AI reading of the posting when there is one. The comparison with the
// person's profile is always done by the rules here, so a review is instant either way.
function reviewJob(job, candidate, reading = null) {
  const { technologyChecks, technologies } = reviewTechnologies(job, candidate, reading);
  const assessment = { technologies, technologyChecks, role: reviewRole(job, candidate), requirements: reviewRequirements(job, candidate, reading), method: reading ? "ai" : "rules" };
  if (reading?.summary) assessment.summary = reading.summary;
  if (reading?.optionalTechnologies?.length) assessment.optionalTechnologies = reading.optionalTechnologies;
  return applyExperienceRule(assessment, job, candidate, reading);
}

module.exports = { reviewJob, candidateSnapshot, experienceYears, applyExperienceRule, requiredTechnologies, technologyKey };
