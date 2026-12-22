// The "Tailor resume" screen: choices on the left, the finished page on the right.
(function () {
const { jobKeywords, cleanTitle, factProblems, trimOrder, fitToPages, draftSummary, tailorResume, matchScore, splitList } = window.resumeTailor;
const { templates, recommend, render } = window.resumeTemplates;
const ai = window.onDeviceAI;
const safe = escapeHtml;
let state = null;
let aiStatus = "unsupported";
let onlineAi = false;

// Gemini Nano when this browser already has it; otherwise Groq, so nobody has to download a model.
function engine() {
  if (aiStatus === "available") return "nano";
  if (onlineAi) return "groq";
  return ["downloadable", "downloading"].includes(aiStatus) ? "nano" : "";
}
// Groq is another company, so nothing is sent until the person agrees. The answer is kept in this browser only.
let agreed = "";
const consentKey = () => `talenttrail-groq-ok:${window.portal?.customerId() || ""}`;
function hasConsent() { try { return agreed === consentKey() || localStorage.getItem(consentKey()) === "1"; } catch { return false; } }
function setConsent(yes) { agreed = yes ? consentKey() : ""; try { if (yes) localStorage.setItem(consentKey(), "1"); else localStorage.removeItem(consentKey()); } catch { /* asked again next time */ } }
async function siteAi() {
  const response = await fetch(`${getLocalServerBase()}/api/ai-info`);
  if (!response.ok) throw new Error("unavailable");
  return response.json();
}
async function rewordOnline(kind, text, details) {
  const response = await fetch(`${getLocalServerBase()}/api/ai/reword`, { method: "POST", credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...window.portal.securityHeaders() }, body: JSON.stringify({ kind, text, ...details }) });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(answer.error || "The online AI did not finish. Your line is unchanged."), { shown: true });
  return answer;
}

// ---- Page length: an A4 page with 14 mm margins has 182 x 269 mm for text ----
function measure(profile, template, roomy = false) {
  const box = $("tailorMeasure");
  box.className = `tailor-measure rt rt-${template}${roomy ? " rt-roomy" : ""}`;
  box.innerHTML = render(profile, template);
  return box.getBoundingClientRect().height;
}
// A short resume gets larger type and more space, so it does not sit at the top of an empty page.
function isRoomy(profile, template) {
  const page = $("tailorPageUnit").getBoundingClientRect().height;
  return Boolean(page) && measure(profile, template, true) < page * 0.92;
}
// Follows the print rules in resume-templates.css: a line item is never split, and a heading, job title or
// company name moves to the next page together with the first line under it.
function pageCount(profile, template) {
  const page = $("tailorPageUnit").getBoundingClientRect().height - 1;
  measure(profile, template);
  if (page < 1) return 1;
  const box = $("tailorMeasure");
  const room = template === "panels" ? page - 24 : page; // each part of a split box has its own padding
  const count = area => {
    let pages = 1, start = box.getBoundingClientRect().top, group = null;
    const items = [...area.querySelectorAll("h1, h2, p, li")];
    for (const item of items) {
      const { top, bottom, height } = item.getBoundingClientRect();
      if (!height) continue;
      if (group === null) group = top;
      if (item !== items.at(-1) && item.matches("h2, .rt-role-head p, .rt-company")) continue;
      if (bottom - start > room && group > start) { pages += 1; start = group; }
      group = null;
    }
    return pages;
  };
  return Math.max(...(template === "sidebar" ? [...box.querySelectorAll(".rt-main, .rt-side")] : [box]).map(count));
}
function build(excluded) {
  return tailorResume(state.data, state.job, { keywords: state.keywords, edits: state.edits, excluded, confirmed: state.confirmed, headline: state.headline, summary: state.summary });
}
function compute() {
  const manual = new Set([...state.choices].filter(([, keep]) => !keep).map(([id]) => id));
  const first = build(manual);
  const kept = first.roles.map(role => ({ ...role, bullets: role.bullets.filter(bullet => !manual.has(bullet.id)) })).filter(role => role.bullets.length);
  const locked = new Set([...state.choices].filter(([, keep]) => keep).map(([id]) => id));
  const fit = fitToPages(trimOrder(kept, locked), drops => pageCount(build(new Set([...manual, ...drops])).profile, state.template), state.maxPages);
  const excluded = new Set([...manual, ...fit.drops]);
  return { ...build(excluded), excluded, fit };
}

// The preview is a real A4 page scaled to fit, so lines break where they will in the PDF. On a phone that
// would be too small to read, so the text reflows there instead.
const a4 = 210 / 25.4 * 96;
function scalePage() {
  const paper = document.querySelector(".tailor-paper"), style = getComputedStyle(paper);
  const scale = Math.min(1, (paper.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) / a4);
  $("tailorPage").toggleAttribute("data-a4", scale >= 0.6);
  $("tailorPage").style.zoom = scale >= 0.6 ? scale : 1;
}
new ResizeObserver(scalePage).observe(document.querySelector(".tailor-paper"));

// ---- Drawing ----
function draw() {
  if (!state) return;
  const result = compute();
  state.result = result;
  const { profile, roles, changes, excluded, fit } = result;
  const markup = render(profile, state.template);
  const look = `rt rt-${state.template}${isRoomy(profile, state.template) ? " rt-roomy" : ""}`;
  $("tailorPage").className = `tailor-page ${look}`;
  $("tailorPage").innerHTML = markup;
  // The hidden copy is what the browser prints, so the PDF holds real, selectable text.
  $("resumePreview").className = look;
  // The sidebar colour runs to the foot of the last page.
  $("resumePreview").style.minHeight = state.template === "sidebar" ? `${fit.pages * 269 - 3}mm` : "";
  $("resumePreview").innerHTML = markup;
  $("tailorPages").textContent = `${fit.pages} ${fit.pages === 1 ? "page" : "pages"}${fit.status === "over" ? `. Too long for ${state.maxPages}, so nothing was cut. Untick points or choose a longer length.` : ""}`;

  $("tailorMatch").hidden = !state.job;
  if (state.job) {
    const before = matchScore(state.data, state.job, state.keywords, state.originalHeadline, state.years).score;
    const now = matchScore(profile, state.job, state.keywords, state.headline, state.years);
    $("tailorScore").textContent = `${now.score} / 100`;
    $("tailorScoreMeter").value = now.score;
    $("tailorScoreNote").textContent = `${now.score === before ? "Same as" : `Was ${before} with`} your current resume. ${now.matched.length} of ${state.keywords.length} keywords found.`;
    $("tailorMatched").innerHTML = now.matched.map(item => `<li>${safe(item.name)}</li>`).join("");
    const open = state.keywords.filter(item => now.missing.includes(item) || state.confirmed.has(item.key));
    $("tailorMissingBlock").hidden = !open.length;
    $("tailorMissing").innerHTML = open.map(item => `<label class="tailor-check"><input type="checkbox" data-confirm="${safe(item.key)}" ${state.confirmed.has(item.key) ? "checked" : ""}><span>${safe(item.name)}${item.required ? "" : " <small>(optional)</small>"}</span></label>`).join("");
  }
  $("tailorChanges").innerHTML = changes.map(item => `<li>${safe(item)}</li>`).join("");
  $("tailorChangesBlock").hidden = !changes.length;

  const canReword = Boolean(engine());
  $("tailorSummaryImprove").hidden = !canReword || !state.summary.trim();
  drawSuggestion($("tailorSummarySuggestion"), "summary", state.summary);
  $("tailorBulletsBlock").hidden = !roles.some(role => role.bullets.length);
  $("tailorBullets").innerHTML = roles.filter(role => role.bullets.length).map(role => `<fieldset class="tailor-role"><legend>${safe([role.title, role.company].filter(Boolean).join(", ") || "Role")}</legend>${role.bullets.map(bullet => {
    const edited = state.edits[bullet.id];
    return `<div class="tailor-bullet${excluded.has(bullet.id) ? " is-out" : ""}">
      <label class="tailor-check"><input type="checkbox" data-bullet="${bullet.id}" ${excluded.has(bullet.id) ? "" : "checked"}><span>${safe(edited || bullet.text)}</span></label>
      ${bullet.keywords.length ? `<p class="tailor-hint">Matches ${safe(bullet.keywords.join(", "))}</p>` : ""}
      ${bullet.tips.length && !edited ? `<p class="tailor-hint">${safe(bullet.tips[0])}</p>` : ""}
      <div class="tailor-bullet-actions">${canReword && !edited ? `<button type="button" class="plain-button" data-improve="${bullet.id}">Improve with AI</button>` : ""}${edited ? `<button type="button" class="plain-button" data-undo="${bullet.id}">Use my original</button>` : ""}</div>
      <div data-suggestion="${bullet.id}" aria-live="polite"></div></div>`;
  }).join("")}</fieldset>`).join("");
  for (const box of document.querySelectorAll("[data-suggestion]")) drawSuggestion(box, box.dataset.suggestion, textOf(box.dataset.suggestion));
}
function textOf(id) {
  if (id === "summary") return state.summary;
  return state.result.roles.flatMap(role => role.bullets).find(bullet => bullet.id === id)?.text || "";
}
function drawSuggestion(box, id, original) {
  const item = state.suggestions.get(id);
  if (!item) { box.innerHTML = ""; return; }
  if (item.consent) {
    box.innerHTML = `<div class="tailor-suggestion"><p><strong>Send this text to Groq?</strong>Groq is an outside AI company with servers in the United States. We send this ${id === "summary" ? "summary" : "line"}, the headline on your resume and matching skills. We do not add your name or contact details. We will not ask again in this browser.</p>
      <div class="tailor-bullet-actions"><button type="button" class="secondary" data-consent="${safe(id)}">Send and improve</button><button type="button" class="plain-button" data-discard="${safe(id)}">Do not send</button></div></div>`;
    return;
  }
  if (item.message) { box.innerHTML = `<p class="tailor-hint" role="status">${safe(item.message)}</p>`; return; }
  box.innerHTML = `<div class="tailor-suggestion"><p><strong>Yours</strong>${safe(original)}</p><p><strong>AI suggestion</strong>${safe(item.text)}</p>
    <div class="tailor-bullet-actions"><button type="button" class="secondary" data-accept="${safe(id)}">Use suggestion</button><button type="button" class="plain-button" data-discard="${safe(id)}">Keep mine</button></div></div>`;
}
// Each choice shows the person's own resume in that design, drawn small.
function drawTemplates() {
  const suggested = recommend(state.job?.title || state.headline, state.years);
  const profile = build(new Set()).profile;
  $("tailorTemplates").innerHTML = templates.map(item => `<label class="tailor-template"><input type="radio" name="tailorTemplate" value="${item.id}" ${item.id === state.template ? "checked" : ""}><span class="tailor-thumb" aria-hidden="true" inert><span class="rt rt-${item.id}"></span></span><span><strong>${safe(item.name)}</strong>${item.id === suggested ? "<em>Suggested</em>" : ""}</span></label>`).join("");
  for (const input of $("tailorTemplates").querySelectorAll("input")) {
    const page = input.parentElement.querySelector(".rt");
    page.innerHTML = render(profile, input.value);
    page.classList.toggle("rt-roomy", isRoomy(profile, input.value));
  }
  drawBest();
}
function drawBest() { $("tailorBest").textContent = `Best for: ${templates.find(item => item.id === state.template)?.bestFor || ""}.`; }
function scaleThumbs() { for (const thumb of document.querySelectorAll(".tailor-thumb")) if (thumb.clientWidth) thumb.firstElementChild.style.zoom = thumb.clientWidth / a4; }
new ResizeObserver(scaleThumbs).observe($("tailorTemplates"));
const groqNote = "Improve with AI uses Groq, an outside AI service. It sends one line at a time, only when you press the button, and asks you first. Groq runs an open AI model called GPT-OSS. It is a free service shared by everyone here, so there is a daily limit.";
const aiNotes = {
  available: "Improve with AI uses Gemini Nano, a small Google AI model built into your Chrome. It runs on this computer, so your resume is not sent to us or to Google.",
  downloadable: "Improve with AI uses Gemini Nano, a small Google AI model that runs on this computer, so your resume is not sent to us or to Google. Chrome downloads the model once, the first time you use it. It takes several gigabytes of space.",
  downloading: "Chrome is still downloading Gemini Nano, the AI model that runs on this computer. Improve with AI will work when it finishes.",
  unavailable: "This computer or this Chrome cannot run Gemini Nano, the on-device AI, so Improve with AI is off. Everything else on this screen works without AI.",
  unsupported: "Improve with AI needs desktop Chrome 148 or later. Everything else on this screen works without AI."
};

// ---- Opening ----
async function openTailor(job = null) {
  const data = readForm();
  const years = (() => { try { return searchYears(data); } catch { return null; } })();
  const originalHeadline = data.resumeHeadline || getPrimaryJobTitle(data);
  const keywords = job ? jobKeywords(job, data) : [];
  const headline = (job && cleanTitle(job.title, data)) || originalHeadline;
  state = { data, job, keywords, years, originalHeadline, headline, summary: data.summary || draftSummary(data, headline, years, keywords), edits: {}, choices: new Map(), confirmed: new Set(), suggestions: new Map(),
    template: job ? recommend(job.title, years) : data.resumeTemplate || recommend(originalHeadline, years), maxPages: (years || 0) < 8 ? 1 : 2, result: null };
  $("tailorHeading").textContent = job ? "Tailor resume" : "Resume templates";
  $("tailorJob").textContent = job ? [job.title, job.company].filter(Boolean).join(", ") : "Choose a design and save your resume as a PDF.";
  $("tailorHeadline").value = state.headline;
  $("tailorSummary").value = state.summary;
  $("tailorSummaryDraft").hidden = Boolean(data.summary) || !state.summary;
  $("tailorLength").value = String(state.maxPages);
  $("tailorVersionName").value = job ? [job.company, state.headline].filter(Boolean).join(" - ").slice(0, 80) : "";
  $("tailorSaveBlock").hidden = !job;
  $("tailorError").hidden = true;
  $("tailorDialog").showModal();
  drawTemplates();
  scaleThumbs();
  $("tailorDialog").scrollTop = 0;
  draw();
  const [status, site] = await Promise.all([ai.status(), siteAi().catch(() => ({}))]);
  aiStatus = status;
  onlineAi = Boolean(site.onlineRewording);
  $("tailorAiNote").textContent = engine() === "groq" ? groqNote : aiNotes[aiStatus] || aiNotes.unavailable;
  draw();
}

async function improve(id) {
  const original = textOf(id);
  const current = state;
  if (!original || current.suggestions.get(id)?.busy) return;
  const show = (message, busy = false) => { current.suggestions.set(id, { message, busy }); if (state === current) draw(); };
  const online = engine() === "groq";
  if (online && !hasConsent()) { current.suggestions.set(id, { consent: true }); draw(); return; }
  show(online ? "Asking Groq..." : "Rewording on this computer...", true);
  try {
    const known = [...splitList(current.data.technologies), ...splitList(current.data.skills), ...current.keywords.map(item => item.name)];
    const keywords = id === "summary" ? [] : current.result.roles.flatMap(role => role.bullets).find(bullet => bullet.id === id)?.keywords || [];
    const answer = online ? await rewordOnline(id === "summary" ? "summary" : "bullet", original, { jobTitle: current.headline, keywords, known, name: current.data.fullName || "" }) : await ai.reword(id === "summary" ? "summary" : "bullet", original, { jobTitle: current.headline, keywords, check: (before, after) => factProblems(before, after, known),
      onProgress: percent => { if (percent < 100) show(`Downloading Gemini Nano to this computer: ${percent}%`, true); } });
    if (answer.suggestion) { current.suggestions.set(id, { text: answer.suggestion }); if (state === current) draw(); }
    else show(answer.same ? "The AI would leave this line as it is." : `The AI changed a fact (${answer.rejected.join("; ")}), so we kept your line.`);
  } catch (error) {
    if (online) { show(error?.shown ? error.message : "Could not reach the online AI. Your line is unchanged."); return; }
    show(error?.name === "NotSupportedError" || error?.name === "NotAllowedError" ? "Chrome would not start the on-device AI on this computer. Your line is unchanged." : error?.message?.startsWith("The on-device") ? error.message : "The on-device AI did not finish. Your line is unchanged.");
  }
  aiStatus = await ai.status();
}

function savePdf() {
  const title = document.title;
  const name = [state.data.fullName, state.job?.company, "Resume"].filter(Boolean).join(" ").replace(/[^\p{L}\p{N} ._-]/gu, "").replace(/\s+/g, " ").trim();
  document.title = name || "Resume";
  const restore = () => { document.title = title; };
  window.addEventListener("afterprint", restore, { once: true });
  setTimeout(restore, 60000);
  window.print();
}
async function saveVersion() {
  const name = $("tailorVersionName").value.trim();
  $("tailorError").hidden = true;
  if (!name) { $("tailorError").textContent = "Enter a name for this version."; $("tailorError").hidden = false; $("tailorVersionName").focus(); return; }
  $("tailorSave").disabled = true;
  try {
    await window.portal.saveTailoredVersion(name, { ...state.result.profile, resumeTemplate: state.template });
    $("tailorDialog").close();
    showToast(`Saved as "${name}". It is now the selected resume.`);
  } catch (error) { $("tailorError").textContent = error.message; $("tailorError").hidden = false; }
  finally { $("tailorSave").disabled = false; }
}

// ---- Events ----
const dialog = $("tailorDialog");
let typing = null;
const drawSoon = () => { clearTimeout(typing); typing = setTimeout(draw, 200); };
dialog.addEventListener("change", event => {
  const target = event.target;
  if (target.name === "tailorTemplate") { state.template = target.value; drawBest(); $("resumeTemplate").value = target.value; if (!state.job) $("resumeTemplate").dispatchEvent(new Event("input", { bubbles: true })); draw(); }
  if (target.id === "tailorLength") { state.maxPages = Number(target.value); draw(); }
  if (target.dataset.confirm) { if (target.checked) state.confirmed.add(target.dataset.confirm); else state.confirmed.delete(target.dataset.confirm); refocus(`[data-confirm="${CSS.escape(target.dataset.confirm)}"]`); }
  if (target.dataset.bullet) { state.choices.set(target.dataset.bullet, target.checked); refocus(`[data-bullet="${CSS.escape(target.dataset.bullet)}"]`); }
});
function refocus(selector) { draw(); dialog.querySelector(selector)?.focus({ preventScroll: true }); }
dialog.addEventListener("input", event => {
  if (event.target.id === "tailorHeadline") { state.headline = event.target.value.trim(); drawSoon(); }
  if (event.target.id === "tailorSummary") { state.summary = event.target.value.trim(); state.suggestions.delete("summary"); $("tailorSummaryDraft").hidden = true; drawSoon(); }
});
dialog.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  const { improve: improveId, undo, accept, discard } = button.dataset;
  if (improveId) improve(improveId);
  if (button.dataset.consent) { setConsent(true); improve(button.dataset.consent); }
  if (undo) { delete state.edits[undo]; draw(); }
  if (discard) { state.suggestions.delete(discard); draw(); }
  if (accept) {
    const { text } = state.suggestions.get(accept);
    state.suggestions.delete(accept);
    if (accept === "summary") { state.summary = text; $("tailorSummary").value = text; } else state.edits[accept] = text;
    draw();
  }
});
$("tailorSummaryImprove").addEventListener("click", () => improve("summary"));
$("tailorPdf").addEventListener("click", savePdf);
$("tailorSave").addEventListener("click", saveVersion);
$("closeTailorDialog").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
  state = null;
  $("tailorMeasure").innerHTML = "";
  $("tailorPage").innerHTML = "";
  $("resumePreview").style.minHeight = "";
  $("resumePreview").className = "resume-page";
  updatePreview();
});
$("openTemplates").addEventListener("click", () => openTailor().catch(showError));
$("jobLinks").addEventListener("click", event => {
  const button = event.target.closest("[data-tailor-job]");
  if (button) openTailor(currentJobSearch.jobs[Number(button.dataset.tailorJob)]).catch(showError);
});

// ---- How we use AI ----
async function openAiInfo() {
  $("aiDialog").showModal();
  const now = await ai.status();
  $("aiThisBrowser").textContent = { available: "Ready on this computer.", downloadable: "Available on this computer. Chrome downloads it the first time you use it.", downloading: "Chrome is downloading it now.", unavailable: "Not available on this computer.", unsupported: "Not available in this browser. It needs desktop Chrome 148 or later." }[now];
  try {
    const info = await siteAi();
    $("aiOnlineBlock").hidden = !info.onlineRewording;
    $("aiNanoWhen").textContent = info.onlineRewording ? "When you press Improve with AI and this browser already has it." : "Only when you press Improve with AI.";
    $("aiForgetConsent").hidden = !hasConsent();
    $("aiJobReading").textContent = info.jobReading ? `On. An AI model (${info.model}) reads each job posting once to list what it asks for. Only the posting is sent, never anything about you.` : "Off on this site. Job postings are read by rules, not AI.";
  } catch { $("aiJobReading").textContent = "Could not check right now."; }
}
for (const button of document.querySelectorAll("[data-ai-info]")) button.addEventListener("click", () => openAiInfo());
$("aiForgetConsent").addEventListener("click", () => { setConsent(false); $("aiForgetConsent").hidden = true; showToast("We will ask before sending anything to Groq."); });
$("closeAiDialog").addEventListener("click", () => $("aiDialog").close());
})();
