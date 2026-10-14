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
  function saveStatus(message) { byId("profileSaveStatus").textContent = message; }
  function updateCustomerContext(customer) {
    activeCustomer = customer;
    byId("customerContextName").textContent = `Managing ${customer.name}`;
    byId("customerContextRegion").textContent = customer.region;
    if (user?.role === "business") {
      byId("workspaceHeading").textContent = customer.name;
      byId("jobBoardTitle").textContent = `Roles for ${customer.name}`;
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
        saveStatus("Saving...");
        let result;
        try {
          result = await api(`/api/customers/${state.id}`, { method: "PUT", body: JSON.stringify({ profile: JSON.parse(snapshot), expectedRevision: state.revision, expectedResumeVersionId:state.versionId }) });
        } catch (error) {
          if (error.status !== 409 || conflicts++ >= 3 || saveState !== state) throw error;
          const latest = await api(`/api/customers/${state.id}`);
          if (latest.customer.resumeVersionId !== state.versionId) throw new Error("Selected resume changed in another tab. Reload before saving.");
          state.revision = latest.customer.revision;
          continue;
        }
        state.revision = result.customer.revision;
        state.saved = snapshot;
        if (saveState !== state) return;
        updateCustomerContext(result.customer);
      }
      if (saveState === state) {
        forget(state.key);
        saveStatus("All changes saved");
      }
    })().catch(error => {
      if (saveState === state) saveStatus("Not saved. Retry with Save profile.");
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
    saveStatus("Unsaved changes");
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
      if (response.status === 401 && !url.startsWith("/api/auth/")) showSignedOut();
      throw Object.assign(new Error(result.error || "Unable to complete the request."), { status: response.status });
    }
    return result;
  }
  function showView(id) {
    for (const view of ["authView", "businessView", "workspaceView", "teamView"]) byId(view).hidden = view !== id;
    byId("sessionLoading").hidden = true;
    window.scrollTo(0, 0);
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
    for (const id of ["employeeDialog", "deleteEmployeeDialog"]) if (byId(id).open) byId(id).close();
    byId("personalProgressTotals").replaceChildren();
    resumeVersions = [];
    byId("resumeVersionSelect").replaceChildren();
    if (byId("resumeVersionDialog").open) byId("resumeVersionDialog").close();
    byId("accountControls").hidden = true;
    byId("authPassword").value = "";
    if (byId("customerDialog").open) byId("customerDialog").close();
    showView("authView");
  }
  function updateAuthForm() {
    byId("authHeading").textContent = registration ? "Create your account" : "Welcome back";
    byId("authNameField").hidden = !registration;
    byId("authName").required = registration;
    byId("authNameLabel").textContent = role() === "business" ? "Business name" : "Full name";
    byId("authRegionField").hidden = !registration || role() === "business";
    byId("authRegion").required = registration && role() === "customer";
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
    byId("businessProgress").innerHTML = Object.entries(totals).map(([key, count]) => `<div><strong>${count}</strong><span>${{saved:"Saved jobs",applied:"Applied"}[key]}</span></div>`).join("");
    byId("customerRows").innerHTML = filtered.map(customer => `
      <tr><td><div class="customer-identity"><span class="customer-avatar">${safe(customer.name.slice(0, 1).toUpperCase())}</span><div><strong>${safe(customer.name)}</strong><a class="customer-email" href="mailto:${encodeURIComponent(customer.email)}">${safe(customer.email)}</a></div></div></td>
      <td><span class="region-label"><i data-lucide="map-pin"></i>${safe(customer.region)}</span></td>
      <td><div class="customer-progress">${["saved", "applied"].map(key => `<span>${safe({saved:"Saved",applied:"Applied"}[key])}<strong>${customer.progress?.[key] || 0}</strong></span>`).join("")}</div></td>
      <td><details class="customer-applications"><summary>${(customer.applications || []).length} recent</summary>${(customer.applications || []).map(item => `<div><a href="${safe(window.safeLinks.postingUrl(item.url) || '#')}" target="_blank" rel="noopener noreferrer">${safe(item.title)}</a><p>${safe(item.company)} · ${safe(item.status)}</p></div>`).join("") || '<p>No tracked applications</p>'}</details></td>
      <td><button class="secondary open-customer" data-customer-id="${safe(customer.id)}" aria-label="Open ${safe(customer.name)}"><span>Open profile</span><i data-lucide="arrow-up-right"></i></button></td></tr>`).join("");
    byId("customerEmpty").hidden = filtered.length > 0;
    byId("customerEmptyHeading").textContent = search ? "No matching customers" : "No customers yet";
    byId("customerEmptyText").textContent = search ? "No customers match this name or region." : "Your customer directory is empty.";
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
    byId("personalProgressTotals").innerHTML = ["saved", "opened", "applied"].map(key => `<div><strong>${totals[key]}</strong><span>${{saved:"Saved jobs",opened:"Opened",applied:"Applied"}[key]}</span></div>`).join("");
    const applications = result.records.filter(record => record.status);
    byId("applicationHistory").innerHTML = applications.length ? applications.map((record, index) => `
      <div class="application-item"><div><a href="${safe(window.safeLinks.postingUrl(record.job.url) || '#')}" target="_blank" rel="noopener noreferrer">${safe(record.job.title)}</a><p>${safe(record.job.company)}</p></div>
      <div><label class="sr-only" for="application-stage-${index}">Stage for ${safe(record.job.title)}</label><select id="application-stage-${index}" data-application-index="${index}">${window.jobLibrary.statuses.map(status => `<option value="${status}" ${status === record.status ? "selected" : ""}>${{opened:"Opened",applied:"Applied",interview:"Interview",offer:"Offer",rejected:"Rejected"}[status]}</option>`).join("")}</select><time>${safe(new Date(record.updatedAt).toLocaleDateString())}</time></div></div>`).join("") : '<p class="muted">No applications tracked yet.</p>';
    byId("applicationHistory").querySelectorAll("[data-application-index]").forEach(select => select.addEventListener("change", async () => {
      const record = applications[Number(select.dataset.applicationIndex)];
      select.disabled = true;
      try {
        await api(`/api/customers/${customerId}/jobs`, { method:"PUT", body:JSON.stringify({ job:record.job, status:select.value }) });
        if (activeCustomer?.id === customerId) await loadHistory(customerId);
      } catch (error) { select.value = record.status; showToast(error.message); }
      finally { select.disabled = false; }
    }));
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
    byId("refreshBusinessActivity").disabled = true;
    try { await loadBusinessActivity(activeCustomer.id); } catch (error) { showToast(error.message); }
    finally { byId("refreshBusinessActivity").disabled = false; }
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
      saveStatus("Saving restored changes...");
      saveState.timer = setTimeout(() => { flushProfile().catch(() => {}); }, 500);
    } else { forget(key); saveStatus("All changes saved"); }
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
    byId("workspaceEyebrow").textContent = business ? "CUSTOMER WORKSPACE" : "YOUR CAREER";
    byId("workspaceHeading").textContent = business ? activeCustomer.name : "Career workspace";
    byId("jobBoardTitle").textContent = business ? `Roles for ${activeCustomer.name}` : "Your next role";
    byId("applicationHistory").innerHTML = '<p class="muted">Loading activity...</p>';
    showView("workspaceView");
    try {
      const result = await api(`/api/customers/${id}/resume-versions`);
      if (version !== selectionVersion || activeCustomer?.id !== id) return;
      resumeVersions = result.versions;
      renderResumeVersions();
    } catch (error) { showToast(error.message); }
    try { await loadHistory(id); } catch (error) { showToast(error.message); }
    if (version !== selectionVersion || activeCustomer?.id !== id) return;
    try { await window.resumeWorkspace.restoreJobs(id); } catch (error) { showToast(error.message); }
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
    catch (error) { renderResumeVersions(); showToast(error.message); }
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
    try { await changeResumeVersion(renamingVersion ? activeCustomer.resumeVersionId : "", {name:byId("resumeVersionName").value.trim()}); }
    catch (error) { errorAt("resumeVersionError", error.message); }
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
    byId("employeeList").innerHTML = result.employees.map(employee => `<div class="employee-row" role="listitem"><strong>${safe(employee.name)}</strong><span class="employee-email">${safe(employee.email)}</span><span class="employee-status">${employee.active ? "Active" : "Access revoked"}</span><button class="icon-button" type="button" data-delete-employee="${safe(employee.id)}" aria-label="Delete ${safe(employee.name)} account" title="Delete employee account" ${employee.active ? "" : "disabled"}><i data-lucide="user-minus"></i></button></div>`).join("");
    byId("employeeEmpty").hidden = result.employees.length > 0;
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
    } catch (error) { errorAt("teamError",error.message); showToast(error.message); }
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
  byId("employeeDialog").addEventListener("close",()=>{byId("employeePassword").value="";});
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
  byId("authModeBtn").addEventListener("click", () => { registration = !registration; updateAuthForm(); });
  document.querySelectorAll('input[name="accountType"]').forEach(input => input.addEventListener("change", updateAuthForm));
  byId("authForm").addEventListener("submit", async event => {
    event.preventDefault();
    byId("authSubmit").disabled = true;
    errorAt("authError");
    try {
      const result = await api(`/api/auth/${registration ? "register" : "login"}`, {
        method: "POST", body: JSON.stringify({ name: byId("authName").value, region: byId("authRegion").value, email: byId("authEmail").value, password: byId("authPassword").value, role: role() })
      });
      await onSignedIn(result);
      authChannel?.postMessage("changed");
    } catch (error) { errorAt("authError", error.message); }
    finally { byId("authSubmit").disabled = false; }
  });
  byId("logoutBtn").addEventListener("click", async () => {
    byId("logoutBtn").disabled = true;
    try {
      await flushProfile();
      await api("/api/auth/logout", { method: "POST" });
      showSignedOut();
      authChannel?.postMessage("changed");
    } catch (error) { showToast(error.message); }
    finally { byId("logoutBtn").disabled = false; }
  });
  byId("customerSearch").addEventListener("input", renderDirectory);
  byId("addCustomerBtn").addEventListener("click", () => {
    byId("customerForm").reset();
    errorAt("customerFormError");
    byId("customerDialog").showModal();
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
    } catch (error) { showToast(error.message); }
    finally { byId("backToCustomers").disabled = false; }
  });
  updateAuthForm();
  async function refreshSession() {
    try {
      const result = await api("/api/auth/session");
      if (result.user && result.user.id === user?.id) {
        csrf = result.csrfToken;
      } else if (result.user) await onSignedIn(result);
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
    const body = JSON.stringify({ profile: JSON.parse(state.latest), expectedRevision: state.revision });
    if (new Blob([body]).size < 60000) {
      fetch(`/api/customers/${state.id}`, { method: "PUT", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body }).catch(() => {});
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
        const result = await api("/api/auth/session");
        if (!result.user) showSignedOut();
      } catch {}
    }
  }, 60000);
  api("/api/auth/session").then(result => result.user ? onSignedIn(result) : showSignedOut()).catch(error => {
    showSignedOut(false);
    errorAt("authError", `Unable to connect: ${error.message}`);
  });
})();
