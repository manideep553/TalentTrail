const fields = [
  "firstName",
  "lastName",
  "mobile",
  "email",
  "profileRegion",
  "summary",
  "skills",
  "technologies",
  "experienceSummary",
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
  "remoteOnly"
];

const countryHosts = {
  india: {
    indeed: "https://in.indeed.com/jobs",
    linkedinGeoId: "102713980",
    glassdoor: "https://www.glassdoor.co.in/Job/jobs.htm",
    naukri: "https://www.naukri.com"
  },
  "united states": {
    indeed: "https://www.indeed.com/jobs",
    linkedinGeoId: "103644278",
    glassdoor: "https://www.glassdoor.com/Job/jobs.htm"
  },
  usa: {
    indeed: "https://www.indeed.com/jobs",
    linkedinGeoId: "103644278",
    glassdoor: "https://www.glassdoor.com/Job/jobs.htm"
  },
  canada: {
    indeed: "https://ca.indeed.com/jobs",
    linkedinGeoId: "101174742",
    glassdoor: "https://www.glassdoor.ca/Job/jobs.htm"
  },
  "united kingdom": {
    indeed: "https://uk.indeed.com/jobs",
    linkedinGeoId: "101165590",
    glassdoor: "https://www.glassdoor.co.uk/Job/jobs.htm"
  },
  australia: {
    indeed: "https://au.indeed.com/jobs",
    linkedinGeoId: "101452733",
    glassdoor: "https://www.glassdoor.com.au/Job/jobs.htm"
  },
  germany: {
    indeed: "https://de.indeed.com/jobs",
    linkedinGeoId: "101282230",
    glassdoor: "https://www.glassdoor.de/Job/jobs.htm"
  }
};

const companyCareerSites = {
  "Tata Digital": { url: "https://www.tatadigital.com/careers" },
  Freshworks: { url: "https://www.freshworks.com/company/careers/jobs/" },
  Zoho: { url: "https://www.zoho.com/careers/job-openings.html" },
  Razorpay: { url: "https://razorpay.com/jobs/jobs-all/" },
  PhonePe: { url: "https://www.phonepe.com/careers/jobs/" },
  Infosys: { url: "https://career.infosys.com/joblist" },
  TCS: { url: "https://www.tcs.com/careers" },
  Wipro: { url: "https://careers.wipro.com/careers-home/" },
  HCLTech: { url: "https://www.hcltech.com/careers" },
  Zerodha: { url: "https://zerodha.com/careers/" },
  Swiggy: { url: "https://careers.swiggy.com/" },
  Flipkart: { url: "https://www.flipkartcareers.com/" },
  Meesho: { url: "https://www.meesho.io/jobs" },
  Paytm: { url: "https://paytm.com/careers/" },
  CRED: { url: "https://careers.cred.club/" },
  Myntra: { url: "https://www.myntra.com/careers" },
  "Microsoft India": { url: "https://jobs.careers.microsoft.com/global/en/search", params: { q: "q", l: "l" } },
  "Amazon India": { url: "https://www.amazon.jobs/en/search", params: { q: "base_query", l: "loc_query" }, fixed: { country: "IND" } },
  Stripe: { url: "https://stripe.com/jobs/search", params: { q: "q" } },
  Shopify: { url: "https://www.shopify.com/careers/search", params: { q: "query" } },
  Atlassian: { url: "https://www.atlassian.com/company/careers/all-jobs", params: { q: "search" } },
  Canva: { url: "https://www.canva.com/careers/jobs/", params: { q: "search" } },
  Datadog: { url: "https://careers.datadoghq.com/", params: { q: "query" } },
  HubSpot: { url: "https://www.hubspot.com/careers/jobs", params: { q: "query" } },
  Snowflake: { url: "https://careers.snowflake.com/us/en/search-results", params: { q: "keywords" } },
  Figma: { url: "https://www.figma.com/careers/", params: { q: "search" } },
  Notion: { url: "https://www.notion.com/careers", params: { q: "query" } },
  Airbnb: { url: "https://careers.airbnb.com/positions/", params: { q: "query" } },
  Microsoft: { url: "https://jobs.careers.microsoft.com/global/en/search", params: { q: "q", l: "l" } },
  Amazon: { url: "https://www.amazon.jobs/en/search", params: { q: "base_query", l: "loc_query" } }
};

const $ = (id) => document.getElementById(id);
let uploadedResumeFile = null;
let uploadedResumeUrl = "";
let extractedResumeText = "";
let workspaceGeneration = 0;
let jobSearchVersion = 0;
let currentJobSearch = null;
let currentJobSearchData = null;
let loadingMoreJobs = false;
let currentJobsPage = 1;
let selectedJobCompanies = [];
let jobRecords = new Map();
let toastTimer;

function renderIcons() {
  window.lucide?.createIcons({ attrs: { "aria-hidden": "true" } });
}

function showToast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2500);
}

function readForm() {
  const data = Object.fromEntries(fields.map((field) => {
    const element = $(field);
    return [field, element.type === "checkbox" ? element.checked : element.value.trim()];
  }));
  data.experiences = readExperiences();
  data.totalExperience = calculateTotalExperience(data.experiences);
  data.fullName = [data.firstName, data.lastName].filter(Boolean).join(" ");
  data.jobCompanies = [...selectedJobCompanies];
  return data;
}

function profileChanged() {
  window.portal?.queueProfileSave(readForm());
}

function profileNameFields(data) {
  return window.profileNames.fields(data);
}

function writeForm(data) {
  data = { ...data, ...profileNameFields(data) };
  if(data.jobCompanies !== undefined || data.jobCompany !== undefined) selectedJobCompanies=window.jobLibrary.companySelection(data.jobCompanies ?? data.jobCompany);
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
    .replace(/([a-z])([A-Z][a-z])/g, "$1 $2")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^[^A-Za-z0-9@+()./-]+$/.test(line))
    .filter((line) => line.length < 220)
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
      pages.push(content.items.map((item) => item.str).join(" "));
    }
    return pages.join("\n").replace(/\s+\n/g, "\n").trim();
  } catch (error) {
    return "";
  }
}

async function renderResumePdf(blob,container,isCurrent) {
  if(!window.pdfjsLib)await loadScriptOnce("./pdf.min.js");
  window.pdfjsLib.GlobalWorkerOptions.workerSrc="./pdf.worker.min.js";
  const pdf=await window.pdfjsLib.getDocument({data:new Uint8Array(await blob.arrayBuffer()),isEvalSupported:false}).promise;
  try {
    if(pdf.numPages>20)throw new Error("This PDF is too long for the viewer. Download it to view all pages.");
    for(let number=1;number<=pdf.numPages;number++) {
      if(!isCurrent())return;
      const page=await pdf.getPage(number),base=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:Math.min(1.5,850/base.width,Math.sqrt(1500000/(base.width*base.height)))});
      const canvas=document.createElement("canvas");
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      canvas.setAttribute("role","img");canvas.setAttribute("aria-label",`Resume page ${number} of ${pdf.numPages}`);
      await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
      const text=document.createElement("p");text.className="sr-only";
      text.textContent=(await page.getTextContent()).items.map(item=>item.str).join(" ");
      if(!isCurrent())return;
      container.append(canvas,text);
    }
  } finally {await pdf.destroy();}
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

function inferProfileFromResume(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const email = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || "";
  const phone = text.match(/(?:\+?\d[\d\s().-]{7,}\d)/)?.[0] || "";
  const portfolio = text.match(/(?:https?:\/\/)?(?:www\.)?(?:linkedin\.com|github\.com|[\w-]+\.(?:com|dev|io|in))\/?[\w./-]*/i)?.[0] || "";
  const summaryLines = getResumeSection(lines, /summary|profile|objective/i).slice(0, 4);
  const skillsLines = getResumeSection(lines, /skills|core competencies/i).slice(0, 8);
  const technologyLines = getResumeSection(lines, /technologies|technical skills|tools|tech stack/i).slice(0, 8);
  const experienceLines = getResumeSection(lines, /experience|employment|work history|professional experience/i);
  const projectLines = getResumeSection(lines, /projects|project experience/i).slice(0, 8);
  const educationLines = getResumeSection(lines, /education|academics/i).slice(0, 4);
  const skills = uniqueItems([...splitList(skillsLines.join(", ")), ...extractLikelySkills(text)]).slice(0, 18);
  const technologies = uniqueItems([...window.technologyInput.terms(technologyLines), ...extractLikelyTechnologies(text)]).slice(0, 32);
  const experiences = inferExperiences(experienceLines);
  const role = inferHeadline(lines);
  const searchTitles = window.roleOptions.searchTitles([], [role, ...experiences.map((experience) => experience.title)]).slice(0, 5);
  const summary = summaryLines.length
    ? summaryLines.join(" ")
    : lines.slice(1, 4).filter((line) => !line.includes("@") && !/\d{7,}/.test(line)).join(" ");
  const experienceSummary = [
    experiences[0]?.details || "",
    projectLines.join(" "),
    educationLines.join(" ")
  ].filter(Boolean).join(" ").slice(0, 700);

  return {
    ...profileNameFields({ fullName: inferName(lines) }),
    email,
    mobile: phone,
    summary,
    skills: skills.join(", "),
    technologies: technologies.join(", "),
    experienceSummary,
    experiences,
    jobTitles: searchTitles.join("\n"),
    mustHaveKeywords: uniqueItems([...skills.slice(0, 6), ...technologies.slice(0, 6)]).join(", ")
  };
}

function getResumeSection(lines, headingPattern) {
  const start = lines.findIndex((line) => headingPattern.test(line));
  if (start < 0) return [];
  const stopPattern = /^(summary|profile|objective|skills|core competencies|technologies|technical skills|tools|tech stack|experience|employment|work history|professional experience|projects|project experience|education|academics|certifications|awards|languages)\s*:?\s*$/i;
  const section = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (stopPattern.test(lines[index])) break;
    section.push(lines[index]);
  }
  return section;
}

function inferName(lines) {
  return lines.slice(0, 8).find((line) => {
    const words = line.split(/\s+/);
    return words.length >= 2 &&
      words.length <= 5 &&
      !line.includes("@") &&
      !/https?:|linkedin|github|\d{4,}/i.test(line) &&
      !/resume|curriculum|profile|summary|engineer|developer|manager|analyst|designer/i.test(line);
  }) || lines.find((line) => /^[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,3}$/.test(line)) || "";
}

function inferHeadline(lines) {
  return lines.slice(0, 8).find((line) => /manager|engineer|developer|analyst|designer|consultant|architect|specialist|lead/i.test(line) && !line.includes("@")) || "";
}

function extractLikelySkills(text) {
  const matches = text.match(/\b(strategy|analytics|leadership|stakeholder management|roadmap|research|testing|automation|communication|operations|delivery|planning|reporting|debugging|architecture|design)\b/gi) || [];
  return uniqueItems(matches);
}

function extractLikelyTechnologies(text) {
  return window.technologyInput.detect(text);
}

function inferExperiences(experienceLines) {
  if (!experienceLines.length) return [emptyExperience()];
  const entries = [];
  let current = null;
  experienceLines.forEach((line) => {
    const dateRange = parseDateRange(line);
    const looksLikeRole = /manager|engineer|developer|analyst|designer|consultant|architect|lead|specialist/i.test(line);
    if ((dateRange || looksLikeRole) && current?.details) {
      entries.push(current);
      current = null;
    }
    if (!current) {
      current = {
        title: looksLikeRole ? cleanRoleTitle(line) : "",
        company: inferCompany(line),
        startDate: dateRange?.startDate || "",
        endDate: dateRange?.endDate || "",
        details: ""
      };
    } else if (dateRange) {
      current.startDate = current.startDate || dateRange.startDate;
      current.endDate = current.endDate || dateRange.endDate;
    } else {
      current.details = [current.details, line.replace(/^[-•*]\s*/, "")].filter(Boolean).join("\n");
    }
  });
  if (current) entries.push(current);
  return entries.map((entry) => ({
    ...entry,
    details: entry.details || experienceLines.slice(0, 6).join("\n")
  })).slice(0, 6);
}

function cleanRoleTitle(line) {
  return line.split(/\s[-|@]\s/)[0].replace(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\b.*$/i, "").trim();
}

function inferCompany(line) {
  const parts = line.split(/\s[-|@]\s/).map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 ? parts[1].replace(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*\b.*$/i, "").trim() : "";
}

function parseDateRange(line) {
  const match = line.match(/((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+)?(20\d{2}|19\d{2})\s*(?:-|–|to)\s*((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+)?(20\d{2}|19\d{2}|present|current)/i);
  if (!match) return null;
  return {
    startDate: toMonthValue(match[2], match[1]),
    endDate: /present|current/i.test(match[4]) ? "" : toMonthValue(match[4], match[3])
  };
}

function toMonthValue(year, monthName = "") {
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const monthIndex = months.findIndex((month) => monthName.toLowerCase().startsWith(month));
  return `${year}-${String(monthIndex >= 0 ? monthIndex + 1 : 1).padStart(2, "0")}`;
}

function uniqueItems(items) {
  return [...new Set(items.map((item) => item.trim()).filter(Boolean))];
}

async function getOllamaModel() {
  try {
    const response = await fetch(`${getLocalServerBase()}/api/ollama-models`);
    if (!response.ok) return "";
    const data = await response.json();
    const models = data.models || [];
    if (data.defaultModel) return data.defaultModel;
    return models.find((name) => /llama3\.2|llama3|mistral|gemma|qwen/i.test(name)) || models[0] || "";
  } catch (error) {
    return "";
  }
}

function getLocalServerBase() {
  return window.location.protocol === "file:" ? "http://127.0.0.1:4173" : "";
}

async function extractResumeWithOllama(text) {
  const model = await getOllamaModel();
  if (!model) return null;

  const prompt = `
Extract resume details from the text below.
Return ONLY valid JSON. Do not include markdown.
Do not invent missing facts. Use empty strings or empty arrays when unknown.
Dates must be YYYY-MM when possible.
Job titles must be short role names, never responsibilities, resume sections or sentences.

JSON shape:
{
  "firstName": "",
  "lastName": "",
  "mobile": "",
  "email": "",
  "summary": "",
  "skills": [],
  "technologies": [],
  "experienceSummary": "",
  "experiences": [
    {
      "title": "",
      "company": "",
      "startDate": "",
      "endDate": "",
      "details": []
    }
  ],
  "jobTitles": [],
  "preferredKeywords": []
}

Resume text:
${text.slice(0, 24000)}
`;

  try {
    const response = await fetch(`${getLocalServerBase()}/api/ollama-extract`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...window.portal?.securityHeaders() },
      body: JSON.stringify({
        model,
        prompt
      })
    });
    if (!response.ok) {
      if (response.status === 422) {
        const result = await response.json();
        throw Object.assign(new Error(result.error || "This resume exceeds the local AI memory limit."), {status:422});
      }
      return null;
    }
    const result = await response.json();
    const parsed = parseJsonFromText(result.response || "");
    return parsed ? normalizeOllamaResumeData(parsed) : null;
  } catch (error) {
    if (error.status === 422) throw error;
    return null;
  }
}

function parseJsonFromText(value) {
  try {
    return JSON.parse(value);
  } catch (error) {
    const match = String(value).match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch (fallbackError) {
      return null;
    }
  }
}

function normalizeOllamaResumeData(data) {
  const experiences = Array.isArray(data.experiences) ? data.experiences : [];
  migrateContactDetails(data);
  return {
    ...window.profileNames.fromExtraction(data),
    mobile: data.mobile || data.phone || "",
    email: data.email || "",
    summary: data.summary || "",
    skills: arrayToList(data.skills),
    technologies: window.technologyInput.terms(data.technologies).slice(0,32).join(", "),
    experienceSummary: data.experienceSummary || "",
    experiences: experiences.length ? experiences.map((experience) => ({
      title: experience.title || "",
      company: experience.company || "",
      startDate: normalizeMonthValue(experience.startDate),
      endDate: normalizeMonthValue(experience.endDate),
      details: Array.isArray(experience.details) ? experience.details.join("\n") : String(experience.details || "")
    })) : [emptyExperience()],
    jobTitles: window.roleOptions.searchTitles([],data.jobTitles).join("\n"),
    mustHaveKeywords: arrayToList(data.preferredKeywords)
  };
}

function arrayToList(value) {
  return Array.isArray(value) ? value.filter(Boolean).join(", ") : String(value || "");
}

function arrayToLines(value) {
  return Array.isArray(value) ? value.filter(Boolean).join("\n") : String(value || "");
}

function normalizeMonthValue(value) {
  const match = String(value || "").match(/^(19|20)\d{2}-(0[1-9]|1[0-2])$/);
  return match ? match[0] : "";
}

async function autofillFromResume() {
  const generation = workspaceGeneration;
  const file = uploadedResumeFile;
  const before = readForm();
  $("resumeUploadStatus").textContent = "Trying local Ollama extraction...";
  let text;
  try { text = cleanResumeText(extractedResumeText || await readResumeFile(file)); }
  catch (error) {
    if (generation === workspaceGeneration && file === uploadedResumeFile) $("resumeUploadStatus").textContent = `Resume saved. ${error.message}`;
    return;
  }
  if (generation !== workspaceGeneration || file !== uploadedResumeFile) return;
  if (!text) {
    $("resumeUploadStatus").textContent = "I could not extract readable text from this file. You can continue with manual fill.";
    return;
  }
  let ollamaData;
  try { ollamaData = await extractResumeWithOllama(text); }
  catch (error) {
    if (generation === workspaceGeneration && file === uploadedResumeFile) $("resumeUploadStatus").textContent = `Resume saved. ${error.message}`;
    return;
  }
  if (generation !== workspaceGeneration || file !== uploadedResumeFile) return;
  const current = readForm();
  if (ollamaData) {
    writeForm({ ...current, ...ollamaData, ...window.profileNames.fromExtraction(ollamaData, current, before) });
    $("resumeUploadStatus").textContent = "Resume details filled using local Ollama. Review and edit anything that needs cleanup.";
  } else {
    const inferred = inferProfileFromResume(text);
    writeForm({ ...current, ...inferred, ...window.profileNames.fromExtraction(inferred, current, before) });
    $("resumeUploadStatus").textContent = "Ollama was unavailable or returned unusable JSON, so I used local fallback extraction. Review and edit anything that needs cleanup.";
  }
  profileChanged();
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

function readExperiences() {
  return [...document.querySelectorAll(".experience-entry")].map((entry) => ({
    title: entry.querySelector("[data-exp-field='title']").value.trim(),
    company: entry.querySelector("[data-exp-field='company']").value.trim(),
    startDate: entry.querySelector("[data-exp-field='startDate']").value,
    endDate: entry.querySelector("[data-exp-field='endDate']").value,
    details: entry.querySelector("[data-exp-field='details']").value.trim()
  })).filter((experience) => experience.title || experience.company || experience.startDate || experience.endDate || experience.details);
}

function renderExperiences(experiences) {
  $("experienceList").innerHTML = experiences.map((experience, index) => experienceTemplate(experience, index)).join("");
  bindExperienceControls();
  updateTotalExperienceDisplay();
  renderIcons();
}

function experienceTemplate(experience, index) {
  return `
    <div class="experience-entry" data-exp-index="${index}">
      <div class="experience-entry-header">
        <strong>${escapeHtml(experience.title || experience.company || "Work experience")}</strong>
        <button class="icon-button remove-experience" type="button" title="Remove experience" aria-label="Remove experience" data-remove-experience="${index}" ${index === 0 ? "disabled" : ""}><i data-lucide="trash-2"></i></button>
      </div>
      <div class="settings-grid">
        <label>
          Role title
          <input data-exp-field="title" placeholder="Senior Product Manager" value="${escapeHtml(experience.title || "")}">
        </label>
        <label>
          Company
          <input data-exp-field="company" placeholder="Acme Inc." value="${escapeHtml(experience.company || "")}">
        </label>
      </div>
      <div class="settings-grid">
        <label>
          Start date
          <input data-exp-field="startDate" type="month" value="${escapeHtml(experience.startDate || "")}">
        </label>
        <label>
          End date
          <input data-exp-field="endDate" type="month" value="${escapeHtml(experience.endDate || "")}">
        </label>
      </div>
      <label>
        Role details
        <textarea data-exp-field="details" rows="6" placeholder="Led onboarding flow, increasing activation by 18%&#10;Partnered with engineering and design">${escapeHtml(experience.details || "")}</textarea>
      </label>
    </div>
  `;
}

function bindExperienceControls() {
  document.querySelectorAll("[data-remove-experience]").forEach((button) => {
    button.addEventListener("click", () => {
      const experiences = readExperiences();
      experiences.splice(Number(button.dataset.removeExperience), 1);
      renderExperiences(experiences.length ? experiences : [emptyExperience()]);
      updateTotalExperienceDisplay();
      profileChanged();
    });
  });
}

function calculateTotalExperience(experiences) {
  const calculated=window.experienceOptions.calculatedYears(experiences);
  if (calculated===null) return "";
  const totalMonths=Math.round(calculated*12);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  if (years && months) return `${years} years ${months} months`;
  if (years) return `${years} ${years === 1 ? "year" : "years"}`;
  return `${months} ${months === 1 ? "month" : "months"}`;
}

function experienceYearsNumber(totalExperience) {
  const years = Number(String(totalExperience || "").match(/(\d+)\s+year/)?.[1] || 0);
  const months = Number(String(totalExperience || "").match(/(\d+)\s+month/)?.[1] || 0);
  return years + months / 12;
}

function jobExperienceRange(totalExperience) {
  const years = experienceYearsNumber(totalExperience);
  if (!years) return "";
  const minYears = Math.max(0, years - 1);
  return `${minYears}-${years} YOE`;
}

function updateTotalExperienceDisplay() {
  const totalExperience = calculateTotalExperience(readExperiences());
  $("totalExperienceDisplay").textContent = totalExperience || "Add experience dates";
  $("searchExperienceDisplay").textContent = totalExperience || "Add experience dates";
  try {
    const override = { experienceOverrideYears: $("experienceOverrideYears").value, experienceOverrideMonths: $("experienceOverrideMonths").value };
    const effective = window.experienceOptions.effectiveYears(override);
    if (effective !== null) $("searchExperienceDisplay").textContent = `${Math.floor(effective)} years ${Math.round((effective % 1) * 12)} months (override)`;
  } catch { $("searchExperienceDisplay").textContent = "Invalid experience override"; }
}

function monthValueToDate(value) {
  const [year, month] = value.split("-").map(Number);
  if (!year || !month) return null;
  return new Date(year, month - 1, 1);
}

function splitList(value = "") {
  return String(value ?? "")
    .split(/\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function splitLines(value) {
  return value
    .split(/\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function buildResume(data) {
  const skills = splitList(data.skills);
  const technologies = splitList(data.technologies);
  const experiences = (data.experiences || []).map((experience) => ({
    ...experience,
    bullets: (experience.details || "").split(/\n+/).map(line => line.replace(/^\s*[-*\u2022]\s+/, "").trim()).filter(Boolean)
  }));
  return {
    html: renderResumeHtml(data, skills, technologies, experiences),
    text: renderResumeText(data, skills, technologies, experiences)
  };
}

function renderResumeHtml(data, skills, technologies, experiences) {
  const name = escapeHtml(data.fullName || "Your Name");
  const headline = escapeHtml(getPrimaryJobTitle(data) || "Job title");
  const contact = escapeHtml(formatContactLine(data) || "Mail | mobile");
  const summary = escapeHtml(data.summary || "");
  const skillItems = skills.length ? skills : ["Relevant skills will appear here"];
  const technologyItems = technologies.length ? technologies : ["Technologies will appear here"];
  const personalDetails = [
    data.totalExperience ? `Experience: ${data.totalExperience}` : "",
    data.packageDetails ? `Expected package: ${data.packageDetails}` : ""
  ].filter(Boolean);

  return `
    <header>
      <h2>${name}</h2>
      <p class="resume-headline">${headline}</p>
      <p class="resume-contact">${contact}</p>
      ${personalDetails.length ? `<p class="resume-contact">${personalDetails.map(escapeHtml).join(" | ")}</p>` : ""}
    </header>
    <section>
      <h3>Summary</h3>
      <p>${summary}</p>
    </section>
    ${data.experienceSummary ? `
    <section>
      <h3>Experience Overview</h3>
      <p>${escapeHtml(data.experienceSummary)}</p>
    </section>
    ` : ""}
    <section>
      <h3>Skills</h3>
      <div class="skill-list">${skillItems.map((skill) => `<span class="skill-pill">${escapeHtml(skill)}</span>`).join("")}</div>
    </section>
    <section>
      <h3>Technologies</h3>
      <div class="skill-list">${technologyItems.map((technology) => `<span class="skill-pill technology-pill">${escapeHtml(technology)}</span>`).join("")}</div>
    </section>
    <section>
      <h3>Experience</h3>
      ${experienceHtml(experiences)}
    </section>
  `;
}

function renderResumeText(data, skills, technologies, experiences) {
  const experienceLines = experiences.flatMap((experience) => [
    formatExperienceTitle(experience),
    formatExperienceDates(experience),
    ...experience.bullets.map((bullet) => `- ${bullet}`),
    ""
  ]);
  return [
    data.fullName || "Your Name",
    getPrimaryJobTitle(data) || "Job title",
    formatContactLine(data) || "Mail | mobile",
    data.totalExperience ? `Experience: ${data.totalExperience}` : "",
    data.packageDetails ? `Expected package: ${data.packageDetails}` : "",
    "",
    "SUMMARY",
    data.summary || "",
    "",
    data.experienceSummary ? "EXPERIENCE OVERVIEW" : "",
    data.experienceSummary,
    "",
    "SKILLS",
    skills.join(", "),
    "",
    "TECHNOLOGIES",
    technologies.join(", "),
    "",
    "EXPERIENCE",
    ...experienceLines
  ].filter((line, index, lines) => line || lines[index - 1] !== "").join("\n");
}

function formatContactLine(data) {
  return [data.email, data.mobile].map((value) => String(value || "").trim()).filter(Boolean).join(" | ");
}

function experienceHtml(experiences) {
  if (!experiences.length) return "<p>Add experience entries to generate this section.</p>";
  return experiences.map((experience) => `
    <div class="resume-experience">
      <p class="role-title">${escapeHtml(formatExperienceTitle(experience))}</p>
      <p class="resume-dates">${escapeHtml(formatExperienceDates(experience))}</p>
      <ul>${bulletHtml(experience.bullets)}</ul>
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
  return start || end || "";
}

function formatMonth(value) {
  if (!value) return "";
  const [year, month] = value.split("-");
  if (!year || !month) return value;
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString("en", { month: "short", year: "numeric" });
}

function bulletHtml(items) {
  const bullets = items.length ? items : ["Add role details to generate tailored bullets."];
  return bullets.map((bullet) => `<li>${escapeHtml(bullet)}</li>`).join("");
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function buildCompanyCareerUrl(company, title, location) {
  const careerSite = companyCareerSites[company];
  if (!careerSite) {
    const search = new URL("https://www.google.com/search");
    search.searchParams.set("q", `${company} careers ${title} ${location}`.trim());
    return search.toString();
  }
  const url = new URL(careerSite.url);
  Object.entries(careerSite.fixed || {}).forEach(([key, value]) => url.searchParams.set(key, value));
  if (careerSite.params?.q && title) url.searchParams.set(careerSite.params.q, title);
  if (careerSite.params?.l && location) url.searchParams.set(careerSite.params.l, location);
  return url.toString();
}

function getPrimaryJobTitle(data) {
  return getSearchTitles(data)[0] || "";
}

function getSearchTitles(data) {
  const enteredTitles = window.roleOptions.searchTitles(data.roleCategories, data.jobTitles);
  if (enteredTitles.length) return enteredTitles;
  const experienceTitles = window.roleOptions.searchTitles([], (data.experiences || []).map((experience) => experience.title));
  return experienceTitles.length ? experienceTitles : ["Role title needed"];
}

function buildJobSearches(data) {
  const countryKey = data.country.toLowerCase();
  const titles = getSearchTitles(data);
  const preferredKeywords = splitList(data.mustHaveKeywords || data.skills).slice(0, 8);
  const technologies = splitList(data.technologies).slice(0, 12);
  const primaryTitle = titles[0] || "job";
  const location = [data.location, data.country].filter(Boolean).join(", ");
  const remote = data.remoteOnly ? " remote" : "";
  const packageText = data.packageDetails ? ` ${data.packageDetails}` : "";
  const experienceText = data.totalExperience ? ` ${data.totalExperience}` : "";
  const requiredExperience = jobExperienceRange(data.totalExperience);
  const queryKeywords = preferredKeywords.slice(0, 3).join(" ");
  const query = `${primaryTitle} ${queryKeywords}${experienceText}${packageText}${remote}`.trim();
  const companies = countryKey === "india"
    ? [
        "Tata Digital", "Freshworks", "Zoho", "Razorpay", "PhonePe", "Infosys",
        "TCS", "Wipro", "HCLTech", "Zerodha", "Swiggy", "Flipkart",
        "Meesho", "Paytm", "CRED", "Myntra", "Microsoft India", "Amazon India"
      ]
    : [
        "Northstar Systems", "BrightLayer", "CloudPeak", "MetricFlow", "Evergreen Labs", "SignalWorks",
        "Stripe", "Shopify", "Atlassian", "Canva", "Datadog", "HubSpot",
        "Snowflake", "Figma", "Notion", "Airbnb", "Microsoft", "Amazon"
      ];
  const workModes = data.remoteOnly
    ? ["Remote"]
    : ["Hybrid", "On-site", "Remote", "Hybrid", "Remote", "On-site", "Flexible"];
  const jobs = titles.slice(0, 6).flatMap((title, titleIndex) => {
    return companies.map((company, companyIndex) => {
      const skillMatches = preferredKeywords.filter((_, index) => (index + companyIndex + titleIndex) % 3 !== 0).slice(0, 3);
      const technologyMatches = technologies.filter((_, index) => (index + companyIndex + titleIndex) % 4 === 0).slice(0, 2);
      const matchedSignals = [...skillMatches, ...technologyMatches].slice(0, 5);
      const experienceLabel = requiredExperience || "Experience flexible";
      const detailSignals = matchedSignals.length ? matchedSignals.join(", ") : "role-aligned skills";
      return {
        title,
        company,
        source: "Company careers",
        location: location || "Remote",
        workMode: workModes[(titleIndex + companyIndex) % workModes.length],
        requiredExperience,
        matchedSkills: matchedSignals.length ? matchedSignals : ["Role match"],
        roleDetails: `Work on ${title} responsibilities for ${company}, including delivery planning, stakeholder communication, problem solving, and measurable execution in ${location || "the selected market"}.`,
        experienceDetails: `Shown because its experience requirement is ${experienceLabel}. This opportunity partially matches your preferred skills and technologies: ${detailSignals}.`,
        posted: `${companyIndex + titleIndex + 1}d ago`,
        url: buildCompanyCareerUrl(company, title, location),
        applyLabel: "Apply"
      };
    });
  }).slice(0, 60);

  return {
    query,
    location,
    titles,
    skills: preferredKeywords,
    technologies,
    jobs
  };
}

function buildJobApiPayload(data) {
  let cities = [];
  try { cities = JSON.parse(data.cities || "[]"); } catch {}
  return {
    title: getPrimaryJobTitle(data) || "job",
    titles: getSearchTitles(data).filter(title => title !== "Role title needed"),
    country: data.country || "",
    countryCode: data.countryCode || "",
    state: data.state || "",
    stateCode: data.stateCode || "",
    cities,
    location: data.location || "",
    technologies: window.technologyInput.terms(data.technologies),
    skills: splitList(data.mustHaveKeywords || data.skills).slice(0, 8),
    preferredCompanies: window.companyPreferences.parseCompanies(data.preferredCompanies),
    preferredCompaniesOnly: Boolean(data.preferredCompaniesOnly),
    yearsOfExperience: window.experienceOptions.effectiveYears(data, data.totalExperience ? experienceYearsNumber(data.totalExperience) : null),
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
      matchedSkills: matchedSkills.length ? matchedSkills : ["Real posting"],
      applyLabel: job.applyLabel || "Apply"
    };
  });
}

async function fetchRealJobs(data, continuation = "", companies = [], workMode = "all") {
  const payload = buildJobApiPayload(data);
  const params = new URLSearchParams();
  params.set("customerId", window.portal?.customerId() || "");
  params.set("resumeVersionId", window.portal?.resumeVersionId() || "default");
  const revision=window.portal?.profileRevision?.();
  if(Number.isInteger(revision))params.set("profileRevision",String(revision));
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
  if(continuation && companies.length) {
    companies.forEach(company=>query.append("companies",company));
    query.set("workMode",workMode);
  }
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
    experienceRange: result.experienceRange,
    includeUnspecifiedExperience:Boolean(result.includeUnspecifiedExperience),
    matchCandidate:result.matchCandidate,
    hasMore: Boolean(result.hasMore),
    continuation: result.continuation || "",
    companyContinuations:result.companyContinuations || {},
    companyBatch:result.companyBatch,
    warning: result.warning || "",
    resultLimitReached: Boolean(result.resultLimitReached),
    relaxedExperienceFilter: Boolean(result.relaxedExperienceFilter)
  };
}

async function restoreJobSearch(customerId) {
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

const fitQueue = [];
let fitRunning = false;
let fitObserver;
const failedFitSearches = new Set();

function resumeMatchMarkup(job) {
  const scores=window.fitMeter.barScores(job);
  return `<div class="job-health">${[
    {key:"technology",label:"Technology",name:"Technology match",description:"Listed technologies demonstrated by the profile; refined by AI when available."},
    {key:"other",label:"Profile fit",name:"Profile fit",description:"Experience, role and requirements, equally weighted. Unknown checks receive no credit. Posting date is excluded."}
  ].map(bar=>`<div class="job-health-item" title="${bar.description}"><div class="job-health-label"><span>${bar.label}</span><span class="job-health-percentage">${scores[bar.key]}%</span></div><progress class="resume-match-segment" value="${scores[bar.key]}" max="100" role="meter" aria-label="${bar.name}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${scores[bar.key]}" aria-valuetext="${scores[bar.key]}% match"></progress></div>`).join("")}</div>`;
}

function showJobAssessment(card, job, message = "") {
  const panel = card.querySelector(".job-fit");
  panel.innerHTML = resumeMatchMarkup(job);
  panel.dataset.reviewStatus = message ? "unavailable" : job.fitPending ? "pending" : "ready";
}

function enqueueFit(search, job, card) {
  if (job.libraryJob) return;
  if (!search?.searchId || (job.assessment?.role && Array.isArray(job.assessment.technologyChecks)) || job.fitPending) return;
  job.fitPending = true;
  showJobAssessment(card, job);
  fitQueue.push({ searchId: search.searchId, generation: workspaceGeneration, job, card });
  drainFitQueue();
}

async function drainFitQueue() {
  if (fitRunning) return;
  fitRunning = true;
  try {
    while (fitQueue.length) {
      const task = fitQueue.shift();
      const active = () => task.generation === workspaceGeneration && currentJobSearch?.searchId === task.searchId;
      const activeCard = () => document.querySelector(`.job-card[data-job-index="${currentJobSearch.jobs.indexOf(task.job)}"]`);
      if (!active()) { task.job.fitPending = false; continue; }
      try {
        const response = await fetch(`${getLocalServerBase()}/api/job-fit`, { method: "POST",
          headers: { "Content-Type": "application/json", ...window.portal.securityHeaders() },
          body: JSON.stringify({ searchId: task.searchId, jobId: task.job.id }) });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.error || "Assessment failed. Retry shortly.");
        if (active()) {
          task.job.assessment = result.assessment;
          task.job.matchScore = result.matchScore || window.fitMeter.matchScore(task.job,currentJobSearch.matchCandidate);
          task.job.profileMatch = task.job.matchScore.percentage/100;
        }
        task.job.fitPending = false;
        if (active()) {
          const card = activeCard();
          if (card) showJobAssessment(card, task.job);
          sortJobCards(currentJobSearch);
          updateJobPagination(currentJobSearch);
        }
      } catch (error) {
        task.job.fitPending = false;
        failedFitSearches.add(task.searchId);
        if (active() && activeCard()) showJobAssessment(activeCard(), task.job, error.message);
        // Do not repeatedly hit an unavailable model for every visible card.
        for (let i = fitQueue.length - 1; i >= 0; i--) {
          if (fitQueue[i].searchId !== task.searchId) continue;
          const cancelled = fitQueue.splice(i, 1)[0];
          cancelled.job.fitPending = false;
          const card = active() ? document.querySelector(`.job-card[data-job-index="${currentJobSearch.jobs.indexOf(cancelled.job)}"]`) : null;
          if (card) showJobAssessment(card, cancelled.job, "AI review paused. Select Assess fit to retry.");
        }
      }
    }
  } finally { fitRunning = false; }
}

function bindJobAssessments(search, appendFrom) {
  if (!appendFrom) {
    fitObserver?.disconnect();
    failedFitSearches.clear();
    fitObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        fitObserver.unobserve(entry.target);
        const job = currentJobSearch?.jobs[Number(entry.target.dataset.jobIndex)];
        if (job && !failedFitSearches.has(currentJobSearch.searchId)) enqueueFit(currentJobSearch, job, entry.target);
      }
    }, { rootMargin: "120px" }) : null;
  }
  document.querySelectorAll(".job-card").forEach(card => {
    const index = Number(card.dataset.jobIndex);
    if (index < appendFrom) return;
    const job = search.jobs[index];
    showJobAssessment(card, job);
    if ((!job.assessment?.role || !Array.isArray(job.assessment.technologyChecks)) && !failedFitSearches.has(search.searchId)) {
      if (fitObserver) fitObserver.observe(card);
      else if (index < appendFrom + 3) enqueueFit(search, job, card);
    }
  });
}

function sortJobCards(search) {
  const container = $("jobLinks");
  const cards = new Map([...container.children].map(card => [Number(card.dataset.jobIndex), card]));
  const indices = new Map(search.jobs.map((job, index) => [job, index]));
  const focused = document.activeElement;
  window.fitMeter.rankJobs(search.jobs, $("jobSort").value || "best").forEach((job, position) => {
    const card = cards.get(indices.get(job));
    if (card && container.children[position] !== card) container.insertBefore(card, container.children[position] || null);
  });
  if (focused && container.contains(focused) && document.activeElement !== focused) focused.focus({ preventScroll: true });
}

function filterCompanyChoices() {
  const query=window.jobLibrary.companyKey($("jobCompanySearch").value);
  const container=$("jobCompanyOptions"),focused=document.activeElement;
  const rows=[...container.querySelectorAll("[data-company-option]")].sort((a,b)=>
    Number(b.querySelector("input").checked)-Number(a.querySelector("input").checked) || a.dataset.companyOption.localeCompare(b.dataset.companyOption,undefined,{sensitivity:"base"}));
  let matches=0;
  for(const [index,row] of rows.entries()) {
    row.hidden=!row.querySelector("input").checked && !window.jobLibrary.companyKey(row.dataset.companyOption).includes(query);
    if(container.children[index+1]!==row)container.insertBefore(row,container.children[index+1] || null);
    if(!row.hidden)matches++;
  }
  if(focused && container.contains(focused) && document.activeElement!==focused)focused.focus({preventScroll:true});
  $("jobCompanyEmpty").hidden=matches>0;
  $("jobCompanyEmpty").textContent=query ? "No companies found." : "No companies loaded yet.";
}

function renderJobCompanyFilter(search) {
  const jobs=window.jobLibrary.filterJobs(search.jobs,jobRecords,$("jobView").value || "results",$("jobWorkMode").value || "all");
  const companies=window.jobLibrary.companyFacets(jobs),selected=new Set(selectedJobCompanies.map(window.jobLibrary.companyKey));
  $("jobCompanyTotal").textContent=String(companies.length);
  for(const name of selectedJobCompanies)if(!companies.some(company=>window.jobLibrary.companyKey(company.name)===window.jobLibrary.companyKey(name)))companies.push({name,count:0});
  const option=(name,count,all=false)=>`<label class="job-company-choice" ${all ? "" : `data-company-option="${escapeHtml(name)}"`}><input type="checkbox" name="jobCompanyChoice" value="${escapeHtml(name)}" ${(all ? !selected.size : selected.has(window.jobLibrary.companyKey(name))) ? "checked" : ""}><span class="job-company-name">${all ? "All companies" : escapeHtml(name)}</span><span class="job-company-count">${count}</span></label>`;
  $("jobCompanyOptions").innerHTML=option("",jobs.length,true)+companies.map(company=>option(company.name,company.count)).join("");
  filterCompanyChoices();
}

function selectJobCompany(company,checked=true) {
  const key=window.jobLibrary.companyKey(company);
  selectedJobCompanies=key ? selectedJobCompanies.filter(name=>window.jobLibrary.companyKey(name)!==key) : [];
  if(key && checked)selectedJobCompanies.push(company);
  const selected=new Set(selectedJobCompanies.map(window.jobLibrary.companyKey));
  for(const input of $("jobCompanyOptions").querySelectorAll('input[name="jobCompanyChoice"]'))input.checked=input.value ? selected.has(window.jobLibrary.companyKey(input.value)) : !selected.size;
  filterCompanyChoices();
  $("jobCompanyOptions").scrollTop=0;
  currentJobsPage=1;
  if(currentJobSearch)updateJobPagination(currentJobSearch);
  profileChanged();
}

function postedDetailsMarkup(job) {
  const salary = typeof job.salary === "string" ? job.salary.trim() : "";
  return `<span class="job-posted-compensation"><span class="job-posted-date">${escapeHtml(job.posted || "")}</span>${salary ? `<span class="job-salary">${escapeHtml(salary)}</span>` : ""}</span>`;
}

function appliedTimeMarkup(record) {
  if(!window.jobLibrary.isApplied(record) || typeof record.appliedAt!=="string")return "";
  const date=new Date(record.appliedAt);
  if(Number.isNaN(date.getTime()))return "";
  const label=new Intl.DateTimeFormat(undefined,{year:"numeric",month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:true,timeZoneName:"short"}).format(date);
  return `<time class="job-applied-time" datetime="${escapeHtml(date.toISOString())}" aria-label="Marked applied on ${escapeHtml(label)}">${escapeHtml(label)}</time>`;
}

function renderJobSearchResults(search, fallbackMessage = "", appendFrom = 0) {
  const expanded = new Set([...document.querySelectorAll('.job-card-top[aria-expanded="true"]')].map(button => currentJobSearch?.jobs[Number(button.dataset.jobToggle)]).filter(Boolean).map(window.jobLibrary.postingKey));
  search.jobs = window.jobLibrary.mergeJobs(search.jobs, jobRecords);
  const payload = buildJobApiPayload(currentJobSearchData || readForm());
  const matchCandidate = search.matchCandidate || {yearsOfExperience:payload.yearsOfExperience,technologies:payload.technologies.join(",")};
  search.jobs.forEach(job=>window.fitMeter.annotateJob(job,matchCandidate));
  if (!appendFrom && search.searchId !== currentJobSearch?.searchId) currentJobsPage = 1;
  currentJobSearch = search;
  $("jobPagingStatus").textContent = search.warning || "";
  $("jobResultsEnd").hidden = !search.jobs.length || Boolean(search.hasMore);
  $("jobResultsEnd").textContent = search.resultLimitReached ? "Result limit reached. Refine the search to explore more postings." : "All available results loaded for this search.";
  $("jobEmpty").hidden = search.jobs.length > 0;
  $("jobEmpty").querySelector("h3").textContent = fallbackMessage ? "No opportunities to display" : "A new opportunity starts here";
  const experienceRange = search.experienceRange || (search.experienceGroups ? {min:search.experienceGroups.lower.min, max:search.experienceGroups.current.max} : null);
  const formatYears = value => Number(value).toLocaleString("en", {maximumFractionDigits:2});
  $("searchSummary").innerHTML = `
    <strong>${escapeHtml(search.query || "General job search")}</strong>
    <span>${escapeHtml(search.location || "Any location")}</span>
    <span>${search.jobs.filter(job => !job.libraryJob).length} ${search.isReal ? "real postings" : "opportunities"} loaded</span>
    ${experienceRange ? `<span>Experience: ${escapeHtml(formatYears(experienceRange.min))} to ${escapeHtml(formatYears(experienceRange.max))} years (inclusive)</span>` : ""}
    ${search.includeUnspecifiedExperience ? `<span>${Number(search.experienceGroups?.unspecified?.count) || 0} with experience not specified</span>` : ""}
    ${search.technologyStage && search.technologyStage !== "all" ? `<span>${search.technologyCounts?.matched || 0} technology matches; ${search.technologyCounts?.unspecified || 0} with no technologies listed</span>` : ""}
    ${(search.companySearches || []).map(item => `<span class="company-search-result">${escapeHtml(item.company)}: ${item.status === "failed" ? "search failed" : `${item.count} shown${item.excludedByExperience ? `; ${item.excludedByExperience} excluded by experience` : ""}${item.status === "partial" ? " (search incomplete)" : ""}`}</span>`).join("")}
    ${search.relaxedExperienceFilter ? "<span>Showing real postings; some do not list an exact matching YOE range.</span>" : ""}
    ${fallbackMessage ? `<span>${escapeHtml(fallbackMessage)}</span>` : ""}
  `;
  const cards = search.jobs.map((job, index) => {
    const state = jobRecords.get(window.jobLibrary.postingKey(job));
    return `
    <article class="job-card${state?.viewed ? " is-viewed" : ""}" data-job-index="${index}">
      <button class="job-card-top" type="button" aria-expanded="false" aria-controls="job-details-${index}" data-job-toggle="${index}">
        <span class="company-mark" aria-hidden="true">${escapeHtml((job.company || "C").trim().charAt(0).toUpperCase())}</span>
        <div class="job-identity">
          <h3>${escapeHtml(job.title)}</h3>
          <span class="job-viewed-label" ${state?.viewed ? "" : "hidden"}>Viewed</span>
          <div class="job-subline">
            <div class="job-inline-meta"><span class="job-company">${escapeHtml(job.company)}</span><span class="job-source">${escapeHtml(job.source)}</span><span>${escapeHtml(job.workMode)}</span>${job.requiredExperience ? `<span>${escapeHtml(job.requiredExperience)}</span>` : ""}${postedDetailsMarkup(job)}</div>
            <span class="job-location"><i data-lucide="map-pin"></i>${escapeHtml(job.location)}</span>
          </div>
        </div>
        <i class="chevron" data-lucide="chevron-down" aria-hidden="true"></i>
      </button>
      <div class="job-card-actions">
        <div class="job-fit" aria-live="polite"></div>
        <div class="job-card-footer">
          <div class="job-applied-status"><label class="job-applied"><input type="checkbox" data-applied-job="${index}" aria-label="Applied to ${escapeHtml(job.title)}" ${window.jobLibrary.isApplied(state) ? "checked" : ""}>Applied</label>${appliedTimeMarkup(state)}</div>
          <button type="button" class="icon-button job-save" data-save-job="${index}" aria-label="${state?.saved ? "Unsave" : "Save"} job" title="${state?.saved ? "Unsave" : "Save"} job" aria-pressed="${Boolean(state?.saved)}"><i data-lucide="bookmark"></i></button>
          <button type="button" class="icon-button job-hide" data-hide-job="${index}" aria-label="${state?.hidden ? "Restore" : "Hide"} job" title="${state?.hidden ? "Restore" : "Hide"} job"><i data-lucide="${state?.hidden ? "eye" : "eye-off"}"></i></button>
          <button type="button" class="icon-button" data-tailor-job="${index}" aria-label="Tailor resume for ${escapeHtml(job.title)}" title="Tailor resume"><i data-lucide="file-pen-line"></i></button>
          <a class="apply-link" href="${escapeHtml(window.safeLinks.postingUrl(job.url) || '#')}" aria-label="Apply to ${escapeHtml(job.title)}" title="Apply" target="_blank" rel="noopener noreferrer">${escapeHtml(job.applyLabel || "Apply")}<i data-lucide="arrow-up-right"></i></a>
        </div>
      </div>
      <div class="job-details" id="job-details-${index}" hidden>
        ${job.technologyGroup === "unspecified" ? "<p>No technologies detected by JobsPipe; this is not proof that none are mentioned.</p>" : ""}
        ${job.companyPriority ? `<span class="company-priority-badge"><i data-lucide="star"></i>Priority ${job.companyPriority}: ${escapeHtml(job.preferredCompany)}</span>` : ""}
        <div class="chips">${job.matchedSkills.map((skill) => `<span class="chip">${escapeHtml(skill)}</span>`).join("")}</div>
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
          <p>${escapeHtml(job.requiredExperience || "Not clearly specified in the posting.")}</p>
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
  renderJobCompanyFilter(search);
  bindJobToggles();
  for (const button of document.querySelectorAll("[data-job-toggle]")) if (expanded.has(window.jobLibrary.postingKey(search.jobs[Number(button.dataset.jobToggle)]))) button.click();
  bindJobAssessments(search, 0);
  sortJobCards(search);
  updateJobPagination(search);
  renderIcons();
  return search;
}

function updateJobPagination(search) {
  const view = $("jobView").value || "results";
  const filtered = new Set(window.jobLibrary.filterJobs(search.jobs, jobRecords, view, $("jobWorkMode").value || "all",selectedJobCompanies));
  const cards = [...$("jobLinks").children];
  const visible = cards.filter(card => filtered.has(search.jobs[Number(card.dataset.jobIndex)]));
  const hasMore = view === "results" && window.jobLibrary.canLoadMore(search,selectedJobCompanies,$("jobWorkMode").value || "all");
  const model = window.jobPagination.pageModel(visible.length, currentJobsPage, hasMore);
  currentJobsPage = model.page;
  cards.forEach(card => { card.hidden = true; });
  visible.forEach((card, position) => { card.hidden = position < model.start || position >= model.end; });
  $("jobPaging").hidden = !visible.length && !hasMore;
  $("jobResultsEnd").hidden = !visible.length || model.next || view !== "results";
  $("jobEmpty").hidden = visible.length > 0;
  $("jobEmpty").querySelector("h3").textContent = view === "applied" ? "No applied jobs" : view === "saved" ? "No saved jobs" : view === "hidden" ? "No hidden jobs" : "No matching jobs to display";
  $("previousJobsPageBtn").disabled = loadingMoreJobs || !model.previous;
  $("nextJobsPageBtn").disabled = loadingMoreJobs || !model.next;
  $("jobPageNumbers").innerHTML = model.items.map(item => typeof item === "number"
    ? `<button type="button" class="job-page-number" data-job-page="${item}" aria-label="Page ${item}" ${item === model.page ? 'aria-current="page"' : ""} ${loadingMoreJobs ? "disabled" : ""}>${item}</button>`
    : `<span class="job-page-ellipsis" aria-label="${item === "more" ? "More pages available" : "Skipped pages"}">...</span>`).join("");
  $("jobPageRange").textContent = visible.length ? `${model.start + 1}-${model.end} of ${visible.length} jobs${hasMore ? "+" : ""}` : "No matching jobs loaded yet";
  $("jobPageNumbers").querySelectorAll("[data-job-page]").forEach(button => button.addEventListener("click", () => goToJobPage(Number(button.dataset.jobPage))));
}

function goToJobPage(page) {
  if (loadingMoreJobs || $("findJobsBtn").disabled || !currentJobSearch) return;
  const view = $("jobView").value || "results";
  const total = window.jobLibrary.filterJobs(currentJobSearch.jobs, jobRecords, view, $("jobWorkMode").value || "all",selectedJobCompanies).length;
  const model = window.jobPagination.pageModel(total, currentJobsPage, view === "results" && window.jobLibrary.canLoadMore(currentJobSearch,selectedJobCompanies,$("jobWorkMode").value || "all"));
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
  let formData = readForm();
  try {
    const years = window.experienceOptions.effectiveYears(formData, formData.totalExperience ? experienceYearsNumber(formData.totalExperience) : null);
    if (years === null) throw new Error("Add dated experience or enter an experience override before searching.");
  } catch (error) { showToast(error.message); return; }
  if (formData.preferredCompaniesOnly && !window.companyPreferences.parseCompanies(formData.preferredCompanies).length) {
    $("companyPreferenceError").hidden = false;
    $("companyPreferenceError").textContent = "Add a preferred company first.";
    $("companyNameInput").focus();
    return;
  }
  currentJobSearchData = formData;
  $("jobSort").value = "best";
  formData.jobSort = "best";
  selectedJobCompanies=[];
  $("jobCompanySearch").value="";
  formData.jobCompanies=[];
  currentJobSearch = null;
  currentJobsPage = 1;
  $("jobPaging").hidden = true;
  $("jobResultsEnd").hidden = true;
  if (!formData.country) {
    renderJobSearchResults({ query: "Select a country from the list", location: "", jobs: [], isReal: true });
    $("countrySearch").focus();
    return;
  }
  if (getSearchTitles(formData).length > 8) {
    renderJobSearchResults({ query: "Choose up to 8 roles and job titles", location: formData.country, jobs: [], isReal: true });
    return;
  }
  if (!getPrimaryJobTitle(formData) || getPrimaryJobTitle(formData) === "Role title needed") {
    document.querySelector('[data-tab="search"]').click();
    $("roleChoices").scrollIntoView({block:"center"});
    showToast("Select a role or enter a short job title. Resume descriptions are not job titles.");
    return renderJobSearchResults({
      query: "Add a role title to search real postings",
      location: [formData.location, formData.country].filter(Boolean).join(", "),
      jobs: [],
      isReal: true
    });
  }
  $("searchSummary").innerHTML = `
    <strong>Searching real job postings...</strong>
    <span>${escapeHtml([formData.location, formData.country].filter(Boolean).join(", ") || "Any location")}</span>
  `;
  $("jobEmpty").hidden = true;
  $("jobLinks").replaceChildren();
  $("jobBoard").setAttribute("aria-busy", "true");
  $("findJobsBtn").disabled = true;
  $("findJobsBtn").querySelector("span").textContent = "Searching...";
  $("refreshJobsBtn").disabled = true;
  $("refreshJobsBtn").classList.add("is-loading");
  try {
    const saved=await window.portal.saveProfile(formData);
    if (generation !== workspaceGeneration) return;
    formData=saved?.profile || readForm();
    currentJobSearchData=formData;
    const realSearch = await fetchRealJobs(formData);
    if (generation !== workspaceGeneration) return;
    if (realSearch.jobs.length) {
      const rendered = renderJobSearchResults(realSearch);
      $("jobBoard").scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      return rendered;
    }
    return renderJobSearchResults(realSearch, "No real postings found for this search.");
  } catch (error) {
    if (generation !== workspaceGeneration) return;
    return renderJobSearchResults({
      query: getPrimaryJobTitle(formData),
      location: [formData.location, formData.country].filter(Boolean).join(", "),
      jobs: [],
      isReal: true
    }, `Search unavailable: ${error.message}`);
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
  const companies=[...selectedJobCompanies],workMode=$("jobWorkMode").value || "all";
  if (loadingMoreJobs || $("findJobsBtn").disabled || !currentJobSearch || !window.jobLibrary.canLoadMore(currentJobSearch,companies,workMode)) return;
  const continuation=companies.length ? currentJobSearch.searchId : currentJobSearch.continuation;
  if(!continuation)return;
  const generation = workspaceGeneration;
  const previous = currentJobSearch;
  loadingMoreJobs = true;
  updateJobPagination(previous);
  $("findJobsBtn").disabled = true;
  $("refreshJobsBtn").disabled = true;
  $("jobPagingStatus").textContent = companies.length ? "Finding 50 new matches for selected companies..." : "Loading more postings...";
  try {
    const result = await fetchRealJobs(currentJobSearchData, continuation, companies, workMode);
    if (generation !== workspaceGeneration) return;
    const previousJobs = previous.jobs.filter(job => !job.libraryJob);
    const keys = new Set(previousJobs.flatMap(job=>[window.jobLibrary.postingKey(job),job.providerId ? `provider:${job.providerId}` : ""].filter(Boolean)));
    const added = result.jobs.filter(job=>{
      const identifiers=[window.jobLibrary.postingKey(job),job.providerId ? `provider:${job.providerId}` : ""].filter(Boolean);
      if(identifiers.some(key=>keys.has(key)))return false;
      identifiers.forEach(key=>keys.add(key));return true;
    });
    const merged = { ...result, jobs: [...previousJobs, ...added] };
    const sameScope=window.jobLibrary.companySearchKey(companies,workMode)===window.jobLibrary.companySearchKey(selectedJobCompanies,$("jobWorkMode").value || "all");
    if(sameScope)currentJobsPage=targetPage;
    renderJobSearchResults(merged, "", previous.jobs.length);
    if(companies.length && !result.warning)$("jobPagingStatus").textContent=`${result.companyBatch?.added ?? added.length} new matching jobs loaded.${result.companyBatch?.hasMore ? "" : " No more matches available for these companies."}`;
    if (!added.length && window.jobLibrary.canLoadMore(result,companies,workMode) && !result.warning) $("jobPagingStatus").textContent = "No additional matches in this batch. Select Next to check the next batch.";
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

function bindJobToggles() {
  document.querySelectorAll("[data-tailor-job]").forEach(button => button.addEventListener("click", () => {
    window.portal?.tailorResume(currentJobSearch.jobs[Number(button.dataset.tailorJob)]);
  }));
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
        renderJobSearchResults(currentJobSearch);
      } catch (error) { checkbox.checked = wasApplied; showToast(error.message); }
      finally { checkbox.disabled = false; }
    });
  });
  document.querySelectorAll(".apply-link").forEach((link) => {
    if (link.dataset.bound) return;
    link.dataset.bound = "true";
    link.addEventListener("click", event => {
      const card = link.closest(".job-card");
      const job=currentJobSearch.jobs[Number(card.dataset.jobIndex)];
      const record=jobRecords.get(window.jobLibrary.postingKey(job));
      if(window.jobLibrary.isApplied(record) && !window.confirm(`Already applied${record.appliedName?` by ${record.appliedName}`:""}${record.appliedAt?` on ${record.appliedAt.slice(0,10)}`:""}. Open the posting anyway?`)){event.preventDefault();return;}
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
        const updated = await window.portal.saveJobState(job, { [flag]: !record?.[flag] });
        if (generation !== workspaceGeneration) return;
        jobRecords.set(updated.key, updated);
        renderJobSearchResults(currentJobSearch);
      } catch (error) { showToast(error.message); }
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
    });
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
    showToast(`Could not save viewed status: ${error.message}`);
  } finally { delete card.dataset.viewSaving; }
}

async function saveProfile() {
  try {
    await window.portal.saveProfile(readForm());
    showToast("Profile saved");
  } catch (error) { showToast(error.message); }
}

const tabHeadings = {
  profile: ["PROFILE", "Personal details", "01 / 03"],
  experience: ["EXPERIENCE", "Work experience", "02 / 03"],
  search: ["SEARCH PREFERENCES", "Job search preferences", "03 / 03"]
};
document.querySelectorAll(".tab").forEach((tab, index, tabs) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab, .tab-panel").forEach((item) => item.classList.remove("active"));
    tabs.forEach((item) => {
      item.setAttribute("aria-selected", String(item === tab));
      item.tabIndex = item === tab ? 0 : -1;
    });
    tab.classList.add("active");
    $(`${tab.dataset.tab}Panel`).classList.add("active");
    const heading = tabHeadings[tab.dataset.tab];
    $("sectionEyebrow").textContent = heading[0];
    $("sectionTitle").textContent = heading[1];
    $("sectionNumber").textContent = heading[2];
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
$("refreshJobsBtn").addEventListener("click", updateJobSearches);
function setResumeDownload(file) {
  if (uploadedResumeUrl) URL.revokeObjectURL(uploadedResumeUrl);
  uploadedResumeUrl = file ? URL.createObjectURL(file) : "";
  const link = $("downloadUploadedResume");
  link.hidden = !file;
  if (file) {
    link.href = uploadedResumeUrl;
    link.download = file.name;
  } else {
    link.removeAttribute("href");
    link.removeAttribute("download");
  }
}
function restoreUploadedResume(file) {
  if (uploadedResumeFile) return;
  uploadedResumeFile = file;
  $("resumeFileName").textContent = file.name;
  $("resumeChoiceActions").hidden = false;
  $("resumeUploadStatus").textContent = "Resume saved. Ready for autofill.";
  setResumeDownload(file);
}
$("resumeFile").addEventListener("change", async (event) => {
  const selectedFile = event.target.files[0];
  if (!selectedFile) return;
  if (!selectedFile.size || selectedFile.size > 10 * 1024 * 1024) {
    showToast("Choose a non-empty resume smaller than 10 MB.");
    event.target.value = "";
    return;
  }
  uploadedResumeFile = selectedFile;
  const generation = workspaceGeneration;
  const file = uploadedResumeFile;
  $("resumeFileName").textContent = file.name;
  $("resumeChoiceActions").hidden = true;
  setResumeDownload(null);
  extractedResumeText = "";
  $("resumeUploadStatus").textContent = "Saving resume...";
  try { await window.portal.saveResumeFile(file); }
  catch (error) {
    if (generation === workspaceGeneration && file === uploadedResumeFile) {
      $("resumeUploadStatus").textContent = `Resume not saved: ${error.message} Select the file again to retry.`;
      $("resumeFile").value = "";
    }
    return;
  }
  if (generation !== workspaceGeneration || file !== uploadedResumeFile) return;
  setResumeDownload(file);
  $("resumeUploadStatus").textContent = "Resume saved. Extracting resume text...";
  let text;
  try { text = await readResumeFile(file); } catch (error) {
    if (generation === workspaceGeneration && file === uploadedResumeFile) {
      $("resumeUploadStatus").textContent = `Resume saved. ${error.message}`;
      $("resumeChoiceActions").hidden = false;
    }
    return;
  }
  if (generation !== workspaceGeneration || file !== uploadedResumeFile) return;
  extractedResumeText = text;
  $("resumeChoiceActions").hidden = false;
  if (extractedResumeText) {
    $("resumeUploadStatus").textContent = "Resume saved. Ready for autofill.";
  } else {
    $("resumeUploadStatus").textContent = "Resume saved, but no readable text was found. Try exporting it as PDF, DOCX, or TXT for autofill.";
  }
});
$("autofillResumeBtn").addEventListener("click", autofillFromResume);
$("addExperienceBtn").addEventListener("click", () => {
  renderExperiences([...readExperiences(), emptyExperience()]);
  profileChanged();
});
function onProfileInput() {
  profileChanged();
  updateTotalExperienceDisplay();
}
$("resumeForm").addEventListener("input", onProfileInput);
$("resumeForm").addEventListener("change", onProfileInput);

function loadWorkspace(profile = {}) {
  workspaceGeneration += 1;
  currentJobSearch = null;
  currentJobSearchData = null;
  jobRecords = new Map();
  loadingMoreJobs = false;
  currentJobsPage = 1;
  selectedJobCompanies = [];
  fields.forEach((field) => {
    const element = $(field);
    if (element.type === "checkbox") element.checked = false;
    else element.value = "";
  });
  uploadedResumeFile = null;
  setResumeDownload(null);
  extractedResumeText = "";
  $("resumeFile").value = "";
  $("resumeFileName").textContent = "PDF, Word, or text document";
  $("resumeUploadStatus").textContent = "";
  $("resumeChoiceActions").hidden = true;
  $("companyNameInput").value = "";
  $("jobCompanySearch").value="";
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
  document.querySelector('[data-tab="profile"]').click();
  updateTotalExperienceDisplay();
  renderJobSearchResults({ query: "Job opportunities", location: "", jobs: [], isReal: true });
}
function loadJobLibrary(records) {
  jobRecords = new Map(records.map(record => [record.key, record]));
  if (currentJobSearch) renderJobSearchResults(currentJobSearch);
}
for (const field of ["jobView", "jobSort", "jobWorkMode"]) $(field).addEventListener("change", () => {
  currentJobsPage = 1;
  if (currentJobSearch) { renderJobCompanyFilter(currentJobSearch); sortJobCards(currentJobSearch); updateJobPagination(currentJobSearch); }
  profileChanged();
});
$("jobCompanySearch").addEventListener("input",filterCompanyChoices);
$("jobCompanyOptions").addEventListener("change",event=>{
  if(event.target.matches('input[name="jobCompanyChoice"]'))selectJobCompany(event.target.value,event.target.checked);
});
window.resumeWorkspace = { load: loadWorkspace, read: readForm, render:profile=>buildResume({...profile,totalExperience:calculateTotalExperience(profile.experiences || [])}), renderPdf:renderResumePdf, restoreJobs: restoreJobSearch, loadLibrary: loadJobLibrary, restoreResume:restoreUploadedResume };
renderExperiences([emptyExperience()]);
updateTotalExperienceDisplay();
renderIcons();
