const { randomUUID, createHash } = require("node:crypto");
const { readImport, checkDuplicates } = require("./customer-import");
const dayKey = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const dayMs = 86400000;
const fail = (status, message) => { throw Object.assign(new Error(message), {status}); };
function stable(value) {
  if (Array.isArray(value)) return value.map(stable).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key=>[key,stable(value[key])]));
  return value;
}
const searchKey = filters => createHash("sha256").update(JSON.stringify(stable(filters))).digest("hex");

function createBusinessAdmin({db, requireUser, customerForUser, readJsonBody, sendJson, now = Date.now}) {
  db.exec(`CREATE TABLE IF NOT EXISTS business_work (
    id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), actor_id TEXT NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS business_work_customer ON business_work(customer_id,created_at);
    CREATE TABLE IF NOT EXISTS business_followups (
    id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), owner_id TEXT NOT NULL REFERENCES users(id),
    note TEXT NOT NULL, due_at TEXT NOT NULL, completed_at TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS employee_search_limits (employee_id TEXT PRIMARY KEY REFERENCES users(id), daily_limit INTEGER);
    CREATE TABLE IF NOT EXISTS business_search_usage (
    id TEXT PRIMARY KEY, business_id TEXT NOT NULL REFERENCES users(id), actor_id TEXT NOT NULL REFERENCES users(id),
    day TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS business_usage_day ON business_search_usage(business_id,day,actor_id);
    CREATE TABLE IF NOT EXISTS business_search_cache (
    business_id TEXT NOT NULL REFERENCES users(id), content_key TEXT NOT NULL, payload TEXT NOT NULL, expires INTEGER NOT NULL,
    PRIMARY KEY(business_id,content_key));`);
  const inFlight = new Map();
  const transaction = fn => { db.exec("BEGIN IMMEDIATE"); try { const result=fn(); db.exec("COMMIT"); return result; } catch(error) {db.exec("ROLLBACK");throw error;} };
  const admin = request => { const user=requireUser(request); if (!user.isAdmin) fail(403,"Business admin access required."); return user; };
  const stamp = () => new Date(now()).toISOString();
  function work(user, customerId, kind) {
    if (user?.role !== "business") return;
    db.prepare("INSERT INTO business_work VALUES(?,?,?,?,?)").run(randomUUID(), customerId, user.id, kind, stamp());
  }
  function employeeIds(user, input) {
    if (!Array.isArray(input) || input.length > 100 || input.some(id=>typeof id !== "string")) fail(400,"Choose valid employees.");
    const ids=[...new Set(input)];
    for (const id of ids) if (!db.prepare("SELECT id FROM users WHERE id=? AND business_owner_id=? AND disabled=0").get(id,user.id)) fail(400,"Employees must be active members of your business.");
    return ids;
  }
  function followups(customerId) {
    return db.prepare(`SELECT f.id,f.note,f.due_at AS dueAt,f.completed_at AS completedAt,f.owner_id AS ownerId,u.name AS ownerName,u.disabled AS ownerDisabled
      FROM business_followups f JOIN users u ON u.id=f.owner_id WHERE customer_id=? ORDER BY f.due_at`).all(customerId);
  }
  function customerSummary(row) {
    const profile=JSON.parse(row.profile);
    const missing=[];
    if (!(profile.summary || "").trim()) missing.push("Summary");
    if (!(profile.technologies || profile.skills || "").trim()) missing.push("Technologies");
    const experiences=profile.experiences || [];
    if (!experiences.length) missing.push("Experience");
    else if (experiences.some(item=>!item.title || !item.company || !item.startDate || !item.details)) missing.push("Experience details");
    const last=db.prepare(`SELECT MAX(at) AS at FROM (
      SELECT created_at AS at FROM business_work WHERE customer_id=?
      UNION ALL SELECT created_at FROM business_activity WHERE customer_id=?
      UNION ALL SELECT updated_at FROM customer_job_records WHERE customer_id=?)`).get(row.id,row.id,row.id).at || null;
    const tasks=followups(row.id), pending=tasks.filter(task=>!task.completedAt);
    const overdue=pending.filter(task=>Date.parse(task.dueAt)<now()).length;
    const stale=!last || Date.parse(last)<now()-7*dayMs;
    const assignments=db.prepare("SELECT u.id,u.name FROM customer_assignments a JOIN users u ON u.id=a.employee_id WHERE a.customer_id=? AND u.disabled=0").all(row.id);
    const submitted=db.prepare("SELECT COUNT(*) AS count FROM customer_job_records WHERE customer_id=? AND status IN ('applied','interview','offer','rejected')").get(row.id).count;
    return {id:row.id,name:row.name,email:row.email,mobile:profile.mobile || "",region:row.region,missing,lastWorkedAt:last,stale,overdue,followups:tasks,assignments,submitted,needsAttention:Boolean(missing.length || stale || overdue || !assignments.length)};
  }
  function dashboard(user) {
    const customers=db.prepare("SELECT * FROM customers WHERE business_id=? ORDER BY name COLLATE NOCASE").all(user.id).map(customerSummary);
    const employees=db.prepare("SELECT id,name,email,disabled FROM users WHERE business_owner_id=? ORDER BY name COLLATE NOCASE").all(user.id).map(employee=>{
      const assigned=customers.filter(customer=>customer.assignments.some(person=>person.id===employee.id));
      const usage=db.prepare("SELECT status,COUNT(*) AS count FROM business_search_usage WHERE actor_id=? AND day=? GROUP BY status").all(employee.id,dayKey(now()));
      const counts=Object.fromEntries(usage.map(item=>[item.status,item.count]));
      const limit=db.prepare("SELECT daily_limit FROM employee_search_limits WHERE employee_id=?").get(employee.id)?.daily_limit ?? null;
      const weeklySubmitted=db.prepare("SELECT COUNT(*) AS count FROM customer_job_records r JOIN customers c ON c.id=r.customer_id WHERE c.business_id=? AND r.applied_by=? AND r.applied_at>=? AND r.status IN ('applied','interview','offer','rejected')").get(user.id,employee.id,new Date(now()-7*dayMs).toISOString()).count;
      return {...employee,active:!employee.disabled,assigned:assigned.length,attention:assigned.filter(c=>c.needsAttention).length,weeklySubmitted,dailyLimit:limit,used:(counts.done || 0)+(counts.pending || 0),pending:counts.pending || 0,cacheHits:counts.cached || 0,failed:counts.failed || 0};
    });
    const totals=db.prepare("SELECT status,COUNT(*) AS count FROM business_search_usage WHERE business_id=? AND day=? GROUP BY status").all(user.id,dayKey(now()));
    return {ok:true,generatedAt:stamp(),day:dayKey(now()),customers,employees,searchUsage:Object.fromEntries(totals.map(row=>[row.status,row.count]))};
  }
  function weeklyReport(user,id,week) {
    const customer=customerForUser(user,id);
    let end=now(),start=end-7*dayMs;
    if(week) {
      if(!/^\d{4}-\d{2}-\d{2}$/.test(week) || !Number.isFinite(Date.parse(week)) || new Date(week).toISOString().slice(0,10)!==week)fail(400,"Choose a valid report start date.");
      start=Date.parse(`${week}T00:00:00+05:30`);end=start+7*dayMs;
    }
    const from=new Date(start).toISOString(),to=new Date(end).toISOString();
    const summary=customerSummary(customer);
    const applications=db.prepare(`SELECT r.job,r.applied_at AS appliedAt,r.applied_name AS appliedName,r.status FROM customer_job_records r
      WHERE r.customer_id=? AND r.applied_at>=? AND r.applied_at<? AND r.status IN ('applied','interview','offer','rejected') ORDER BY r.applied_at DESC`).all(id,from,to).map(row=>{const job=JSON.parse(row.job);return {title:job.title,company:job.company,url:job.url,appliedAt:row.appliedAt,appliedName:row.appliedName};});
    const workCounts=db.prepare("SELECT kind,COUNT(*) AS count FROM business_work WHERE customer_id=? AND created_at>=? AND created_at<? GROUP BY kind").all(id,from,to);
    const opened=db.prepare("SELECT COUNT(DISTINCT url) AS count FROM application_opens WHERE customer_id=? AND opened_at>=? AND opened_at<?").get(id,from,to).count;
    return {ok:true,customer:{id:summary.id,name:summary.name,email:summary.email,region:summary.region},from,to,generatedAt:stamp(),applications,opened,work:Object.fromEntries(workCounts.map(row=>[row.kind,row.count])),missing:summary.missing,lastWorkedAt:summary.lastWorkedAt,followups:summary.followups.filter(task=>!task.completedAt || (task.completedAt>=from && task.completedAt<to))};
  }
  async function route(request,response,pathname) {
    let user=admin(request);
    if (pathname==="/api/business/dashboard" && request.method==="GET") return sendJson(response,200,dashboard(user));
    const report=pathname.match(/^\/api\/business\/customers\/([^/]+)\/report$/);
    if(report && request.method==="GET") return sendJson(response,200,weeklyReport(user,report[1],new URL(request.url,"http://localhost").searchParams.get("week")));
    if(!["POST","PUT"].includes(request.method))fail(405,"Method not allowed.");
    const body=await readJsonBody(request);
    user=admin(request);
    if(pathname==="/api/business/import" && request.method==="POST") {
      const rows=await readImport(body);
      user=admin(request);
      const result=transaction(()=>{
        const employees=employeeIds(user,body.employeeIds || []);
        const existing=db.prepare("SELECT name,email,profile FROM customers WHERE business_id=?").all(user.id).map(row=>({...row,mobile:JSON.parse(row.profile).mobile || ""}));
        const checked=checkDuplicates(rows,existing), valid=checked.filter(row=>!row.error);
        if(body.commit===true)for(const row of valid) {
          const id=randomUUID(),profile={fullName:row.name,email:row.email,mobile:row.mobile,profileRegion:row.region};
          db.prepare("INSERT INTO customers(id,business_id,user_id,name,email,region,profile) VALUES(?,?,NULL,?,?,?,?)").run(id,user.id,row.name,row.email,row.region,JSON.stringify(profile));
          for(const employeeId of employees)db.prepare("INSERT INTO customer_assignments VALUES(?,?)").run(id,employeeId);
        }
        return {ok:true,rows:checked,ready:valid.length,skipped:checked.length-valid.length,created:body.commit===true?valid.length:0};
      });
      return sendJson(response,200,result);
    }
    if(pathname==="/api/business/assignments" && request.method==="PUT") {
      if(!Array.isArray(body.customerIds) || !body.customerIds.length || body.customerIds.length>500 || body.customerIds.some(id=>typeof id!=="string"))fail(400,"Choose between 1 and 500 customers.");
      if(!["add","replace"].includes(body.mode))fail(400,"Choose add or replace assignments.");
      transaction(()=>{
        const employees=employeeIds(user,body.employeeIds), ids=[...new Set(body.customerIds)];
        for(const id of ids)customerForUser(user,id);
        for(const id of ids) {
          if(body.mode==="replace")db.prepare("DELETE FROM customer_assignments WHERE customer_id=?").run(id);
          for(const employeeId of employees)db.prepare("INSERT OR IGNORE INTO customer_assignments VALUES(?,?)").run(id,employeeId);
        }
      });
      return sendJson(response,200,{ok:true});
    }
    const limit=pathname.match(/^\/api\/business\/employees\/([^/]+)\/limit$/);
    if(limit && request.method==="PUT") {
      employeeIds(user,[limit[1]]);
      if(body.dailyLimit!==null && (!Number.isInteger(body.dailyLimit) || body.dailyLimit<0 || body.dailyLimit>10000))fail(400,"Use a daily allowance from 0 to 10000, or leave it unlimited.");
      db.prepare("INSERT INTO employee_search_limits VALUES(?,?) ON CONFLICT(employee_id) DO UPDATE SET daily_limit=excluded.daily_limit").run(limit[1],body.dailyLimit);
      return sendJson(response,200,{ok:true});
    }
    const employeeCustomers=pathname.match(/^\/api\/business\/employees\/([^/]+)\/customers$/);
    if(employeeCustomers && request.method==="PUT") {
      employeeIds(user,[employeeCustomers[1]]);
      if(!Array.isArray(body.customerIds) || body.customerIds.length>500 || body.customerIds.some(id=>typeof id!=="string"))fail(400,"Choose up to 500 customers.");
      transaction(()=>{
        const ids=[...new Set(body.customerIds)];
        for(const id of ids)customerForUser(user,id);
        db.prepare("DELETE FROM customer_assignments WHERE employee_id=?").run(employeeCustomers[1]);
        for(const id of ids)db.prepare("INSERT INTO customer_assignments VALUES(?,?)").run(id,employeeCustomers[1]);
      });
      return sendJson(response,200,{ok:true});
    }
    const taskPath=pathname.match(/^\/api\/business\/customers\/([^/]+)\/followups(?:\/([^/]+))?$/);
    if(taskPath) {
      const customer=customerForUser(user,taskPath[1]);
      if(!taskPath[2] && request.method==="POST") {
        if(typeof body.note!=="string" || !body.note.trim() || body.note.length>2000)fail(400,"Add follow-up details up to 2000 characters.");
        const due=Date.parse(body.dueAt);
        if(!Number.isFinite(due))fail(400,"Choose a follow-up date and time.");
        if(body.ownerId!==user.id) {
          employeeIds(user,[body.ownerId]);
          if(!db.prepare("SELECT 1 FROM customer_assignments WHERE customer_id=? AND employee_id=?").get(customer.id,body.ownerId))fail(400,"Assign this customer to the employee before assigning a follow-up.");
        }
        db.prepare("INSERT INTO business_followups VALUES(?,?,?,?,?,NULL,?)").run(randomUUID(),customer.id,body.ownerId,body.note.trim(),new Date(due).toISOString(),stamp());
      } else if(taskPath[2] && request.method==="PUT") {
        if(typeof body.completed!=="boolean")fail(400,"Choose a valid follow-up status.");
        const task=db.prepare("SELECT * FROM business_followups WHERE id=? AND customer_id=?").get(taskPath[2],customer.id);
        if(!task)fail(404,"Follow-up not found.");
        transaction(()=>{
          if(body.completed && !task.completed_at)work(user,customer.id,"followup_completed");
          db.prepare("UPDATE business_followups SET completed_at=? WHERE id=?").run(body.completed?(task.completed_at || stamp()):null,task.id);
        });
      } else fail(405,"Method not allowed.");
      return sendJson(response,200,{ok:true});
    }
    fail(404,"Endpoint not found.");
  }
  function reserve(user) {
    return transaction(()=>{
      const current=db.prepare("SELECT * FROM users WHERE id=? AND disabled=0").get(user.id);
      if(!current || !db.prepare("SELECT id FROM users WHERE id=? AND disabled=0").get(user.businessId))fail(401,"Please sign in to continue.");
      const limit=current.business_owner_id?db.prepare("SELECT daily_limit FROM employee_search_limits WHERE employee_id=?").get(user.id)?.daily_limit:null;
      const used=db.prepare("SELECT COUNT(*) AS count FROM business_search_usage WHERE actor_id=? AND day=? AND status IN ('pending','done')").get(user.id,dayKey(now())).count;
      if(limit!=null && used>=limit)fail(429,`Your daily search allowance (${limit}) has been reached. It resets at midnight India time. Contact your business admin.`);
      const id=randomUUID();db.prepare("INSERT INTO business_search_usage VALUES(?,?,?,?,?,?)").run(id,user.businessId,user.id,dayKey(now()),"pending",now());return id;
    });
  }
  function cachedUsage(user) {db.prepare("INSERT INTO business_search_usage VALUES(?,?,?,?,?,?)").run(randomUUID(),user.businessId,user.id,dayKey(now()),"cached",now());}
  // Cache raw pages separately, but reserve only one allowance for the logical search.
  async function searchBatch(user,operation) {
    if(user.role!=="business")return operation((_filters,fetchPage)=>fetchPage());
    let reservation=null, cacheHit=false;
    async function fetchCachedPage(filters,fetchPage) {
    const key=searchKey(filters), pendingKey=`${user.businessId}:${key}`;
    const cached=db.prepare("SELECT payload FROM business_search_cache WHERE business_id=? AND content_key=? AND expires>?").get(user.businessId,key,now());
    if(cached){cacheHit=true;return JSON.parse(cached.payload);}
    if(inFlight.has(pendingKey)){const page=await inFlight.get(pendingKey);cacheHit=true;return structuredClone(page);}
    if(!reservation)reservation=reserve(user);
    const pending=(async()=>{
      try {
        const page=await Promise.resolve().then(fetchPage);
        if(!page.warning) {
          db.prepare("DELETE FROM business_search_cache WHERE expires<=?").run(now());
          db.prepare("INSERT INTO business_search_cache VALUES(?,?,?,?) ON CONFLICT(business_id,content_key) DO UPDATE SET payload=excluded.payload,expires=excluded.expires").run(user.businessId,key,JSON.stringify(page),now()+15*60000);
          db.prepare("DELETE FROM business_search_cache WHERE business_id=? AND content_key NOT IN(SELECT content_key FROM business_search_cache WHERE business_id=? ORDER BY expires DESC LIMIT 100)").run(user.businessId,user.businessId);
        }
        return page;
      }finally{inFlight.delete(pendingKey);}
    })();
    inFlight.set(pendingKey,pending);
    return structuredClone(await pending);
    }
    try {
      const result=await operation(fetchCachedPage);
      if(reservation)db.prepare("UPDATE business_search_usage SET status='done' WHERE id=?").run(reservation);
      else if(cacheHit)cachedUsage(user);
      return result;
    }catch(error){if(reservation)db.prepare("UPDATE business_search_usage SET status='failed' WHERE id=?").run(reservation);throw error;}
  }
  function search(user,filters,fetchPage) {return searchBatch(user,fetchCachedPage=>fetchCachedPage(filters,fetchPage));}
  return {route,work,search,searchBatch};
}
module.exports={createBusinessAdmin,dayKey,searchKey};
