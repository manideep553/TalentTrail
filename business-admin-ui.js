window.createBusinessAdminUI = ({api,getUser,showView,openCustomer,showDirectory,flushProfile}) => {
  const $=id=>document.getElementById(id);
  const safe=value=>String(value ?? "").replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const date=value=>value?new Date(value).toLocaleString():"No recorded work";
  const icons=()=>window.lucide?.createIcons();
  const message=(id,text="")=>{ $(id).textContent=text;$(id).hidden=!text; };
  let data=null,selected=new Set(),visible=[],tab="attention",taskCustomer=null,reportCustomer=null,report=null,importFile=null,generation=0;
  const checked=id=>[...$(id).querySelectorAll("input:checked")].map(input=>input.value);
  function employeeChoices(id) {
    $(id).innerHTML=data.employees.filter(person=>person.active).map(person=>`<label><input type="checkbox" value="${safe(person.id)}"><span>${safe(person.name)}<small>${safe(person.email)}</small></span></label>`).join("") || '<p class="muted">No active employees.</p>';
  }
  function setTab(next) {
    tab=next;
    for(const [name,id] of [["attention","adminAttentionPanel"],["team","adminTeamPanel"],["import","adminImportPanel"]])$(id).hidden=name!==tab;
    document.querySelectorAll("[data-admin-tab]").forEach(button=>{if(button.dataset.adminTab===tab)button.setAttribute("aria-current","page");else button.removeAttribute("aria-current");});
  }
  function selections() {
    $("adminSelectedCount").textContent=selected.size;$("adminBulkBtn").disabled=!selected.size;
    $("adminSelectAll").checked=!!visible.length && visible.every(customer=>selected.has(customer.id));
    $("adminSelectAll").indeterminate=visible.some(customer=>selected.has(customer.id)) && !$("adminSelectAll").checked;
  }
  function renderCustomers() {
    if(!data)return;
    const query=$("adminCustomerSearch").value.trim().toLowerCase(),phone=/^[+\d\s().-]+$/.test(query)?query.replace(/\D/g,""):"";
    const filter=$("adminAttentionFilter").value,employee=$("adminEmployeeFilter").value;
    visible=data.customers.filter(customer=>([customer.name,customer.email,customer.mobile].join(" ").toLowerCase().includes(query) || (phone && customer.mobile.replace(/\D/g,"").includes(phone)))
      && (!employee || customer.assignments.some(person=>person.id===employee))
      && (filter==="all" || (filter==="attention" && customer.needsAttention) || (filter==="overdue" && customer.overdue) || (filter==="stale" && customer.stale) || (filter==="missing" && customer.missing.length) || (filter==="unassigned" && !customer.assignments.length)));
    $("adminCustomerRows").innerHTML=visible.map(customer=>`<tr><td><input type="checkbox" data-admin-select="${safe(customer.id)}" aria-label="Select ${safe(customer.name)}" ${selected.has(customer.id)?"checked":""}></td><td><strong>${safe(customer.name)}</strong><small>${safe(customer.email)}</small><small>${safe(customer.mobile)}</small></td><td>${customer.assignments.map(person=>safe(person.name)).join(", ") || "Unassigned"}</td><td>${[customer.overdue?`${customer.overdue} overdue follow-up${customer.overdue===1?"":"s"}`:"",customer.stale?"No recent work":"",customer.missing.length?`Missing: ${customer.missing.join(", ")}`:""].filter(Boolean).map(item=>`<span class="admin-attention">${safe(item)}</span>`).join("") || "Up to date"}</td><td>${safe(date(customer.lastWorkedAt))}</td><td>${customer.submitted}</td><td><div class="admin-actions"><button class="icon-button" type="button" data-admin-open="${safe(customer.id)}" title="Open profile" aria-label="Open ${safe(customer.name)} profile"><i data-lucide="arrow-up-right"></i></button><button class="icon-button" type="button" data-admin-followup="${safe(customer.id)}" title="Follow-ups" aria-label="Follow-ups for ${safe(customer.name)}"><i data-lucide="calendar-clock"></i></button><button class="icon-button" type="button" data-admin-report="${safe(customer.id)}" title="Weekly report" aria-label="Weekly report for ${safe(customer.name)}"><i data-lucide="file-chart-column"></i></button></div></td></tr>`).join("") || '<tr><td colspan="7">No customers match these filters.</td></tr>';
    selections();icons();
  }
  function render() {
    $("adminUpdated").textContent=`Updated ${date(data.generatedAt)}`;
    const metrics=[["Customers",data.customers.length],["Need attention",data.customers.filter(c=>c.needsAttention).length],["Overdue follow-ups",data.customers.reduce((sum,c)=>sum+c.overdue,0)],["Marked submitted",data.customers.reduce((sum,c)=>sum+c.submitted,0)]];
    $("adminMetrics").innerHTML=metrics.map(([label,count])=>`<div><span>${label}</span><strong>${count}</strong></div>`).join("");
    const filter=$("adminEmployeeFilter").value;
    $("adminEmployeeFilter").innerHTML='<option value="">All employees</option>'+data.employees.filter(e=>e.active).map(e=>`<option value="${safe(e.id)}">${safe(e.name)}</option>`).join("");
    $("adminEmployeeFilter").value=filter;
    selected=new Set([...selected].filter(id=>data.customers.some(c=>c.id===id)));
    $("adminEmployeeRows").innerHTML=data.employees.map(employee=>`<tr><td><strong>${safe(employee.name)}</strong><small>${safe(employee.email)}</small>${employee.active?"":"<small>Access revoked</small>"}</td><td>${employee.assigned}</td><td>${employee.attention}</td><td>${employee.weeklySubmitted}</td><td>${employee.used}${employee.pending?` (${employee.pending} pending)`:""}</td><td>${employee.cacheHits}</td><td>${employee.active?`<form class="admin-limit-form" data-admin-limit="${safe(employee.id)}"><input type="number" min="0" max="10000" step="1" value="${employee.dailyLimit ?? ""}" placeholder="Unlimited" aria-label="Daily allowance for ${safe(employee.name)}"><button class="icon-button" type="submit" title="Save allowance" aria-label="Save allowance for ${safe(employee.name)}"><i data-lucide="save"></i></button></form>`:"-"}</td></tr>`).join("") || '<tr><td colspan="7">No employees yet. Add employee accounts from the team menu.</td></tr>';
    const usage=data.searchUsage;
    $("adminUsageTotals").textContent=`Business totals today (India time, including admins): ${usage.done || 0} fresh batches completed, ${usage.pending || 0} pending, ${usage.cached || 0} cache hits, ${usage.failed || 0} failed. A batch can contain multiple provider requests.`;
    renderCustomers();setTab(tab);icons();
  }
  async function refresh() {
    const account=getUser()?.id,revision=generation;
    const result=await api("/api/business/dashboard");
    if(getUser()?.id!==account || generation!==revision)return false;
    data=result;render();return true;
  }
  async function show() {
    if(!getUser()?.isAdmin)return;
    await flushProfile();showView("businessAdminView");message("adminError");
    $("adminRefreshBtn").disabled=true;
    try{if(await refresh())employeeChoices("adminImportEmployees");}catch(error){message("adminError",error.message);}finally{$("adminRefreshBtn").disabled=false;}
  }
  function renderFollowups() {
    const customer=data?.customers.find(item=>item.id===taskCustomer);if(!customer)return;
    $("adminFollowupCustomer").textContent=customer.name;
    $("adminFollowupList").innerHTML=customer.followups.map(task=>`<label class="admin-followup"><input type="checkbox" data-admin-task="${safe(task.id)}" ${task.completedAt?"checked":""}><span>${safe(task.note)}<small>${safe(task.ownerName)}${task.ownerDisabled?" (access revoked)":""} · ${safe(date(task.dueAt))}${!task.completedAt && Date.parse(task.dueAt)<Date.now()?" · Overdue":""}</small></span></label>`).join("") || '<p class="muted">No follow-ups yet.</p>';
    const user=getUser();
    $("adminFollowupOwner").innerHTML=[{id:user.id,name:`${user.name} (admin)`},...customer.assignments].map(person=>`<option value="${safe(person.id)}">${safe(person.name)}</option>`).join("");
  }
  async function generateReport() {
    const id=reportCustomer,revision=generation;
    report=null;$("adminReportDownload").disabled=true;$("adminReportContent").textContent="Loading report...";message("adminReportError");
    try {
      const week=$("adminReportWeek").value;
      const result=await api(`/api/business/customers/${encodeURIComponent(id)}/report${week?`?week=${encodeURIComponent(week)}`:""}`);
      if(id!==reportCustomer || revision!==generation)return;
      report=result;
      $("adminReportContent").innerHTML=`<h3>${safe(result.customer.name)}</h3><p>${safe(result.customer.email)}</p><p>${safe(date(result.from))} to ${safe(date(result.to))}</p><dl class="admin-report-totals"><div><dt>Marked submitted</dt><dd>${result.applications.length}</dd></div><div><dt>Postings opened</dt><dd>${result.opened}</dd></div><div><dt>Search batches</dt><dd>${result.work.search || 0}</dd></div></dl><p>Last worked: ${safe(date(result.lastWorkedAt))}</p><p>Missing details: ${safe(result.missing.join(", ") || "None")}</p><h3>Applications marked as submitted</h3>${result.applications.map(item=>`<div class="admin-report-item"><strong>${safe(item.title)}</strong><p>${safe(item.company)} · ${safe(item.appliedName)} · ${safe(date(item.appliedAt))}</p></div>`).join("") || '<p class="muted">None recorded in this period.</p>'}<h3>Follow-ups</h3>${result.followups.map(task=>`<p>${safe(task.note)}<small>${safe(task.ownerName)} · ${safe(date(task.dueAt))} · ${task.completedAt?"Completed":"Open"}</small></p>`).join("") || '<p class="muted">No follow-ups.</p>'}<p class="muted admin-caption">Submissions are manually recorded by your team. Historical reports reflect current records. Missing details and last worked are current.</p>`;
      $("adminReportDownload").disabled=false;
    }catch(error){$("adminReportContent").textContent="";message("adminReportError",error.message);}
  }
  function download(text,name,type="text/plain") {
    const url=URL.createObjectURL(new Blob([text],{type})),link=document.createElement("a");link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function action(button,fn,errorId="adminError") {
    button.disabled=true;message(errorId);
    try{await fn();}catch(error){message(errorId,error.message);}finally{button.disabled=false;}
  }
  $("businessAdminBtn").addEventListener("click",show);
  $("adminRefreshBtn").addEventListener("click",()=>action($("adminRefreshBtn"),refresh));
  $("adminCustomersBtn").addEventListener("click",()=>action($("adminCustomersBtn"),showDirectory));
  document.querySelectorAll("[data-admin-tab]").forEach(button=>button.addEventListener("click",()=>setTab(button.dataset.adminTab)));
  document.querySelectorAll("[data-admin-close]").forEach(button=>button.addEventListener("click",()=>$(button.dataset.adminClose).close()));
  for(const id of ["adminCustomerSearch","adminAttentionFilter","adminEmployeeFilter"])$(id).addEventListener("input",renderCustomers);
  $("adminSelectAll").addEventListener("change",()=>{for(const customer of visible)if($("adminSelectAll").checked)selected.add(customer.id);else selected.delete(customer.id);renderCustomers();});
  $("adminCustomerRows").addEventListener("change",event=>{const id=event.target.dataset.adminSelect;if(!id)return;if(event.target.checked)selected.add(id);else selected.delete(id);selections();});
  $("adminCustomerRows").addEventListener("click",async event=>{
    const button=event.target.closest("button");if(!button)return;
    if(button.dataset.adminOpen)await action(button,()=>openCustomer(button.dataset.adminOpen));
    if(button.dataset.adminFollowup){taskCustomer=button.dataset.adminFollowup;$("adminFollowupForm").reset();message("adminFollowupError");renderFollowups();$("adminFollowupDialog").showModal();}
    if(button.dataset.adminReport){reportCustomer=button.dataset.adminReport;$("adminReportWeek").value="";$("adminReportDialog").showModal();await generateReport();}
  });
  $("adminBulkBtn").addEventListener("click",()=>{employeeChoices("adminBulkEmployees");$("adminBulkSummary").textContent=`${selected.size} selected customer${selected.size===1?"":"s"}`;$("adminBulkMode").value="add";message("adminBulkError");$("adminBulkDialog").showModal();});
  $("adminBulkForm").addEventListener("submit",event=>{
    event.preventDefault();action(event.submitter,async()=>{
      const employees=checked("adminBulkEmployees"),mode=$("adminBulkMode").value;
      if(!employees.length && mode==="add")throw new Error("Choose at least one employee.");
      if(!employees.length && !window.confirm("Remove all employee assignments from the selected customers?"))return;
      await api("/api/business/assignments",{method:"PUT",body:JSON.stringify({customerIds:[...selected],employeeIds:employees,mode})});
      selected.clear();$("adminBulkDialog").close();await refresh();message("adminNotice","Customer assignments updated.");
    },"adminBulkError");
  });
  $("adminEmployeeRows").addEventListener("submit",event=>{
    event.preventDefault();const form=event.target,id=form.dataset.adminLimit;if(!id)return;
    action(event.submitter,async()=>{const value=form.querySelector("input").value;await api(`/api/business/employees/${encodeURIComponent(id)}/limit`,{method:"PUT",body:JSON.stringify({dailyLimit:value===""?null:Number(value)})});await refresh();message("adminNotice","Search allowance saved.");});
  });
  $("adminFollowupForm").addEventListener("submit",event=>{
    event.preventDefault();action(event.submitter,async()=>{await api(`/api/business/customers/${encodeURIComponent(taskCustomer)}/followups`,{method:"POST",body:JSON.stringify({note:$("adminFollowupNote").value,dueAt:new Date($("adminFollowupDue").value).toISOString(),ownerId:$("adminFollowupOwner").value})});$("adminFollowupForm").reset();await refresh();renderFollowups();},"adminFollowupError");
  });
  $("adminFollowupList").addEventListener("change",event=>{
    const input=event.target;if(!input.dataset.adminTask)return;
    action(input,async()=>{try{await api(`/api/business/customers/${encodeURIComponent(taskCustomer)}/followups/${encodeURIComponent(input.dataset.adminTask)}`,{method:"PUT",body:JSON.stringify({completed:input.checked})});await refresh();renderFollowups();}catch(error){input.checked=!input.checked;throw error;}},"adminFollowupError");
  });
  $("adminReportForm").addEventListener("submit",event=>{event.preventDefault();action(event.submitter,generateReport,"adminReportError");});
  $("adminReportDownload").addEventListener("click",()=>{
    if(!report)return;
    const lines=["TalentTrail weekly progress report",report.customer.name,report.customer.email,`${date(report.from)} to ${date(report.to)}`,"",`Applications marked submitted: ${report.applications.length}`,`Postings opened: ${report.opened}`,`Search batches: ${report.work.search || 0}`,`Last worked: ${date(report.lastWorkedAt)}`,`Missing details: ${report.missing.join(", ") || "None"}`,"","APPLICATIONS",...report.applications.map(job=>`${job.title} | ${job.company} | ${job.appliedName} | ${date(job.appliedAt)}\n${job.url}`),"","FOLLOW-UPS",...report.followups.map(task=>`${task.completedAt?"Completed":"Open"}: ${task.note} | ${task.ownerName} | ${date(task.dueAt)}`),"","Submissions are manually recorded. Historical reports reflect current records. Missing details and last worked are current."];
    download(lines.join("\n"),`weekly-report-${report.customer.name.replace(/[^a-z0-9]/gi,"-")}-${report.from.slice(0,10)}.txt`);
  });
  $("adminTemplateBtn").addEventListener("click",()=>download("Name,Email,Phone,Region\n","customer-import-template.csv","text/csv"));
  $("adminImportFile").addEventListener("change",()=>{importFile=null;$("adminImportPreview").hidden=true;});
  $("adminImportForm").addEventListener("submit",event=>{
    event.preventDefault();action(event.submitter,async()=>{
      const file=$("adminImportFile").files[0];importFile=null;$("adminImportPreview").hidden=true;
      if(!file || file.size>400000)throw new Error("Choose a CSV or XLSX file up to 400 KB.");
      const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(",")[1]);reader.onerror=()=>reject(new Error("Unable to read file."));reader.readAsDataURL(file);});
      const body={name:file.name,file:encoded,employeeIds:checked("adminImportEmployees")};
      const revision=generation,result=await api("/api/business/import",{method:"POST",body:JSON.stringify(body)});if(generation!==revision)return;
      importFile=body;$("adminImportCounts").textContent=`${result.ready} ready to import; ${result.skipped} duplicate or invalid rows will be skipped.`;
      $("adminImportRows").innerHTML=result.rows.map(row=>`<tr><td>${row.row}</td><td>${safe(row.name)}</td><td>${safe(row.email)}</td><td>${safe(row.mobile)}</td><td>${safe(row.error || "Ready")}</td></tr>`).join("");
      $("adminCommitImportBtn").disabled=!result.ready;$("adminImportPreview").hidden=false;
    });
  });
  $("adminCommitImportBtn").addEventListener("click",()=>action($("adminCommitImportBtn"),async()=>{
    if(!importFile)return;
    const result=await api("/api/business/import",{method:"POST",body:JSON.stringify({...importFile,employeeIds:checked("adminImportEmployees"),commit:true})});
    importFile=null;$("adminImportForm").reset();$("adminImportPreview").hidden=true;await refresh();message("adminNotice",`${result.created} customers imported; ${result.skipped} duplicate or invalid rows skipped.`);
  }));
  return {show,reset(){generation++;data=null;selected.clear();taskCustomer=null;reportCustomer=null;report=null;importFile=null;$("businessAdminBtn").hidden=true;for(const id of ["adminMetrics","adminCustomerRows","adminEmployeeRows","adminFollowupList","adminReportContent","adminImportRows","adminImportEmployees","adminBulkEmployees"])$(id).replaceChildren();for(const id of ["adminBulkDialog","adminFollowupDialog","adminReportDialog"])if($(id).open)$(id).close();$("adminImportForm").reset();$("adminImportPreview").hidden=true;message("adminNotice");}};
};
