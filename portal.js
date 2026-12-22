(() => {
  if (window.location.protocol === "file:") return;
  let user = null;
  let customers = [];
  let activeCustomer = null;
  let registration = false;
  let selectionVersion = 0;
  let csrf = "";
  let saveState = null;
  let resumeVersions = [];
  let versionBusy = false;
  let renamingVersion = false;
  let pendingEmployee = null;
  let lastInteraction = Date.now();
  let lastActivityBroadcast = 0;
  const authChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("resume-auth") : null;
  for (const event of ["pointerdown", "keydown"]) window.addEventListener(event, () => {
    lastInteraction = Date.now();
    if (user && lastInteraction - lastActivityBroadcast > 60000) {
      lastActivityBroadcast = lastInteraction;
      authChannel?.postMessage("activity");
    }
  }, { passive: true });
  const byId = id => document.getElementById(id);
  const safe = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const role = () => document.querySelector('input[name="accountType"]:checked').value;
  const draftKey = id => `resumeDraft:${user.id}:${id}:${activeCustomer?.resumeVersionId || "default"}`;
  const selectionKey = () => `resumeSelection:${user.id}`;

  function stored(key) {
    try { return sessionStorage.getItem(key); } catch { return null; }
  }
  function remember(key, value) {
    try { sessionStorage.setItem(key, value); return true; } catch { return false; }
  }
  function forget(key) { try { sessionStorage.removeItem(key); } catch {} }
  function stopAutosave() {
    if (saveState) clearTimeout(saveState.timer);
    saveState = null;
  }
  function saveStatus(message, state = "saved") {
    const el = byId("profileSaveStatus");
    el.textContent = message;
    el.dataset.state = state;
  }
  function updateCustomerContext(customer) {
    activeCustomer = customer;
    byId("customerContextName").textContent = `Managing ${customer.name}`;
    byId("customerContextRegion").textContent = customer.region;
    if (user?.role === "business") {
      byId("workspaceHeading").textContent = customer.name;
      byId("jobBoardTitle").textContent = `Jobs for ${customer.name}`;
    }
  }
  async function flushProfile() {
    const state = saveState;
    if (!state) return;
    clearTimeout(state.timer);
    if (state.request) return state.request;
    state.request = (async () => {
      let conflicts = 0;
      while (saveState === state && state.latest !== state.saved) {
        const snapshot = state.latest;
        saveStatus("Saving...", "saving");
        let result;
        try {
          result = await api(`/api/customers/${state.id}`, { method: "PUT", body: JSON.stringify({ profile: JSON.parse(snapshot), expectedRevision: state.revision, expectedResumeVersionId:state.versionId }) });
        } catch (error) {
          if (error.status !== 409 || conflicts++ >= 3 || saveState !== state) throw error;
          const latest = await api(`/api/customers/${state.id}`);
          if (latest.customer.resumeVersionId !== state.versionId) throw new Error("Selected resume changed in another tab. Reload before saving.");
          state.revision = latest.customer.revision;
          // Someone else (another tab or a colleague) saved first. Keep their changes and add
          // only the fields edited here, instead of overwriting the whole profile.
          if (saveState === state && activeCustomer?.id === state.id) {
            const local = JSON.parse(state.latest);
            const base = state.saved ? JSON.parse(state.saved) : {};
            const merged = { ...latest.customer.profile };
            for (const key of Object.keys(local)) if (JSON.stringify(local[key]) !== JSON.stringify(base[key])) merged[key] = local[key];
            window.resumeWorkspace.apply(merged);
            state.latest = JSON.stringify(window.resumeWorkspace.read());
            state.draftAvailable = remember(state.key, state.latest);
            showToast("Merged with changes saved from another tab or user.");
          }
          continue;
        }
        state.revision = result.customer.revision;
        state.saved = snapshot;
        if (saveState !== state) return;
        updateCustomerContext(result.customer);
      }
      if (saveState === state) {
        forget(state.key);
        saveStatus("All changes saved", "saved");
      }
    })().catch(error => {
      // Say what blocked the save (a field that is too long, for example) so it can be fixed.
      if (saveState === state) saveStatus(error.status === 400 ? `Not saved. ${error.message}` : "Not saved. Check your connection, then select Save profile.", "error");
      throw error;
    }).finally(() => { state.request = null; });
    return state.request;
  }
  function queueProfileSave(profile) {
    const state = saveState;
    if (!state || !activeCustomer) return;
    const snapshot = JSON.stringify(profile);
    if (snapshot === state.latest) return;
    state.latest = snapshot;
    state.draftAvailable = remember(state.key, snapshot);
    saveStatus("Unsaved changes", "unsaved");
    clearTimeout(state.timer);
    state.timer = setTimeout(() => { flushProfile().catch(() => {}); }, 500);
  }

  function errorAt(id, message = "") {
    byId(id).textContent = message;
    byId(id).hidden = !message;
  }
  async function api(url, options = {}) {
    let response;
    try {
      response = await fetch(url, {
        ...options, credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf, ...options.headers }
      });
    } catch { throw new Error("Cannot reach the app server. Make sure it is running, then reload this page."); }
    let result;
    try { result = await response.json(); }
    catch { throw new Error(`The app server returned an unreadable response (${response.status}). Reload the page and try again.`); }
    if (!response.ok) {
      if (response.status === 401 && !url.startsWith("/api/auth/") && user) {
        // The session ran out. Unsaved edits stay in this tab and come back after signing in.
        showSignedOut(false);
        errorAt("authError", "Your session expired. Sign in again to continue. Unsaved changes in this tab are kept.");
      }
      throw Object.assign(new Error(result.error || "Unable to complete the request."), { status: response.status });
    }
    return result;
  }
  function showView(id) {
    for (const view of ["authView", "businessView", "workspaceView", "teamView"]) byId(view).hidden = view !== id;
    byId("sessionLoading").hidden = true;
    document.title = `${{ authView: "Sign in", businessView: "Customers", workspaceView: activeCustomer?.name || "Workspace", teamView: "Employee accounts" }[id]} | TalentTrail`;
    window.scrollTo(0, 0);
  }
  function resetPasswordToggles(scope = document) {
    let changed = false;
    scope.querySelectorAll("[data-toggle-password]").forEach(button => {
      const input = byId(button.dataset.togglePassword);
      if (input && input.type !== "password") {
        input.type = "password";
        button.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-label", "Show password");
        button.title = "Show password";
        button.innerHTML = '<i data-lucide="eye"></i>';
        changed = true;
      }
    });
    if (changed) renderIcons();
  }
  function showSignedOut(clearDrafts = true) {
    stopAutosave();
    if (clearDrafts) try {
      for (const key of Object.keys(sessionStorage)) if (key.startsWith("resumeDraft:") || key.startsWith("resumeSelection:")) sessionStorage.removeItem(key);
    } catch {}
    selectionVersion += 1;
    user = null;
    activeCustomer = null;
    customers = [];
    csrf = "";
    window.resumeWorkspace.load();
    byId("customerRows").replaceChildren();
    byId("applicationHistory").replaceChildren();
    byId("businessActivity").replaceChildren();
    byId("businessActivitySection").hidden = true;
    byId("teamAccountsBtn").hidden = true;
    byId("employeeList").replaceChildren();
    byId("employeePassword").value = "";
    pendingEmployee = null;
    for (const id of ["employeeDialog", "deleteEmployeeDialog", "accountDialog", "confirmDialog"]) if (byId(id).open) byId(id).close();
    byId("personalProgressTotals").replaceChildren();
    resumeVersions = [];
    byId("resumeVersionSelect").replaceChildren();
    if (byId("resumeVersionDialog").open) byId("resumeVersionDialog").close();
    byId("accountControls").hidden = true;
    byId("authPassword").value = "";
    resetPasswordToggles();
    if (byId("customerDialog").open) byId("customerDialog").close();
    showView("authView");
  }
  function updateAuthForm() {
    const isBusiness = role() === "business";
    byId("authHeading").textContent = registration ? "Create your account" : "Welcome back";
    const subtitle = byId("authSubtitle");
    if (subtitle) {
      subtitle.textContent = registration
        ? (isBusiness ? "Create a workspace to manage candidate resumes, job searches, and team accounts." : "Build tailored resumes, track applications, and discover matched roles.")
        : (isBusiness ? "Sign in to your business workspace to manage customer profiles and activity." : "Sign in to manage your resume, track applications, and discover matched roles.");
    }
    byId("authNameField").hidden = !registration;
    byId("authName").required = registration;
    byId("authNameLabel").textContent = isBusiness ? "Business name" : "Full name";
    byId("authName").placeholder = isBusiness ? "Acme Recruiting" : "Alex Rivera";
    byId("authRegionField").hidden = !registration || isBusiness;
    byId("authRegion").required = registration && !isBusiness;
    byId("authPassword").autocomplete = registration ? "new-password" : "current-password";
    byId("authSubmit").querySelector("span").textContent = registration ? "Create account" : "Sign in";
    byId("authSwitchLabel").textContent = registration ? "Already have an account?" : "New to TalentTrail?";
    byId("authModeBtn").textContent = registration ? "Sign in" : "Create account";
    errorAt("authError");
  }
  function renderDirectory() {
    const search = byId("customerSearch").value.toLowerCase().trim();
    const filtered = customers.filter(customer => [customer.name, customer.email, customer.region].join(" ").toLowerCase().includes(search));
    byId("customerCount").textContent = `${filtered.length} customer${filtered.length === 1 ? "" : "s"}`;
    const totals = filtered.reduce((sum, customer) => {
      for (const key of ["saved", "applied"]) sum[key] += customer.progress?.[key] || 0;
      return sum;
    }, { saved: 0, applied: 0 });
    const dirMeta = { saved: { label: "Saved jobs", icon: "bookmark" }, applied: { label: "Applied", icon: "check-circle-2" } };
    byId("businessProgress").innerHTML = Object.entries(totals).map(([key, count]) => `<div class="progress-stat progress-stat-static"><span class="progress-stat-icon" aria-hidden="true"><i data-lucide="${dirMeta[key].icon}"></i></span><span class="progress-stat-copy"><strong>${count}</strong><span>${dirMeta[key].label}</span></span></div>`).join("");
    byId("customerRows").innerHTML = filtered.map(customer => `
      <tr><td><div class="customer-identity"><span class="customer-avatar">${safe(customer.name.slice(0, 1).toUpperCase())}</span><div><strong>${safe(customer.name)}</strong><a class="customer-email" href="mailto:${encodeURIComponent(customer.email)}">${safe(customer.email)}</a></div></div></td>
      <td><span class="region-label"><i data-lucide="map-pin"></i>${safe(customer.region)}</span></td>
      <td><div class="customer-progress">${["saved", "applied"].map(key => `<span>${safe({saved:"Saved",applied:"Applied"}[key])}<strong>${customer.progress?.[key] || 0}</strong></span>`).join("")}</div></td>
      <td><details class="customer-applications"><summary>${(customer.applications || []).length} recent</summary>${(customer.applications || []).map(item => `<div><a href="${safe(window.safeLinks.postingUrl(item.url) || '#')}" target="_blank" rel="noopener noreferrer">${safe(item.title)}</a><p>${safe(item.company)} · ${safe(item.status)}</p></div>`).join("") || '<p>No tracked applications</p>'}</details></td>
      <td><button class="secondary open-customer" data-customer-id="${safe(customer.id)}" aria-label="Open profile for ${safe(customer.name)}"><span>Open profile</span></button>${user?.isAdmin ? `<button class="icon-button delete-customer" type="button" data-delete-customer="${safe(customer.id)}" aria-label="Delete ${safe(customer.name)}" title="Delete customer"><i data-lucide="trash-2"></i></button>` : ""}</td></tr>`).join("");
    const tableWrap = document.querySelector(".directory-table-wrap");
    if (tableWrap) tableWrap.hidden = filtered.length === 0;
    byId("customerEmpty").hidden = filtered.length > 0;
    byId("customerEmptyHeading").textContent = search ? "No matching customers" : "No customers yet";
    byId("customerEmptyText").textContent = search ? "No customers match this name or region." : "Your customer directory is empty.";
    document.querySelectorAll("[data-delete-customer]").forEach(button => button.addEventListener("click", async () => {
      const customer = customers.find(item => item.id === button.dataset.deleteCustomer);
      if (!customer) return;
      await confirmAction({ title: "Delete customer?", confirmLabel: "Delete customer",
        message: `This permanently deletes ${customer.name}'s profile, resume versions, saved jobs and activity history. It cannot be undone.`,
        run: async () => {
          await api(`/api/customers/${encodeURIComponent(customer.id)}`, { method: "DELETE" });
          customers = customers.filter(item => item.id !== customer.id);
          renderDirectory();
          showToast("Customer deleted");
        } });
    }));
    document.querySelectorAll("[data-customer-id]").forEach(button => {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try { await openCustomer(button.dataset.customerId); }
        catch (error) { errorAt("directoryError", error.message); }
        finally { button.disabled = false; }
      });
    });
    renderIcons();
  }
  async function showDirectory() {
    const result = await api("/api/customers");
    customers = result.customers;
    stopAutosave();
    forget(selectionKey());
    activeCustomer = null;
    window.resumeWorkspace.load();
    errorAt("directoryError");
    renderDirectory();
    showView("businessView");
  }
  async function loadHistory(customerId) {
    const result = await api(`/api/customers/${customerId}/jobs`);
    if (activeCustomer?.id !== customerId) return;
    window.resumeWorkspace.loadLibrary(result.records.map(record => {
      if ((record.job.resumeVersionId || "default") === activeCustomer.resumeVersionId) return record;
      const job = {...record.job};
      delete job.assessment;
      delete job.profileMatch;
      delete job.experienceGroup;
      return {...record, job};
    }));
    const totals = window.jobLibrary.progress(result.records);
    const meta = {
      saved: { label: "Saved jobs", icon: "bookmark", action: "saved" },
      opened: { label: "Opened", icon: "external-link", action: "opened" },
      applied: { label: "Applied", icon: "check-circle-2", action: "applied" }
    };
    byId("personalProgressTotals").innerHTML = ["saved", "opened", "applied"].map(key => `<button type="button" class="progress-stat" data-metric="${key}" data-progress-jump="${meta[key].action}"><span class="progress-stat-icon" aria-hidden="true"><i data-lucide="${meta[key].icon}"></i></span><span class="progress-stat-copy"><strong>${totals[key]}</strong><span>${meta[key].label}</span></span><i class="progress-stat-arrow" data-lucide="chevron-right" aria-hidden="true"></i></button>`).join("");
    byId("personalProgressTotals").querySelectorAll("[data-progress-jump]").forEach(btn => btn.addEventListener("click", () => {
      const target = btn.dataset.progressJump;
      if (target === "saved" || target === "applied") {
        const viewSelect = byId("jobView");
        if (viewSelect.value !== target) {
          viewSelect.value = target;
          viewSelect.dispatchEvent(new Event("change"));
        }
        byId("jobBoard").scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      } else {
        byId("applicationProgress").scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      }
    }));
    const applications = result.records.filter(record => record.status);
    const appCount = byId("applicationCount");
    if (appCount) {
      appCount.textContent = String(applications.length);
      appCount.hidden = applications.length === 0;
    }
    byId("applicationHistory").innerHTML = applications.length ? applications.map((record, index) => `
      <div class="application-item"><div><a href="${safe(window.safeLinks.postingUrl(record.job.url) || '#')}" target="_blank" rel="noopener noreferrer">${safe(record.job.title)}</a><p>${safe(record.job.company)}</p></div>
      <div><label class="sr-only" for="application-stage-${index}">Stage for ${safe(record.job.title)}</label><select id="application-stage-${index}" class="stage-select" data-stage="${safe(record.status)}" data-application-index="${index}">${window.jobLibrary.statuses.map(status => `<option value="${status}" ${status === record.status ? "selected" : ""}>${{opened:"Opened",applied:"Applied",interview:"Interview",offer:"Offer",rejected:"Rejected"}[status]}</option>`).join("")}</select><time>${safe(new Date(record.updatedAt).toLocaleDateString())}</time></div></div>`).join("") : '<p class="muted">No applications tracked yet.</p>';
    byId("applicationHistory").querySelectorAll("[data-application-index]").forEach(select => select.addEventListener("change", async () => {
      const record = applications[Number(select.dataset.applicationIndex)];
      select.dataset.stage = select.value;
      select.disabled = true;
      try {
        await api(`/api/customers/${customerId}/jobs`, { method:"PUT", body:JSON.stringify({ job:record.job, status:select.value }) });
        if (activeCustomer?.id === customerId) await loadHistory(customerId);
      } catch (error) { select.value = record.status; select.dataset.stage = record.status; showError(error); }
      finally { select.disabled = false; }
    }));
    renderIcons();
    if (user?.role === "business") await loadBusinessActivity(customerId);
  }
  async function loadBusinessActivity(customerId) {
    const result = await api(`/api/customers/${customerId}/activity`);
    if (activeCustomer?.id !== customerId || user?.role !== "business") return;
    const stage = value => ({opened:"Opened",applied:"Applied",interview:"Interview",offer:"Offer",rejected:"Rejected"}[value] || "Not tracked");
    byId("businessActivity").innerHTML = result.activity.length ? result.activity.map(item => {
      const action = item.action === "posting_opened" ? "Opened posting" : item.status === "applied" ? "Marked as applied" : "Changed application stage";
      return `<li class="business-activity-item"><div><strong>${safe(item.actorName)}</strong> <span>${safe(action)}</span><p>${safe(item.actorEmail)}</p><p><a href="${safe(window.safeLinks.postingUrl(item.url) || '#')}" target="_blank" rel="noopener noreferrer">${safe(item.title)}</a> · ${safe(item.company)}</p>${item.action === "stage_changed" ? `<p>${safe(stage(item.previousStatus))} &rarr; ${safe(stage(item.status))}</p>` : ""}</div><time datetime="${safe(item.createdAt)}">${safe(new Date(item.createdAt).toLocaleString())}</time></li>`;
    }).join("") : '<li class="muted">No business activity recorded yet.</li>';
  }
  byId("refreshBusinessActivity").addEventListener("click", async () => {
    if (!activeCustomer || user?.role !== "business") return;
    const btn = byId("refreshBusinessActivity");
    btn.disabled = true;
    btn.classList.add("is-loading");
    try { await loadBusinessActivity(activeCustomer.id); } catch (error) { showError(error); }
    finally { btn.disabled = false; btn.classList.remove("is-loading"); }
  });
  async function openCustomer(id) {
    const version = ++selectionVersion;
    const result = await api(`/api/customers/${id}`);
    if (version !== selectionVersion || !user) return;
    stopAutosave();
    activeCustomer = result.customer;
    window.resumeWorkspace.load(activeCustomer.profile);
    const saved = JSON.stringify(window.resumeWorkspace.read());
    const key = draftKey(id);
    const draft = stored(key);
    if (draft) {
      try { window.resumeWorkspace.load(JSON.parse(draft)); } catch { forget(key); }
    }
    saveState = { id, key, saved: draft ? "" : saved, revision: result.customer.revision, versionId:result.customer.resumeVersionId, latest: JSON.stringify(window.resumeWorkspace.read()), timer: null, request: null, draftAvailable: !!draft };
    if (saveState.latest !== saveState.saved) {
      saveStatus("Saving restored changes...", "saving");
      saveState.timer = setTimeout(() => { flushProfile().catch(() => {}); }, 500);
    } else { forget(key); saveStatus("All changes saved", "saved"); }
    remember(selectionKey(), id);
    const business = user.role === "business";
    byId("businessActivitySection").hidden = !business;
    byId("businessActivity").innerHTML = business ? '<li class="muted">Loading activity...</li>' : "";
    byId("personalProgressHeading").textContent = business ? "Customer progress" : "Your progress";
    byId("personalProgressTotals").replaceChildren();
    byId("backToCustomers").hidden = !business;
    byId("customerContext").hidden = !business;
    byId("customerContextName").textContent = `Managing ${activeCustomer.name}`;
    byId("customerContextRegion").textContent = activeCustomer.region;
    byId("workspaceHeading").textContent = business ? activeCustomer.name : "Career workspace";
    byId("jobBoardTitle").textContent = business ? `Jobs for ${activeCustomer.name}` : "Jobs";
    byId("applicationHistory").innerHTML = '<p class="muted">Loading activity...</p>';
    showView("workspaceView");
    try {
      const result = await api(`/api/customers/${id}/resume-versions`);
      if (version !== selectionVersion || activeCustomer?.id !== id) return;
      resumeVersions = result.versions;
      renderResumeVersions();
    } catch (error) { showError(error); }
    try { await loadHistory(id); } catch (error) { showError(error); }
    if (version !== selectionVersion || activeCustomer?.id !== id) return;
    try { await window.resumeWorkspace.restoreJobs(id); } catch (error) { showError(error); }
  }
  function renderResumeVersions() {
    byId("resumeVersionSelect").innerHTML = resumeVersions.map(version => `<option value="${safe(version.id)}" ${version.id === activeCustomer?.resumeVersionId ? "selected" : ""}>${safe(version.name)}</option>`).join("");
  }
  function versionControls(disabled) {
    versionBusy = disabled;
    byId("resumeForm").inert = disabled;
    for (const id of ["resumeVersionSelect", "newResumeVersion", "renameResumeVersion", "saveResumeVersion"]) byId(id).disabled = disabled;
  }
  async function changeResumeVersion(id, body) {
    const customerId = activeCustomer?.id;
    if (!customerId || versionBusy) return;
    versionControls(true);
    try {
      await window.portal.saveProfile(window.resumeWorkspace.read());
      if (activeCustomer?.id !== customerId) return;
      await api(`/api/customers/${customerId}/resume-versions${id ? `/${encodeURIComponent(id)}` : ""}`, {method:id ? "PUT" : "POST", body:JSON.stringify({...body, expectedRevision:saveState.revision})});
      if (activeCustomer?.id !== customerId) return;
      if (byId("resumeVersionDialog").open) byId("resumeVersionDialog").close();
      await openCustomer(customerId);
      showToast(body.activate || !id ? "Resume selected. Run Find jobs to match this version." : "Resume version renamed");
    } finally { versionControls(false); }
  }
  byId("resumeVersionSelect").addEventListener("change", async event => {
    const selected = event.target.value;
    try { await changeResumeVersion(selected, {activate:true}); }
    catch (error) { renderResumeVersions(); showError(error); }
  });
  for (const [id, rename] of [["newResumeVersion", false], ["renameResumeVersion", true]]) byId(id).addEventListener("click", () => {
    if (!activeCustomer || versionBusy) return;
    renamingVersion = rename;
    byId("resumeVersionDialogHeading").textContent = rename ? "Rename resume version" : "Create resume version";
    byId("resumeVersionName").value = rename ? resumeVersions.find(version => version.id === activeCustomer.resumeVersionId)?.name || "" : "";
    errorAt("resumeVersionError");
    byId("resumeVersionDialog").showModal();
    byId("resumeVersionName").focus();
  });
  byId("closeResumeVersionDialog").addEventListener("click", () => byId("resumeVersionDialog").close());
  byId("resumeVersionForm").addEventListener("submit", async event => {
    event.preventDefault();
    errorAt("resumeVersionError");
    const name = byId("resumeVersionName").value.trim();
    if (!name) { errorAt("resumeVersionError", "Enter a version name."); byId("resumeVersionName").focus(); return; }
    if (renamingVersion) {
      const current = resumeVersions.find(version => version.id === activeCustomer?.resumeVersionId)?.name || "";
      if (name === current) { byId("resumeVersionDialog").close(); return; }
    }
    try { await changeResumeVersion(renamingVersion ? activeCustomer.resumeVersionId : "", { name }); }
    catch (error) { errorAt("resumeVersionError", error.message); }
  });
  let confirmRun = null;
  function confirmAction({ title, message, confirmLabel, passwordLabel = "", run }) {
    confirmRun = run;
    byId("confirmDialogHeading").textContent = title;
    byId("confirmDialogMessage").textContent = message;
    byId("confirmSubmit").textContent = confirmLabel;
    byId("confirmPasswordField").hidden = !passwordLabel;
    byId("confirmPasswordLabel").textContent = passwordLabel;
    byId("confirmPassword").required = Boolean(passwordLabel);
    byId("confirmPassword").value = "";
    errorAt("confirmDialogError");
    byId("confirmDialog").showModal();
    (passwordLabel ? byId("confirmPassword") : byId("confirmCancel")).focus();
  }
  byId("confirmCancel").addEventListener("click", () => byId("confirmDialog").close());
  byId("closeConfirmDialog")?.addEventListener("click", () => byId("confirmDialog").close());
  byId("confirmDialog").addEventListener("close", () => { confirmRun = null; byId("confirmPassword").value = ""; resetPasswordToggles(byId("confirmDialog")); });
  byId("confirmForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!confirmRun) return;
    byId("confirmSubmit").disabled = true;
    errorAt("confirmDialogError");
    try { await confirmRun(byId("confirmPassword").value); byId("confirmDialog").close(); }
    catch (error) { errorAt("confirmDialogError", error.message); }
    finally { byId("confirmSubmit").disabled = false; }
  });
  byId("accountSettingsBtn").addEventListener("click", () => {
    if (!user) return;
    byId("passwordForm").reset(); byId("deleteAccountForm").reset();
    errorAt("passwordError"); errorAt("deleteAccountError");
    const employee = user.role === "business" && !user.isAdmin;
    byId("deleteAccountForm").hidden = employee;
    byId("deleteAccountDescription").textContent = user.role === "business"
      ? "Permanently deletes this business, every customer profile it manages and all employee accounts. It cannot be undone."
      : "Permanently deletes your profile, resume versions, saved jobs and application history. It cannot be undone.";
    byId("accountDialog").showModal();
    byId("currentPassword").focus();
  });
  byId("closeAccountDialog").addEventListener("click", () => byId("accountDialog").close());
  byId("accountDialog").addEventListener("close", () => { byId("passwordForm").reset(); byId("deleteAccountForm").reset(); resetPasswordToggles(byId("accountDialog")); });
  byId("passwordForm").addEventListener("submit", async event => {
    event.preventDefault();
    byId("changePasswordBtn").disabled = true;
    errorAt("passwordError");
    try {
      await api("/api/auth/password", { method: "POST", body: JSON.stringify({ currentPassword: byId("currentPassword").value, newPassword: byId("newPassword").value }) });
      byId("accountDialog").close();
      showToast("Password changed. Other devices were signed out.");
    } catch (error) { errorAt("passwordError", error.message); }
    finally { byId("changePasswordBtn").disabled = false; }
  });
  byId("deleteAccountForm").addEventListener("submit", async event => {
    event.preventDefault();
    byId("deleteAccountBtn").disabled = true;
    errorAt("deleteAccountError");
    try {
      await api("/api/auth/account", { method: "DELETE", body: JSON.stringify({ password: byId("deleteAccountPassword").value }) });
      byId("accountDialog").close();
      showSignedOut();
      authChannel?.postMessage("changed");
      showToast("Account deleted");
    } catch (error) { errorAt("deleteAccountError", error.message); }
    finally { byId("deleteAccountBtn").disabled = false; }
  });
  async function onSignedIn(result) {
    lastInteraction = Date.now();
    user = result.user;
    csrf = result.csrfToken;
    customers = result.customers;
    byId("accountName").textContent = user.name;
    byId("accountRole").textContent = user.role === "business" ? user.isAdmin ? "Admin" : "Employee" : "Customer";
    byId("teamAccountsBtn").hidden = !user.isAdmin;
    byId("accountControls").hidden = false;
    byId("authPassword").value = "";
    if (user.role === "business") {
      const selected = stored(selectionKey());
      if (customers.some(customer => customer.id === selected)) await openCustomer(selected);
      else { renderDirectory(); showView("businessView"); }
    } else {
      await openCustomer(customers[0].id);
    }
  }
  window.portal = {
    customerId: () => activeCustomer?.id || "",
    resumeVersionId: () => activeCustomer?.resumeVersionId || "default",
    securityHeaders: () => ({ "X-CSRF-Token": csrf }),
    queueProfileSave,
    async saveProfile(profile) {
      if (!activeCustomer) throw new Error("Select a customer first.");
      queueProfileSave(profile);
      await flushProfile();
    },
    // Saves a tailored resume as a new version and selects it. The version it came from is untouched.
    async saveTailoredVersion(name, profile) {
      const customerId = activeCustomer?.id;
      if (!customerId) throw new Error("Select a customer first.");
      await window.portal.saveProfile(window.resumeWorkspace.read());
      if (activeCustomer?.id !== customerId) throw new Error("The selected customer changed. Open the job again.");
      await api(`/api/customers/${customerId}/resume-versions`, { method:"POST", body:JSON.stringify({ name, profile, expectedRevision:saveState.revision }) });
      await openCustomer(customerId);
    },
    async saveJobState(job, changes) {
      if (!activeCustomer) throw new Error("Select a customer first.");
      const id = activeCustomer.id;
      const result = await api(`/api/customers/${id}/jobs`, { method:"PUT", body:JSON.stringify({ job:{...job,resumeVersionId:activeCustomer.resumeVersionId}, ...changes }) });
      if (activeCustomer?.id === id && Object.keys(changes).some(key => key !== "viewed")) {
        try { await loadHistory(id); } catch (error) { showToast(`Job saved. Could not refresh activity: ${error.message}`); }
      }
      return result.record;
    },
    async recordApplication(application) {
      if (!activeCustomer) return;
      const id = activeCustomer.id;
      try {
        await api(`/api/customers/${id}/applications`, { method: "POST", body: JSON.stringify({...application,resumeVersionId:activeCustomer.resumeVersionId}) });
        await loadHistory(id);
      } catch (error) { showToast(`Posting opened. Activity was not saved: ${error.message}`); }
    }
  };
  async function loadEmployees() {
    if (!user?.isAdmin) return;
    const result = await api("/api/employees");
    if (!user?.isAdmin) return;
    byId("employeeList").innerHTML = result.employees.map(employee => `<div class="employee-row" role="listitem"><strong>${safe(employee.name)}</strong><span class="employee-email">${safe(employee.email)}</span><span class="employee-status" data-active="${Boolean(employee.active)}">${employee.active ? "Active" : "Access revoked"}</span><button class="icon-button" type="button" data-reset-employee="${safe(employee.id)}" aria-label="Reset password for ${safe(employee.name)}" title="Reset password" ${employee.active ? "" : "disabled"}><i data-lucide="key-round"></i></button><button class="icon-button" type="button" data-delete-employee="${safe(employee.id)}" aria-label="Delete ${safe(employee.name)} account" title="Delete employee account" ${employee.active ? "" : "disabled"}><i data-lucide="user-minus"></i></button></div>`).join("");
    byId("employeeEmpty").hidden = result.employees.length > 0;
    byId("employeeList").querySelectorAll("[data-reset-employee]").forEach(button => button.addEventListener("click", () => {
      const employee = result.employees.find(item => item.id === button.dataset.resetEmployee);
      confirmAction({ title: "Reset password", confirmLabel: "Set new password", passwordLabel: "New password",
        message: `Set a new password for ${employee.name} (${employee.email}). Their active sessions will end. Share the password with them securely.`,
        run: async password => {
          await api(`/api/employees/${encodeURIComponent(employee.id)}`, { method: "PUT", body: JSON.stringify({ password }) });
          showToast("Password reset");
        } });
    }));
    byId("employeeList").querySelectorAll("[data-delete-employee]").forEach(button => button.addEventListener("click", () => {
      pendingEmployee = result.employees.find(employee => employee.id === button.dataset.deleteEmployee);
      byId("deleteEmployeeDescription").textContent = `Revoke access for ${pendingEmployee.name} (${pendingEmployee.email})? Their active sessions will end. Customer records and activity history will be kept.`;
      errorAt("deleteEmployeeError");
      byId("deleteEmployeeDialog").showModal();
    }));
    renderIcons();
  }
  byId("teamAccountsBtn").addEventListener("click", async () => {
    if (!user?.isAdmin) return;
    byId("teamAccountsBtn").disabled = true;
    try {
      await flushProfile();
      await showDirectory();
      showView("teamView");
      errorAt("teamError");
      await loadEmployees();
    } catch (error) { errorAt("teamError",error.message); }
    finally { byId("teamAccountsBtn").disabled = false; }
  });
  byId("teamBackBtn").addEventListener("click", async () => { try {await showDirectory();} catch(error) {errorAt("teamError",error.message);} });
  byId("addEmployeeBtn").addEventListener("click", () => {
    if (!user?.isAdmin) return;
    byId("employeeForm").reset();
    errorAt("employeeError");
    byId("employeeDialog").showModal();
    byId("employeeName").focus();
  });
  byId("closeEmployeeDialog").addEventListener("click", () => {byId("employeeDialog").close();byId("employeePassword").value="";});
  byId("employeeDialog").addEventListener("close",()=>{byId("employeePassword").value=""; resetPasswordToggles(byId("employeeDialog"));});
  byId("employeeForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!user?.isAdmin) return;
    byId("createEmployeeBtn").disabled = true;
    errorAt("employeeError");
    try {
      await api("/api/employees", {method:"POST",body:JSON.stringify({name:byId("employeeName").value.trim(),email:byId("employeeEmail").value.trim(),password:byId("employeePassword").value})});
      byId("employeePassword").value = "";
      byId("employeeDialog").close();
      await loadEmployees();
      showToast("Employee account created");
    } catch(error) {errorAt("employeeError",error.message);}
    finally {byId("createEmployeeBtn").disabled=false;}
  });
  byId("cancelDeleteEmployee").addEventListener("click",()=>byId("deleteEmployeeDialog").close());
  byId("closeDeleteEmployeeDialog")?.addEventListener("click",()=>byId("deleteEmployeeDialog").close());
  byId("confirmDeleteEmployee").addEventListener("click",async()=>{
    if (!user?.isAdmin || !pendingEmployee) return;
    byId("confirmDeleteEmployee").disabled=true;
    errorAt("deleteEmployeeError");
    try {
      await api(`/api/employees/${encodeURIComponent(pendingEmployee.id)}`,{method:"DELETE"});
      byId("deleteEmployeeDialog").close(); pendingEmployee=null;
      await loadEmployees(); showToast("Employee access revoked");
    } catch(error) {errorAt("deleteEmployeeError",error.message);}
    finally {byId("confirmDeleteEmployee").disabled=false;}
  });
  byId("authModeBtn").addEventListener("click", () => {
    registration = !registration;
    updateAuthForm();
    resetPasswordToggles(byId("authView"));
    (registration ? byId("authName") : byId("authEmail")).focus();
  });
  document.querySelectorAll('input[name="accountType"]').forEach(input => input.addEventListener("change", updateAuthForm));
  byId("authForm").addEventListener("submit", async event => {
    event.preventDefault();
    const submitBtn = byId("authSubmit");
    const submitLabel = submitBtn.querySelector("span");
    submitBtn.disabled = true;
    if (submitLabel) submitLabel.textContent = registration ? "Creating account..." : "Signing in...";
    errorAt("authError");
    try {
      const result = await api(`/api/auth/${registration ? "register" : "login"}`, {
        method: "POST", body: JSON.stringify({ name: byId("authName").value, region: byId("authRegion").value, email: byId("authEmail").value, password: byId("authPassword").value, role: role() })
      });
      await onSignedIn(result);
      authChannel?.postMessage("changed");
    } catch (error) { errorAt("authError", error.message); }
    finally {
      submitBtn.disabled = false;
      if (submitLabel) submitLabel.textContent = registration ? "Create account" : "Sign in";
    }
  });
  byId("logoutBtn").addEventListener("click", async () => {
    byId("logoutBtn").disabled = true;
    try {
      await flushProfile();
      await api("/api/auth/logout", { method: "POST" });
      showSignedOut();
      authChannel?.postMessage("changed");
    } catch (error) { showError(error); }
    finally { byId("logoutBtn").disabled = false; }
  });
  byId("customerSearch").addEventListener("input", renderDirectory);
  byId("addCustomerBtn").addEventListener("click", () => {
    byId("customerForm").reset();
    errorAt("customerFormError");
    byId("customerDialog").showModal();
    byId("newCustomerName").focus();
  });
  byId("closeCustomerDialog").addEventListener("click", () => byId("customerDialog").close());
  byId("customerForm").addEventListener("submit", async event => {
    event.preventDefault();
    byId("createCustomerSubmit").disabled = true;
    errorAt("customerFormError");
    try {
      const result = await api("/api/customers", { method: "POST", body: JSON.stringify({ name: byId("newCustomerName").value, email: byId("newCustomerEmail").value, region: byId("newCustomerRegion").value }) });
      customers.push(result.customer);
      byId("customerSearch").value = "";
      renderDirectory();
      byId("customerDialog").close();
      showToast("Customer created");
    } catch (error) { errorAt("customerFormError", error.message); }
    finally { byId("createCustomerSubmit").disabled = false; }
  });
  byId("backToCustomers").addEventListener("click", async () => {
    byId("backToCustomers").disabled = true;
    try {
      await window.portal.saveProfile(window.resumeWorkspace.read());
      await showDirectory();
    } catch (error) { showError(error); }
    finally { byId("backToCustomers").disabled = false; }
  });
  updateAuthForm();
  async function refreshSession() {
    try {
      const result = await api(user ? "/api/auth/session?light=1" : "/api/auth/session");
      if (result.user && result.user.id === user?.id) {
        csrf = result.csrfToken;
      } else if (result.user) await onSignedIn(await api("/api/auth/session"));
      else showSignedOut();
    } catch { showSignedOut(false); }
  }
  if (authChannel) authChannel.onmessage = event => {
    if (event.data === "activity") lastInteraction = Date.now();
    else refreshSession();
  };
  window.addEventListener("pageshow", event => { if (event.persisted) refreshSession(); });
  window.addEventListener("pagehide", () => {
    const state = saveState;
    if (!state || state.latest === state.saved) return;
    const body = JSON.stringify({ profile: JSON.parse(state.latest), expectedRevision: state.revision, expectedResumeVersionId: state.versionId });
    if (new Blob([body]).size < 60000) {
      fetch(`/api/customers/${state.id}`, { method: "PUT", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body }).catch(() => {});
    }
  });
  document.querySelectorAll("[data-toggle-password]").forEach(button => {
    button.addEventListener("click", () => {
      const input = byId(button.dataset.togglePassword);
      if (!input) return;
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      button.setAttribute("aria-pressed", String(!showing));
      button.setAttribute("aria-label", showing ? "Show password" : "Hide password");
      button.title = showing ? "Show password" : "Hide password";
      button.innerHTML = `<i data-lucide="${showing ? "eye" : "eye-off"}"></i>`;
      renderIcons();
    });
  });
  document.querySelectorAll("dialog.customer-dialog").forEach(dialog => {
    let backdropPointerDown = false;
    dialog.addEventListener("pointerdown", event => {
      if (event.target !== dialog) { backdropPointerDown = false; return; }
      const rect = dialog.getBoundingClientRect();
      backdropPointerDown = event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    });
    dialog.addEventListener("click", event => {
      if (!backdropPointerDown || event.target !== dialog) return;
      backdropPointerDown = false;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
  });
  byId("brandLink")?.addEventListener("click", async event => {
    if (!user) return;
    event.preventDefault();
    if (user.role === "business" && byId("businessView").hidden) {
      try {
        if (activeCustomer) await window.portal.saveProfile(window.resumeWorkspace.read());
        await showDirectory();
      } catch (error) { showError(error); }
    } else {
      window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
  });
  window.addEventListener("beforeunload", event => {
    if (saveState && saveState.latest !== saveState.saved && !saveState.draftAvailable) { event.preventDefault(); event.returnValue = ""; }
  });
  setInterval(async () => {
    if (!user) return;
    const idle = Date.now() - lastInteraction;
    if (idle >= 30 * 60000) {
      try { await api("/api/auth/logout", { method: "POST" }); } catch {}
      showSignedOut();
      authChannel?.postMessage("changed");
      showToast("Session expired. Please sign in again.");
    } else if (idle < 5 * 60000) {
      try {
        const result = await api("/api/auth/session?light=1");
        if (!result.user) showSignedOut();
      } catch {}
    }
  }, 60000);
  api("/api/auth/session").then(result => result.user ? onSignedIn(result) : showSignedOut()).catch(error => {
    showSignedOut(false);
    errorAt("authError", `Unable to connect: ${error.message}`);
  });
})();
