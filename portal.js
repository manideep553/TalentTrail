(() => {
  if (window.location.protocol === "file:") return;
  let user = null;
  let customers = [];
  let activeCustomer = null;
  let applicationRecords = [];
  let registration = false;
  let selectionVersion = 0;
  let csrf = "";
  let saveState = null;
  let resumeVersions = [];
  let versionBusy = false;
  let renamingVersion = false;
  let tailorContext = null;
  let resumeViewerContext = null;
  let resumeDownloadBusy = false;
  let pendingEmployee = null;
  let lastInteraction = Date.now();
  let lastActivityBroadcast = 0;
  let workspaceReturnHash = "#customerDetails";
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
  const adminOperations=window.createBusinessAdminUI({api,getUser:()=>user,showView,openCustomer,showDirectory,flushProfile,openTeam:()=>byId("teamAccountsBtn").click()});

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
  function saveStatus(message) {
    byId("profileSaveStatus").textContent = message;
    byId("workspaceSaveStatus").textContent = message;
    byId("workspaceSaveStatus").classList.toggle("is-saved", message === "All changes saved");
    if (message === "All changes saved") errorAt("profileSaveError");
  }
  function profileSections(profile = {}) {
    const has = value => Boolean(String(value ?? "").trim());
    const experiences = (Array.isArray(profile.experiences) ? profile.experiences : []).filter(item => item && [item.title,item.company,item.startDate,item.details].some(has));
    const name = has(profile.firstName) || has(profile.fullName);
    const contact = [[name,"firstName"],[has(profile.email),"email"],[has(profile.mobile),"mobile"],[has(profile.profileRegion),"profileRegion"]];
    return [
      {label:"Contact details", tab:"profile", field:contact.find(([complete])=>!complete)?.[1] || "firstName", complete:contact.every(([complete])=>complete), detail:"Name, email, phone & location"},
      {label:"Resume & skills", tab:"profile", field:!has(profile.summary)?"summary":!has(profile.technologies)?"technologies":"skills", complete:has(profile.summary) && (has(profile.skills) || has(profile.technologies)), detail:"Summary and skills or technologies"},
      {label:"Work experience", tab:"experience", field:"addExperienceBtn", complete:experiences.length>0 && experiences.every(item=>[item.title,item.company,item.startDate,item.details].every(has)), detail:"Role, company, dates & details"},
      {label:"Job preferences", tab:"search", field:!has(profile.country)?"countrySearch":"jobTitles", complete:has(profile.country) && (has(profile.roleCategories) || has(profile.jobTitles)), detail:"Preferred roles & country"}
    ];
  }
  function renderProfileOverview(profile) {
    if (!activeCustomer) return;
    const sections = profileSections(profile);
    const complete = sections.filter(section=>section.complete).length;
    byId("profileCompletion").value = complete;
    byId("profileCompletionLabel").textContent = `${complete} of ${sections.length} sections complete`;
    byId("profileChecklist").innerHTML = sections.map(section=>`<button type="button" class="profile-check ${section.complete?"complete":""}" data-profile-tab="${section.tab}" data-profile-field="${section.field}"><i data-lucide="${section.complete?"circle-check":"circle-dashed"}"></i><span><strong>${section.label}</strong><small>${section.complete?"Complete":section.detail}</small></span><i data-lucide="chevron-right"></i></button>`).join("");
    renderIcons();
  }
  function updateCustomerContext(customer) {
    activeCustomer = customer;
    byId("applicationsCustomer").textContent = customer.name;
    byId("workspaceAvatar").textContent = customer.name.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join("").toUpperCase();
    byId("workspaceContact").innerHTML = `${customer.email?`<a href="mailto:${encodeURIComponent(customer.email)}"><i data-lucide="mail"></i>${safe(customer.email)}</a>`:""}${customer.mobile?`<a href="tel:${safe(customer.mobile.replace(/[^+\d]/g,""))}"><i data-lucide="phone"></i>${safe(customer.mobile)}</a>`:""}${customer.region?`<span><i data-lucide="map-pin"></i>${safe(customer.region)}</span>`:""}`;
    renderProfileOverview(window.resumeWorkspace.read());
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
      if (saveState === state) {
        saveStatus("Not saved. Retry with Save profile.");
        errorAt("profileSaveError", error.message);
      }
      throw error;
    }).finally(() => { state.request = null; });
    return state.request;
  }
  function queueProfileSave(profile) {
    const state = saveState;
    if (!state || !activeCustomer) return;
    renderProfileOverview(profile);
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
    for (const view of ["authView", "businessView", "businessAdminView", "workspaceView", "applicationsView", "teamView", "billingView", "ownerView", "ownerAccountsView"]) byId(view).hidden = view !== id;
    byId("sessionLoading").hidden = true;
    document.title = id === "applicationsView" ? "Applications | TalentTrail" : "TalentTrail";
    window.scrollTo(0, 0);
  }
  function showCustomerPage(previousHash = "") {
    if (!user || !activeCustomer) return;
    const applications = ["#applications", "#applicationProgress"].includes(window.location.hash);
    if (applications && ["#customerDetails", "#jobBoard"].includes(previousHash)) workspaceReturnHash = previousHash;
    if (window.location.hash === "#applicationProgress") window.history.replaceState(null, "", "#applications");
    showView(applications ? "applicationsView" : "workspaceView");
    byId("applicationsBackBtn").href = workspaceReturnHash;
    if (applications) byId("applicationsHeading").focus({ preventScroll:true });
    else if (["#customerDetails", "#jobBoard"].includes(window.location.hash)) {
      const section = window.location.hash.slice(1);
      window.requestAnimationFrame(() => {
        if (byId("workspaceView").hidden || window.location.hash !== `#${section}`) return;
        byId(section).scrollIntoView({block:"start"});
        if (["#applications", "#applicationProgress"].includes(previousHash)) byId(section === "jobBoard" ? "jobBoardTitle" : "workspaceHeading").focus({preventScroll:true});
      });
    }
  }
  function openApplications(status) {
    if (!user || !activeCustomer) return;
    if (status) {
      byId("applicationSearch").value = "";
      byId("applicationDateFilter").value = "all";
      byId("applicationStatusFilter").value = status;
      renderApplicationHistory();
    }
    if (window.location.hash === "#applications") showCustomerPage();
    else window.location.hash = "applications";
  }
  window.addEventListener("hashchange", event => {
    if (byId("workspaceView").hidden && byId("applicationsView").hidden) return;
    showCustomerPage(new URL(event.oldURL).hash);
  });
  function showSignedOut(clearDrafts = true) {
    closeTailor();
    closeResumeViewer();
    adminOperations.reset();
    stopAutosave();
    if (clearDrafts) try {
      for (const key of Object.keys(sessionStorage)) if (key.startsWith("resumeDraft:") || key.startsWith("resumeSelection:")) sessionStorage.removeItem(key);
    } catch {}
    selectionVersion += 1;
    user = null;
    activeCustomer = null;
    customers = [];
    applicationRecords = [];
    csrf = "";
    window.resumeWorkspace.load();
    byId("customerRows").replaceChildren();
    byId("applicationHistory").replaceChildren();
    byId("applicationsCustomer").textContent = "";
    byId("applicationCount").textContent = "";
    byId("businessActivity").replaceChildren();
    byId("businessActivitySection").hidden = true;
    byId("teamAccountsBtn").hidden = true;
    byId("billingBtn").hidden = true;
    byId("ownerStatsBtn").hidden = true;
    byId("ownerStatistics").replaceChildren();
    byId("ownerAccountRows").replaceChildren();
    byId("ownerAccountHistory").replaceChildren();
    byId("ownerActionPassword").value="";
    pendingOwnerAccount=null;
    if(byId("ownerAccountDialog").open)byId("ownerAccountDialog").close();
    byId("billingPlans").replaceChildren();
    if(byId("cancelBillingDialog").open)byId("cancelBillingDialog").close();
    byId("employeeList").replaceChildren();
    byId("employeePassword").value = "";
    assignmentCustomer=null;
    byId("assignmentEmployees").replaceChildren();
    if(byId("assignmentDialog").open)byId("assignmentDialog").close();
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
    byId("authAccountPicker").hidden = !registration;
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
    const phoneSearch=/^[+\d\s().-]+$/.test(search)?search.replace(/\D/g,""):"";
    const completeness = customer => profileSections(customer.profile).filter(section=>section.complete).length;
    const submitted = customer => ["applied", "interview", "offer", "rejected"].reduce((sum,key)=>sum+(customer.progress?.[key] || 0),0);
    const filter = byId("customerProfileFilter").value;
    const filtered = customers.filter(customer => ([customer.name, customer.email, customer.mobile, customer.region].join(" ").toLowerCase().includes(search)
      || Boolean(phoneSearch && String(customer.mobile || "").replace(/\D/g,"").includes(phoneSearch)))
      && (filter === "all" || (filter === "complete" ? completeness(customer) === 4 : completeness(customer) < 4)));
    const sort = byId("customerSort").value;
    filtered.sort((a,b)=>(sort === "attention" ? completeness(a)-completeness(b) : sort === "applied" ? submitted(b)-submitted(a) : 0) || a.name.localeCompare(b.name));
    byId("customerCount").textContent = `${filtered.length} customer${filtered.length === 1 ? "" : "s"}`;
    const totals = filtered.reduce((sum, customer) => {
      sum.saved += customer.progress?.saved || 0;
      sum.applied += submitted(customer);
      return sum;
    }, { saved: 0, applied: 0 });
    byId("businessProgress").innerHTML = Object.entries(totals).map(([key, count]) => `<div><strong>${count}</strong><span>${{saved:"Saved jobs",applied:"Applied"}[key]}</span></div>`).join("");
    byId("customerRows").innerHTML = filtered.map(customer => `
      <tr><td class="directory-identity-cell"><div class="customer-identity"><span class="customer-avatar">${safe(customer.name.slice(0, 1).toUpperCase())}</span><div><strong>${safe(customer.name)}</strong><a class="customer-email" href="mailto:${encodeURIComponent(customer.email)}">${safe(customer.email)}</a>${customer.mobile?`<span class="customer-phone">${safe(customer.mobile)}</span>`:""}<span class="directory-completion ${completeness(customer)===4?"complete":""}">${completeness(customer)} / 4 sections complete</span></div></div></td>
      <td data-label="Location & employees"><span class="region-label"><i data-lucide="map-pin"></i>${safe(customer.region)}</span><p class="assignment-names">${(customer.assignments || []).map(person=>safe(person.name)).join(", ") || "Unassigned"}</p>${user?.isAdmin?`<button class="plain-button" type="button" data-assign-customer="${safe(customer.id)}" aria-label="Assign employees to ${safe(customer.name)}"><i data-lucide="user-round-plus"></i>Assign employees</button>`:""}</td>
      <td data-label="Progress"><div class="customer-progress">${["saved", "applied"].map(key => `<span>${safe({saved:"Saved",applied:"Applied"}[key])}<strong>${key === "applied" ? submitted(customer) : customer.progress?.[key] || 0}</strong></span>`).join("")}</div></td>
      <td data-label="Applications"><details class="customer-applications"><summary>${(customer.applications || []).length} recent</summary>${(customer.applications || []).map(item => `<div><a href="${safe(window.safeLinks.postingUrl(item.url) || '#')}" target="_blank" rel="noopener noreferrer">${safe(item.title)}</a><p>${safe(item.company)} · ${safe(item.status)}</p></div>`).join("") || '<p>No tracked applications</p>'}</details></td>
      <td class="directory-actions-cell"><button class="secondary open-customer" data-customer-id="${safe(customer.id)}" aria-label="Edit ${safe(customer.name)}"><i data-lucide="pencil"></i><span>Edit profile</span></button></td></tr>`).join("");
    byId("customerEmpty").hidden = filtered.length > 0;
    byId("customerEmptyHeading").textContent = search || filter !== "all" ? "No matching customers" : "No customers yet";
    byId("customerEmptyText").textContent = search || filter !== "all" ? "No customers match the current search and profile status." : "Your customer directory is empty.";
    document.querySelectorAll("[data-customer-id]").forEach(button => {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try { await openCustomer(button.dataset.customerId); }
        catch (error) { errorAt("directoryError", error.message); }
        finally { button.disabled = false; }
      });
    });
    byId("customerRows").querySelectorAll("[data-assign-customer]").forEach(button=>button.addEventListener("click",async()=>{
      if(!user?.isAdmin)return;
      assignmentCustomer=customers.find(customer=>customer.id===button.dataset.assignCustomer);
      byId("assignmentCustomerName").textContent=assignmentCustomer.name;
      byId("saveAssignmentsBtn").disabled=true;
      byId("assignmentEmployees").textContent="Loading employees...";errorAt("assignmentError");byId("assignmentDialog").showModal();
      const customerId=assignmentCustomer.id,accountId=user.id;
      try {
        const result=await api("/api/employees");
        if(user?.id!==accountId || assignmentCustomer?.id!==customerId)return;
        const employees=result.employees.filter(employee=>employee.active);
        byId("assignmentEmployees").innerHTML=employees.length?employees.map(employee=>`<label><input type="checkbox" value="${safe(employee.id)}" ${assignmentCustomer.assignments?.some(person=>person.id===employee.id)?"checked":""}><span>${safe(employee.name)}<small>${safe(employee.email)}</small></span></label>`).join(""):"<p>No active employees.</p>";
        byId("saveAssignmentsBtn").disabled=false;
      }catch(error){errorAt("assignmentError",error.message);}
    }));
    renderIcons();
  }
  let assignmentCustomer=null;
  byId("closeAssignmentDialog").addEventListener("click",()=>byId("assignmentDialog").close());
  byId("assignmentDialog").addEventListener("close",()=>{assignmentCustomer=null;byId("assignmentEmployees").replaceChildren();});
  byId("assignmentForm").addEventListener("submit",async event=>{
    event.preventDefault();if(!assignmentCustomer || !user?.isAdmin)return;
    byId("saveAssignmentsBtn").disabled=true;errorAt("assignmentError");
    const id=assignmentCustomer.id,accountId=user.id;
    try {
      await api(`/api/customers/${id}/assignments`,{method:"PUT",body:JSON.stringify({employeeIds:[...byId("assignmentEmployees").querySelectorAll("input:checked")].map(input=>input.value)})});
      if(user?.id!==accountId)return;
      byId("assignmentDialog").close();await showDirectory();
    }catch(error){errorAt("assignmentError",error.message);}finally{byId("saveAssignmentsBtn").disabled=false;}
  });
  async function showDirectory() {
    const result = await api("/api/customers");
    customers = result.customers;
    stopAutosave();
    forget(selectionKey());
    activeCustomer = null;
    if (["#applications", "#applicationProgress", "#customerDetails", "#jobBoard"].includes(window.location.hash)) window.history.replaceState(null,"",window.location.pathname + window.location.search);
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
    totals.applied = result.records.filter(record=>window.jobLibrary.isApplied(record)).length;
    byId("personalProgressTotals").innerHTML = ["saved", "opened", "applied"].map(key => `<button type="button" data-progress-view="${key}"><i data-lucide="${{saved:"bookmark",opened:"eye",applied:"send"}[key]}"></i><strong>${totals[key]}</strong><span>${{saved:"Saved jobs",opened:"Opened",applied:"Applied"}[key]}</span><i data-lucide="arrow-up-right"></i></button>`).join("");
    applicationRecords = result.records.filter(record => record.status);
    renderApplicationHistory();
    renderIcons();
    if (user?.role === "business") await loadBusinessActivity(customerId);
  }
  function renderApplicationHistory() {
    const customerId = activeCustomer?.id;
    if (!customerId) return;
    const query = byId("applicationSearch").value.trim().toLowerCase();
    const status = byId("applicationStatusFilter").value;
    const days = byId("applicationDateFilter").value;
    const cutoff = days === "all" ? 0 : Date.now() - Number(days)*86400000;
    const applications = applicationRecords.filter(record => `${record.job.title} ${record.job.company}`.toLowerCase().includes(query)
      && (status === "all" || (status === "applied" ? window.jobLibrary.isApplied(record) : record.status === status))
      && (!cutoff || Date.parse(record.updatedAt) >= cutoff)).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt));
    byId("applicationCount").textContent = `${applications.length} of ${applicationRecords.length} postings`;
    byId("applicationHistory").innerHTML = applications.length ? applications.map((record, index) => `
      <div class="application-item"><div><a href="${safe(window.safeLinks.postingUrl(record.job.url) || '#')}" target="_blank" rel="noopener noreferrer">${safe(record.job.title)}</a><p>${safe(record.job.company)}</p></div>
      <div><label class="sr-only" for="application-stage-${index}">Stage for ${safe(record.job.title)}</label><select id="application-stage-${index}" data-application-index="${index}">${window.jobLibrary.statuses.map(status => `<option value="${status}" ${status === record.status ? "selected" : ""}>${{opened:"Opened",applied:"Applied",interview:"Interview",offer:"Offer",rejected:"Rejected"}[status]}</option>`).join("")}</select><time datetime="${safe(record.updatedAt)}">${safe(new Date(record.updatedAt).toLocaleDateString())}</time></div></div>`).join("") : `<p class="application-empty">${applicationRecords.length?"No postings match these filters.":"No applications tracked yet."}</p>`;
    byId("applicationHistory").querySelectorAll("[data-application-index]").forEach(select => select.addEventListener("change", async () => {
      const record = applications[Number(select.dataset.applicationIndex)];
      select.disabled = true;
      try {
        await api(`/api/customers/${customerId}/jobs`, { method:"PUT", body:JSON.stringify({ job:record.job, status:select.value }) });
        if (activeCustomer?.id === customerId) await loadHistory(customerId);
      } catch (error) { select.value = record.status; showToast(error.message); }
      finally { select.disabled = false; }
    }));
  }
  byId("applicationSearch").addEventListener("input", renderApplicationHistory);
  for (const id of ["applicationStatusFilter", "applicationDateFilter"]) byId(id).addEventListener("change", renderApplicationHistory);
  byId("refreshApplicationsBtn").addEventListener("click", async () => {
    if (!activeCustomer) return;
    byId("refreshApplicationsBtn").disabled = true;
    try { await loadHistory(activeCustomer.id); } catch (error) { showToast(error.message); }
    finally { byId("refreshApplicationsBtn").disabled = false; }
  });
  byId("personalProgressTotals").addEventListener("click", event => {
    const button = event.target.closest("[data-progress-view]");
    if (!button) return;
    const view = button.dataset.progressView;
    if (view === "opened" || view === "applied") {
      openApplications(view);
    } else {
      byId("jobView").value = view;
      byId("jobView").dispatchEvent(new Event("change", {bubbles:true}));
      byId("jobBoard").scrollIntoView({block:"start"});
    }
  });
  byId("profileChecklist").addEventListener("click", event => {
    const button = event.target.closest("[data-profile-tab]");
    if (!button) return;
    document.querySelector(`[data-tab="${button.dataset.profileTab}"]`).click();
    byId("customerDetails").scrollIntoView({block:"start"});
    const field = button.dataset.profileTab === "experience"
      ? [...byId("experienceList").querySelectorAll("input:not([data-exp-field=endDate]), textarea")].find(input=>!input.value) || byId("addExperienceBtn")
      : byId(button.dataset.profileField);
    field?.focus({preventScroll:true});
  });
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
    closeTailor();
    closeResumeViewer();
    const version = ++selectionVersion;
    const result = await api(`/api/customers/${id}`);
    if (version !== selectionVersion || !user) return;
    stopAutosave();
    activeCustomer = result.customer;
    workspaceReturnHash = "#customerDetails";
    applicationRecords = [];
    byId("applicationSearch").value = "";
    byId("applicationStatusFilter").value = "all";
    byId("applicationDateFilter").value = "all";
    byId("applicationCount").textContent = "";
    errorAt("profileSaveError");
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
    byId("workspaceEyebrow").textContent = business ? "CUSTOMER WORKSPACE" : "YOUR CAREER";
    byId("workspaceHeading").textContent = business ? activeCustomer.name : "Career workspace";
    byId("jobBoardTitle").textContent = business ? `Roles for ${activeCustomer.name}` : "Your next role";
    updateCustomerContext(activeCustomer);
    byId("applicationHistory").innerHTML = '<p class="muted">Loading activity...</p>';
    showCustomerPage();
    restoreResumeFile(id, result.customer.resumeVersionId, version);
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
  async function restoreResumeFile(id, versionId, selection) {
    try {
      const result = await api(`/api/customers/${id}/resume-file/${encodeURIComponent(versionId)}`);
      if (selection !== selectionVersion || activeCustomer?.id !== id || activeCustomer.resumeVersionId !== versionId || !result.file) return;
      const bytes = Uint8Array.from(atob(result.file.data), char => char.charCodeAt(0));
      window.resumeWorkspace.restoreResume(new File([bytes], result.file.name));
    } catch (error) {
      if (selection === selectionVersion && activeCustomer?.id === id) showToast(`Could not restore uploaded resume: ${error.message}`);
    }
  }
  function versionControls(disabled) {
    versionBusy = disabled;
    byId("resumeForm").inert = disabled;
    for (const id of ["resumeVersionSelect", "newResumeVersion", "renameResumeVersion", "saveResumeVersion", "viewSelectedResume", "downloadSelectedResume"]) byId(id).disabled = disabled;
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
  function closeResumeViewer() {
    resumeViewerContext=null;
    byId("viewedResumeDocument").replaceChildren();
    if(byId("resumeViewerDialog").open)byId("resumeViewerDialog").close();
  }
  async function selectedResumeSnapshot() {
    if(!activeCustomer)throw new Error("Select a customer first.");
    const id=activeCustomer.id, versionId=activeCustomer.resumeVersionId;
    const saved=await window.portal.saveProfile(window.resumeWorkspace.read());
    if(activeCustomer?.id!==id || activeCustomer.resumeVersionId!==versionId)throw new Error("Selected resume changed. Please try again.");
    return {id,versionId,name:resumeVersions.find(item=>item.id===versionId)?.name || "Resume",profile:structuredClone(saved.profile),useUploadedPdf:/\.pdf$/i.test(activeCustomer.uploadedResume?.name || "")};
  }
  async function openResumeViewer() {
    if(versionBusy)return;
    try {
      await showResumeViewer(await selectedResumeSnapshot());
    } catch(error) {showToast(error.message);}
  }
  async function showResumeViewer(snapshot) {
    resumeViewerContext=snapshot;
    byId("resumeViewerLabel").textContent=snapshot.tailoring ? "TAILORED DRAFT" : "SAVED RESUME";
    byId("resumeViewerHeading").textContent=snapshot.name;
    const container=byId("viewedResumeDocument");
    container.replaceChildren();
    container.classList.toggle("pdf-preview",!!snapshot.useUploadedPdf);
    if(!snapshot.useUploadedPdf)container.innerHTML=window.resumeWorkspace.render(snapshot.profile).html;
    byId("resumeViewerStatus").hidden=true;
    errorAt("resumeViewerError");
    byId("resumeViewerDialog").showModal();
    if(snapshot.useUploadedPdf) {
      byId("resumeViewerStatus").textContent="Preparing your uploaded PDF...";
      byId("resumeViewerStatus").hidden=false;
      byId("downloadViewedResume").disabled=true;
      try {
        snapshot.pdfBlob=await fetchResumePdf(snapshot);
        if(resumeViewerContext!==snapshot)return;
        await window.resumeWorkspace.renderPdf(snapshot.pdfBlob,container,()=>resumeViewerContext===snapshot);
        if(resumeViewerContext===snapshot)byId("resumeViewerStatus").hidden=true;
      } catch(error) {
        if(resumeViewerContext===snapshot) {byId("resumeViewerStatus").hidden=true;errorAt("resumeViewerError",error.message);}
      } finally {byId("downloadViewedResume").disabled=false;}
    }
  }
  async function fetchResumePdf(snapshot) {
    const url=`/api/customers/${encodeURIComponent(snapshot.id)}/resume-versions/${encodeURIComponent(snapshot.versionId)}/${snapshot.tailoring ? "draft-pdf" : "pdf"}`;
    const options={credentials:"same-origin"};
    if(snapshot.tailoring)Object.assign(options,{method:"POST",headers:{"Content-Type":"application/json","X-CSRF-Token":csrf},
      signal:tailorContext?.controller.signal,
      body:JSON.stringify({name:snapshot.name,tailoring:snapshot.tailoring,expectedResumeSourceKey:snapshot.sourceKey,expectedResumeFileKey:snapshot.fileKey})});
    const response=await fetch(url,options);
    if(!response.ok) {
      const result=await response.json();
      if(response.status===401)showSignedOut();
      throw new Error(result.error || "Could not download this resume.");
    }
    if(!response.headers.get("Content-Type")?.startsWith("application/pdf"))throw new Error("The server did not return a PDF. Please try again.");
    return response.blob();
  }
  async function downloadResumeSnapshot(snapshot) {
    const blob=snapshot.pdfBlob || await fetchResumePdf(snapshot);
    if(activeCustomer?.id!==snapshot.id || activeCustomer.resumeVersionId!==snapshot.versionId || (snapshot.tailoring && !tailorContext))return false;
    const blobUrl=URL.createObjectURL(blob), link=document.createElement("a");
    link.href=blobUrl;
    link.download=`${[snapshot.profile.fullName,snapshot.name].filter(Boolean).join(" - ").replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,"-").slice(0,140) || "Resume"}.pdf`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(()=>URL.revokeObjectURL(blobUrl),30000);
    return true;
  }
  async function downloadSelectedResume() {
    if(resumeDownloadBusy || versionBusy)return;
    resumeDownloadBusy=true;
    for(const id of ["downloadViewedResume","downloadSelectedResume"])byId(id).disabled=true;
    errorAt("resumeViewerError");
    try {
      const snapshot=resumeViewerContext || await selectedResumeSnapshot();
      byId("resumeViewerStatus").textContent="Preparing PDF...";
      byId("resumeViewerStatus").hidden=false;
      if(!await downloadResumeSnapshot(snapshot))return;
      byId("resumeViewerStatus").textContent="PDF downloaded";
      if(!resumeViewerContext)showToast("Resume PDF downloaded");
    } catch(error) {
      byId("resumeViewerStatus").hidden=true;
      if(resumeViewerContext)errorAt("resumeViewerError",error.message);
      else showToast(error.message);
    } finally {
      resumeDownloadBusy=false;
      for(const id of ["downloadViewedResume","downloadSelectedResume"])byId(id).disabled=false;
    }
  }
  byId("viewSelectedResume").addEventListener("click",openResumeViewer);
  byId("downloadSelectedResume").addEventListener("click",downloadSelectedResume);
  byId("downloadViewedResume").addEventListener("click",()=>resumeViewerContext?.tailoring ? downloadTailoredResume(resumeViewerContext) : downloadSelectedResume());
  byId("closeResumeViewer").addEventListener("click",closeResumeViewer);
  byId("resumeViewerDialog").addEventListener("close",closeResumeViewer);
  function closeTailor() {
    if (!tailorContext) return;
    if(resumeViewerContext?.tailoring)closeResumeViewer();
    tailorContext.controller.abort();
    tailorContext = null;
    byId("tailorResumeForm").reset();
    byId("tailorChanges").replaceChildren();
    byId("tailorTechnologyForm").reset();
    byId("tailorTechnologyForm").hidden=true;
    byId("tailorTechnologyList").replaceChildren();
    byId("tailorTechnologyPlacements").replaceChildren();
    byId("editTailorTechnologies").hidden=true;
    byId("tailorSkills").textContent = "";
    byId("tailorModel").textContent = "";
    byId("tailorLlamaAttribution").hidden = true;
    byId("tailorResumeDialog").close();
    versionControls(false);
  }
  byId("closeTailorResume").addEventListener("click", closeTailor);
  byId("tailorResumeDialog").addEventListener("close", closeTailor);
  byId("tailorResumeDialog").addEventListener("cancel", event => {
    if (tailorContext?.saving || tailorContext?.exporting) event.preventDefault();
  });
  function renderTechnologyReview(context) {
    const items=window.resumeTechnologies.review(context.profile,context.job);
    context.technologyReview=items;
    byId("tailorTechnologyCoverage").textContent=items.length ? `${items.filter(item=>item.listed || item.work.length).length} of ${items.length} posting technologies found in your resume` : "No technologies identified in this posting.";
    byId("tailorTechnologyList").innerHTML=items.map((item,index)=>{
      const existing=item.work[0],checked=!item.listed && !!existing;
      const state=existing ? "Shown in work history" : item.listed ? "Listed; no work example" : item.mentioned ? "Mentioned; confirm usage" : "Not in your resume";
      const options=(context.profile.experiences || []).map((role,i)=>`<option value="${i}" ${existing?.experienceIndex===i ? "selected" : ""}>${safe([role.title,role.company].filter(Boolean).join(" at ") || `Work entry ${i+1}`)}</option>`).join("");
      return `<section class="tailor-tech-row"><div class="tailor-tech-heading"><h4>${safe(item.name)}</h4><span class="tailor-tech-state ${existing || item.listed ? "is-found" : ""}">${state}</span></div>
        <label class="checkbox-label"><input type="checkbox" data-tailor-technology="${index}" ${checked ? "checked" : ""}>${item.listed ? `Add a ${safe(item.name)} work example` : `Include ${safe(item.name)}`}</label>
        <fieldset id="tailor-technology-fields-${index}" class="tailor-tech-fields" ${checked ? "" : "hidden disabled"}><legend class="sr-only">${safe(item.name)} usage</legend>
          <label for="tailor-technology-role-${index}">Where did you use ${safe(item.name)}?</label><select id="tailor-technology-role-${index}" required><option value="" ${!existing ? "selected" : ""}>Choose placement</option><option value="skills">Skills only (outside work)</option>${options}</select>
          <label for="tailor-technology-evidence-${index}">What did you do with ${safe(item.name)}?</label><textarea id="tailor-technology-evidence-${index}" rows="3" maxlength="1000" required placeholder="Describe your actual task using ${safe(item.name)}">${safe(existing?.evidence || "")}</textarea>
        </fieldset></section>`;
    }).join("");
    byId("tailorTechnologyForm").hidden=false;
    byId("tailorResumeForm").hidden=true;
    byId("tailorStatus").textContent="Review technology fit";
    renderIcons();
  }
  byId("tailorTechnologyList").addEventListener("change",event=>{
    const input=event.target.closest("[data-tailor-technology]");
    if(!input)return;
    const fields=byId(`tailor-technology-fields-${input.dataset.tailorTechnology}`);
    fields.hidden=!input.checked;fields.disabled=!input.checked;
  });
  byId("tailorTechnologyForm").addEventListener("submit",async event=>{
    event.preventDefault();
    const context=tailorContext;
    if(!context || context.generating || context.saving || context.exporting)return;
    errorAt("tailorTechnologyError");
    try {
      const uses=context.technologyReview.flatMap((item,index)=>{
        if(!byId("tailorTechnologyList").querySelector(`[data-tailor-technology="${index}"]`).checked)return [];
        const role=byId(`tailor-technology-role-${index}`).value;
        if(!role)throw new Error(`Choose where you used ${item.name}.`);
        return [{technology:item.name,experienceIndex:role==="skills" ? null : Number(role),evidence:byId(`tailor-technology-evidence-${index}`).value.trim(),confirmed:true}];
      });
      context.technologyConfirmations=window.resumeTechnologies.confirmUses(context.profile,uses,context.job);
      await generateTailor(context);
    } catch(error) {errorAt("tailorTechnologyError",error.message);}
  });
  byId("editTailorTechnologies").addEventListener("click",()=>{
    const context=tailorContext;
    if(!context || context.generating || context.saving || context.exporting)return;
    context.draft=null;
    byId("tailorTechnologyForm").hidden=false;
    byId("tailorResumeForm").hidden=true;
    byId("retryTailorResume").hidden=true;
    byId("editTailorTechnologies").hidden=true;
    byId("tailorStatus").textContent="Review technology fit";
    byId("tailorModel").textContent="";
    errorAt("tailorError");
  });
  async function generateTailor(context) {
    if(context.generating)return;
    context.generating=true;
    byId("tailorTechnologyForm").hidden=true;
    byId("editTailorTechnologies").hidden=true;
    byId("tailorResumeForm").hidden = true;
    byId("retryTailorResume").hidden = true;
    byId("tailorStatus").textContent = "Preparing your draft with local AI...";
    byId("tailorModel").textContent = "";
    byId("tailorLlamaAttribution").hidden = true;
    errorAt("tailorError");
    try {
      await window.portal.saveProfile(window.resumeWorkspace.read());
      if (tailorContext !== context || activeCustomer?.id !== context.id) return;
      context.profile = structuredClone(activeCustomer.profile);
      context.sourceKey = activeCustomer.resumeSourceKey;
      context.uploadedResume=activeCustomer.uploadedResume;
      if(/\.pdf$/i.test(context.uploadedResume?.name || ""))byId("tailorSource").textContent=`Based on ${context.uploadedResume.name}`;
      const draft = await api("/api/resume-tailor", {method:"POST", signal:context.controller.signal, body:JSON.stringify({
        customerId:context.id, resumeVersionId:activeCustomer.resumeVersionId, expectedRevision:saveState.revision,
        expectedResumeSourceKey:activeCustomer.resumeSourceKey,expectedResumeFileKey:activeCustomer.uploadedResume?.key || "", job:context.job,technologyConfirmations:context.technologyConfirmations || []
      })});
      if (tailorContext !== context || activeCustomer?.id !== context.id) return;
      context.draft = draft;
      byId("editTailorTechnologies").hidden=false;
      const uses=draft.technologyConfirmations || [];
      byId("tailorTechnologyPlacements").hidden=!uses.length;
      byId("tailorTechnologyPlacements").innerHTML=uses.length ? `<h3>Confirmed technology placement</h3><ul>${uses.map(use=>`<li><strong>${safe(use.technology)}</strong><span>${safe(use.experienceIndex===null ? "Skills only" : [context.profile.experiences[use.experienceIndex].title,context.profile.experiences[use.experienceIndex].company].filter(Boolean).join(" at "))}</span></li>`).join("")}</ul>` : "";
      byId("tailorStatus").textContent = draft.cached ? "Saved AI draft ready for review" : "Draft ready for review";
      byId("tailorModel").textContent = `Model: ${draft.model}`;
      byId("tailorLlamaAttribution").hidden = !/llama3\.1/i.test(draft.model);
      byId("tailorChanges").innerHTML = draft.changes.length ? draft.changes.map((change,index) => `<section class="tailor-change"><label class="checkbox-label"><input type="checkbox" data-tailor-include="${index}" checked>${safe(change.label)}</label><label class="tailor-edit-label" for="tailor-text-${index}">Suggested wording</label><textarea id="tailor-text-${index}" rows="5" maxlength="${change.field === 'summary' ? 1800 : 4000}">${safe(change.text)}</textarea><details><summary>Original wording and source evidence</summary><p class="tailor-original">${safe(change.original || "No summary saved.")}</p><blockquote>${safe(change.evidence)}</blockquote></details></section>`).join("") : '<p class="muted">No supported wording changes were suggested. You can still save the prioritized skills as a new version.</p>';
      byId("tailorSkills").textContent = [draft.skills, draft.technologies].filter(Boolean).join(" | ");
      byId("tailorReorder").checked = true;
      byId("tailorOmitted").hidden = !draft.omitted;
      byId("tailorOmitted").textContent = `${draft.omitted} suggestion(s) were omitted because their source evidence could not be verified.`;
      byId("tailorResumeForm").hidden = false;
      renderIcons();
    } catch (error) {
      if (tailorContext !== context) return;
      byId("tailorStatus").textContent = "Draft not ready";
      errorAt("tailorError", error.message);
      byId("retryTailorResume").hidden = error.status === 409;
      byId("editTailorTechnologies").hidden=false;
    } finally {context.generating=false;}
  }
  async function startTailor(job) {
    if (!activeCustomer || versionBusy) return;
    if (resumeVersions.length >= 10) { showToast("You can save up to 10 resume versions per customer."); return; }
    const context = {id:activeCustomer.id, job:structuredClone(job), controller:new AbortController()};
    tailorContext = context;
    versionControls(true);
    tailorActionControls(false);
    byId("tailorJobHeading").textContent = `${job.title} at ${job.company}`;
    byId("tailorSource").textContent = `Based on ${resumeVersions.find(item=>item.id === activeCustomer.resumeVersionId)?.name || "selected resume"}`;
    const base = `${job.title} - ${job.company}`.slice(0, 54);
    let name = base, suffix = 2;
    while (resumeVersions.some(item=>item.name.toLowerCase() === name.toLowerCase())) name = `${base} (${suffix++})`;
    byId("tailorVersionName").value = name;
    byId("tailorTechnologyForm").hidden=true;
    byId("tailorResumeForm").hidden=true;
    byId("editTailorTechnologies").hidden=true;
    byId("retryTailorResume").hidden=true;
    byId("tailorStatus").textContent="Checking technology fit...";
    errorAt("tailorError");errorAt("tailorTechnologyError");
    byId("tailorResumeDialog").showModal();
    try {
      await window.portal.saveProfile(window.resumeWorkspace.read());
      if(tailorContext!==context || activeCustomer?.id!==context.id)return;
      context.profile=structuredClone(activeCustomer.profile);
      renderTechnologyReview(context);
    } catch(error) {if(tailorContext===context)errorAt("tailorError",error.message);}
  }
  byId("retryTailorResume").addEventListener("click", () => {
    if (tailorContext) generateTailor(tailorContext);
  });
  function readTailoring(context) {
    const tailoring = {summary:context.profile.summary || "", experienceDetails:(context.profile.experiences || []).map(item=>item.details || "")};
    context.draft.changes.forEach((change,index) => {
      if (!byId("tailorChanges").querySelector(`[data-tailor-include="${index}"]`).checked) return;
      const text = byId(`tailor-text-${index}`).value.trim();
      if (change.field === "summary") tailoring.summary = text;
      else tailoring.experienceDetails[change.index] = text;
    });
    const uses=context.draft.technologyConfirmations || [];
    if(uses.length) {
      tailoring.technologyConfirmations=uses;
      tailoring.technologies=window.resumeTechnologies.augment(context.profile,uses).technologies;
    }
    if (byId("tailorReorder").checked) Object.assign(tailoring, {skills:context.draft.skills, technologies:context.draft.technologies});
    return tailoring;
  }
  function tailoredResumeSnapshot() {
    const context=tailorContext;
    if(!context?.draft || activeCustomer?.id!==context.id || activeCustomer.resumeVersionId!==context.draft.sourceResumeVersionId)throw new Error("Selected resume changed. Generate a new draft.");
    const tailoring=readTailoring(context), profile=structuredClone(context.profile);
    Object.assign(profile,{summary:tailoring.summary,experiences:(profile.experiences || []).map((item,index)=>({...item,details:tailoring.experienceDetails[index]}))});
    for(const key of ["skills","technologies"])if(tailoring[key]!==undefined)profile[key]=tailoring[key];
    return {id:context.id,versionId:context.draft.sourceResumeVersionId,sourceKey:context.sourceKey,
      name:byId("tailorVersionName").value.trim() || "Tailored resume",profile,tailoring,
      fileKey:context.draft.sourceResumeFileKey || "",useUploadedPdf:/\.pdf$/i.test(context.uploadedResume?.name || "")};
  }
  function tailorActionControls(disabled) {
    for(const id of ["viewTailoredResume","downloadTailoredResume","saveTailoredResume","closeTailorResume"])byId(id).disabled=disabled;
  }
  async function downloadTailoredResume(snapshot) {
    const context=tailorContext;
    if(!context?.draft || context.saving || context.exporting)return;
    context.exporting=true;
    tailorActionControls(true);
    byId("downloadViewedResume").disabled=true;
    errorAt("tailorError");errorAt("resumeViewerError");
    byId("tailorStatus").textContent="Preparing PDF...";
    if(resumeViewerContext) {byId("resumeViewerStatus").textContent="Preparing PDF...";byId("resumeViewerStatus").hidden=false;}
    try {
      if(!await downloadResumeSnapshot(snapshot || tailoredResumeSnapshot()))return;
      if(tailorContext!==context)return;
      byId("tailorStatus").textContent="PDF downloaded";
      byId("resumeViewerStatus").textContent="PDF downloaded";
    } catch(error) {
      if(tailorContext!==context)return;
      byId("tailorStatus").textContent="Draft ready for review";
      byId("resumeViewerStatus").hidden=true;
      errorAt(resumeViewerContext ? "resumeViewerError" : "tailorError",error.message);
    } finally {
      context.exporting=false;
      tailorActionControls(false);
      byId("downloadViewedResume").disabled=false;
    }
  }
  byId("viewTailoredResume").addEventListener("click",async()=>{
    if(!tailorContext?.draft || tailorContext.saving || tailorContext.exporting)return;
    try {await showResumeViewer(tailoredResumeSnapshot());}
    catch(error) {errorAt("tailorError",error.message);}
  });
  byId("downloadTailoredResume").addEventListener("click",()=>downloadTailoredResume());
  byId("tailorResumeForm").addEventListener("submit", async event => {
    event.preventDefault();
    const context = tailorContext;
    if (!context?.draft || context.saving || context.exporting) return;
    const tailoring = readTailoring(context);
    context.saving = true;
    tailorActionControls(true);
    errorAt("tailorError");
    try {
      const saved=await api(`/api/customers/${context.id}/resume-versions`, {method:"POST", body:JSON.stringify({name:byId("tailorVersionName").value.trim(), expectedRevision:context.draft.sourceRevision,expectedResumeFileKey:context.draft.sourceResumeFileKey || "", tailoring})});
      if (tailorContext !== context) return;
      await openCustomer(context.id);
      if(activeCustomer?.id===context.id && activeCustomer.resumeVersionId===saved.customer.resumeVersionId)await openResumeViewer();
      showToast("New resume version saved. Your original is unchanged.");
    } catch (error) {
      if (tailorContext === context) errorAt("tailorError", error.message);
    } finally {
      context.saving = false;
      tailorActionControls(false);
    }
  });
  async function onSignedIn(result) {
    lastInteraction = Date.now();
    user = result.user;
    csrf = result.csrfToken;
    customers = result.customers;
    byId("accountName").textContent = user.name;
    byId("accountRole").textContent = user.role === "business" ? user.isAdmin ? "Admin" : "Employee" : "Customer";
    byId("teamAccountsBtn").hidden = !user.isAdmin;
    byId("businessAdminBtn").hidden = !user.isAdmin;
    byId("billingBtn").hidden = user.role!=="customer";
    byId("ownerStatsBtn").hidden = !user.isOwner;
    byId("accountControls").hidden = false;
    byId("authPassword").value = "";
    if (user.role === "business") {
      const selected = stored(selectionKey());
      if (customers.some(customer => customer.id === selected)) await openCustomer(selected);
      else if(user.isAdmin)await adminOperations.show();
      else { renderDirectory(); showView("businessView"); }
    } else {
      await openCustomer(customers[0].id);
    }
  }
  window.portal = {
    tailorResume:startTailor,
    customerId: () => activeCustomer?.id || "",
    resumeVersionId: () => activeCustomer?.resumeVersionId || "default",
    profileRevision: () => activeCustomer?.revision ?? null,
    securityHeaders: () => ({ "X-CSRF-Token": csrf }),
    queueProfileSave,
    async saveResumeFile(file) {
      if (!activeCustomer) throw new Error("Select a customer first.");
      const id = activeCustomer.id, versionId = activeCustomer.resumeVersionId;
      const saved=await api(`/api/customers/${id}/resume-file/${encodeURIComponent(versionId)}`, {
        method:"PUT", body:file,
        headers:{"Content-Type":"application/octet-stream", "X-Resume-Name":encodeURIComponent(file.name)}
      });
      if(activeCustomer?.id===id && activeCustomer.resumeVersionId===versionId)activeCustomer.uploadedResume=saved.uploadedResume;
    },
    async saveProfile(profile) {
      const state=saveState;
      if (!activeCustomer || !state) throw new Error("Select a customer first.");
      queueProfileSave(profile);
      await flushProfile();
      if(saveState!==state || activeCustomer?.id!==state.id) throw new Error("Customer changed while saving. Retry the search.");
      return {profile:JSON.parse(state.saved),revision:state.revision};
    },
    async saveJobState(job, changes) {
      if (!activeCustomer) throw new Error("Select a customer first.");
      const id = activeCustomer.id;
      let result;
      try {result = await api(`/api/customers/${id}/jobs`, { method:"PUT", body:JSON.stringify({ job:{...job,resumeVersionId:activeCustomer.resumeVersionId}, ...changes }) });}
      catch(error){if(error.status===409 && activeCustomer?.id===id)await loadHistory(id).catch(()=>{});throw error;}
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
  let ownerAccountPage=1,pendingOwnerAccount=null,ownerDirectoryRequest=0;
  async function loadOwnerAccounts() {
    if(!user?.isOwner)return;
    const accountId=user.id,requestId=++ownerDirectoryRequest;
    const profiles=byId("ownerDirectoryScope").value==="profiles";
    const result=await api(`/api/owner/accounts?${new URLSearchParams({q:byId("ownerAccountSearch").value,page:String(ownerAccountPage),view:profiles?"profiles":"accounts"})}`);
    if(!user?.isOwner || user.id!==accountId || requestId!==ownerDirectoryRequest)return;
    byId("ownerAccountsCount").textContent=`${result.total} ${profiles?"customer profiles":"login accounts"}`;
    byId("ownerProfileNote").hidden=!profiles;
    byId("ownerAccountsPage").textContent=`Page ${result.page} of ${Math.max(1,Math.ceil(result.total/result.pageSize))}`;
    byId("ownerAccountsPrev").disabled=result.page<=1;
    byId("ownerAccountsNext").disabled=result.page*result.pageSize>=result.total;
    const kind=account=>account.kind==="profile"?"Customer profile":account.kind==="employee"?"Business employee":account.kind==="business"?"Business admin":"Customer";
    byId("ownerAccountRows").innerHTML=result.accounts.length?result.accounts.map(account=>`<tr><td><strong>${safe(account.name)}</strong><span>${safe(account.email)}</span>${account.isOwner?"<small>Platform owner</small>":""}</td><td>${kind(account)}</td><td>${account.businessEmail?`<span>${safe(account.businessName)}</span><span>${safe(account.businessEmail)}</span>`:account.kind==="business"?`${account.employees} active employees`:"-"}</td><td>${account.active?"Active":"Removed"}</td><td>${account.canRemove || account.canRestore?`<button class="icon-button" type="button" data-owner-account="${safe(account.id)}" title="${account.active?"Remove":"Restore"} ${safe(account.email)}" aria-label="${account.active?"Remove":"Restore"} ${safe(account.email)}"><i data-lucide="${account.active?"user-x":"rotate-ccw"}"></i></button>`:"-"}</td></tr>`).join(""):"<tr><td colspan=\"5\">No accounts found.</td></tr>";
    byId("ownerAccountRows").querySelectorAll("[data-owner-account]").forEach(button=>button.addEventListener("click",()=>{
      pendingOwnerAccount=result.accounts.find(account=>account.id===button.dataset.ownerAccount);
      const removing=pendingOwnerAccount.active;
      byId("ownerAccountDialogHeading").textContent=removing?"Remove account?":"Restore account?";
      byId("ownerAccountTarget").textContent=`${pendingOwnerAccount.name} · ${pendingOwnerAccount.email}`;
      byId("ownerAccountWarning").textContent=removing?`Access and active sessions will be revoked.${pendingOwnerAccount.kind==="business"?` All ${pendingOwnerAccount.employees} active employees will also lose access.`:""}${pendingOwnerAccount.kind==="customer"?" Any unresolved Razorpay subscription will be cancelled first. No refund is issued.":""} Records and history are retained.`:"Login access will be restored. Employee accounts must be restored individually. Cancelled subscriptions will not restart.";
      byId("confirmOwnerAccountAction").textContent=removing?"Remove account":"Restore account";
      byId("ownerActionPassword").value="";errorAt("ownerActionError");byId("ownerAccountDialog").showModal();
    }));
    byId("ownerAccountHistory").innerHTML=result.history.length?result.history.map(item=>`<p><strong>${safe(item.actor_email)}</strong> ${safe(item.action)} ${safe(item.target_email)} · ${item.affected} account(s)<time>${safe(new Date(item.created_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"}))} IST</time></p>`).join(""):"<p class=\"muted\">No account changes recorded.</p>";
    renderIcons();
  }
  async function refreshOwnerAccounts() {
    try{errorAt("ownerAccountsError");await loadOwnerAccounts();}catch(error){errorAt("ownerAccountsError",error.message);}
  }
  byId("ownerDirectoryBtn").addEventListener("click",()=>{if(!user?.isOwner)return;showView("ownerAccountsView");refreshOwnerAccounts();});
  byId("ownerAccountsBackBtn").addEventListener("click",()=>{showView("ownerView");loadOwnerStatistics().catch(error=>errorAt("ownerError",error.message));});
  byId("ownerAccountSearchForm").addEventListener("submit",event=>{event.preventDefault();ownerAccountPage=1;refreshOwnerAccounts();});
  byId("ownerDirectoryScope").addEventListener("change",()=>{ownerAccountPage=1;refreshOwnerAccounts();});
  byId("refreshOwnerAccountsBtn").addEventListener("click",refreshOwnerAccounts);
  byId("ownerAccountsPrev").addEventListener("click",()=>{ownerAccountPage=Math.max(1,ownerAccountPage-1);refreshOwnerAccounts();});
  byId("ownerAccountsNext").addEventListener("click",()=>{ownerAccountPage+=1;refreshOwnerAccounts();});
  byId("cancelOwnerAccountAction").addEventListener("click",()=>byId("ownerAccountDialog").close());
  byId("ownerAccountDialog").addEventListener("close",()=>{byId("ownerActionPassword").value="";pendingOwnerAccount=null;});
  byId("ownerAccountActionForm").addEventListener("submit",async event=>{
    event.preventDefault();if(!pendingOwnerAccount || !user?.isOwner)return;
    const account=pendingOwnerAccount,accountId=user.id;
    byId("confirmOwnerAccountAction").disabled=true;errorAt("ownerActionError");
    try {
      await api(`/api/owner/accounts/${encodeURIComponent(account.id)}/${account.active?"remove":"restore"}`,{method:"POST",body:JSON.stringify({email:account.email,password:byId("ownerActionPassword").value})});
      if(user?.id!==accountId)return;
      byId("ownerAccountDialog").close();await refreshOwnerAccounts();
    }catch(error){errorAt("ownerActionError",error.message);byId("ownerActionPassword").value="";}
    finally{byId("confirmOwnerAccountAction").disabled=false;}
  });
  async function loadOwnerStatistics() {
    if(!user?.isOwner)return;
    const accountId=user.id;
    const result=await api("/api/owner/statistics");
    if(!user?.isOwner || user.id!==accountId)return;
    const number=value=>new Intl.NumberFormat("en-IN").format(value);
    const money=value=>new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:0}).format(value/100);
    const metrics=items=>`<dl class="owner-metrics">${items.map(([label,value])=>`<div><dt>${safe(label)}</dt><dd>${safe(value)}</dd></div>`).join("")}</dl>`;
    const peak=Math.max(1,...result.searches.map(day=>day.total));
    byId("ownerUpdated").textContent=`Updated ${new Date(result.generatedAt).toLocaleString("en-IN",{timeZone:result.timeZone})} IST`;
    byId("ownerStatistics").innerHTML=`
      <section class="owner-section"><h2>Accounts</h2>${metrics([["Customer accounts",number(result.accounts.customers)],["Businesses",number(result.accounts.businesses)],["Employees",number(result.accounts.employees)],["Customer profiles",number(result.accounts.profiles)],["Resume versions",number(result.accounts.resumes)]])}</section>
      <section class="owner-section"><h2>Subscriptions &amp; payments</h2><p class="muted">${result.paymentMode==="test"?"Razorpay currently in test mode":result.paymentMode==="live"?"Razorpay currently in live mode":"Razorpay not configured"}</p>${metrics([["Customers with paid access",number(result.subscriptions.activeCustomers)],...result.subscriptions.plans.map(plan=>[`${plan.name} paid access`,number(plan.active)]),["Verified captured payments",money(result.money.captured)],["Refunded / disputed",money(result.money.revoked)]])}<p class="muted owner-note">All-time verified charges, before fees and taxes; not bank settlements. Historical test and live charges are not separated. Cancelled renewals retain paid access until expiry.</p></section>
      <section class="owner-section"><div class="owner-section-heading"><h2>Customer searches</h2><strong>${number(result.searches.at(-1).total)} today</strong></div><p class="muted">Last 14 days · India time · Successful fetched batches and in-progress reservations</p><div class="owner-search-history"><table><thead><tr><th scope="col">Date</th><th scope="col">Searches</th><th scope="col">Volume</th></tr></thead><tbody>${result.searches.map(day=>`<tr><th scope="row">${safe(day.day)}</th><td>${number(day.total)}</td><td><meter min="0" max="${peak}" value="${day.total}" aria-label="${safe(day.day)} search volume">${number(day.total)}</meter></td></tr>`).join("")}</tbody></table></div></section>
      <section class="owner-section"><h2>Job activity</h2>${metrics([["Saved postings",number(result.activity.saved)],["Viewed postings",number(result.activity.viewed)],["Currently marked applied",number(result.activity.applied)],["Cached AI assessments",number(result.activity.cachedAssessments)]])}<p class="muted owner-note">Posting totals are per customer. AI cache size is not an API call count. Provider request counts and compute costs are not tracked yet.</p></section>`;
  }
  byId("ownerStatsBtn").addEventListener("click",async()=>{
    if(!user?.isOwner)return;
    try{await flushProfile();showView("ownerView");errorAt("ownerError");await loadOwnerStatistics();}catch(error){errorAt("ownerError",error.message);}
  });
  byId("refreshOwnerBtn").addEventListener("click",async()=>{
    byId("refreshOwnerBtn").disabled=true;
    try{errorAt("ownerError");await loadOwnerStatistics();}catch(error){errorAt("ownerError",error.message);}finally{byId("refreshOwnerBtn").disabled=false;}
  });
  byId("ownerBackBtn").addEventListener("click",()=>showView(user?.role==="business" && !activeCustomer?"businessView":"workspaceView"));
  async function loadBilling() {
    if(user?.role!=="customer")return;
    const accountId=user.id;
    const result=await api("/api/billing");
    if(user?.role!=="customer" || user.id!==accountId)return;
    const subscription=result.subscription;
    const plan=result.plans.find(plan=>plan.key===subscription?.planKey);
    const pending=subscription && !["cancelled","completed","expired"].includes(subscription.status);
    byId("billingStatus").textContent=result.active?`${plan?.name || "Customer"} plan active`:pending?["created","authenticated"].includes(subscription.status)?"Payment or subscription confirmation pending":"Subscription needs attention":"No active subscription";
    byId("billingUsage").textContent=result.active?`${result.usage.used} of ${result.usage.limit} searches used today · ${result.usage.remaining} remaining`:"Choose a plan to search for jobs.";
    byId("billingExpiry").textContent=result.active?`Paid access until ${new Date(subscription.paidUntil).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"})}${subscription.status==="cancel_scheduled" || subscription.status==="cancelled"?" · Renewal cancelled":""}`:"";
    byId("billingNotice").textContent=result.configured?(result.testMode?"Razorpay test mode. No real money is collected.":"Payments are completed securely on Razorpay. Activation may take a moment after payment."):"Payments are not available yet. Please contact support.";
    byId("continuePayment").hidden=!subscription?.checkoutUrl;
    if(subscription?.checkoutUrl)byId("continuePayment").href=subscription.checkoutUrl;
    byId("cancelBillingBtn").hidden=!subscription || ["cancel_scheduled","cancelled","expired","completed"].includes(subscription.status);
    byId("billingPlans").innerHTML=result.plans.map(plan=>`<article class="billing-plan"><h2>${safe(plan.name)}</h2><div class="billing-price">&#8377;${plan.amount/100}<span> / month</span></div><p>${plan.daily} searches per day</p><button class="primary" type="button" data-subscribe-plan="${safe(plan.key)}" ${!result.configured || result.active || pending?"disabled":""}><i data-lucide="credit-card"></i>${result.active && subscription.planKey===plan.key?"Current plan":"Subscribe"}</button></article>`).join("");
    byId("billingPlans").querySelectorAll("[data-subscribe-plan]").forEach(button=>button.addEventListener("click",async()=>{
      button.disabled=true;errorAt("billingError");
      try {await api("/api/billing/checkout",{method:"POST",body:JSON.stringify({plan:button.dataset.subscribePlan})});await loadBilling();}
      catch(error){errorAt("billingError",error.message);button.disabled=false;}
    }));
    renderIcons();
  }
  byId("billingBtn").addEventListener("click",async()=>{
    if(user?.role!=="customer")return;
    try {await flushProfile();showView("billingView");errorAt("billingError");await loadBilling();}catch(error){errorAt("billingError",error.message);}
  });
  byId("refreshBillingBtn").addEventListener("click",async()=>{
    byId("refreshBillingBtn").disabled=true;
    try{errorAt("billingError");await loadBilling();}catch(error){errorAt("billingError",error.message);}finally{byId("refreshBillingBtn").disabled=false;}
  });
  byId("billingBackBtn").addEventListener("click",()=>showView("workspaceView"));
  byId("cancelBillingBtn").addEventListener("click",()=>{errorAt("cancelBillingError");byId("cancelBillingDialog").showModal();});
  byId("keepBillingBtn").addEventListener("click",()=>byId("cancelBillingDialog").close());
  byId("confirmCancelBillingBtn").addEventListener("click",async()=>{
    byId("confirmCancelBillingBtn").disabled=true;
    try{await api("/api/billing/cancel",{method:"POST",body:"{}"});byId("cancelBillingDialog").close();await loadBilling();}
    catch(error){errorAt("cancelBillingError",error.message);}finally{byId("confirmCancelBillingBtn").disabled=false;}
  });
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
        method: "POST", body: JSON.stringify({ name: byId("authName").value, region: byId("authRegion").value, email: byId("authEmail").value, password: byId("authPassword").value, ...(registration?{role:role()}:{}) })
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
  for (const id of ["customerProfileFilter", "customerSort"]) byId(id).addEventListener("change", renderDirectory);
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
      const result = await api("/api/customers", { method: "POST", body: JSON.stringify({ name: byId("newCustomerName").value, email: byId("newCustomerEmail").value, mobile:byId("newCustomerMobile").value, region: byId("newCustomerRegion").value }) });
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
    if (saveState && activeCustomer) queueProfileSave(window.resumeWorkspace.read());
    const state = saveState;
    if (!state || state.latest === state.saved) return;
    const body = JSON.stringify({ profile: JSON.parse(state.latest), expectedRevision: state.revision, expectedResumeVersionId:state.versionId });
    if (new Blob([body]).size < 60000) {
      fetch(`/api/customers/${state.id}`, { method: "PUT", credentials: "same-origin", keepalive: true, headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, body }).catch(() => {});
    }
  });
  window.addEventListener("beforeunload", event => {
    if (saveState && activeCustomer) queueProfileSave(window.resumeWorkspace.read());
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
