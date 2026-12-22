const fields = [
  "firstName",
  "lastName",
  "mobile",
  "email",
  "profileRegion",
  "links",
  "summary",
  "skills",
  "technologies",
  "experienceSummary",
  "education",
  "certifications",
  "experienceOverrideYears",
  "experienceOverrideMonths",
  "jobView",
  "jobSort",
  "jobWorkMode",
  "country",
  "countryCode",
  "state",
  "stateCode",
  "cities",
  "location",
  "packageDetails",
  "jobTitles",
  "roleCategories",
  "mustHaveKeywords",
  "preferredCompanies",
  "preferredCompaniesOnly",
  "remoteOnly",
  "resumeHeadline",
  "resumeTemplate"
];

const $ = (id) => document.getElementById(id);
let uploadedResumeFile = null;
let extractedResumeText = "";
let workspaceGeneration = 0;
let jobSearchVersion = 0;
let currentJobSearch = null;
let currentJobSearchData = null;
let loadingMoreJobs = false;
let currentJobsPage = 1;
let jobRecords = new Map();
let toastTimer;

function renderIcons() {
  window.lucide?.createIcons({ attrs: { "aria-hidden": "true" } });
}

function showToast(message, kind = "info") {
  clearTimeout(toastTimer);
  const text = String(message || "");
  const toast = $("toast");
  toast.textContent = text;
  toast.dataset.kind = kind;
  toast.setAttribute("role", kind === "error" ? "alert" : "status");
  toast.hidden = false;
  // Longer messages and errors stay long enough to read; click dismisses early.
  toastTimer = setTimeout(() => { toast.hidden = true; }, Math.min(9000, (kind === "error" ? 5000 : 2500) + text.length * 35));
}
function showError(error) { showToast(error?.message || String(error || "Something went wrong."), "error"); }
$("toast").addEventListener("click", () => { clearTimeout(toastTimer); $("toast").hidden = true; });

function readForm() {
  const data = Object.fromEntries(fields.map((field) => {
    const element = $(field);
    return [field, element.type === "checkbox" ? element.checked : element.value.trim()];
  }));
  data.experiences = readExperiences();
  data.totalExperience = calculateTotalExperience(data.experiences);
  data.fullName = [data.firstName, data.lastName].filter(Boolean).join(" ");
  return data;
}

function profileChanged() {
  const data = readForm();
  updateTabBadges(data);
  window.portal?.queueProfileSave(data);
}

function profileNameFields(data) {
  if (data.firstName !== undefined || data.lastName !== undefined) {
    return { firstName: String(data.firstName || ""), lastName: String(data.lastName || "") };
  }
  const parts = String(data.fullName || "").trim().split(/\s+/).filter(Boolean);
  return { firstName: parts.shift() || "", lastName: parts.join(" ") };
}

function writeForm(data) {
  data = { ...data, ...profileNameFields(data) };
  migrateContactDetails(data);
  fields.forEach((field) => {
    if (data[field] === undefined) return;
    const element = $(field);
    if (element.type === "checkbox") {
      element.checked = Boolean(data[field]);
    } else {
      element.value = field === "preferredCompanies" ? window.companyPreferences.parseCompanies(data[field]).join("\n") : data[field];
    }
  });
  renderExperiences(normalizeExperiences(data));
  renderCompanyPreferences();
  renderRoleChoices();
  window.locationSelectors?.sync(data);
}

function renderRoleChoices() {
  const selected = window.roleOptions.selectedIds($("roleCategories").value);
  $("roleChoices").innerHTML = window.roleOptions.options.map(option => `<label><input type="checkbox" value="${option.id}" ${selected.includes(option.id) ? "checked" : ""}><span>${option.label}</span></label>`).join("");
}
$("roleChoices").addEventListener("change", () => {
  $("roleCategories").value = [...$("roleChoices").querySelectorAll("input:checked")].map(input => input.value).join("\n");
  updatePreview();
  profileChanged();
});

function renderCompanyPreferences(focusIndex, focusAction) {
  const companies = window.companyPreferences.parseCompanies($("preferredCompanies").value);
  $("preferredCompanies").value = companies.join("\n");
  $("companyPriorityList").innerHTML = companies.map((name, index) => `
    <li><span class="company-priority-number">${index + 1}</span><span class="preferred-company-name">${escapeHtml(name)}</span><div class="company-priority-controls">
      <button type="button" class="icon-button" data-company-action="up" data-company-index="${index}" title="Move ${escapeHtml(name)} up" aria-label="Move ${escapeHtml(name)} up" ${index === 0 ? "disabled" : ""}><i data-lucide="arrow-up"></i></button>
      <button type="button" class="icon-button" data-company-action="down" data-company-index="${index}" title="Move ${escapeHtml(name)} down" aria-label="Move ${escapeHtml(name)} down" ${index === companies.length - 1 ? "disabled" : ""}><i data-lucide="arrow-down"></i></button>
      <button type="button" class="icon-button" data-company-action="remove" data-company-index="${index}" title="Remove ${escapeHtml(name)}" aria-label="Remove ${escapeHtml(name)}"><i data-lucide="x"></i></button>
    </div></li>`).join("");
  $("addCompanyBtn").disabled = companies.length >= 5;
  $("companyNameInput").disabled = companies.length >= 5;
  renderIcons();
  if (focusIndex !== undefined) {
    const target = document.querySelector(`[data-company-index="${focusIndex}"][data-company-action="${focusAction}"]:not(:disabled)`)
      || document.querySelector(`[data-company-index="${focusIndex}"][data-company-action="remove"]`) || $("companyNameInput");
    target.focus();
  }
}

function addPreferredCompany() {
  const companies = window.companyPreferences.parseCompanies($("preferredCompanies").value);
  const name = $("companyNameInput").value.trim();
  const next = window.companyPreferences.parseCompanies([...companies, name]);
  if (!name || next.length === companies.length) {
    $("companyPreferenceError").hidden = false;
    $("companyPreferenceError").textContent = !name ? "Enter a company name." : "This company is already listed or the list is full.";
    return;
  }
  $("preferredCompanies").value = next.join("\n");
  $("companyNameInput").value = "";
  $("companyPreferenceError").hidden = true;
  renderCompanyPreferences();
  if (!$("companyNameInput").disabled) $("companyNameInput").focus();
  profileChanged();
}

$("addCompanyBtn").addEventListener("click", addPreferredCompany);
$("companyNameInput").addEventListener("input", () => { $("companyPreferenceError").hidden = true; });
$("companyNameInput").addEventListener("keydown", event => {
  if (event.key === "Enter") { event.preventDefault(); addPreferredCompany(); }
});
$("companyPriorityList").addEventListener("click", event => {
  const button = event.target.closest("[data-company-action]");
  if (!button) return;
  const companies = window.companyPreferences.parseCompanies($("preferredCompanies").value);
  const index = Number(button.dataset.companyIndex);
  const action = button.dataset.companyAction;
  let nextIndex = index;
  if (action === "remove") companies.splice(index, 1);
  else {
    nextIndex = index + (action === "up" ? -1 : 1);
    if (nextIndex < 0 || nextIndex >= companies.length) return;
    [companies[index], companies[nextIndex]] = [companies[nextIndex], companies[index]];
  }
  $("preferredCompanies").value = companies.join("\n");
  $("companyPreferenceError").hidden = true;
  renderCompanyPreferences(Math.min(nextIndex, companies.length - 1), action);
  profileChanged();
});

function migrateContactDetails(data) {
  if (!data.contact || (data.email && data.mobile)) return;
  const contact = String(data.contact);
  if (!data.email) {
    data.email = contact.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "";
  }
  if (!data.mobile) {
    data.mobile = contact.match(/(?:\+?\d[\d\s().-]{7,}\d)/)?.[0] || "";
  }
}

async function readResumeFile(file) {
  if (!file) return "";
  if (file.size > 10 * 1024 * 1024) throw new Error("Choose a resume smaller than 10 MB.");
  const extension = file.name.split(".").pop().toLowerCase();
  if (extension === "doc") throw new Error("Old .doc files can't be read. Save the resume as DOCX or PDF and add it again.");
  if (["txt", "md", "csv"].includes(extension)) return cleanResumeText(await file.text());
  if (["html", "htm"].includes(extension)) return cleanResumeText(htmlToText(await file.text()));
  if (extension === "rtf") return cleanResumeText(rtfToText(await file.text()));
  const buffer = await file.arrayBuffer();
  if (extension === "pdf") return cleanResumeText(await extractPdfText(buffer));
  if (extension === "docx") return cleanResumeText(await extractDocxText(buffer));
  if (extension === "odt") return cleanResumeText(await extractZipDocumentText(buffer, ["content.xml"]));
  return cleanResumeText(extractBinaryText(buffer));
}

function cleanResumeText(text) {
  return String(text || "")
    .replace(/\u0000/g, " ")
    .replace(/[•·▪●]/g, "\n- ")
    .replace(/[ \t]{2,}/g, " ")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^[^A-Za-z0-9@+()./-]+$/.test(line))
    .map((line) => line.slice(0, 3000))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const scriptPromises = {};

function loadScriptOnce(src) {
  if (scriptPromises[src]) return scriptPromises[src];
  scriptPromises[src] = new Promise((resolve, reject) => {
    const existing = [...document.scripts].find((script) => script.src === src);
    if (existing) {
      existing.addEventListener("load", resolve, { once: true });
      existing.addEventListener("error", reject, { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = resolve;
    script.onerror = reject;
    document.head.appendChild(script);
  });
  return scriptPromises[src];
}

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function rtfToText(rtf) {
  return rtf
    .replace(/\\'[0-9a-fA-F]{2}/g, " ")
    .replace(/\\par[d]?/g, "\n")
    .replace(/\\[a-z]+\d* ?/gi, "")
    .replace(/[{}]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extractPdfText(buffer) {
  const libraryText = await extractPdfTextWithLibrary(buffer);
  if (libraryText) return libraryText;
  const raw = decodeLatin1(buffer);
  const streamText = (await Promise.all([...raw.matchAll(/<<([\s\S]*?)>>\s*stream\r?\n?([\s\S]*?)\r?\n?endstream/g)].map(async (match) => {
    const dictionary = match[1];
    const stream = match[2];
    if (/FlateDecode/i.test(dictionary)) {
      const bytes = latin1ToBytes(stream);
      const inflated = await inflateDeflateRaw(bytes);
      return inflated || "";
    }
    return stream;
  }))).join("\n");
  const visibleText = `${streamText}\n${raw}`;
  const literalStrings = [...visibleText.matchAll(/\(([^()]{2,})\)\s*Tj/g)].map((match) => unescapePdfString(match[1]));
  const arrayStrings = [...visibleText.matchAll(/\[((?:\([^()]*\)|\s|-?\d+)+)\]\s*TJ/g)]
    .map((match) => [...match[1].matchAll(/\(([^()]*)\)/g)].map((part) => unescapePdfString(part[1])).join(""));
  const fallback = extractBinaryText(buffer);
  return [...literalStrings, ...arrayStrings, fallback].join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

async function extractPdfTextWithLibrary(buffer) {
  try {
    if (!window.pdfjsLib) {
      await loadScriptOnce("./pdf.min.js");
    }
    if (!window.pdfjsLib) return "";
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = "./pdf.worker.min.js";
    const documentProxy = await window.pdfjsLib.getDocument({ data: buffer, isEvalSupported: false }).promise;
    const pages = [];
    for (let pageNumber = 1; pageNumber <= Math.min(documentProxy.numPages, 100); pageNumber += 1) {
      const page = await documentProxy.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(pdfItemsToLines(content.items));
    }
    return pages.join("\n").replace(/\s+\n/g, "\n").trim();
  } catch (error) {
    return "";
  }
}

// PDF text arrives as positioned fragments. Fragments on the same baseline form a line;
// a change in vertical position starts a new one, so headings and bullets survive.
function pdfItemsToLines(items) {
  const lines = [];
  let current = null;
  for (const item of items) {
    if (typeof item.str !== "string") continue;
    const y = Math.round(item.transform?.[5] ?? 0);
    const x = item.transform?.[4] ?? 0;
    if (!current || Math.abs(current.y - y) > Math.max(2, (item.height || 10) * 0.5)) {
      current = { y, text: "", end: x };
      lines.push(current);
    }
    const gap = x - current.end;
    current.text += (current.text && gap > (item.height || 10) * 0.25 && !/\s$/.test(current.text) && !/^\s/.test(item.str) ? " " : "") + item.str;
    current.end = x + (item.width || 0);
    if (item.hasEOL) current = null;
  }
  return lines.map((line) => line.text.replace(/\s{2,}/g, " ").trim()).filter(Boolean).join("\n");
}

async function extractDocxText(buffer) {
  const mammothText = await extractDocxTextWithMammoth(buffer);
  if (mammothText) return mammothText;
  return extractZipDocumentText(buffer, [
    "word/document.xml",
    "word/header1.xml",
    "word/header2.xml",
    "word/footer1.xml",
    "word/footer2.xml"
  ]);
}

async function extractDocxTextWithMammoth(buffer) {
  try {
    if (!window.mammoth) {
      await loadScriptOnce("./mammoth.browser.min.js");
    }
    if (!window.mammoth) return "";
    const result = await window.mammoth.extractRawText({ arrayBuffer: buffer });
    return (result.value || "").trim();
  } catch (error) {
    return "";
  }
}

async function extractZipDocumentText(buffer, preferredPaths) {
  const files = await readZipEntries(buffer);
  const xml = preferredPaths.map((path) => files[path]).filter(Boolean).join("\n");
  if (!xml) return extractBinaryText(buffer);
  return xmlToText(xml);
}

async function readZipEntries(buffer) {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const files = {};
  let offset = 0;
  while (offset + 30 < bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) {
      offset += 1;
      continue;
    }
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const fileNameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + fileNameLength + extraLength;
    const name = new TextDecoder().decode(bytes.slice(nameStart, nameStart + fileNameLength));
    const data = bytes.slice(dataStart, dataStart + compressedSize);
    if (method === 0) {
      files[name] = new TextDecoder().decode(data);
    } else if (method === 8) {
      files[name] = await inflateDeflateRaw(data);
    }
    offset = dataStart + compressedSize;
  }
  return files;
}

async function inflateDeflateRaw(bytes) {
  if (!("DecompressionStream" in window)) return "";
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return await new Response(stream).text();
  } catch (error) {
    try {
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
      return await new Response(stream).text();
    } catch (fallbackError) {
      return "";
    }
  }
}

function xmlToText(xml) {
  return xml
    .replace(/<w:tab\/>/g, " ")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<\/text:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractBinaryText(buffer) {
  return decodeLatin1(buffer)
    .replace(/[^\x09\x0A\x0D\x20-\x7E]/g, " ")
    .split(/\s{2,}/)
    .filter((part) => /[A-Za-z]{3,}/.test(part))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeLatin1(buffer) {
  return new TextDecoder("latin1").decode(buffer);
}

function latin1ToBytes(value) {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) {
    bytes[index] = value.charCodeAt(index) & 255;
  }
  return bytes;
}

function unescapePdfString(value) {
  return value
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\n")
    .replace(/\\t/g, " ")
    .replace(/\\([()\\])/g, "$1");
}

// ---- Resume reading (rule-based) ----
// Turns resume text into profile fields without any AI model: sections are found by
// their headings, then each section is read with rules that fit its content.
const resumeSections = {
  summary: /^(?:professional |career |executive )?(?:summary|profile|objective|overview)$|^about(?: me)?$/,
  skills: /^(?:core |key |technical |professional |it )?(?:skills|competencies|expertise|strengths)(?: (?:and|&) (?:tools|technologies|expertise|abilities))?$|^(?:technologies|tech stack|tools|tools (?:and|&) technologies|technical proficiency|areas of expertise)$/,
  experience: /^(?:work |professional |relevant |employment |career )?(?:experience|history)$|^(?:work|employment) history$|^experience (?:summary|details)$|^internships?$/,
  projects: /^(?:key |personal |academic |selected )?projects?(?: experience)?$/,
  education: /^(?:education|academics?|academic (?:background|qualifications?|details|profile)|educational (?:background|qualifications?)|qualifications?)$/,
  certifications: /^(?:certifications?|certificates?|licen[cs]es?(?: (?:and|&) certifications?)?|certifications? (?:and|&) (?:courses|training|licen[cs]es)|courses(?: (?:and|&) certifications?)?|training)$/,
  other: /^(?:achievements?|accomplishments?|awards?(?: (?:and|&) (?:honou?rs|achievements?))?|honou?rs|languages?|interests?|hobbies|references?|publications?|volunteer(?:ing)?(?: experience)?|activities|extra[\s-]?curricular(?: activities)?|personal (?:details|information)|declaration|contact(?: details| information)?|links?)$/
};
const roleWords = /\b(?:engineer|developer|manager|analyst|designer|consultant|architect|lead|specialist|intern|administrator|officer|executive|associate|director|scientist|tester|programmer|coordinator|head|founder|trainee|sde|sdet|devops|technician|supervisor|assistant|accountant|recruiter|writer|editor|teacher|professor|researcher|strategist|representative|advisor|owner|president|partner)\b/i;
const resumeTechnologies = ["JavaScript", "TypeScript", "React", "React Native", "Redux", "Angular", "Vue", "Next.js", "Nuxt", "Svelte", "jQuery", "Node.js", "Express", "NestJS", "HTML", "CSS", "Sass", "Tailwind", "Bootstrap",
  "Python", "Django", "Flask", "FastAPI", "Java", "Spring Boot", "Spring", "Hibernate", "Kotlin", "Swift", "Objective-C", "C#", ".NET", "ASP.NET", "C++", "Golang", "Rust", "Ruby", "Rails", "PHP", "Laravel", "Scala", "Perl",
  "SQL", "MySQL", "PostgreSQL", "MongoDB", "Redis", "Oracle", "SQL Server", "DynamoDB", "Cassandra", "Elasticsearch", "Snowflake", "BigQuery", "Redshift", "Databricks", "Spark", "Hadoop", "Kafka", "RabbitMQ", "Airflow", "dbt",
  "AWS", "Azure", "GCP", "Docker", "Kubernetes", "Terraform", "Ansible", "Jenkins", "GitHub Actions", "GitLab", "Git", "Linux", "Bash", "Nginx", "CI/CD", "GraphQL", "REST", "gRPC", "Microservices",
  "Jest", "Cypress", "Playwright", "Selenium", "JUnit", "Pytest", "Postman", "Webpack", "Vite", "Android", "iOS", "Flutter", "Firebase", "Figma", "Jira", "Tableau", "Power BI", "Excel", "Pandas", "NumPy", "TensorFlow", "PyTorch",
  "Salesforce", "SAP", "ServiceNow", "Prometheus", "Grafana", "Datadog", "Splunk"];
const technologyPattern = (name) => new RegExp(`(^|[^A-Za-z0-9+#])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9+#])`, /^[A-Z][a-z]+$/.test(name) && ["Spring", "Swift", "Rust", "Ruby", "Rails", "Oracle", "Spark", "Express", "Excel", "Git", "Bash", "Perl", "Scala", "Flask"].includes(name) ? "" : "i");

function sectionKey(line) {
  const text = line.replace(/[:\-\u2013\u2014_|]+\s*$/, "").replace(/^[^A-Za-z]+/, "").trim().toLowerCase();
  if (!text || text.length > 45) return "";
  return Object.keys(resumeSections).find((key) => resumeSections[key].test(text)) || "";
}

// Splits the resume into its sections. Lines before the first heading are the "header".
// A heading may also carry content on the same line ("Skills: Java, SQL").
function splitResumeSections(lines) {
  const sections = { header: [] };
  let current = "header";
  for (const line of lines) {
    let key = sectionKey(line);
    let rest = "";
    if (!key) {
      const inline = /^([A-Za-z &/]{3,40}?)\s*[:\-\u2013]\s+(.{3,})$/.exec(line);
      if (inline && sectionKey(inline[1]) && !["other"].includes(sectionKey(inline[1]))) { key = sectionKey(inline[1]); rest = inline[2]; }
    }
    if (key) { current = key; sections[current] = sections[current] || []; if (rest) sections[current].push(rest); continue; }
    (sections[current] = sections[current] || []).push(line);
  }
  return sections;
}

const isBulletLine = (line) => /^[-*\u2022\u25cf\u25aa\u2023>]\s*/.test(line);
const stripBullet = (line) => line.replace(/^[-*\u2022\u25cf\u25aa\u2023>]\s*/, "").trim();
const dateRangeText = /(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+)?(?:(?:0?[1-9]|1[0-2])[/.-])?(?:19|20)\d{2}(?:[/.-](?:0[1-9]|1[0-2]))?\s*(?:-|\u2013|\u2014|to|until)\s*(?:(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+)?(?:(?:0?[1-9]|1[0-2])[/.-])?(?:19|20)\d{2}(?:[/.-](?:0[1-9]|1[0-2]))?|present|current|now|till date|to date)/i;

// Achievement text, as opposed to a short "Title | Company" style heading.
function isDetailLine(line) {
  const words = line.split(/\s+/).length;
  const actionStart = /^(?:[A-Z][a-z]+(?:ed|ing)|Built|Led|Wrote|Own|Ran|Drove|Made|Set|Won|Grew|Responsible|Sold|Taught|Kept|Cut|Did|Took|Brought|Gave|Held|Oversaw|Rebuilt|Rewrote|Spoke|Began|Chose|Dealt|Sought|Shrank|Lead)\b/.test(line) && !roleWords.test(line.split(/\s+/).slice(0, 2).join(" "));
  return isBulletLine(line) || line.length > 110 || words > 10 || (words > 4 && /[.;]$/.test(line)) || /^[a-z]/.test(line) || (words > 2 && actionStart);
}
const titleCase = (value) => (value && value === value.toUpperCase() ? value.toLowerCase().replace(/(^|[\s.'-])(\p{L})/gu, (match, lead, letter) => lead + letter.toUpperCase()) : value);

function inferName(headerLines) {
  return headerLines.slice(0, 6).map((line) => line.replace(/\s*(?:[|,\u2022\u2013\u2014]|\s-\s).*$/, "").trim()).find((line) => {
    const words = line.split(/\s+/);
    return words.length >= 2 && words.length <= 4 && /^[\p{L}][\p{L}.'\- ]+$/u.test(line) && !/@|https?:|resume|curriculum|vitae/i.test(line) && !roleWords.test(line) && !sectionKey(line);
  }) || "";
}

function inferHeadline(headerLines, name) {
  const line = headerLines.slice(0, 8).find((item) => item !== name && roleWords.test(item) && !/@|https?:|\d{5,}/.test(item) && item.length <= 80);
  if (!line) return "";
  const pieces = line.split(/\s*[|\u2022\u2013\u2014]\s*|\s+-\s+|,\s+/).map((piece) => piece.trim()).filter(Boolean);
  return pieces.find((piece) => roleWords.test(piece) && piece.toLowerCase() !== String(name).toLowerCase()) || "";
}

// Splits "Senior Engineer | Acme Corp | Pune" style headers into a title and a company.
function parseRoleHeader(lines) {
  const pieces = lines.flatMap((line) => line.split(/\s+[|\u2013\u2014@\u2022]\s+|\s+-\s+|\s+at\s+|,\s+|\t+/i)).map((piece) => piece.replace(/^[\s,|\-]+|[\s,|\-]+$/g, "")).filter(Boolean);
  const place = /^(?:remote|hybrid|on-?site|full[\s-]?time|part[\s-]?time|contract|internship|india|usa|uk|[A-Z][a-z]+,\s*[A-Z]{2})$/i;
  const usable = pieces.filter((piece) => !place.test(piece) && piece.length <= 80);
  const title = usable.find((piece) => roleWords.test(piece)) || "";
  const company = usable.find((piece) => piece !== title) || "";
  return title ? { title, company } : { title: usable[0] || "", company: usable[1] || "" };
}

function inferExperiences(lines) {
  const entries = [];
  let current = null;
  let header = [];
  const start = (headerLines, range) => {
    current = { ...parseRoleHeader(headerLines), startDate: range?.startDate || "", endDate: range?.endDate || "", details: "" };
    entries.push(current);
    header = [];
  };
  for (const line of lines) {
    const range = parseDateRange(line);
    if (range) {
      const text = line.replace(dateRangeText, " ").replace(/[()\[\]]/g, " ").replace(/\s{2,}/g, " ").replace(/^[\s|,\-\u2013\u2014]+|[\s|,\-\u2013\u2014]+$/g, "");
      // Dates on their own line belong to the role named just above them.
      if (!text && !header.length && current && !current.startDate && !current.details) { current.startDate = range.startDate; current.endDate = range.endDate; }
      else start([...header, text].filter(Boolean), range);
    } else if (isDetailLine(line)) {
      if (header.length) start(header, null);
      if (current) current.details = [current.details, stripBullet(line)].filter(Boolean).join("\n");
    } else if (current && !current.details && (!current.title || !current.company) && !header.length) {
      const extra = parseRoleHeader([current.title, current.company, line].filter(Boolean));
      current.title = extra.title; current.company = extra.company;
    } else header.push(line);
  }
  if (header.length && header.some((line) => roleWords.test(line))) start(header, null);
  return entries.filter((entry) => entry.title || entry.company).slice(0, 12);
}

function inferSkillLists(skillLines, text) {
  const items = uniqueItems(skillLines.flatMap((line) => stripBullet(line).replace(/^[A-Za-z /&]{2,30}:\s*/, "").split(/[,;|\u2022\u00b7]|\s{3,}|\s+\/\s+/)).map((item) => item.replace(/[.\s]+$/, "")).filter((item) => item && item.length <= 40));
  const isTechnology = (item) => resumeTechnologies.some((name) => name.toLowerCase() === item.toLowerCase() || (name.length > 2 && technologyPattern(name).test(item) && item.length <= name.length + 6));
  const mentioned = resumeTechnologies.filter((name) => technologyPattern(name).test(text));
  const seen = new Set();
  const technologies = [...items.filter(isTechnology), ...mentioned].filter((item) => { const key = item.toLowerCase().replace(/[\s.]/g, ""); if (seen.has(key)) return false; seen.add(key); return true; });
  // "Spring Boot" already covers "Spring"; "React Native" does not imply "React" was missed, so both stay only if written.
  const trimmed = technologies.filter((item) => !technologies.some((other) => other !== item && other.toLowerCase().split(" ").length > 1 && other.toLowerCase().split(" ").includes(item.toLowerCase()) && !items.some((listed) => listed.toLowerCase() === item.toLowerCase())));
  return { technologies: trimmed.slice(0, 40), skills: items.filter((item) => !isTechnology(item)).slice(0, 30) };
}

function inferProfileFromResume(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const sections = splitResumeSections(lines);
  const header = sections.header || [];
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "";
  // A phone number has 10 to 15 digits; this keeps year ranges such as "2019 - 2021" out.
  const phone = (text.match(/[+(]?\d[\d\s().-]{8,18}\d/g) || []).map((item) => item.trim()).find((item) => { const digits = item.replace(/\D/g, "").length; return digits >= 10 && digits <= 15 && !dateRangeText.test(item); }) || "";
  const links = uniqueItems(text.match(/(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com\/in|github\.com|gitlab\.com|behance\.net|dribbble\.com|medium\.com\/@?)[\w./@-]*[\w/]/gi) || []).slice(0, 5)
    .map((link) => (/^https?:/i.test(link) ? link : `https://${link}`));
  const name = inferName(header);
  const headline = inferHeadline(header, name);
  const experiences = inferExperiences(sections.experience || []);
  const { skills, technologies } = inferSkillLists(sections.skills || [], text);
  const summaryLines = sections.summary?.length ? sections.summary
    : header.filter((line) => line.length > 80 && !line.includes("@"));
  const searchTitles = uniqueItems([headline, ...experiences.map((experience) => experience.title)].filter(Boolean)).slice(0, 5);
  return {
    ...profileNameFields({ fullName: titleCase(name) }),
    email,
    mobile: phone,
    links: links.join("\n"),
    summary: summaryLines.map(stripBullet).join(" ").slice(0, 1500),
    skills: skills.join(", "),
    technologies: technologies.join(", "),
    experienceSummary: (sections.projects || []).map(stripBullet).join("\n").slice(0, 1500),
    experiences: experiences.length ? experiences : [emptyExperience()],
    education: (sections.education || []).map(stripBullet).slice(0, 8).join("\n"),
    certifications: (sections.certifications || []).map(stripBullet).slice(0, 10).join("\n"),
    jobTitles: searchTitles.join("\n"),
    mustHaveKeywords: uniqueItems([...skills.slice(0, 6), ...technologies.slice(0, 6)]).join(", ")
  };
}

function parseDateRange(line) {
  const month = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?";
  const point = `(?:(${month})\\s+((?:19|20)\\d{2})|(0?[1-9]|1[0-2])[/.-]((?:19|20)\\d{2})|((?:19|20)\\d{2})[/.-](0[1-9]|1[0-2])|((?:19|20)\\d{2}))`;
  const match = line.match(new RegExp(`${point}\\s*(?:-|\u2013|\u2014|to|until)\\s*(?:${point}|(present|current|now|till date|to date))`, "i"));
  if (!match) return null;
  const value = (offset) => {
    if (match[offset + 1]) return toMonthValue(match[offset + 1], match[offset]);
    if (match[offset + 3]) return `${match[offset + 3]}-${String(match[offset + 2]).padStart(2, "0")}`;
    if (match[offset + 4]) return `${match[offset + 4]}-${match[offset + 5]}`;
    return match[offset + 6] ? `${match[offset + 6]}-01` : "";
  };
  return { startDate: value(1), endDate: match[15] ? "" : value(8) };
}

function toMonthValue(year, monthName = "") {
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const monthIndex = months.findIndex((month) => monthName.toLowerCase().startsWith(month));
  return `${year}-${String(monthIndex >= 0 ? monthIndex + 1 : 1).padStart(2, "0")}`;
}

function uniqueItems(items) {
  return [...new Set(items.map((item) => item.trim()).filter(Boolean))];
}

function getLocalServerBase() {
  return window.location.protocol === "file:" ? "http://127.0.0.1:4173" : "";
}

// Resume values only replace a field when the resume actually supplied something,
// so autofill can never blank out details that were already typed in.
function mergeResumeData(current, extracted) {
  const merged = { ...current };
  for (const [key, value] of Object.entries(extracted)) {
    if (key === "experiences") {
      const filled = (value || []).filter((item) => item.title || item.company || item.startDate || item.details);
      if (filled.length) merged.experiences = filled;
    } else if (String(value ?? "").trim()) merged[key] = value;
  }
  return merged;
}

let autofillRunning = false;
async function autofillFromResume() {
  if (autofillRunning || !uploadedResumeFile) return;
  const generation = workspaceGeneration;
  const file = uploadedResumeFile;
  const button = $("autofillResumeBtn");
  const stale = () => generation !== workspaceGeneration || file !== uploadedResumeFile;
  autofillRunning = true;
  button.disabled = true;
  if ($("clearResumeFileBtn")) $("clearResumeFileBtn").disabled = true;
  button.classList.add("is-loading");
  button.querySelector("span").textContent = "Reading resume...";
  $("resumeUploadStatus").dataset.state = "busy";
  $("resumeUploadStatus").textContent = "Reading your resume...";
  try {
    const text = cleanResumeText(extractedResumeText || await readResumeFile(file));
    if (stale()) return;
    if (!text) {
      $("resumeUploadStatus").dataset.state = "error";
      $("resumeUploadStatus").textContent = "No readable text was found in this file. Try a PDF, DOCX or TXT export, or fill in the details by hand.";
      return;
    }
    const found = inferProfileFromResume(text);
    writeForm(mergeResumeData(readForm(), found));
    const filled = [["name", found.firstName], ["contact details", found.email || found.mobile], ["summary", found.summary], ["skills", found.skills || found.technologies],
      ["work history", found.experiences.some((item) => item.title || item.company)], ["education", found.education]].filter(([, value]) => value).map(([label]) => label);
    $("resumeUploadStatus").dataset.state = filled.length >= 3 ? "done" : "warning";
    $("resumeUploadStatus").textContent = filled.length
      ? `Filled in from your resume: ${filled.join(", ")}. Check each tab and correct anything that looks off.`
      : "The file was read, but no profile details could be recognised. Fill in the tabs by hand.";
    updatePreview();
    profileChanged();
  } catch (error) {
    if (!stale()) { $("resumeUploadStatus").dataset.state = "error"; $("resumeUploadStatus").textContent = error.message || "The resume could not be read."; }
  } finally {
    autofillRunning = false;
    button.disabled = false;
    if ($("clearResumeFileBtn")) $("clearResumeFileBtn").disabled = false;
    button.classList.remove("is-loading");
    button.querySelector("span").textContent = "Autofill from resume";
  }
}

function normalizeExperiences(data) {
  if (Array.isArray(data.experiences) && data.experiences.length) return data.experiences;
  const migrated = [];
  if (data.roleOne || data.roleOneBullets) {
    migrated.push({
      title: data.roleOne || "",
      company: "",
      startDate: "",
      endDate: "",
      details: data.roleOneBullets || ""
    });
  }
  if (data.roleTwo || data.roleTwoBullets) {
    migrated.push({
      title: data.roleTwo || "",
      company: "",
      startDate: "",
      endDate: "",
      details: data.roleTwoBullets || ""
    });
  }
  return migrated.length ? migrated : [emptyExperience()];
}

function emptyExperience() {
  return {
    title: "",
    company: "",
    startDate: "",
    endDate: "",
    details: ""
  };
}

function readExperienceEntries() {
  return [...document.querySelectorAll(".experience-entry")].map((entry) => ({
    title: entry.querySelector("[data-exp-field='title']").value.trim(),
    company: entry.querySelector("[data-exp-field='company']").value.trim(),
    startDate: entry.querySelector("[data-exp-field='startDate']").value,
    endDate: entry.querySelector("[data-exp-field='endDate']").value,
    details: entry.querySelector("[data-exp-field='details']").value.trim()
  }));
}

function readExperiences() {
  return readExperienceEntries().filter((experience) => experience.title || experience.company || experience.startDate || experience.endDate || experience.details);
}

function renderExperiences(experiences) {
  $("experienceList").innerHTML = experiences.map((experience, index) => experienceTemplate(experience, index, experiences.length)).join("");
  bindExperienceControls();
  updateTotalExperienceDisplay();
  renderIcons();
}

function experienceTemplate(experience, index, total = 1) {
  const isCurrent = Boolean(experience.startDate && !experience.endDate);
  const label = experience.title || experience.company || `role ${index + 1}`;
  return `
    <div class="experience-entry" data-exp-index="${index}">
      <div class="experience-entry-header">
        <div class="experience-entry-title">
          <strong>${escapeHtml(experience.title || experience.company || "Work experience")}</strong>
          <span class="experience-duration" hidden></span>
        </div>
        <div class="experience-entry-actions">
          ${total > 1 ? `<button class="icon-button" type="button" title="Move up" aria-label="Move ${escapeHtml(label)} up" data-move-experience="${index}" data-direction="-1" ${index === 0 ? "disabled" : ""}><i data-lucide="arrow-up"></i></button><button class="icon-button" type="button" title="Move down" aria-label="Move ${escapeHtml(label)} down" data-move-experience="${index}" data-direction="1" ${index === total - 1 ? "disabled" : ""}><i data-lucide="arrow-down"></i></button>` : ""}
          <button class="icon-button remove-experience" type="button" title="Remove this role" aria-label="Remove ${escapeHtml(label)}" data-remove-experience="${index}"><i data-lucide="trash-2"></i></button>
        </div>
      </div>
      <div class="settings-grid">
        <label>
          Role title
          <input data-exp-field="title" maxlength="200" placeholder="Senior Product Manager" value="${escapeHtml(experience.title || "")}">
        </label>
        <label>
          Company
          <input data-exp-field="company" maxlength="200" placeholder="Acme Inc." value="${escapeHtml(experience.company || "")}">
        </label>
      </div>
      <div class="settings-grid">
        ${monthPickerMarkup("Start date", "startDate", experience.startDate)}
        ${monthPickerMarkup("End date", "endDate", experience.endDate, isCurrent)}
      </div>
      <div class="experience-date-row">
        <label class="checkbox-label current-role-toggle"><input type="checkbox" data-exp-current ${isCurrent ? "checked" : ""}>Currently work here</label>
        <p class="experience-date-note" role="status"></p>
      </div>
      <label>
        Role details
        <textarea data-exp-field="details" rows="6" maxlength="20000" placeholder="One achievement per line&#10;Led onboarding flow, increasing activation by 18%&#10;Partnered with engineering and design">${escapeHtml(experience.details || "")}</textarea>
      </label>
    </div>
  `;
}

const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function monthPickerMarkup(legend, field, value, disabled = false) {
  const [year, month] = /^\d{4}-(0[1-9]|1[0-2])$/.test(value || "") ? value.split("-") : ["", ""];
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: 60 }, (_, index) => String(thisYear - index));
  if (year && !years.includes(year)) years.push(year);
  return `<fieldset class="month-picker" data-month-picker data-picker-field="${field}">
      <legend>${legend}</legend>
      <select data-date-part="month" aria-label="${legend} month" ${disabled ? "disabled" : ""}><option value="">Month</option>${monthNames.map((name, index) => { const number = String(index + 1).padStart(2, "0"); return `<option value="${number}" ${number === month ? "selected" : ""}>${name}</option>`; }).join("")}</select>
      <select data-date-part="year" aria-label="${legend} year" ${disabled ? "disabled" : ""}><option value="">Year</option>${years.map((item) => `<option ${item === year ? "selected" : ""}>${item}</option>`).join("")}</select>
      <input type="hidden" data-exp-field="${field}" value="${escapeHtml(year && month ? `${year}-${month}` : "")}">
    </fieldset>`;
}
// Runs before the form's own input listener (this element is inside the form), so the
// hidden YYYY-MM value is current by the time the profile is read.
$("experienceList").addEventListener("input", (event) => {
  if (event.target.matches?.("[data-exp-current]")) {
    const entry = event.target.closest(".experience-entry");
    const endPicker = entry?.querySelector('[data-picker-field="endDate"]');
    if (endPicker) {
      const checked = event.target.checked;
      endPicker.querySelectorAll("select").forEach((sel) => {
        sel.disabled = checked;
        if (checked) sel.value = "";
      });
      if (checked) endPicker.querySelector("[data-exp-field]").value = "";
      else endPicker.querySelector('[data-date-part="month"]')?.focus();
    }
    return;
  }
  const picker = event.target.closest?.("[data-month-picker]");
  if (!picker) return;
  const month = picker.querySelector('[data-date-part="month"]').value;
  const year = picker.querySelector('[data-date-part="year"]').value;
  picker.querySelector("[data-exp-field]").value = month && year ? `${year}-${month}` : "";
});

function bindExperienceControls() {
  document.querySelectorAll("[data-move-experience]").forEach((button) => {
    button.addEventListener("click", () => {
      const experiences = readExperienceEntries();
      const index = Number(button.dataset.moveExperience);
      const direction = Number(button.dataset.direction);
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= experiences.length) return;
      [experiences[index], experiences[nextIndex]] = [experiences[nextIndex], experiences[index]];
      renderExperiences(experiences);
      updatePreview();
      profileChanged();
      const target = document.querySelector(`[data-move-experience="${nextIndex}"][data-direction="${direction}"]:not(:disabled)`)
        || document.querySelector(`[data-exp-index="${nextIndex}"] input`);
      target?.focus();
    });
  });
  document.querySelectorAll("[data-remove-experience]").forEach((button) => {
    button.addEventListener("click", () => {
      // Index into every rendered entry (blank ones included) so the clicked role is the one removed.
      const experiences = readExperienceEntries();
      const index = Number(button.dataset.removeExperience);
      const [removed] = experiences.splice(index, 1);
      renderExperiences(experiences.length ? experiences : [emptyExperience()]);
      updatePreview();
      profileChanged();
      const entries = document.querySelectorAll(".experience-entry");
      entries[Math.min(index, entries.length - 1)]?.querySelector("input")?.focus();
      if (removed && (removed.title || removed.company || removed.details)) showToast(`Removed ${removed.title || removed.company || "role"}`);
    });
  });
}

function calculateTotalExperience(experiences) {
  const months = window.experienceOptions.totalMonths(experiences);
  return months === null ? "" : window.experienceOptions.formatMonths(months);
}

// Years used for search: the override when set, otherwise the dated work history.
// Throws when the override is invalid, exactly like the server does.
for (const [id, max] of [["experienceOverrideYears", 99], ["experienceOverrideMonths", 11]]) $(id).addEventListener("input", () => {
  const digits = $(id).value.replace(/\D/g, "").slice(0, 2);
  $(id).value = digits === "" ? "" : String(Math.min(max, Number(digits)));
});
$("clearExperienceOverrideBtn")?.addEventListener("click", () => {
  $("experienceOverrideYears").value = "";
  $("experienceOverrideMonths").value = "";
  updateTotalExperienceDisplay();
  updatePreview();
  profileChanged();
  $("experienceOverrideYears").focus();
});

function searchYears(data) {
  const months = window.experienceOptions.totalMonths(data.experiences || []);
  return window.experienceOptions.effectiveYears(data, months === null ? null : months / 12);
}

function experienceDateProblem(experience) {
  if (experience.startDate && experience.endDate && experience.endDate < experience.startDate) return "End date is before the start date, so this role is not counted.";
  const now = new Date();
  const current = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  if (experience.startDate && experience.startDate > current) return "Start date is in the future, so this role is not counted yet.";
  if (!experience.startDate && experience.endDate) return "Add a start date so this role counts toward total experience.";
  return "";
}

function updateTotalExperienceDisplay() {
  document.querySelectorAll(".experience-entry").forEach((entry) => {
    const half = [...entry.querySelectorAll("[data-month-picker]")].some((picker) => Boolean(picker.querySelector('[data-date-part="month"]').value) !== Boolean(picker.querySelector('[data-date-part="year"]').value));
    const problem = half ? "Choose both a month and a year." : experienceDateProblem({ startDate: entry.querySelector("[data-exp-field='startDate']").value, endDate: entry.querySelector("[data-exp-field='endDate']").value });
    const isCurrent = Boolean(entry.querySelector("[data-exp-current]")?.checked);
    const note = entry.querySelector(".experience-date-note");
    note.textContent = problem || (isCurrent ? "Current role — counted up to today." : "Leave end date empty or tick Currently work here.");
    note.classList.toggle("is-warning", Boolean(problem));
    const heading = entry.querySelector(".experience-entry-header strong");
    heading.textContent = entry.querySelector("[data-exp-field='title']").value.trim() || entry.querySelector("[data-exp-field='company']").value.trim() || "Work experience";
    const durationEl = entry.querySelector(".experience-duration");
    if (durationEl) {
      const startDate = entry.querySelector("[data-exp-field='startDate']").value;
      const endDate = entry.querySelector("[data-exp-field='endDate']").value;
      const months = !problem && startDate ? window.experienceOptions.totalMonths([{ startDate, endDate }]) : null;
      durationEl.textContent = months !== null ? window.experienceOptions.formatMonths(months) : "";
      durationEl.hidden = months === null;
    }
  });
  const totalExperience = calculateTotalExperience(readExperiences());
  $("totalExperienceDisplay").textContent = totalExperience || "Add experience dates";
  $("searchExperienceDisplay").textContent = totalExperience || "Add experience dates";
  const hasOverride = Boolean($("experienceOverrideYears").value.trim() || $("experienceOverrideMonths").value.trim());
  if ($("clearExperienceOverrideBtn")) $("clearExperienceOverrideBtn").hidden = !hasOverride;
  try {
    const override = { experienceOverrideYears: $("experienceOverrideYears").value, experienceOverrideMonths: $("experienceOverrideMonths").value };
    const effective = window.experienceOptions.effectiveYears(override);
    if (effective !== null) $("searchExperienceDisplay").textContent = `${window.experienceOptions.formatMonths(effective * 12)} (override)`;
  } catch { $("searchExperienceDisplay").textContent = "Invalid experience override"; }
}

function splitList(value = "") {
  return String(value ?? "")
    .split(/\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function splitLines(value) {
  return String(value ?? "")
    .split(/\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}

// Builds the resume preview from exactly what was entered: nothing is reworded,
// reordered or dropped, so the preview and the copied text always match the form.
function buildResume(data) {
  const skills = splitList(data.skills).slice(0, 30);
  const technologies = splitList(data.technologies).slice(0, 40);
  const experiences = (data.experiences || []).map((experience) => ({
    ...experience,
    bullets: splitLines(experience.details || "").map((line) => line.replace(/^[-*\u2022]\s*/, "")).filter(Boolean).slice(0, 12)
  }));
  return {
    strength: profileStrength(data),
    html: renderResumeHtml(data, skills, technologies, experiences),
    text: renderResumeText(data, skills, technologies, experiences)
  };
}

// What a recruiter-ready profile still needs. Each item says which tab fixes it.
function profileStrength(data) {
  const experiences = data.experiences || [];
  const checks = [
    { done: Boolean(data.firstName && data.lastName), label: "Add your full name", tab: "profile", focus: "firstName" },
    { done: Boolean(data.email), label: "Add an email address", tab: "profile", focus: "email" },
    { done: Boolean(data.mobile), label: "Add a phone number", tab: "profile", focus: "mobile" },
    { done: String(data.summary || "").length >= 60, label: data.summary ? "Expand your summary to 2-3 sentences" : "Write a professional summary", tab: "profile", focus: "summary" },
    { done: splitList(data.skills).length >= 3, label: "List at least 3 core skills", tab: "profile", focus: "skills" },
    { done: splitList(data.technologies).length >= 3, label: "List at least 3 technologies", tab: "profile", focus: "technologies" },
    { done: experiences.some((experience) => experience.title && experience.company), label: "Add a role with title and company", tab: "experience" },
    { done: experiences.length > 0 && experiences.every((experience) => experience.startDate), label: "Add start dates to every role", tab: "experience" },
    { done: experiences.some((experience) => splitLines(experience.details || "").length >= 2), label: "Describe a role in 2 or more bullet lines", tab: "experience" },
    { done: getResumeHeadline(data) !== "", label: "Choose a target role", tab: "search" }
  ];
  const completed = checks.filter((check) => check.done).length;
  return { score: Math.round((completed / checks.length) * 100), completed, total: checks.length, missing: checks.filter((check) => !check.done) };
}

function renderResumeHtml(data, skills, technologies, experiences) {
  // Placeholders guide the editor only: they are marked so print and download leave them out,
  // and sections with nothing in them are not rendered at all.
  const placeholder = (text) => `<span class="resume-placeholder">${text}</span>`;
  const headline = getResumeHeadline(data);
  const contact = formatContactLine(data);
  const links = resumeLinks(data);
  const pills = (items, extra = "") => `<div class="skill-list">${items.map((item) => `<span class="skill-pill${extra}">${escapeHtml(item)}</span>`).join("")}</div>`;
  const section = (title, body) => (body ? `<section><h3>${title}</h3>${body}</section>` : "");
  const list = (value) => { const items = splitLines(value || ""); return items.length ? `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>` : ""; };
  const body = [
    section("Summary", data.summary ? `<p>${escapeHtml(data.summary)}</p>` : ""),
    section("Experience Overview", data.experienceSummary ? `<p>${escapeHtml(data.experienceSummary)}</p>` : ""),
    section("Skills", skills.length ? pills(skills) : ""),
    section("Technologies", technologies.length ? pills(technologies, " technology-pill") : ""),
    section("Experience", experienceHtml(experiences)),
    section("Education", list(data.education)),
    section("Certifications", list(data.certifications))
  ].join("");
  return `
    <header>
      <h2>${data.fullName ? escapeHtml(data.fullName) : placeholder("Your name")}</h2>
      <p class="resume-headline">${headline ? escapeHtml(headline) : placeholder("Target role")}</p>
      <p class="resume-contact">${contact ? escapeHtml(contact) : placeholder("Email | Mobile")}</p>
      ${links.length ? `<p class="resume-contact resume-links">${links.map((link) => `<a href="${escapeHtml(link.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.label)}</a>`).join(" | ")}</p>` : ""}
      ${data.totalExperience ? `<p class="resume-contact">${escapeHtml(`Experience: ${data.totalExperience}`)}</p>` : ""}
    </header>
    ${body || `<p class="resume-placeholder">Your summary, skills and experience appear here as you fill in the tabs.</p>`}
  `;
}

// Only http(s) links are shown, labelled without the scheme.
function resumeLinks(data) {
  return splitLines(data.links || "").map((line) => window.safeLinks.postingUrl(/^https?:\/\//i.test(line) ? line : `https://${line}`))
    .filter(Boolean).slice(0, 6).map((href) => ({ href, label: href.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "") }));
}

function renderResumeText(data, skills, technologies, experiences) {
  const experienceLines = experiences.flatMap((experience) => [
    formatExperienceTitle(experience),
    formatExperienceDates(experience),
    ...experience.bullets.map((bullet) => `- ${bullet}`),
    ""
  ]);
  return [
    data.fullName,
    getResumeHeadline(data),
    formatContactLine(data),
    resumeLinks(data).map((link) => link.label).join(" | "),
    data.totalExperience ? `Experience: ${data.totalExperience}` : "",
    "",
    data.summary ? "SUMMARY" : "",
    data.summary,
    "",
    data.experienceSummary ? "EXPERIENCE OVERVIEW" : "",
    data.experienceSummary,
    "",
    skills.length ? "SKILLS" : "",
    skills.join(", "),
    "",
    technologies.length ? "TECHNOLOGIES" : "",
    technologies.join(", "),
    "",
    experienceLines.length ? "EXPERIENCE" : "",
    ...experienceLines,
    splitLines(data.education || "").length ? "EDUCATION" : "",
    ...splitLines(data.education || "").map((line) => `- ${line}`),
    "",
    splitLines(data.certifications || "").length ? "CERTIFICATIONS" : "",
    ...splitLines(data.certifications || "").map((line) => `- ${line}`)
  ].filter((line, index, lines) => line || lines[index - 1] !== "").join("\n");
}

function formatContactLine(data) {
  return [data.email, data.mobile].map((value) => String(value || "").trim()).filter(Boolean).join(" | ");
}

function experienceHtml(experiences) {
  return experiences.map((experience) => `
    <div class="resume-experience">
      <p class="role-title">${escapeHtml(formatExperienceTitle(experience))}</p>
      ${formatExperienceDates(experience) ? `<p class="resume-dates">${escapeHtml(formatExperienceDates(experience))}</p>` : ""}
      ${experience.bullets.length ? `<ul>${experience.bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join("")}</ul>` : ""}
    </div>
  `).join("");
}

function formatExperienceTitle(experience) {
  return [experience.title, experience.company].filter(Boolean).join(", ") || "Experience";
}

function formatExperienceDates(experience) {
  const start = formatMonth(experience.startDate);
  const end = formatMonth(experience.endDate);
  if (start && end) return `${start} - ${end}`;
  return start ? `${start} - Present` : end || "";
}

function formatMonth(value) {
  if (!value) return "";
  const [year, month] = value.split("-");
  if (!year || !month) return value;
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString("en", { month: "short", year: "numeric" });
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function updateTabBadges(data) {
  const expBadge = $("experienceTabBadge");
  if (expBadge) {
    const expCount = (data.experiences || []).length;
    expBadge.textContent = String(expCount);
    expBadge.hidden = expCount === 0;
  }
  const searchBadge = $("searchTabBadge");
  if (searchBadge) {
    let activeFilters = 0;
    if (data.country) activeFilters += 1;
    activeFilters += window.roleOptions.selectedIds(data.roleCategories).length;
    activeFilters += window.companyPreferences.parseCompanies(data.preferredCompanies).length;
    if (data.remoteOnly) activeFilters += 1;
    searchBadge.textContent = String(activeFilters);
    searchBadge.hidden = activeFilters === 0;
  }
}

function updatePreview() {
  const data = readForm();
  const result = buildResume(data);
  const { score, completed, total, missing } = result.strength;
  $("resumePreview").innerHTML = result.html;
  $("matchScore").textContent = `${score}%`;
  $("profileStrengthMeter").value = score;
  $("profileStrengthMeter").textContent = `${score}%`;
  const insights = $("profileInsights");
  if (insights) insights.dataset.level = score >= 90 ? "high" : score >= 50 ? "mid" : "low";
  $("focusLine").textContent = missing.length ? `${completed} of ${total} essentials complete. Still to do:` : `All ${total} essentials complete.`;
  $("keywordChips").innerHTML = missing.map((item) => `<button type="button" class="chip chip-action" data-strength-tab="${item.tab}" data-strength-focus="${item.focus || ""}">${escapeHtml(item.label)}</button>`).join("");
  updateTabBadges(data);
  return result;
}

// The profile, experience and search box starts closed. Its chevron or any of its tabs opens it.
let editorOwner = "";
function setEditorOpen(open) {
  const toggle = $("editorToggle");
  $("editorBody").hidden = !open;
  $("editorPanel").classList.toggle("is-closed", !open);
  toggle.setAttribute("aria-expanded", String(open));
  toggle.title = open ? "Hide" : "Show";
  toggle.setAttribute("aria-label", `${toggle.title} profile, experience and search`);
}
$("editorToggle").addEventListener("click", () => setEditorOpen($("editorBody").hidden));

function showEditorTab(name, focusId) {
  document.querySelector(`.tab[data-tab="${name}"]`)?.click();
  const target = (focusId && $(focusId)) || $(`${name}Panel`).querySelector("input:not([type=hidden]):not([type=file]), textarea");
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  if (focusId && target) target.scrollIntoView({ behavior, block: "center" });
  else $("editorPanel").scrollIntoView({ behavior, block: "start" });
  target?.focus({ preventScroll: true });
}

// Headline shown on the resume: the chosen target role, otherwise the latest role held.
function getResumeHeadline(data) {
  return data.resumeHeadline || getPrimaryJobTitle(data);
}

function getPrimaryJobTitle(data) {
  return getSearchTitles(data)[0] || "";
}

function getSearchTitles(data) {
  const enteredTitles = window.roleOptions.searchTitles(data.roleCategories, data.jobTitles);
  if (enteredTitles.length) return enteredTitles;
  const experienceTitles = uniqueItems((data.experiences || [])
    .map((experience) => experience.title)
    .filter(Boolean));
  return experienceTitles;
}

function buildJobApiPayload(data) {
  let cities = [];
  try { cities = JSON.parse(data.cities || "[]"); } catch {}
  return {
    title: getPrimaryJobTitle(data) || "job",
    titles: getSearchTitles(data),
    country: data.country || "",
    countryCode: data.countryCode || "",
    state: data.state || "",
    stateCode: data.stateCode || "",
    cities,
    location: data.location || "",
    technologies: splitList(data.technologies),
    skills: splitList(data.mustHaveKeywords || data.skills).slice(0, 8),
    preferredCompanies: window.companyPreferences.parseCompanies(data.preferredCompanies),
    preferredCompaniesOnly: Boolean(data.preferredCompaniesOnly),
    yearsOfExperience: (() => { try { return searchYears(data); } catch { return null; } })(),
    remoteOnly: Boolean(data.remoteOnly)
  };
}

function enrichRealJobs(jobs, data) {
  const signals = uniqueItems([
    ...splitList(data.mustHaveKeywords || data.skills),
    ...splitList(data.technologies)
  ]).slice(0, 12);
  return jobs.map((job) => {
    const haystack = `${job.title} ${job.roleDetails} ${job.experienceDetails}`.toLowerCase();
    const matchedSkills = signals.filter((signal) => haystack.includes(signal.toLowerCase())).slice(0, 5);
    return {
      ...job,
      matchedSkills,
      applyLabel: job.applyLabel || "Apply"
    };
  });
}

async function fetchRealJobs(data, continuation = "") {
  const payload = buildJobApiPayload(data);
  const params = new URLSearchParams();
  params.set("customerId", window.portal?.customerId() || "");
  params.set("resumeVersionId", window.portal?.resumeVersionId() || "default");
  params.set("title", payload.title);
  payload.titles.forEach(title => params.append("titles", title));
  params.set("location", payload.location);
  params.set("countryCode", payload.countryCode);
  params.set("state", payload.state);
  params.set("stateCode", payload.stateCode);
  params.set("cities", JSON.stringify(payload.cities));
  payload.technologies.forEach((technology) => params.append("technologies", technology));
  payload.skills.forEach((skill) => params.append("skills", skill));
  payload.preferredCompanies.forEach(company => params.append("preferredCompanies", company));
  params.set("preferredCompaniesOnly", String(payload.preferredCompaniesOnly));
  params.set("country", payload.country);
  params.set("yearsOfExperience", String(payload.yearsOfExperience));
  params.set("remoteOnly", String(payload.remoteOnly));
  const query = continuation ? new URLSearchParams({ continuation }) : params;
  let response;
  try { response = await fetch(`${getLocalServerBase()}/api/jobs?${query.toString()}`); }
  catch { throw new Error("Cannot reach the app server. Check that it is running, then retry. Your loaded jobs are still available."); }
  let result;
  try { result = await response.json(); }
  catch { throw new Error(`The job server returned an unreadable response (${response.status}). Retry shortly; your loaded jobs are still available.`); }
  if (!response.ok || !result.ok) {
    throw new Error(result.error || "Job search failed.");
  }
  return jobSearchFromResponse(result, data);
}

function jobSearchFromResponse(result, data) {
  const payload = buildJobApiPayload(data);
  return {
    searchId: result.searchId,
    query: result.query,
    location: [data.location, data.state, data.country].filter(Boolean).join(", "),
    titles: getSearchTitles(data),
    skills: splitList(data.mustHaveKeywords || data.skills),
    technologies: splitList(data.technologies),
    jobs: window.companyPreferences.prioritizeJobs(enrichRealJobs((result.jobs || []).filter(job => window.safeLinks.postingUrl(job.url)), data), payload.preferredCompanies),
    isReal: true,
    companySearches: result.companySearches || [],
    technologyStage: result.technologyStage,
    technologyCounts: result.technologyCounts,
    experienceGroups: result.experienceGroups,
    hasMore: Boolean(result.hasMore),
    continuation: result.continuation || "",
    warning: result.warning || "",
    resultLimitReached: Boolean(result.resultLimitReached),
    aiReading: Boolean(result.aiReading),
    showAll: Boolean(result.showAll),
    relaxedExperienceFilter: Boolean(result.relaxedExperienceFilter)
  };
}

// True when searches run on our own job table, where any detail may be left blank.
let storeOnlySearch = false;

// The page opens with every stored posting. Find jobs then narrows the list to the details entered.
async function showAllJobs(customerId = window.portal?.customerId() || "") {
  const generation = workspaceGeneration;
  const version = jobSearchVersion;
  const params = new URLSearchParams({ customerId, resumeVersionId: window.portal?.resumeVersionId() || "default" });
  const response = await fetch(`${getLocalServerBase()}/api/jobs/all?${params}`);
  const result = await response.json();
  if (generation !== workspaceGeneration || version !== jobSearchVersion || $("findJobsBtn").disabled) return true;
  if (!response.ok || !result.ok) throw new Error(result.error || "Unable to load jobs.");
  storeOnlySearch = Boolean(result.storeOnly);
  if (!result.jobs.length) return false;
  currentJobSearchData = readForm();
  renderJobSearchResults(jobSearchFromResponse(result, currentJobSearchData));
  return true;
}

async function restoreJobSearch(customerId) {
  if (await showAllJobs(customerId)) return;
  const generation = workspaceGeneration;
  const version = jobSearchVersion;
  const response = await fetch(`${getLocalServerBase()}/api/jobs/saved?${new URLSearchParams({ customerId })}`);
  const result = await response.json();
  if (generation !== workspaceGeneration || version !== jobSearchVersion || currentJobSearch?.searchId || $("findJobsBtn").disabled) return;
  if (!response.ok || !result.ok) throw new Error(result.error || "Unable to restore saved jobs.");
  if (!result.search) return;
  currentJobSearchData = result.profile || readForm();
  renderJobSearchResults(jobSearchFromResponse(result.search, currentJobSearchData));
}

// Scores the resume in the form against every job on the page, by the same rules as the Tailor resume screen.
function scoreJobs(jobs, data = readForm()) {
  const { jobKeywords, matchScore } = window.resumeTailor;
  const headline = getResumeHeadline(data);
  let years = null;
  try { years = searchYears(data); } catch { /* The form shows what is wrong with the years. */ }
  for (const job of jobs) job.resumeScore = matchScore(data, job, jobKeywords(job, data), headline, years);
}

function resumeMatchMarkup(job) {
  const summary = window.fitMeter.summarize(job.assessment);
  const labels = { experience: "YOE", technologies: "Technologies" };
  const visibleLabels = { experience: "Experience", technologies: "Technologies" };
  return `<div class="fit-heading"><span>${job.resumeScore ? `Resume score <strong class="resume-score" data-level="${job.resumeScore.score >= 75 ? "high" : job.resumeScore.score >= 50 ? "mid" : "low"}">${job.resumeScore.score}</strong> / 100` : "Profile match"}</span><span>${escapeHtml(job.fitPending && !summary.assessed ? "Reviewing..." : summary.label)}</span></div>
    <div class="resume-match-bar" role="group" aria-label="Resume match checks" aria-busy="${Boolean(job.fitPending)}">${summary.segments.map(item => {
      const matched = item.status === "aligned";
      const status = matched ? "Matched" : item.status === "gap" ? "Not matched" : "Not stated";
      return `<div class="resume-match-check"><span class="resume-match-label">${visibleLabels[item.key]}</span><progress class="resume-match-segment" data-matched="${matched}" data-status="${escapeHtml(item.status || "unknown")}" value="${item.value}" max="1" role="meter" aria-label="${labels[item.key]}" aria-valuemin="0" aria-valuemax="1" aria-valuenow="${item.value}" aria-valuetext="${escapeHtml(item.detail || status)}" title="${escapeHtml(item.detail || status)}"></progress></div>`;
    }).join("")}</div>`;
}

// Why each check came out the way it did, shown when a card is opened.
function fitReasonsMarkup(job) {
  const fit = job.assessment;
  if (!fit) return "";
  const names = { experience: "Experience", technologies: "Technologies", role: "Role", requirements: "Other requirements" };
  const words = { aligned: "Meets", gap: "Gap", unknown: "Not stated" };
  const rows = Object.keys(names).filter(key => fit[key]?.status).map(key => `<div class="fit-reason" data-status="${escapeHtml(fit[key].status)}"><dt>${names[key]}<span>${words[fit[key].status] || "Not stated"}</span></dt><dd>${escapeHtml(fit[key].reason || "")}</dd></div>`).join("");
  const source = fit.method === "ai" ? "Requirements read from the posting by AI and saved." : job.reading === "pending" ? "AI is reading this posting. This is the quick rule check for now." : "";
  const summary = fit.summary ? `<p class="fit-summary">${escapeHtml(fit.summary)}</p>` : "";
  const found = job.resumeScore;
  const missing = found?.missing.filter(item => item.required).map(item => item.name) || [];
  const scoreNote = found ? `<p class="fit-summary">Resume score ${found.score} of 100: ${found.matched.length} of ${found.matched.length + found.missing.length} keywords found. Worked out by fixed rules, not AI.${missing.length ? ` Missing: ${escapeHtml(missing.slice(0, 6).join(", "))}${missing.length > 6 ? ` and ${missing.length - 6} more` : ""}.` : ""}</p>` : "";
  return rows ? `<div class="fit-review"><h4>Fit check</h4>${scoreNote}${summary}<dl class="fit-reasons">${rows}</dl>${source ? `<p class="fit-source">${source}</p>` : ""}</div>` : "";
}

function showJobAssessment(card, job) {
  card.querySelector(".job-fit").innerHTML = resumeMatchMarkup(job);
  const reasons = card.querySelector(".job-fit-reasons");
  if (reasons) reasons.innerHTML = fitReasonsMarkup(job);
}

// When the server has an AI model, postings on screen that have not been read yet are checked
// for a stored reading every few seconds. Each posting is read once and then kept for everyone.
let readingTimer = null;
let readingChecks = 0;
function watchJobReadings() {
  clearTimeout(readingTimer);
  const search = currentJobSearch;
  if (!search?.aiReading || !search.searchId) return;
  const waiting = [...$("jobLinks").children].filter(card => !card.hidden && search.jobs[Number(card.dataset.jobIndex)]?.reading === "pending");
  if (!waiting.length || readingChecks > 200) { readingChecks = 0; return; }
  readingTimer = setTimeout(async () => {
    readingChecks += 1;
    if (document.hidden) return watchJobReadings();
    try {
      const ids = waiting.map(card => search.jobs[Number(card.dataset.jobIndex)].id).filter(Boolean).slice(0, 40);
      const response = await fetch(`${getLocalServerBase()}/api/jobs/readings?${new URLSearchParams({ searchId: search.searchId, ids: ids.join(",") })}`);
      const data = await response.json();
      if (!response.ok || search !== currentJobSearch) return;
      for (const update of data.jobs || []) {
        const index = search.jobs.findIndex(job => job.id === update.id);
        if (index < 0) continue;
        Object.assign(search.jobs[index], { assessment: update.assessment, reading: update.reading });
        const card = $("jobLinks").querySelector(`[data-job-index="${index}"]`);
        if (card) showJobAssessment(card, search.jobs[index]);
      }
    } catch { /* The next check tries again. */ }
    watchJobReadings();
  }, readingChecks === 0 ? 300 : readingChecks < 12 ? 5000 : 15000);
}

function bindJobAssessments(search) {
  document.querySelectorAll(".job-card").forEach(card => showJobAssessment(card, search.jobs[Number(card.dataset.jobIndex)]));
}

function sortJobCards(search) {
  const container = $("jobLinks");
  const cards = new Map([...container.children].map(card => [Number(card.dataset.jobIndex), card]));
  const indices = new Map(search.jobs.map((job, index) => [job, index]));
  const focused = document.activeElement;
  window.fitMeter.rankJobs(search.jobs, $("jobSort").value || "experience").forEach((job, position) => {
    const card = cards.get(indices.get(job));
    if (card && container.children[position] !== card) container.insertBefore(card, container.children[position] || null);
  });
  if (focused && container.contains(focused) && document.activeElement !== focused) focused.focus({ preventScroll: true });
}

function sourceLabel(source) {
  const names = { greenhouse: "Greenhouse", workday: "Workday", ashby: "Ashby", lever: "Lever", workable: "Workable", smartrecruiters: "SmartRecruiters", recruitee: "Recruitee", personio: "Personio", linkedin: "LinkedIn", indeed: "Indeed" };
  const value = String(source || "").trim();
  return value ? `via ${names[value.toLowerCase()] || value}` : "";
}

function normalizeTechnology(value) {
  return String(value).toLowerCase().replace(/[\s._-]/g, "").replace(/js$/, "");
}

// Technologies the posting lists, with the ones already on the profile marked.
function postingTechnologyMarkup(job, candidateTechnologies) {
  const listed = (job.postingTechnologies || []).filter(item => item?.name);
  if (!listed.length) return "";
  const items = listed.map(item => ({ name: item.name, matched: [item.name, item.slug].filter(Boolean).some(name => candidateTechnologies.includes(normalizeTechnology(name))) }))
    .sort((a, b) => Number(b.matched) - Number(a.matched));
  const shown = items.slice(0, 6);
  const matched = items.filter(item => item.matched).length;
  return `<div class="job-tech" aria-label="Technologies in this posting: ${matched} of ${items.length} on your profile">${shown.map(item => `<span class="tech-chip${item.matched ? " is-matched" : ""}">${item.matched ? '<i data-lucide="check"></i>' : ""}${escapeHtml(item.name)}</span>`).join("")}${items.length > shown.length ? `<span class="tech-chip tech-more">+${items.length - shown.length} more</span>` : ""}</div>`;
}

// Profile keywords found in the description, minus technologies the card already shows.
function profileMentionsMarkup(job) {
  const shown = new Set((job.postingTechnologies || []).flatMap(item => [item.name, item.slug]).filter(Boolean).map(normalizeTechnology));
  const mentions = (job.matchedSkills || []).filter(skill => skill !== "Real posting" && skill !== "Role match" && !shown.has(normalizeTechnology(skill)));
  return mentions.length ? `<div><h4>Also mentions</h4><div class="chips">${mentions.map(skill => `<span class="chip">${escapeHtml(skill)}</span>`).join("")}</div></div>` : "";
}

function searchSummaryMarkup(search, fallbackMessage = "") {
  const years = window.experienceOptions.formatYears;
  const loaded = search.jobs.filter(job => !job.libraryJob);
  const hidden = loaded.filter(job => jobRecords.get(window.jobLibrary.postingKey(job))?.hidden).length;
  const count = loaded.length - hidden;
  const facts = [];
  if (search.searchId || count) facts.push(`${count} ${count === 1 ? "posting" : "postings"}${hidden ? ` (${hidden} hidden)` : ""}`);
  const groups = search.experienceGroups;
  if (groups?.unstated) {
    if (groups.lower?.count) facts.push(`${groups.lower.count} within your experience`);
    if (groups.current?.count) facts.push(`${groups.current.count} asking up to a year more`);
    if (groups.unstated.count) facts.push(`${groups.unstated.count} with no experience stated`);
  } else if (groups) for (const key of ["lower", "current"]) {
    // Searches saved before the wider experience rule.
    facts.push(`${groups[key].count} asking ${years(Number(groups[key].min))}-${years(Number(groups[key].max))} yrs`);
  }
  if (search.technologyStage && search.technologyStage !== "all") {
    facts.push(`${search.technologyCounts?.matched || 0} match your technologies`);
    if (search.technologyCounts?.unspecified) facts.push(`${search.technologyCounts.unspecified} list no technologies`);
    if (search.technologyStage !== "matched") facts.push("Now adding roles with no technologies listed");
  }
  const companies = (search.companySearches || []).map(item => `<span class="company-search-result${item.status === "failed" ? " is-failed" : ""}">${escapeHtml(item.company)}: ${item.status === "failed" ? "search failed" : `${item.count} shown${item.excludedByExperience ? `, ${item.excludedByExperience} above your experience` : ""}${item.status === "partial" ? " (incomplete)" : ""}`}</span>`).join("");
  if (!search.query && !facts.length && !companies && !fallbackMessage) return "";
  return `
    <div class="search-summary-title"><strong>${escapeHtml(search.query || "Job search")}</strong>${search.location ? `<span><i data-lucide="map-pin"></i>${escapeHtml(search.location)}</span>` : ""}</div>
    ${facts.length ? `<ul class="search-facts">${facts.map(fact => `<li>${escapeHtml(fact)}</li>`).join("")}</ul>` : ""}
    ${companies ? `<div class="search-companies">${companies}</div>` : ""}
    ${fallbackMessage ? `<p class="search-message" role="alert">${escapeHtml(fallbackMessage)}</p>` : ""}
  `;
}

function jobSkeletonMarkup(count = 4) {
  return Array.from({ length: count }, () => `<div class="job-skeleton" aria-hidden="true"><span class="skeleton-mark"></span><span class="skeleton-line is-title"></span><span class="skeleton-line"></span><span class="skeleton-line is-short"></span></div>`).join("");
}

function renderJobSearchResults(search, fallbackMessage = "", appendFrom = 0) {
  const expanded = new Set([...document.querySelectorAll('[data-job-toggle][aria-expanded="true"]')].map(button => currentJobSearch?.jobs[Number(button.dataset.jobToggle)]).filter(Boolean).map(window.jobLibrary.postingKey));
  search.jobs = window.jobLibrary.mergeJobs(search.jobs, jobRecords);
  if (search.jobs.length) scoreJobs(search.jobs);
  if (!appendFrom && search.searchId !== currentJobSearch?.searchId) currentJobsPage = 1;
  currentJobSearch = search;
  $("showAllJobsBtn").hidden = !storeOnlySearch || Boolean(search.showAll);
  $("jobPagingStatus").textContent = search.warning || "";
  $("jobResultsEnd").hidden = !search.jobs.length || Boolean(search.hasMore);
  $("jobResultsEnd").textContent = search.resultLimitReached ? "Result limit reached. Refine the search to explore more postings." : "All available results loaded for this search.";
  $("jobEmpty").hidden = search.jobs.length > 0;

  $("searchSummary").innerHTML = searchSummaryMarkup(search, fallbackMessage);
  const candidateTechnologies = splitList((currentJobSearchData || readForm()).technologies).map(normalizeTechnology).filter(Boolean);
  const cards = search.jobs.map((job, index) => {
    const state = jobRecords.get(window.jobLibrary.postingKey(job));
    return `
    <article class="job-card${state?.viewed ? " is-viewed" : ""}" data-job-index="${index}">
      <div class="job-card-top">
        <span class="company-mark" aria-hidden="true">${escapeHtml((job.company || "C").trim().charAt(0).toUpperCase())}</span>
        <div class="job-identity">
          <h3><button class="job-toggle" type="button" aria-expanded="false" aria-controls="job-details-${index}" data-job-toggle="${index}">${escapeHtml(job.title)}</button></h3>
          <span class="job-viewed-label" ${state?.viewed ? "" : "hidden"}>Viewed</span>
          <div class="job-subline">
            <div class="job-inline-meta">${[
              job.company ? `<span class="job-company">${escapeHtml(job.company)}</span>` : "",
              sourceLabel(job.source) ? `<span class="job-source">${escapeHtml(sourceLabel(job.source))}</span>` : "",
              job.workMode ? `<span>${escapeHtml(job.workMode)}</span>` : "",
              `<span>${escapeHtml(job.requiredExperience ? job.requiredExperience.replace(/\s*YOE$/i, " yrs") : "Experience not stated")}</span>`,
              job.posted ? `<span>${escapeHtml(job.posted)}</span>` : ""
            ].filter(Boolean).join("")}</div>
            ${job.location ? `<span class="job-location"><i data-lucide="map-pin"></i>${escapeHtml(job.location)}</span>` : ""}
          </div>
        </div>
        <i class="chevron" data-lucide="chevron-down" aria-hidden="true"></i>
      </div>
      ${postingTechnologyMarkup(job, candidateTechnologies)}
      <div class="job-card-actions">
        <div class="job-fit"></div>
        <div class="job-card-footer">
          <label class="job-applied"><input type="checkbox" data-applied-job="${index}" aria-label="Applied to ${escapeHtml(job.title)}" ${window.jobLibrary.isApplied(state) ? "checked" : ""}>Applied</label>
          <button type="button" class="icon-button job-save" data-save-job="${index}" aria-label="${state?.saved ? "Unsave" : "Save"} job" title="${state?.saved ? "Unsave" : "Save"} job" aria-pressed="${Boolean(state?.saved)}"><i data-lucide="bookmark"></i></button>
          <button type="button" class="icon-button job-hide" data-hide-job="${index}" aria-label="${state?.hidden ? "Restore" : "Hide"} job" title="${state?.hidden ? "Restore" : "Hide"} job"><i data-lucide="${state?.hidden ? "eye" : "eye-off"}"></i></button>
          <button type="button" class="secondary tailor-job" data-tailor-job="${index}" aria-label="Tailor resume to ${escapeHtml(job.title)}">Tailor resume</button>
          <a class="apply-link" href="${escapeHtml(window.safeLinks.postingUrl(job.url) || '#')}" aria-label="Apply to ${escapeHtml(job.title)}" title="Apply" target="_blank" rel="noopener noreferrer">${escapeHtml(job.applyLabel || "Apply")}<i data-lucide="arrow-up-right"></i></a>
        </div>
      </div>
      <div class="job-details" id="job-details-${index}" hidden>
        ${job.technologyGroup === "unspecified" ? '<p class="job-note">No technologies were detected for this posting. Read the description; it may still mention some.</p>' : ""}
        ${job.companyPriority ? `<span class="company-priority-badge"><i data-lucide="star"></i>Priority ${job.companyPriority}: ${escapeHtml(job.preferredCompany)}</span>` : ""}
        <div class="job-fit-reasons"></div>
        ${profileMentionsMarkup(job)}
        <div>
          <h4>Role highlights</h4>
          <ul class="job-highlights">${window.jobDescription.highlights(job.roleDetails).map(line => `<li>${escapeHtml(line)}</li>`).join("")}</ul>
          <details class="full-job-description">
            <summary>Full original description</summary>
            <p>${escapeHtml(job.roleDetails)}</p>
          </details>
        </div>
        <div>
          <h4>Experience requirement</h4>
          <p>${escapeHtml(job.requiredExperience ? job.requiredExperience.replace(/\s*YOE$/i, " years") : "The posting does not state a minimum. Check the description.")}</p>
        </div>
        <div class="recruiter-contact">
          <h4>Recruiter contact</h4>
          ${(job.recruiterEmails || []).map(email => window.safeLinks.contactEmail(email)).filter(Boolean).length
            ? `<p class="recruiter-source">Email listed in the posting; recruiter identity not verified.</p><div class="recruiter-emails">${(job.recruiterEmails || []).map(email => window.safeLinks.contactEmail(email)).filter(Boolean).map(email => `<a href="mailto:${escapeHtml(encodeURIComponent(email))}"><i data-lucide="mail"></i>${escapeHtml(email)}</a>`).join("")}</div>`
            : `<p>Not listed in the posting.</p>`}
        </div>
      </div>
    </article>
  `;
  }).join("");
  $("jobLinks").innerHTML = cards;
  bindJobToggles();
  for (const button of document.querySelectorAll("[data-job-toggle]")) if (expanded.has(window.jobLibrary.postingKey(search.jobs[Number(button.dataset.jobToggle)]))) button.click();
  bindJobAssessments(search);
  sortJobCards(search);
  updateJobViewCounts(search);
  updateJobPagination(search);
  renderIcons();
  return search;
}

function updateJobViewCounts(search) {
  const select = $("jobView");
  if (!select || !search) return;
  const workMode = $("jobWorkMode")?.value || "all";
  const labels = {
    results: "Search results",
    saved: "Saved jobs",
    applied: "Applied jobs",
    hidden: "Hidden jobs"
  };
  for (const option of select.options) {
    const base = labels[option.value];
    if (!base) continue;
    const count = window.jobLibrary.filterJobs(search.jobs, jobRecords, option.value, workMode).length;
    option.textContent = count ? `${base} (${count})` : base;
  }
}

function updateJobPagination(search) {
  const view = $("jobView").value || "results";
  const filtered = new Set(window.jobLibrary.filterJobs(search.jobs, jobRecords, view, $("jobWorkMode").value || "all"));
  const cards = [...$("jobLinks").children];
  const visible = cards.filter(card => filtered.has(search.jobs[Number(card.dataset.jobIndex)]));
  const hasMore = view === "results" && search.hasMore;
  const model = window.jobPagination.pageModel(visible.length, currentJobsPage, hasMore);
  currentJobsPage = model.page;
  cards.forEach(card => { card.hidden = true; });
  visible.forEach((card, position) => { card.hidden = position < model.start || position >= model.end; });
  $("jobPaging").hidden = !visible.length && !hasMore;
  $("jobResultsEnd").hidden = !visible.length || model.next || view !== "results";
  $("jobEmpty").hidden = visible.length > 0;
  $("jobEmpty").querySelector("h3").textContent = view === "applied" ? "No applied jobs" : view === "saved" ? "No saved jobs" : view === "hidden" ? "No hidden jobs" : search.searchId ? "No matching jobs" : "No jobs yet";
  $("jobEmptyText").textContent = view === "applied" ? "Tick Applied on a posting after you submit an application."
    : view === "saved" ? "Bookmark a posting to keep it here across searches."
    : view === "hidden" ? "Postings you hide are listed here so you can restore them."
    : search.searchId ? "Try another work mode, widen the location, or add roles on the Search tab."
    : "Fill in any details on the Search tab, then select Find jobs.";
  $("previousJobsPageBtn").disabled = loadingMoreJobs || !model.previous;
  $("nextJobsPageBtn").disabled = loadingMoreJobs || !model.next;
  $("jobPageNumbers").innerHTML = model.items.map(item => typeof item === "number"
    ? `<button type="button" class="job-page-number" data-job-page="${item}" aria-label="Page ${item}" ${item === model.page ? 'aria-current="page"' : ""} ${loadingMoreJobs ? "disabled" : ""}>${item}</button>`
    : `<span class="job-page-ellipsis" aria-label="${item === "more" ? "More pages available" : "Skipped pages"}">...</span>`).join("");
  $("jobPageRange").textContent = visible.length ? `${model.start + 1}-${model.end} of ${visible.length} jobs${hasMore ? "+" : ""}` : "No matching jobs loaded yet";
  $("jobPageNumbers").querySelectorAll("[data-job-page]").forEach(button => button.addEventListener("click", () => goToJobPage(Number(button.dataset.jobPage))));
  if (typeof watchJobReadings === "function") { readingChecks = 0; watchJobReadings(); }
}

function goToJobPage(page) {
  if (loadingMoreJobs || $("findJobsBtn").disabled || !currentJobSearch) return;
  const view = $("jobView").value || "results";
  const total = window.jobLibrary.filterJobs(currentJobSearch.jobs, jobRecords, view, $("jobWorkMode").value || "all").length;
  const model = window.jobPagination.pageModel(total, currentJobsPage, view === "results" && currentJobSearch.hasMore);
  if (page > model.pages && model.next) return loadMoreJobs(page);
  currentJobsPage = page;
  updateJobPagination(currentJobSearch);
  $("jobBoard").scrollIntoView({ behavior: "auto", block: "start" });
}

async function updateJobSearches() {
  const generation = workspaceGeneration;
  if ($("findJobsBtn").disabled) return;
  jobSearchVersion += 1;
  if ($("companyNameInput").value.trim()) {
    const companies = window.companyPreferences.parseCompanies($("preferredCompanies").value);
    const name = $("companyNameInput").value.trim();
    if (companies.some(company => window.companyPreferences.companyMatches(company, name))) $("companyNameInput").value = "";
    else {
      if (companies.length >= 5) {
        $("companyPreferenceError").hidden = false;
        $("companyPreferenceError").textContent = "Remove a company before adding another.";
        $("companyNameInput").focus();
        return;
      }
      addPreferredCompany();
    }
  }
  const formData = readForm();
  try {
    const years = searchYears(formData);
    if (years === null && !storeOnlySearch) {
      showToast("Add a start date to a role, or set an experience override, before searching.", "error");
      showEditorTab("experience");
      return;
    }
  } catch (error) { showError(error); showEditorTab("search", "experienceOverrideYears"); return; }
  if (formData.preferredCompaniesOnly && !window.companyPreferences.parseCompanies(formData.preferredCompanies).length) {
    $("companyPreferenceError").hidden = false;
    $("companyPreferenceError").textContent = "Add a preferred company first.";
    showEditorTab("search", "companyNameInput");
    return;
  }
  currentJobSearchData = formData;
  $("jobSort").value = "best";
  formData.jobSort = "best";
  currentJobSearch = null;
  currentJobsPage = 1;
  $("jobPaging").hidden = true;
  $("jobResultsEnd").hidden = true;
  if (!formData.country && !storeOnlySearch) {
    renderJobSearchResults({ query: "Job search", location: "", jobs: [], isReal: true }, "Select a country from the list before searching.");
    showEditorTab("search", "countrySearch");
    return;
  }
  if (getSearchTitles(formData).length > 8) {
    renderJobSearchResults({ query: "Job search", location: formData.country, jobs: [], isReal: true }, "Choose up to 8 roles and job titles.");
    showEditorTab("search", "jobTitles");
    return;
  }
  if (!getPrimaryJobTitle(formData) && !storeOnlySearch) {
    renderJobSearchResults({ query: "Job search", location: [formData.location, formData.country].filter(Boolean).join(", "), jobs: [], isReal: true }, "Choose a role or add a job title before searching.");
    showEditorTab("search", "jobTitles");
    return;
  }
  $("searchSummary").innerHTML = `<div class="search-summary-title"><strong>Searching job postings...</strong><span>${escapeHtml([formData.location, formData.country].filter(Boolean).join(", "))}</span></div>`;
  $("jobEmpty").hidden = true;
  $("jobLinks").innerHTML = jobSkeletonMarkup();
  $("jobBoard").scrollIntoView({ behavior: "auto", block: "start" });
  $("jobBoard").setAttribute("aria-busy", "true");
  $("findJobsBtn").disabled = true;
  $("findJobsBtn").querySelector("span").textContent = "Searching...";
  $("refreshJobsBtn").disabled = true;
  $("refreshJobsBtn").classList.add("is-loading");
  try {
    await window.portal.saveProfile(formData);
    if (generation !== workspaceGeneration) return;
    const realSearch = await fetchRealJobs(formData);
    if (generation !== workspaceGeneration) return;
    if (realSearch.jobs.length) {
      const rendered = renderJobSearchResults(realSearch);
      $("jobBoard").scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      return rendered;
    }
    return renderJobSearchResults(realSearch, "No postings matched this search. Widen the location, add roles, or adjust the experience override.");
  } catch (error) {
    if (generation !== workspaceGeneration) return;
    return renderJobSearchResults({
      query: getPrimaryJobTitle(formData),
      location: [formData.location, formData.country].filter(Boolean).join(", "),
      jobs: [],
      isReal: true
    }, `The job search did not complete. ${error.message}`);
  } finally {
    if (generation === workspaceGeneration) {
    $("jobBoard").setAttribute("aria-busy", "false");
    $("findJobsBtn").disabled = false;
    $("findJobsBtn").querySelector("span").textContent = "Find jobs";
    $("refreshJobsBtn").disabled = false;
    $("refreshJobsBtn").classList.remove("is-loading");
    }
  }
}

async function loadMoreJobs(targetPage = currentJobsPage + 1) {
  if (loadingMoreJobs || $("findJobsBtn").disabled || !currentJobSearch?.hasMore || !currentJobSearch.continuation) return;
  const generation = workspaceGeneration;
  const previous = currentJobSearch;
  loadingMoreJobs = true;
  updateJobPagination(previous);
  $("findJobsBtn").disabled = true;
  $("refreshJobsBtn").disabled = true;
  $("jobPagingStatus").textContent = "Loading more postings...";
  try {
    const result = await fetchRealJobs(currentJobSearchData, previous.continuation);
    if (generation !== workspaceGeneration) return;
    const previousJobs = previous.jobs.filter(job => !job.libraryJob);
    const keys = new Set(previousJobs.map(job => [job.title, job.company, job.url].join("|")));
    const added = result.jobs.filter(job => !keys.has([job.title, job.company, job.url].join("|")));
    const merged = { ...result, jobs: [...previousJobs, ...added] };
    currentJobsPage = Math.min(targetPage, Math.max(1, Math.ceil(merged.jobs.length / window.jobPagination.pageSize)));
    renderJobSearchResults(merged, "", previous.jobs.length);
    if (!added.length && result.hasMore && !result.warning) $("jobPagingStatus").textContent = "No additional matches in this batch. Select Next to check the next batch.";
    if (added.length) $("jobBoard").scrollIntoView({ behavior: "auto", block: "start" });
  } catch (error) {
    if (generation === workspaceGeneration) {
      currentJobSearch.warning = error.message;
      $("jobPagingStatus").textContent = error.message;
    }
  } finally {
    if (generation === workspaceGeneration) {
      loadingMoreJobs = false;
      updateJobPagination(currentJobSearch);
      $("findJobsBtn").disabled = false;
      $("refreshJobsBtn").disabled = false;
    }
  }
}
$("previousJobsPageBtn").addEventListener("click", () => goToJobPage(currentJobsPage - 1));
$("nextJobsPageBtn").addEventListener("click", () => goToJobPage(currentJobsPage + 1));

// Saving, hiding or ticking Applied redraws the list. Put keyboard focus back on the same
// control, or on the nearest card when that posting has left the current view.
function focusJobControl(job, selector) {
  const key = window.jobLibrary.postingKey(job);
  const index = currentJobSearch.jobs.findIndex(item => window.jobLibrary.postingKey(item) === key);
  const card = document.querySelector(`.job-card[data-job-index="${index}"]`);
  const target = card && !card.hidden ? card.querySelector(selector) : document.querySelector(".job-card:not([hidden]) .job-toggle") || $("jobView");
  target?.focus({ preventScroll: true });
}

function bindJobToggles() {
  document.querySelectorAll("[data-applied-job]").forEach(checkbox => {
    checkbox.addEventListener("change", async () => {
      const generation = workspaceGeneration;
      const job = currentJobSearch.jobs[Number(checkbox.dataset.appliedJob)];
      const wasApplied = window.jobLibrary.isApplied(jobRecords.get(window.jobLibrary.postingKey(job)));
      checkbox.disabled = true;
      try {
        const updated = await window.portal.saveJobState(job, { status: checkbox.checked ? "applied" : "opened" });
        if (generation !== workspaceGeneration) return;
        jobRecords.set(updated.key, updated);
        const hadFocus = document.activeElement === checkbox || document.activeElement === document.body;
        renderJobSearchResults(currentJobSearch);
        if (hadFocus) focusJobControl(job, "[data-applied-job]");
      } catch (error) { checkbox.checked = wasApplied; showError(error); }
      finally { checkbox.disabled = false; }
    });
  });
  document.querySelectorAll(".apply-link").forEach((link) => {
    if (link.dataset.bound) return;
    link.dataset.bound = "true";
    link.addEventListener("click", () => {
      const card = link.closest(".job-card");
      window.portal?.recordApplication(currentJobSearch.jobs[Number(card.dataset.jobIndex)]);
    });
  });
  for (const attribute of ["saveJob", "hideJob"]) document.querySelectorAll(attribute === "saveJob" ? "[data-save-job]" : "[data-hide-job]").forEach(button => {
    button.addEventListener("click", async () => {
      const generation = workspaceGeneration;
      const job = currentJobSearch.jobs[Number(button.dataset[attribute])];
      const record = jobRecords.get(window.jobLibrary.postingKey(job));
      const flag = attribute === "saveJob" ? "saved" : "hidden";
      button.disabled = true;
      try {
        const nextValue = !record?.[flag];
        const updated = await window.portal.saveJobState(job, { [flag]: nextValue });
        if (generation !== workspaceGeneration) return;
        jobRecords.set(updated.key, updated);
        const hadFocus = document.activeElement === button || document.activeElement === document.body;
        renderJobSearchResults(currentJobSearch);
        if (hadFocus) focusJobControl(job, attribute === "saveJob" ? "[data-save-job]" : "[data-hide-job]");
        if (flag === "saved") showToast(nextValue ? "Job saved" : "Removed from saved jobs");
        else showToast(nextValue ? "Job hidden. Find it under Hidden jobs." : "Job restored");
      } catch (error) { showError(error); }
      finally { button.disabled = false; }
    });
  });
  document.querySelectorAll("[data-job-toggle]").forEach((button) => {
    if (button.dataset.bound) return;
    button.dataset.bound = "true";
    button.addEventListener("click", () => {
      const index = button.dataset.jobToggle;
      const details = $(`job-details-${index}`);
      const isExpanded = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!isExpanded));
      details.hidden = isExpanded;
      button.closest(".job-card").classList.toggle("expanded", !isExpanded);
      if (!isExpanded) markJobViewed(currentJobSearch.jobs[Number(index)], button.closest(".job-card"));
      else if (currentJobSearch?.pendingSort && !document.querySelector(".job-card.expanded")) {
        currentJobSearch.pendingSort = false;
        sortJobCards(currentJobSearch);
        updateJobPagination(currentJobSearch);
      }
    });
    // The whole header row stays clickable for mouse users; the button is the keyboard and screen-reader control.
    button.closest(".job-card-top").addEventListener("click", (event) => { if (!event.target.closest("button, a")) button.click(); });
  });
}

async function markJobViewed(job, card) {
  const key = window.jobLibrary.postingKey(job);
  if (jobRecords.get(key)?.viewed || card.dataset.viewSaving) return;
  const generation = workspaceGeneration;
  card.dataset.viewSaving = "true";
  card.classList.add("is-viewed");
  card.querySelector(".job-viewed-label").hidden = false;
  try {
    const updated = await window.portal.saveJobState(job, { viewed:true });
    if (generation === workspaceGeneration) jobRecords.set(updated.key, updated);
  } catch (error) {
    card.classList.remove("is-viewed");
    card.querySelector(".job-viewed-label").hidden = true;
    showToast(`Could not save viewed status: ${error.message}`, "error");
  } finally { delete card.dataset.viewSaving; }
}

async function saveProfile() {
  const button = $("saveBtn");
  button.disabled = true;
  try {
    await window.portal.saveProfile(readForm());
    showToast("Profile saved");
  } catch (error) { showError(error); }
  finally { button.disabled = false; }
}

document.querySelectorAll(".tab").forEach((tab, index, tabs) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab, .tab-panel").forEach((item) => item.classList.remove("active"));
    tabs.forEach((item) => {
      item.setAttribute("aria-selected", String(item === tab));
      item.tabIndex = item === tab ? 0 : -1;
    });
    tab.classList.add("active");
    setEditorOpen(true);
    $(`${tab.dataset.tab}Panel`).classList.add("active");
  });
  tab.addEventListener("keydown", (event) => {
    let next;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    if (event.key === "ArrowLeft") next = (index + tabs.length - 1) % tabs.length;
    if (event.key === "Home") next = 0;
    if (event.key === "End") next = tabs.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    tabs[next].click();
    tabs[next].focus();
  });
});

$("saveBtn").addEventListener("click", saveProfile);
$("findJobsBtn").addEventListener("click", updateJobSearches);
$("refreshJobsBtn").addEventListener("click", () => currentJobSearch?.showAll ? showAllJobs().catch(showError) : updateJobSearches());
$("showAllJobsBtn").addEventListener("click", () => showAllJobs().catch(showError));
async function handleResumeFileSelected(file) {
  uploadedResumeFile = file || null;
  const generation = workspaceGeneration;
  $("resumeFileName").textContent = uploadedResumeFile ? uploadedResumeFile.name : "PDF, Word, or text document (up to 10 MB)";
  $("resumeChoiceActions").hidden = !uploadedResumeFile;
  extractedResumeText = "";
  if (!uploadedResumeFile) {
    delete $("resumeUploadStatus").dataset.state;
    $("resumeUploadStatus").textContent = "";
    return;
  }
  $("resumeUploadStatus").dataset.state = "busy";
  $("resumeUploadStatus").textContent = "Extracting resume text...";
  let text;
  try { text = await readResumeFile(uploadedResumeFile); } catch (error) {
    if (generation === workspaceGeneration && file === uploadedResumeFile) {
      $("resumeUploadStatus").dataset.state = "error";
      $("resumeUploadStatus").textContent = error.message;
      $("resumeChoiceActions").hidden = true;
      $("resumeFile").value = "";
      uploadedResumeFile = null;
    }
    return;
  }
  if (generation !== workspaceGeneration || file !== uploadedResumeFile) return;
  extractedResumeText = text;
  $("resumeUploadStatus").dataset.state = extractedResumeText ? "done" : "error";
  $("resumeUploadStatus").textContent = extractedResumeText
    ? "Resume read. Autofill replaces matching fields with details from this file; anything the resume does not mention is kept."
    : "No readable text was found in this file. Try a PDF, DOCX or TXT export, or fill in the details by hand.";
  $("resumeChoiceActions").hidden = !extractedResumeText;
}
$("resumeFile").addEventListener("change", (event) => {
  handleResumeFileSelected(event.target.files[0] || null);
});
$("clearResumeFileBtn")?.addEventListener("click", () => {
  if (autofillRunning) return;
  $("resumeFile").value = "";
  handleResumeFileSelected(null);
});
const resumeDropzone = $("resumeDropzone");
if (resumeDropzone) {
  for (const evt of ["dragenter", "dragover"]) {
    resumeDropzone.addEventListener(evt, (event) => {
      event.preventDefault();
      resumeDropzone.classList.add("is-dragover");
    });
  }
  for (const evt of ["dragleave", "dragend", "drop"]) {
    resumeDropzone.addEventListener(evt, (event) => {
      event.preventDefault();
      if (evt === "dragleave" && resumeDropzone.contains(event.relatedTarget)) return;
      resumeDropzone.classList.remove("is-dragover");
    });
  }
  resumeDropzone.addEventListener("drop", (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (file) handleResumeFileSelected(file);
  });
}
window.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
    const workspace = $("workspaceView");
    if (workspace && !workspace.hidden && !document.querySelector("dialog[open]")) {
      event.preventDefault();
      saveProfile();
    }
  }
});
$("autofillResumeBtn").addEventListener("click", autofillFromResume);
$("addExperienceBtn").addEventListener("click", () => {
  renderExperiences([...readExperienceEntries(), emptyExperience()]);
  updatePreview();
  profileChanged();
  const entries = document.querySelectorAll(".experience-entry");
  entries[entries.length - 1].querySelector("input").focus();
});
$("keywordChips").addEventListener("click", (event) => {
  const chip = event.target.closest("[data-strength-tab]");
  if (chip) showEditorTab(chip.dataset.strengthTab, chip.dataset.strengthFocus);
});

let scoreTimer = null;
$("resumeForm").addEventListener("input", () => {
  // Scores follow the resume as it is edited. The order stays put until the list is next loaded.
  clearTimeout(scoreTimer);
  scoreTimer = setTimeout(() => {
    if (!currentJobSearch?.jobs.length) return;
    scoreJobs(currentJobSearch.jobs);
    bindJobAssessments(currentJobSearch);
  }, 700);
  updateTotalExperienceDisplay();
  updatePreview();
  profileChanged();
});

function loadWorkspace(profile = {}) {
  workspaceGeneration += 1;
  currentJobSearch = null;
  currentJobSearchData = null;
  jobRecords = new Map();
  loadingMoreJobs = false;
  currentJobsPage = 1;
  fields.forEach((field) => {
    const element = $(field);
    if (element.type === "checkbox") element.checked = false;
    else element.value = "";
  });
  uploadedResumeFile = null;
  extractedResumeText = "";
  $("resumeFile").value = "";
  $("resumeFileName").textContent = "PDF, Word, or text document (up to 10 MB)";
  $("resumeUploadStatus").textContent = "";
  $("resumeChoiceActions").hidden = true;
  $("companyNameInput").value = "";
  $("companyPreferenceError").hidden = true;
  $("findJobsBtn").disabled = false;
  $("findJobsBtn").querySelector("span").textContent = "Find jobs";
  $("refreshJobsBtn").disabled = false;
  $("refreshJobsBtn").classList.remove("is-loading");
  $("jobBoard").setAttribute("aria-busy", "false");
  writeForm(profile);
  $("jobView").value = profile.jobView || "results";
  $("jobSort").value = profile.jobSort || "best";
  $("jobWorkMode").value = profile.jobWorkMode || "all";
  const wasOpen = !$("editorBody").hidden;
  document.querySelector('[data-tab="profile"]').click();
  // Closed when a profile is first opened; left as it was when the same profile reloads, such as after changing version.
  const owner = window.portal?.customerId() || "";
  setEditorOpen(Boolean(owner) && owner === editorOwner && wasOpen);
  editorOwner = owner;
  updatePreview();
  updateTotalExperienceDisplay();
  renderJobSearchResults({ query: "", location: "", jobs: [], isReal: true });
}
function loadJobLibrary(records) {
  jobRecords = new Map(records.map(record => [record.key, record]));
  if (currentJobSearch) renderJobSearchResults(currentJobSearch);
}
for (const field of ["jobView", "jobSort", "jobWorkMode"]) $(field).addEventListener("change", () => {
  currentJobsPage = 1;
  if (currentJobSearch) { sortJobCards(currentJobSearch); updateJobViewCounts(currentJobSearch); updateJobPagination(currentJobSearch); }
  profileChanged();
});
// Updates the open form in place (no reset of the job list), keeping keyboard focus where it was.
function applyProfile(profile) {
  const focusedId = document.activeElement?.id;
  writeForm(profile);
  updatePreview();
  updateTotalExperienceDisplay();
  if (focusedId && $(focusedId) && document.activeElement !== $(focusedId)) $(focusedId).focus({ preventScroll: true });
}
window.resumeWorkspace = { load: loadWorkspace, read: readForm, apply: applyProfile, restoreJobs: restoreJobSearch, loadLibrary: loadJobLibrary };
renderExperiences([emptyExperience()]);
updatePreview();
updateTotalExperienceDisplay();
renderIcons();
