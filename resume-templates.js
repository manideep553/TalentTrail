// Seven resume templates. Real text, standard section names, no tables, icons or photos, and the text
// is always written in reading order, so hiring software can follow it. Only "Sidebar" has two columns.
//
// "Modern" and "Classic" adapt the layout and styles of Resume Matcher's Clean and LaTeX templates
// (https://github.com/srbhr/Resume-Matcher), licensed under the Apache License, Version 2.0.
// See third-party-notices.txt. Changes: rewritten as plain HTML and CSS, simpler entry lines,
// sections reordered. "First job" is TalentTrail's own.
//
// "Side headings", "Panels", "Editorial" and "Sidebar" adapt the Bronzor, Lapras, Smeargle and Ditgar
// designs of Reactive Resume (https://github.com/AmruthPillai/Reactive-Resume), Copyright (c) 2026
// Amruth Pillai, MIT License. Changes: rebuilt as HTML and CSS, without photos or icons, other fonts and colours.
(function (root) {
const tailor = typeof module !== "undefined" && module.exports ? require("./resume-tailor") : root.resumeTailor;
const { splitList, bulletLines } = tailor;

const templates = [
  { id: "modern", name: "Modern", bestFor: "Technology, design, marketing, sales", order: ["summary", "skills", "experience", "education", "certifications"] },
  { id: "classic", name: "Classic", bestFor: "Finance, law, healthcare, teaching, government, HR", order: ["summary", "experience", "education", "certifications", "skills"] },
  { id: "first", name: "First job", bestFor: "Graduates, interns, under 2 years of experience", order: ["summary", "education", "skills", "experience", "certifications"] },
  { id: "labelled", name: "Side headings", bestFor: "Software, engineering, research", order: ["summary", "experience", "skills", "education", "certifications"] },
  { id: "panels", name: "Panels", bestFor: "Operations, consulting, project management", order: ["summary", "experience", "education", "skills", "certifications"] },
  { id: "editorial", name: "Editorial", bestFor: "Writing, content, communications", order: ["summary", "experience", "skills", "education", "certifications"] },
  { id: "sidebar", name: "Sidebar", bestFor: "Creative and client-facing roles. Two columns, so some hiring software may read it less well", order: ["summary", "experience"], side: ["skills", "education", "certifications"] }
];
const technical = /\b(?:software|developer|programmer|full[\s-]?stack|front[\s-]?end|back[\s-]?end|devops|sre|cloud|data|qa|sdet|engineer|architect|designer?|ux|ui|product|marketing|sales|growth|content)\b/i;
const traditional = /\b(?:account(?:ant|ing|s)|audit(?:or)?|financ(?:e|ial)|bank(?:er|ing)|tax|legal|lawyer|attorney|paralegal|compliance|nurs(?:e|ing)|doctor|physician|pharmac\w*|medical|clinical|health\w*|teacher|lecturer|professor|school|education|government|public sector|clerk|administrat\w*|secretary|human resources|hr|recruit\w*|civil|mechanical|electrical|operations|logistics|supply chain)\b/i;
function recommend(title, years) {
  if (typeof years === "number" && years < 2) return "first";
  if (/\b(?:writer|copywriter|editor|journalist|content|communications?)\b/i.test(title)) return "editorial";
  if (/\b(?:operations|supply chain|logistics|consultant|(?:project|program(?:me)?) manager)\b/i.test(title) && !/\b(?:software|developer|devops)\b/i.test(title)) return "panels";
  if (traditional.test(title) && !/\b(?:software|developer|programmer|full[\s-]?stack|devops)\b/i.test(title)) return "classic";
  return technical.test(title) || !title ? "modern" : "classic";
}

const escape = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function month(value) { const [year, number] = String(value || "").split("-"); return year && months[Number(number) - 1] ? `${months[Number(number) - 1]} ${year}` : ""; }
function dates(role) { const start = month(role.startDate), end = month(role.endDate); return start ? `${start} \u2013 ${end || "Present"}` : end; }
// "B.Tech Computer Science, Anna University, 2016 - 2020" becomes a bold degree, its school, and dates on the right.
const yearText = "(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.? )?(?:19|20)\\d{2}";
const endingDates = new RegExp(`^(.*?\\S)[\\s,|(\\u2013-]+(${yearText}(?:\\s*(?:-|\\u2013|to)\\s*(?:${yearText}|present))?)\\)?$`, "i");
function entry(line) {
  const [, before, when] = endingDates.exec(line) || [];
  const text = (before || line).replace(/[\s,|(\u2013-]+$/, "");
  if (!when || /\b(?:in|since|of|from|by|class)$/i.test(text)) return `<p class="rt-line">${escape(line)}</p>`;
  const [, name, rest] = /^([^,|]+?)\s*[,|]\s*(.+)$/.exec(text) || [null, text, ""];
  return `<div class="rt-entry"><div class="rt-role-head"><p><strong>${escape(name)}</strong></p><p class="rt-dates">${escape(when.replace(/\s*(?:-|\u2013|\bto\b)\s*/i, " \u2013 "))}</p></div>${rest ? `<p class="rt-company">${escape(rest)}</p>` : ""}</div>`;
}

function links(data) {
  return String(data.links || "").split("\n").map(line => line.trim()).filter(Boolean).map(line => (/^https?:\/\//i.test(line) ? line : `https://${line}`)).filter(href => { try { return ["http:", "https:"].includes(new URL(href).protocol); } catch { return false; } })
    .slice(0, 4).map(href => ({ href, label: href.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/$/, "") }));
}
function render(data, templateId = "modern") {
  const template = templates.find(item => item.id === templateId) || templates[0];
  const lines = value => bulletLines(value).map(entry).join("");
  const technologies = splitList(data.technologies).slice(0, 40), skills = splitList(data.skills).slice(0, 30);
  const sections = {
    summary: ["Summary", [data.summary, data.experienceSummary].filter(Boolean).map(text => `<p>${escape(text)}</p>`).join("")],
    skills: ["Skills", [technologies.length ? `<p class="rt-line"><strong>Technologies:</strong> ${escape(technologies.join(", "))}</p>` : "", skills.length ? `<p class="rt-line">${technologies.length ? "<strong>Core skills:</strong> " : ""}${escape(skills.join(", "))}</p>` : ""].join("")],
    experience: ["Work Experience", (data.experiences || []).filter(role => role.title || role.company || role.details).map(role => {
      const bullets = bulletLines(role.details);
      return `<div class="rt-role"><div class="rt-role-head"><p><strong>${escape(role.title || role.company)}</strong></p>${dates(role) ? `<p class="rt-dates">${escape(dates(role))}</p>` : ""}</div>${role.title && role.company ? `<p class="rt-company">${escape(role.company)}</p>` : ""}${bullets.length ? `<ul>${bullets.map(line => `<li>${escape(line)}</li>`).join("")}</ul>` : ""}</div>`;
    }).join("")],
    education: ["Education", lines(data.education)],
    certifications: ["Certifications", lines(data.certifications)]
  };
  const list = keys => keys.map(key => (sections[key][1] ? `<section class="rt-section rt-${key}"><h2>${sections[key][0]}</h2>${sections[key][1]}</section>` : "")).join("");
  // Links sit on their own line, so a long one never leaves a separator hanging at a line end.
  const row = items => (items.length ? `<p class="rt-contact">${items.map(item => `<span>${item}</span>`).join('<span class="rt-sep"> | </span>')}</p>` : "");
  const contact = row([data.profileRegion, data.mobile, data.email].filter(Boolean).map(escape)) + row(links(data).map(link => `<a href="${escape(link.href)}">${escape(link.label)}</a>`));
  return `<header class="rt-header"><h1>${escape(data.fullName || "Your name")}</h1>${data.resumeHeadline ? `<p class="rt-headline">${escape(data.resumeHeadline)}</p>` : ""}${contact}</header>` +
    (template.side ? `<div class="rt-main">${list(template.order)}</div><div class="rt-side">${list(template.side)}</div>` : list(template.order));
}

const api = { templates, recommend, render };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.resumeTemplates = api;
})(typeof window !== "undefined" ? window : globalThis);
