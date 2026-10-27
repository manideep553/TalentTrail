const { DatabaseSync, backup } = require("node:sqlite");
const {allowedOrigin} = require("./hosting-config");
const {isPlatformOwner,ownerStatistics} = require("./owner-stats");
const {createBusinessAdmin} = require("./business-admin");
const { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash, createHmac } = require("node:crypto");
const { createRateLimiter, readRawBody } = require("./security");
const { postingUrl } = require("./safe-links");
const { effectiveYears } = require("./experience-options");
const { postingKey, cleanJob, companySelection, statuses: applicationStatuses } = require("./job-library");
const { reviewedProfile, resumeSourceKey } = require("./resume-tailor");
const { resumePdf, resumeFilename } = require("./resume-export");
const { updateUploadedPdf, readUploadedPdfSummary } = require("./uploaded-resume");
const { catalogDemand } = require("./catalog-demand");
const { promisify } = require("node:util");
const fs = require("node:fs");
const path = require("node:path");

const deriveKey = promisify(scrypt);
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const idleLifetime = 30 * 60 * 1000;

function createAccounts({ directory, sendJson, readJsonBody, cancelCustomerBilling }) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const dbPath = path.join(directory, "accounts.sqlite");
  const db = new DatabaseSync(dbPath);
  fs.chmodSync(dbPath, 0o600);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('customer', 'business')),
      salt TEXT NOT NULL, password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS owner_account_activity (
      id TEXT PRIMARY KEY,actor_id TEXT NOT NULL REFERENCES users(id),target_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,affected INTEGER NOT NULL,created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY, business_id TEXT REFERENCES users(id),
      user_id TEXT UNIQUE REFERENCES users(id), name TEXT NOT NULL,
      email TEXT NOT NULL, region TEXT NOT NULL, profile TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS customer_assignments (
      customer_id TEXT NOT NULL REFERENCES customers(id),employee_id TEXT NOT NULL REFERENCES users(id),
      PRIMARY KEY(customer_id,employee_id)
    );
    CREATE TABLE IF NOT EXISTS application_opens (
      id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id),
      actor_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
      company TEXT NOT NULL, url TEXT NOT NULL, opened_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS business_activity (
      id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id),
      actor_id TEXT NOT NULL REFERENCES users(id), actor_name TEXT NOT NULL, actor_email TEXT NOT NULL,
      action TEXT NOT NULL, title TEXT NOT NULL, company TEXT NOT NULL, url TEXT NOT NULL,
      previous_status TEXT, status TEXT, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS business_activity_customer ON business_activity(customer_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS customer_job_searches (
      customer_id TEXT PRIMARY KEY REFERENCES customers(id), search_id TEXT NOT NULL,
      snapshot TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS job_assessment_cache (
      customer_id TEXT NOT NULL REFERENCES customers(id), content_key TEXT NOT NULL,
      assessment TEXT NOT NULL, touched_at INTEGER NOT NULL,
      PRIMARY KEY(customer_id, content_key)
    );
    CREATE TABLE IF NOT EXISTS customer_job_records (
      customer_id TEXT NOT NULL REFERENCES customers(id), posting_key TEXT NOT NULL,
      job TEXT NOT NULL, saved INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
      status TEXT, updated_at TEXT NOT NULL, PRIMARY KEY(customer_id, posting_key)
    );
  `);
  const userColumns = db.prepare("PRAGMA table_info(users)").all();
  if (!userColumns.some(column => column.name === "business_owner_id")) db.exec("ALTER TABLE users ADD COLUMN business_owner_id TEXT REFERENCES users(id)");
  if (!userColumns.some(column => column.name === "disabled")) db.exec("ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0");
  db.exec(`CREATE TABLE IF NOT EXISTS resume_versions (
    customer_id TEXT NOT NULL REFERENCES customers(id), id TEXT NOT NULL,
    name TEXT NOT NULL, profile TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(customer_id, id)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS resume_files (
    customer_id TEXT NOT NULL, version_id TEXT NOT NULL, name TEXT NOT NULL,
    content BLOB NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY(customer_id, version_id),
    FOREIGN KEY(customer_id, version_id) REFERENCES resume_versions(customer_id, id) ON DELETE CASCADE
  )`);
  if(!db.prepare("PRAGMA table_info(resume_files)").all().some(column=>column.name==="content_key"))db.exec("ALTER TABLE resume_files ADD COLUMN content_key TEXT NOT NULL DEFAULT ''");
  if (!db.prepare("PRAGMA table_info(customers)").all().some(column => column.name === "resume_version_id")) {
    db.exec("ALTER TABLE customers ADD COLUMN resume_version_id TEXT NOT NULL DEFAULT 'default'");
  }
  if (!db.prepare("PRAGMA table_info(customer_job_records)").all().some(column => column.name === "viewed")) {
    db.exec("ALTER TABLE customer_job_records ADD COLUMN viewed INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE customer_job_records SET viewed = 1 WHERE status IS NOT NULL");
  }
  for(const [column,type] of [["applied_by","TEXT"],["applied_name","TEXT"],["applied_at","TEXT"]]) {
    if(!db.prepare("PRAGMA table_info(customer_job_records)").all().some(item=>item.name===column))db.exec(`ALTER TABLE customer_job_records ADD COLUMN ${column} ${type}`);
  }
  for (const row of db.prepare("SELECT * FROM application_opens ORDER BY opened_at ASC").all()) {
    const job = { title: row.title, company: row.company, url: row.url, matchedSkills: [] };
    const key = postingKey(job);
    if (key) db.prepare("INSERT OR IGNORE INTO customer_job_records (customer_id, posting_key, job, status, updated_at, viewed) VALUES (?, ?, ?, 'opened', ?, 1)").run(row.customer_id, key, JSON.stringify(job), row.opened_at);
  }
  db.exec(`INSERT OR IGNORE INTO business_activity
    SELECT a.id, a.customer_id, u.id, u.name, u.email, 'posting_opened', a.title, a.company, a.url, NULL, 'opened', a.opened_at
    FROM application_opens a JOIN users u ON u.id = a.actor_id WHERE u.role = 'business'`);
  if (!db.prepare("PRAGMA table_info(sessions)").all().some(column => column.name === "last_seen")) {
    db.exec("ALTER TABLE sessions ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0");
    db.prepare("UPDATE sessions SET last_seen = ?").run(Date.now());
  }
  const attempts = new Map();
  if (!db.prepare("PRAGMA table_info(customers)").all().some(column => column.name === "revision")) {
    db.exec("ALTER TABLE customers ADD COLUMN revision INTEGER NOT NULL DEFAULT 0");
  }
  const allowAuth = createRateLimiter();
  const businessAdmin = createBusinessAdmin({db,requireUser,customerForUser,readJsonBody,sendJson});

  function fail(status, message) {
    const error = new Error(message);
    error.status = status;
    throw error;
  }
  function string(value, max = 200) {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
  }
  function email(value) {
    const result = string(value, 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result)) fail(400, "Enter a valid email address.");
    return result;
  }
  function cleanProfile(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) fail(400, "A profile is required.");
    const limits = { firstName: 100, lastName: 100, fullName: 200, mobile: 100, email: 254, profileRegion: 200,
      summary: 20000, skills: 10000, technologies: 10000, experienceSummary: 20000,
      country: 200, countryCode: 2, state: 200, stateCode: 10, cities: 10000, location: 2000, packageDetails: 200, jobTitles: 2000, roleCategories: 200, mustHaveKeywords: 2000,
      preferredCompanies: 1000, totalExperience: 200, experienceOverrideYears: 2, experienceOverrideMonths: 2, jobView: 20, jobSort: 20, jobWorkMode: 20, jobCompany:500 };
    const result = {};
    for (const [key, limit] of Object.entries(limits)) {
      if (input[key] === undefined) continue;
      if (typeof input[key] !== "string" || input[key].length > limit) fail(400, `Invalid ${key} value.`);
      result[key] = input[key];
    }
    if(input.jobCompanies !== undefined) {
      if(!Array.isArray(input.jobCompanies) || input.jobCompanies.length>2000 || input.jobCompanies.some(name=>typeof name!=="string" || name.length>500))fail(400,"Invalid company filter selection.");
      result.jobCompanies=companySelection(input.jobCompanies);
    }
    try { effectiveYears(result); } catch (error) { fail(400, error.message); }
    for (const [key, choices] of Object.entries({ jobView: ["results", "saved", "applied", "hidden"], jobSort: ["best", "experience", "oldest", "newest", "technology"], jobWorkMode: ["all", "Remote", "Hybrid", "On-site"] })) {
      if (result[key] !== undefined && !choices.includes(result[key])) fail(400, "Invalid job view preference.");
    }
    for (const key of ["remoteOnly", "preferredCompaniesOnly"]) {
      if (input[key] === undefined) continue;
      if (typeof input[key] !== "boolean") fail(400, "Invalid search preference.");
      result[key] = input[key];
    }
    if (input.experiences !== undefined) {
      if (!Array.isArray(input.experiences) || input.experiences.length > 50) fail(400, "Add up to 50 experience entries.");
      result.experiences = input.experiences.map(entry => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) fail(400, "Invalid experience entry.");
        const experience = {};
        for (const [key, limit] of Object.entries({ title: 200, company: 200, startDate: 7, endDate: 7, details: 20000 })) {
          if (entry[key] === undefined) continue;
          if (typeof entry[key] !== "string" || entry[key].length > limit) fail(400, "Invalid experience value.");
          experience[key] = entry[key];
        }
        return experience;
      });
    }
    if (result.firstName !== undefined || result.lastName !== undefined) result.fullName = [result.firstName, result.lastName].filter(Boolean).join(" ");
    return result;
  }
  function sessionHash(token) { return createHash("sha256").update(token).digest("hex"); }
  function sessionToken(request) {
    return (request.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith("resume_session="))?.slice(15) || "";
  }
  function currentUser(request) {
    const token = sessionToken(request);
    if (!/^[a-f0-9]{64}$/.test(token)) return null;
    const hash = sessionHash(token);
    const now = Date.now();
    const row = db.prepare(`SELECT u.id, u.name, u.email, u.role, u.business_owner_id FROM sessions s
      JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ? AND s.last_seen > ? AND u.disabled = 0`)
      .get(hash, now, now - idleLifetime) || null;
    const user = row ? userView(row) : null;
    if (user) db.prepare("UPDATE sessions SET last_seen = ? WHERE token_hash = ?").run(now, hash);
    return user;
  }
  function userView(row) {
    return {id:row.id, name:row.name, email:row.email, role:row.role,
      businessId:row.role === "business" ? row.business_owner_id || row.id : null,
      isAdmin:row.role === "business" && !row.business_owner_id,isOwner:isPlatformOwner(row)};
  }
  function requireAdmin(user) {
    if (!user.isAdmin) fail(403, "Only the business admin can manage employee accounts.");
  }
  function requireUser(request) {
    const user = currentUser(request);
    if (!user) fail(401, "Please sign in to continue.");
    return user;
  }
  function csrfToken(token) { return createHmac("sha256", token).update("resume-csrf").digest("hex"); }
  function checkCsrf(request) {
    if (["GET", "HEAD", "OPTIONS"].includes(request.method) || !currentUser(request)) return;
    const actual = request.headers["x-csrf-token"] || "";
    const expected = csrfToken(sessionToken(request));
    if (!/^[a-f0-9]{64}$/.test(actual) || !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
      fail(403, "Session verification failed. Refresh the page and try again.");
    }
  }
  function cookieFlags(request) {
    return `HttpOnly; SameSite=Strict; Path=/${request.socket.encrypted || process.env.COOKIE_SECURE === "1" || process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
  }
  function startSession(user, request, response) {
    const token = randomBytes(32).toString("hex");
    db.prepare("DELETE FROM sessions WHERE expires <= ?").run(Date.now());
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sessionHash(sessionToken(request)));
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires, last_seen) VALUES (?, ?, ?, ?)")
      .run(sessionHash(token), user.id, Date.now() + sessionLifetime, Date.now());
    response.setHeader("Set-Cookie", `resume_session=${token}; ${cookieFlags(request)}; Max-Age=${sessionLifetime / 1000}`);
    return csrfToken(token);
  }
  function customerView(row) {
    const profile=JSON.parse(row.profile);
    const assignments=db.prepare("SELECT u.id,u.name FROM customer_assignments a JOIN users u ON u.id=a.employee_id WHERE a.customer_id=? AND u.disabled=0 ORDER BY u.name COLLATE NOCASE").all(row.id);
    return { id: row.id, name: row.name, email: row.email, mobile:profile.mobile || "", region: row.region, revision: row.revision, resumeVersionId:row.resume_version_id, resumeSourceKey:resumeSourceKey(profile), uploadedResume:resumeFileMetadata(row.id,row.resume_version_id), profile,assignments };
  }
  function resumeFileMetadata(id,versionId) {
    const file=db.prepare("SELECT name, length(content) AS size, content_key AS key FROM resume_files WHERE customer_id=? AND version_id=?").get(id,versionId);
    if(!file)return null;
    if(!file.key) {
      const row=db.prepare("SELECT content FROM resume_files WHERE customer_id=? AND version_id=?").get(id,versionId);
      file.key=createHash("sha256").update(row.content).digest("hex");
      db.prepare("UPDATE resume_files SET content_key=? WHERE customer_id=? AND version_id=?").run(file.key,id,versionId);
    }
    return file;
  }
  function ensureResumeVersion(customer) {
    db.prepare("INSERT OR IGNORE INTO resume_versions VALUES (?, ?, 'Main resume', ?, ?)")
      .run(customer.id, customer.resume_version_id, customer.profile, new Date().toISOString());
  }
  function resumeVersions(customer) {
    ensureResumeVersion(customer);
    return db.prepare("SELECT id, name, updated_at AS updatedAt FROM resume_versions WHERE customer_id = ? ORDER BY rowid").all(customer.id);
  }
  function versionName(input) {
    if (typeof input !== "string" || !input.trim() || input.trim().length > 60) fail(400, "Use a resume name between 1 and 60 characters.");
    return input.trim();
  }
  function customerForUser(user, id) {
    if(!db.prepare("SELECT id FROM users WHERE id=? AND disabled=0").get(user.id))fail(401,"Please sign in to continue.");
    const row = user.role === "business"
      ? db.prepare("SELECT * FROM customers WHERE id = ? AND business_id = ?").get(id, user.businessId)
      : db.prepare("SELECT * FROM customers WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!row) fail(404, "Customer not found.");
    if(user.role==="business" && !user.isAdmin && !db.prepare("SELECT 1 FROM customer_assignments WHERE customer_id=? AND employee_id=?").get(id,user.id))fail(404,"Customer not found.");
    return row;
  }
  function listCustomers(user) {
    return (user.role === "business"
      ? db.prepare("SELECT * FROM customers c WHERE business_id = ? AND (? OR EXISTS(SELECT 1 FROM customer_assignments a WHERE a.customer_id=c.id AND a.employee_id=?)) ORDER BY name COLLATE NOCASE").all(user.businessId,Number(user.isAdmin),user.id)
      : db.prepare("SELECT * FROM customers WHERE user_id = ?").all(user.id)).map(row => {
        const records = db.prepare("SELECT * FROM customer_job_records WHERE customer_id = ? ORDER BY updated_at DESC").all(row.id);
        const progress = { saved: 0, hidden: 0, opened: 0, applied: 0, interview: 0, offer: 0, rejected: 0 };
        for (const record of records) {
          progress.saved += record.saved;
          progress.hidden += record.hidden;
          if (applicationStatuses.includes(record.status)) progress[record.status]++;
        }
        const applications = records.filter(record => record.status).slice(0, 20).map(record => {
          const job = JSON.parse(record.job);
          return { key: record.posting_key, title: job.title, company: job.company, url: job.url, status: record.status, updatedAt: record.updated_at };
        });
        return { ...customerView(row), progress, applications };
      });
  }
  function recordView(row) {
    return { key: row.posting_key, job: JSON.parse(row.job), saved: Boolean(row.saved), hidden: Boolean(row.hidden), viewed: Boolean(row.viewed), status: row.status, updatedAt: row.updated_at,
      appliedBy:row.applied_by || null,appliedName:row.applied_name || "",appliedAt:row.applied_at || null };
  }
  function updateJobRecord(customerId, input, changes = {}, actor = null, action = "") {
    let job;
    try { job = cleanJob(input); } catch (error) { fail(400, error.message); }
    const key = postingKey(job);
    db.exec("BEGIN IMMEDIATE");
    try {
    const previous = db.prepare("SELECT * FROM customer_job_records WHERE customer_id = ? AND posting_key = ?").get(customerId, key);
    for (const flag of ["saved", "hidden", "viewed"]) if (changes[flag] !== undefined && typeof changes[flag] !== "boolean") fail(400, "Invalid job preference.");
    if (changes.status !== undefined && changes.status !== null && !applicationStatuses.includes(changes.status)) fail(400, "Invalid application stage.");
    const saved = changes.saved === undefined ? previous?.saved || 0 : Number(changes.saved);
    const hidden = changes.hidden === undefined ? previous?.hidden || 0 : Number(changes.hidden);
    const viewed = changes.viewed === undefined ? previous?.viewed || 0 : Number(changes.viewed);
    const status = action==="posting_opened"?previous?.status || "opened":changes.status === undefined ? previous?.status || null : changes.status;
    const previousJob = previous ? JSON.parse(previous.job) : {};
    if (job.resumeVersionId && job.resumeVersionId !== (previousJob.resumeVersionId || "default")) {
      delete previousJob.assessment;
      delete previousJob.profileMatch;
      delete previousJob.experienceGroup;
    }
    const now = new Date().toISOString();
      const latest=previous;
      const alreadyApplied=latest && ["applied","interview","offer","rejected"].includes(latest.status);
      if(action!=="posting_opened" && changes.status==="applied" && alreadyApplied)fail(409,`Already applied${latest.applied_name?` by ${latest.applied_name}`:""}${latest.applied_at?` on ${latest.applied_at.slice(0,10)}`:""}.`);
      if(action!=="posting_opened" && alreadyApplied && changes.status!==undefined && [null,"opened"].includes(changes.status) && actor?.role==="business" && !actor.isAdmin && latest.applied_by!==actor.id)fail(409,"Only the original applicant or business admin can undo this application.");
      db.prepare("INSERT INTO customer_job_records (customer_id, posting_key, job, saved, hidden, status, updated_at, viewed) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(customer_id, posting_key) DO UPDATE SET job = excluded.job, saved = excluded.saved, hidden = excluded.hidden, status = excluded.status, updated_at = excluded.updated_at, viewed = excluded.viewed")
        .run(customerId, key, JSON.stringify({ ...previousJob, ...job }), saved, hidden, status, now, viewed);
      if(action!=="posting_opened" && changes.status==="applied")db.prepare("UPDATE customer_job_records SET applied_by=?,applied_name=?,applied_at=? WHERE customer_id=? AND posting_key=?").run(actor?.id || null,actor?.name || "",now,customerId,key);
      else if(action!=="posting_opened" && changes.status!==undefined && [null,"opened"].includes(changes.status))db.prepare("UPDATE customer_job_records SET applied_by=NULL,applied_name=NULL,applied_at=NULL WHERE customer_id=? AND posting_key=?").run(customerId,key);
      const eventId = randomUUID();
      businessAdmin.work(actor,customerId,"job_updated");
      if (action === "posting_opened") db.prepare("INSERT INTO application_opens VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(eventId, customerId, actor.id, job.title, job.company, job.url, now);
      if (actor?.role === "business" && (action === "posting_opened" || status !== (previous?.status || null))) {
        db.prepare("INSERT INTO business_activity VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(eventId, customerId, actor.id, actor.name, actor.email, action || "stage_changed", job.title, job.company, job.url, previous?.status || null, status, now);
      }
      db.exec("COMMIT");
    } catch (error) { db.exec("ROLLBACK"); throw error; }
    return recordView(db.prepare("SELECT * FROM customer_job_records WHERE customer_id = ? AND posting_key = ?").get(customerId, key));
  }
  function checkOrigin(request) {
    if (!allowedOrigin(request)) fail(403, "Request origin is not allowed.");
  }
  async function route(request, response, pathname) {
    try {
      checkOrigin(request);
      checkCsrf(request);
      if (pathname === "/api/auth/session" && request.method === "GET") {
        const user = currentUser(request);
        sendJson(response, 200, { ok: true, user, csrfToken: user ? csrfToken(sessionToken(request)) : "", customers: user ? listCustomers(user) : [] });
        return;
      }
      if (["/api/auth/register", "/api/auth/login"].includes(pathname) && request.method === "POST") {
        if (!allowAuth(`auth:${request.socket.remoteAddress}`, 40, 600000)) {
          response.setHeader("Retry-After", "600");
          fail(429, "Too many sign-in attempts. Try again in 10 minutes.");
        }
        const body = await readJsonBody(request);
        const accountEmail = email(body.email);
        const role = body.role;
        if (pathname.endsWith("register") && !["customer", "business"].includes(role)) fail(400, "Choose Customer or Business.");
        const password = typeof body.password === "string" ? body.password : "";
        if (password.length < 8 || password.length > 128) fail(400, "Use a password between 8 and 128 characters.");
        const attemptKey = `${request.socket.remoteAddress}:${accountEmail}`;
        let attempt = attempts.get(attemptKey);
        if (attempt?.until <= Date.now()) { attempts.delete(attemptKey); attempt = undefined; }
        if (attempt?.until > Date.now() && attempt.count >= 8) fail(429, "Too many attempts. Try again in 10 minutes.");
        for (const [key, value] of attempts) if (value.until <= Date.now()) attempts.delete(key);
        let user;
        if (pathname.endsWith("register")) {
          const name = string(body.name);
          const region = string(body.region);
          if (!name || (role === "customer" && !region)) fail(400, "Name and region are required.");
          if (db.prepare("SELECT id FROM users WHERE email = ?").get(accountEmail)) fail(409, "An account with this email already exists.");
          const salt = randomBytes(16).toString("hex");
          const hash = (await deriveKey(password, salt, 64)).toString("hex");
          user = userView({ id: randomUUID(), name, email: accountEmail, role });
          db.exec("BEGIN");
          try {
            db.prepare("INSERT INTO users (id, name, email, role, salt, password_hash) VALUES (?, ?, ?, ?, ?, ?)").run(user.id, name, accountEmail, role, salt, hash);
            if (role === "customer") {
              db.prepare("INSERT INTO customers (id, business_id, user_id, name, email, region, profile) VALUES (?, NULL, ?, ?, ?, ?, ?)")
                .run(randomUUID(), user.id, name, accountEmail, region, JSON.stringify({ fullName: name, email: accountEmail, profileRegion: region }));
            }
            db.exec("COMMIT");
          } catch (error) { db.exec("ROLLBACK"); throw error; }
        } else {
          attempts.set(attemptKey, { count: (attempt?.count || 0) + 1, until: attempt?.until || Date.now() + 600000 });
          const stored = db.prepare("SELECT * FROM users WHERE email = ?").get(accountEmail);
          const actual = await deriveKey(password, stored?.salt || "missing-account-salt", 64);
          const current=stored?db.prepare("SELECT * FROM users WHERE id=?").get(stored.id):null;
          if (!stored || !timingSafeEqual(actual, Buffer.from(stored.password_hash, "hex")) || !current || current.disabled || current.password_hash!==stored.password_hash) {
            fail(401, "Email or password is incorrect, or this account is inactive.");
          }
          user = userView(current);
          attempts.delete(attemptKey);
        }
        const csrf = startSession(user, request, response);
        sendJson(response, 200, { ok: true, user, csrfToken: csrf, customers: listCustomers(user) });
        return;
      }
      if (pathname === "/api/auth/logout" && request.method === "POST") {
        db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sessionHash(sessionToken(request)));
        response.setHeader("Set-Cookie", `resume_session=; ${cookieFlags(request)}; Max-Age=0`);
        sendJson(response, 200, { ok: true });
        return;
      }
      const user = requireUser(request);
      if(pathname.startsWith("/api/business/")) return await businessAdmin.route(request,response,pathname);
      const ownerAccountMatch=pathname.match(/^\/api\/owner\/accounts(?:\/([^/]+)\/(remove|restore))?$/);
      if(ownerAccountMatch) {
        if(!isPlatformOwner(user))fail(403,"Platform owner access required.");
        if(!ownerAccountMatch[1] && request.method==="GET") {
          const params=new URL(request.url,"http://localhost").searchParams;
          const query=string(params.get("q"),200);
          const page=Math.max(1,Math.min(100000,Number.parseInt(params.get("page"),10)||1));
          const pattern=`%${query.replace(/[\\%_]/g,"\\$&")}%`;
          if(params.get("view")==="profiles") {
            const where="WHERE c.name LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\' OR b.email LIKE ? ESCAPE '\\'";
            const total=db.prepare(`SELECT COUNT(*) total FROM customers c LEFT JOIN users b ON b.id=c.business_id ${where}`).get(pattern,pattern,pattern).total;
            const accounts=db.prepare(`SELECT c.id,c.name,c.email,c.region,b.name businessName,b.email businessEmail FROM customers c LEFT JOIN users b ON b.id=c.business_id ${where} ORDER BY c.name COLLATE NOCASE,c.id LIMIT 25 OFFSET ?`).all(pattern,pattern,pattern,(page-1)*25).map(row=>({...row,kind:"profile",active:true,canRemove:false,canRestore:false,isOwner:false}));
            sendJson(response,200,{ok:true,accounts,total,page,pageSize:25,history:[]});return;
          }
          const where="WHERE u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR b.email LIKE ? ESCAPE '\\'";
          const total=db.prepare(`SELECT COUNT(*) total FROM users u LEFT JOIN users b ON b.id=u.business_owner_id ${where}`).get(pattern,pattern,pattern).total;
          const rows=db.prepare(`SELECT u.id,u.name,u.email,u.role,u.disabled,u.business_owner_id,b.name business_name,b.email business_email,b.disabled business_disabled,
            (SELECT COUNT(*) FROM users e WHERE e.business_owner_id=u.id AND e.disabled=0) employees
            FROM users u LEFT JOIN users b ON b.id=u.business_owner_id ${where}
            ORDER BY u.disabled,u.name COLLATE NOCASE,u.id LIMIT 25 OFFSET ?`).all(pattern,pattern,pattern,(page-1)*25);
          const accounts=rows.map(row=>({id:row.id,name:row.name,email:row.email,kind:row.business_owner_id?"employee":row.role,active:!row.disabled,
            businessEmail:row.business_email || "",businessName:row.business_name || "",employees:row.employees,
            isOwner:isPlatformOwner(row),canRemove:!row.disabled && row.id!==user.id,
            canRestore:Boolean(row.disabled && !row.business_disabled)}));
          const history=db.prepare(`SELECT a.action,a.affected,a.created_at,u.email actor_email,t.email target_email
            FROM owner_account_activity a JOIN users u ON u.id=a.actor_id JOIN users t ON t.id=a.target_id ORDER BY a.created_at DESC,a.rowid DESC LIMIT 20`).all();
          sendJson(response,200,{ok:true,accounts,total,page,pageSize:25,history});return;
        }
        if(ownerAccountMatch[1] && request.method==="POST") {
          if(!allowAuth(`owner-change:${user.id}`,10,600000))fail(429,"Too many account changes. Try again in 10 minutes.");
          const body=await readJsonBody(request);
          const password=typeof body.password==="string"?body.password:"";
          if(!password || password.length>128)fail(400,"Enter your owner account password.");
          const stored=db.prepare("SELECT salt,password_hash FROM users WHERE id=? AND disabled=0").get(user.id);
          const actual=await deriveKey(password,stored?.salt || "missing-owner",64);
          if(!stored || !timingSafeEqual(actual,Buffer.from(stored.password_hash,"hex")))fail(403,"Owner password is incorrect.");
          const targetId=ownerAccountMatch[1],action=ownerAccountMatch[2];
          if(targetId===user.id)fail(400,"You cannot remove your own owner account.");
          const target=db.prepare("SELECT * FROM users WHERE id=?").get(targetId);
          if(!target)fail(404,"Account not found.");
          if(body.email!==target.email)fail(400,"Account email confirmation does not match.");
          if(action==="remove" && !target.disabled && target.role==="customer") {
            if(!cancelCustomerBilling)fail(503,"Billing cancellation is unavailable. No account access was changed.");
            await cancelCustomerBilling(target.id);
          }
          const current=requireUser(request);
          if(!isPlatformOwner(current))fail(403,"Platform owner access required.");
          db.exec("BEGIN IMMEDIATE");
          try {
            if(action==="restore") {
              if(target.business_owner_id && db.prepare("SELECT disabled FROM users WHERE id=?").get(target.business_owner_id)?.disabled)fail(409,"Restore the business admin before restoring this employee.");
              const changed=db.prepare("UPDATE users SET disabled=0 WHERE id=? AND disabled=1").run(target.id);
              if(changed.changes)db.prepare("INSERT INTO owner_account_activity VALUES(?,?,?,?,?,?)").run(randomUUID(),user.id,target.id,"restored",1,new Date().toISOString());
            } else {
              const affected=db.prepare("SELECT id FROM users WHERE (id=? OR business_owner_id=?) AND disabled=0").all(target.id,target.role==="business" && !target.business_owner_id?target.id:"");
              if(affected.some(row=>row.id===user.id))fail(400,"Removing this business would revoke your own owner access.");
              for(const row of affected){db.prepare("UPDATE users SET disabled=1 WHERE id=?").run(row.id);db.prepare("DELETE FROM sessions WHERE user_id=?").run(row.id);}
              if(affected.length)db.prepare("INSERT INTO owner_account_activity VALUES(?,?,?,?,?,?)").run(randomUUID(),user.id,target.id,"removed",affected.length,new Date().toISOString());
            }
            db.exec("COMMIT");
          }catch(error){db.exec("ROLLBACK");throw error;}
          sendJson(response,200,{ok:true});return;
        }
        fail(405,"Method not allowed.");
      }
      const employeeMatch = pathname.match(/^\/api\/employees(?:\/([^/]+))?$/);
      if (employeeMatch) {
        requireAdmin(user);
        if (!employeeMatch[1] && request.method === "GET") {
          const employees = db.prepare("SELECT id, name, email, disabled FROM users WHERE business_owner_id = ? ORDER BY disabled, name COLLATE NOCASE").all(user.id).map(row => ({id:row.id,name:row.name,email:row.email,active:!row.disabled}));
          sendJson(response,200,{ok:true,employees}); return;
        }
        if (!employeeMatch[1] && request.method === "POST") {
          const body = await readJsonBody(request);
          const name = string(body.name);
          const accountEmail = email(body.email);
          const password = typeof body.password === "string" ? body.password : "";
          if (!name) fail(400,"Employee name is required.");
          if (password.length < 8 || password.length > 128) fail(400,"Use a password between 8 and 128 characters.");
          if (db.prepare("SELECT id FROM users WHERE email = ?").get(accountEmail)) fail(409,"An account with this email already exists.");
          if (db.prepare("SELECT COUNT(*) AS count FROM users WHERE business_owner_id = ? AND disabled = 0").get(user.id).count >= 100) fail(400,"A business can have up to 100 active employees.");
          const salt = randomBytes(16).toString("hex");
          const hash = (await deriveKey(password,salt,64)).toString("hex");
          const id = randomUUID();
          db.prepare("INSERT INTO users (id, name, email, role, salt, password_hash, business_owner_id) VALUES (?, ?, ?, 'business', ?, ?, ?)")
            .run(id,name,accountEmail,salt,hash,user.id);
          sendJson(response,201,{ok:true,employee:{id,name,email:accountEmail,active:true}}); return;
        }
        if (employeeMatch[1] && request.method === "DELETE") {
          const employee = db.prepare("SELECT id FROM users WHERE id = ? AND business_owner_id = ? AND disabled = 0").get(employeeMatch[1],user.id);
          if (!employee) fail(404,"Active employee account not found.");
          db.exec("BEGIN");
          try {
            db.prepare("UPDATE users SET disabled = 1 WHERE id = ?").run(employee.id);
            db.prepare("DELETE FROM sessions WHERE user_id = ?").run(employee.id);
            db.exec("COMMIT");
          } catch(error) {db.exec("ROLLBACK");throw error;}
          sendJson(response,200,{ok:true}); return;
        }
        fail(405,"Method not allowed.");
      }
      if (pathname === "/api/customers" && request.method === "GET") {
        sendJson(response, 200, { ok: true, customers: listCustomers(user) });
        return;
      }
      if (pathname === "/api/customers" && request.method === "POST") {
        if (user.role !== "business") fail(403, "Only business accounts can add customers.");
        const body = await readJsonBody(request);
        const name = string(body.name);
        const region = string(body.region);
        const accountEmail = email(body.email);
        requireUser(request);
        if (!name || !region) fail(400, "Customer name and region are required.");
        const id = randomUUID();
        if(body.mobile!==undefined && (typeof body.mobile!=="string" || body.mobile.length>100))fail(400,"Use a phone number up to 100 characters.");
        const profile = { fullName: name, email: accountEmail, mobile:string(body.mobile,100), profileRegion: region };
        db.exec("BEGIN IMMEDIATE");
        try {
          db.prepare("INSERT INTO customers (id, business_id, user_id, name, email, region, profile) VALUES (?, ?, NULL, ?, ?, ?, ?)").run(id, user.businessId, name, accountEmail, region, JSON.stringify(profile));
          if(!user.isAdmin)db.prepare("INSERT INTO customer_assignments VALUES(?,?)").run(id,user.id);
          db.exec("COMMIT");
        }catch(error){db.exec("ROLLBACK");throw error;}
        sendJson(response, 201, { ok: true, customer: customerView(customerForUser(user, id)) });
        return;
      }
      const assignmentMatch=pathname.match(/^\/api\/customers\/([^/]+)\/assignments$/);
      if(assignmentMatch) {
        requireAdmin(user);
        const body=await readJsonBody(request);
        const customer=customerForUser(requireUser(request),assignmentMatch[1]);
        if(request.method!=="PUT")fail(405,"Method not allowed.");
        if(!Array.isArray(body.employeeIds) || body.employeeIds.length>100 || body.employeeIds.some(id=>typeof id!=="string"))fail(400,"Choose valid employee accounts.");
        const ids=[...new Set(body.employeeIds)];
        db.exec("BEGIN IMMEDIATE");
        try {
          for(const id of ids)if(!db.prepare("SELECT id FROM users WHERE id=? AND business_owner_id=? AND disabled=0").get(id,user.id))fail(400,"Employees must be active members of your business.");
          db.prepare("DELETE FROM customer_assignments WHERE customer_id=?").run(customer.id);
          for(const id of ids)db.prepare("INSERT INTO customer_assignments VALUES(?,?)").run(customer.id,id);
          db.exec("COMMIT");
        }catch(error){db.exec("ROLLBACK");throw error;}
        sendJson(response,200,{ok:true,customer:customerView(customerForUser(user,customer.id))});return;
      }
      const fileMatch = pathname.match(/^\/api\/customers\/([^/]+)\/resume-file\/([^/]+)$/);
      if (fileMatch) {
        const customer = customerForUser(user, fileMatch[1]);
        ensureResumeVersion(customer);
        const versionId = fileMatch[2];
        if (!db.prepare("SELECT 1 FROM resume_versions WHERE customer_id = ? AND id = ?").get(customer.id, versionId)) fail(404, "Resume version not found.");
        if (request.method === "GET") {
          const file = db.prepare("SELECT name, content, updated_at FROM resume_files WHERE customer_id = ? AND version_id = ?").get(customer.id, versionId);
          sendJson(response, 200, {ok:true, file:file ? {name:file.name, data:Buffer.from(file.content).toString("base64"), updatedAt:file.updated_at} : null});
          return;
        }
        if (request.method !== "PUT") fail(405, "Method not allowed.");
        if (request.headers["content-type"] !== "application/octet-stream") fail(415, "Send the resume as a file.");
        let name;
        try { name = decodeURIComponent(request.headers["x-resume-name"] || ""); } catch { fail(400, "Invalid resume filename."); }
        if (!name || name.length > 255 || /[\x00-\x1f\x7f/\\]/.test(name) || !/\.(txt|md|pdf|doc|docx|odt|rtf|html|htm)$/i.test(name)) fail(400, "Choose a PDF, Word, or text document.");
        const content = await readRawBody(request, 10 * 1024 * 1024);
        if (!content.length) fail(400, "The resume file is empty.");
        const current = customerForUser(requireUser(request), customer.id);
        if (current.resume_version_id !== versionId) fail(409, "Selected resume changed. Upload the file again in the selected version.");
        db.prepare("INSERT INTO resume_files (customer_id,version_id,name,content,updated_at,content_key) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(customer_id, version_id) DO UPDATE SET name = excluded.name, content = excluded.content, updated_at = excluded.updated_at, content_key=excluded.content_key")
          .run(customer.id, versionId, name, content, new Date().toISOString(),createHash("sha256").update(content).digest("hex"));
        businessAdmin.work(user, customer.id, "profile_updated");
        sendJson(response, 200, {ok:true,uploadedResume:resumeFileMetadata(customer.id,versionId)});
        return;
      }
      const exportMatch = pathname.match(/^\/api\/customers\/([^/]+)\/resume-versions\/([^/]+)\/(pdf|draft-pdf)$/);
      if (exportMatch) {
        const customer=customerForUser(user,exportMatch[1]);
        const isDraft=exportMatch[3]==="draft-pdf";
        if(request.method!==(isDraft ? "POST" : "GET"))fail(405,"Method not allowed.");
        ensureResumeVersion(customer);
        const version=db.prepare("SELECT name, profile FROM resume_versions WHERE customer_id=? AND id=?").get(customer.id,exportMatch[2]);
        if(!version)fail(404,"Resume version not found.");
        if(!allowAuth(`resume-export:${user.id}`,60,600000))fail(429,"Too many resume downloads. Please try again shortly.");
        let profile=JSON.parse(version.profile), name=version.name, sourceKey, sourceProfile;
        const fileMeta=resumeFileMetadata(customer.id,exportMatch[2]);
        const sourceFile=db.prepare("SELECT content FROM resume_files WHERE customer_id=? AND version_id=?").get(customer.id,exportMatch[2]);
        const useUploadedPdf=/\.pdf$/i.test(fileMeta?.name || "");
        const checkSource=current=>{
          if(current.resume_version_id!==exportMatch[2] || resumeSourceKey(JSON.parse(current.profile))!==sourceKey || (resumeFileMetadata(customer.id,exportMatch[2])?.key || "")!==(fileMeta?.key || ""))fail(409,"The resume changed. Close this draft and generate a new one.");
        };
        if(isDraft) {
          const body=await readJsonBody(request);
          sourceKey=body.expectedResumeSourceKey;
          if(typeof sourceKey!=="string" || !/^[a-f0-9]{64}$/.test(sourceKey))fail(400,"A valid source resume is required.");
          const current=customerForUser(requireUser(request),customer.id);
          checkSource(current);
          if(useUploadedPdf && body.expectedResumeFileKey!==fileMeta.key)fail(409,"The uploaded resume changed. Close this draft and generate a new one.");
          sourceProfile=JSON.parse(current.profile);
          const pdfSummary=useUploadedPdf ? await readUploadedPdfSummary(Buffer.from(sourceFile.content)) : null;
          profile=cleanProfile(reviewedProfile(sourceProfile,body.tailoring,{pdfSummary}));
          name=versionName(body.name || "Tailored resume");
        }
        const bytes=useUploadedPdf ? (isDraft ? await updateUploadedPdf(Buffer.from(sourceFile.content),sourceProfile,profile) : Buffer.from(sourceFile.content)) : await resumePdf(profile,name);
        const current=customerForUser(requireUser(request),customer.id);
        if(isDraft)checkSource(current);
        response.writeHead(200,{"Content-Type":"application/pdf","Content-Length":bytes.length,"Cache-Control":"private, no-store","X-Resume-Source":useUploadedPdf ? "uploaded-pdf" : "profile",
          "Content-Disposition":`attachment; filename="resume.pdf"; filename*=UTF-8''${encodeURIComponent(resumeFilename(profile,name)).replace(/[!'()*]/g,char=>`%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`});
        response.end(bytes);
        return;
      }
      const versionMatch = pathname.match(/^\/api\/customers\/([^/]+)\/resume-versions(?:\/([^/]+))?$/);
      if (versionMatch) {
        const customer = customerForUser(user, versionMatch[1]);
        ensureResumeVersion(customer);
        if (!versionMatch[2] && request.method === "GET") {
          sendJson(response, 200, {ok:true, versions:resumeVersions(customer), selectedId:customer.resume_version_id}); return;
        }
        if ((!versionMatch[2] && request.method === "POST") || (versionMatch[2] && request.method === "PUT")) {
          const body = await readJsonBody(request);
          let current = customerForUser(requireUser(request), customer.id);
          if (body.expectedRevision !== current.revision) fail(409, "Profile changed. Reload before changing resume versions.");
          let version;
          let name;
          if (versionMatch[2]) {
            if (body.tailoring !== undefined) fail(400, "Save a tailored resume as a new version.");
            version = db.prepare("SELECT * FROM resume_versions WHERE customer_id = ? AND id = ?").get(customer.id, versionMatch[2]);
            if (!version) fail(404, "Resume version not found.");
            if (body.name !== undefined) name = versionName(body.name);
            if (body.activate !== undefined && typeof body.activate !== "boolean") fail(400, "Invalid resume selection.");
            if (name === undefined && body.activate !== true) fail(400, "Choose a resume action.");
          } else {
            name = versionName(body.name);
            if (resumeVersions(customer).length >= 10) fail(400, "You can save up to 10 resume versions per customer.");
          }
          if (name && db.prepare("SELECT id FROM resume_versions WHERE customer_id = ? AND lower(name) = lower(?) AND id != ?").get(customer.id, name, version?.id || "")) fail(409, "A resume with this name already exists.");
          let tailoredProfile,tailoredPdf;
          if(body.tailoring!==undefined) {
            const source=JSON.parse(current.profile),fileMeta=resumeFileMetadata(customer.id,current.resume_version_id);
            let file,pdfSummary;
            if(/\.pdf$/i.test(fileMeta?.name || "")) {
              if(body.expectedResumeFileKey!==fileMeta.key)fail(409,"The uploaded resume changed. Close this draft and generate a new one.");
              file=db.prepare("SELECT content FROM resume_files WHERE customer_id=? AND version_id=?").get(customer.id,current.resume_version_id);
              pdfSummary=await readUploadedPdfSummary(Buffer.from(file.content));
            }
            tailoredProfile=cleanProfile(reviewedProfile(source,body.tailoring,{pdfSummary}));
            if(file) {
              tailoredPdf=await updateUploadedPdf(Buffer.from(file.content),source,tailoredProfile);
              const latest=customerForUser(requireUser(request),customer.id);
              if(latest.revision!==current.revision || latest.resume_version_id!==current.resume_version_id || resumeFileMetadata(customer.id,current.resume_version_id)?.key!==fileMeta.key)fail(409,"The resume changed. Close this draft and generate a new one.");
              current=latest;
            }
          }
          db.exec("BEGIN");
          try {
            const now = new Date().toISOString();
            if (!version) {
              version = {id:randomUUID(), profile:body.tailoring === undefined ? current.profile : JSON.stringify(tailoredProfile)};
              db.prepare("INSERT INTO resume_versions VALUES (?, ?, ?, ?, ?)").run(customer.id, version.id, name, version.profile, now);
              if(tailoredPdf)db.prepare("INSERT INTO resume_files (customer_id,version_id,name,content,updated_at,content_key) VALUES (?,?,?,?,?,?)")
                .run(customer.id,version.id,resumeFilename(tailoredProfile,name),tailoredPdf,now,createHash("sha256").update(tailoredPdf).digest("hex"));
            } else if (name) db.prepare("UPDATE resume_versions SET name = ?, updated_at = ? WHERE customer_id = ? AND id = ?").run(name, now, customer.id, version.id);
            if (!versionMatch[2] || body.activate === true) {
              const profile = JSON.parse(version.profile);
              db.prepare("UPDATE customers SET resume_version_id = ?, profile = ?, name = ?, email = ?, region = ?, revision = revision + 1 WHERE id = ?")
                .run(version.id, version.profile, string(profile.fullName) || current.name, profile.email ? email(profile.email) : current.email, string(profile.profileRegion) || current.region, customer.id);
            } else db.prepare("UPDATE customers SET revision = revision + 1 WHERE id = ?").run(customer.id);
            if (body.tailoring !== undefined) businessAdmin.work(user, customer.id, "profile_updated");
            db.exec("COMMIT");
          } catch (error) { db.exec("ROLLBACK"); throw error; }
          sendJson(response, versionMatch[2] ? 200 : 201, {ok:true, customer:customerView(customerForUser(user, customer.id)), versions:resumeVersions(customer)}); return;
        }
        fail(405, "Method not allowed.");
      }
      const match = pathname.match(/^\/api\/customers\/([^/]+)(\/(?:applications|jobs|activity))?$/);
      if (match) {
        const customer = customerForUser(user, match[1]);
        if (match[2] === "/activity") {
          if (user.role !== "business") fail(403, "Activity history is available to the managing business only.");
          if (request.method !== "GET") fail(405, "Activity history is read-only.");
          const activity = db.prepare("SELECT id, actor_id AS actorId, actor_name AS actorName, actor_email AS actorEmail, action, title, company, url, previous_status AS previousStatus, status, created_at AS createdAt FROM business_activity WHERE customer_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 100").all(customer.id);
          sendJson(response, 200, {ok:true, activity}); return;
        }
        if (match[2] === "/jobs" && request.method === "GET") {
          const records = db.prepare("SELECT * FROM customer_job_records WHERE customer_id = ? ORDER BY updated_at DESC").all(customer.id).map(recordView);
          sendJson(response, 200, { ok: true, records }); return;
        }
        if (match[2] === "/jobs" && request.method === "PUT") {
          const body = await readJsonBody(request);
          customerForUser(requireUser(request),customer.id);
          sendJson(response, 200, { ok: true, record: updateJobRecord(customer.id, body.job, body, user) }); return;
        }
        if (!match[2] && request.method === "GET") {
          sendJson(response, 200, { ok: true, customer: customerView(customer) });
          return;
        }
        if (!match[2] && request.method === "PUT") {
          const body = await readJsonBody(request);
          const profile = cleanProfile(body.profile);
          const current = customerForUser(user, customer.id);
          if (body.expectedResumeVersionId !== undefined && body.expectedResumeVersionId !== current.resume_version_id) fail(409, "Selected resume changed. Reload before saving.");
          if (body.expectedRevision !== undefined && body.expectedRevision !== current.revision) fail(409, "Profile changed while saving. Please retry.");
          const name = string(profile.fullName) || customer.name;
          const region = string(profile.profileRegion) || customer.region;
          const profileEmail = profile.email ? email(profile.email) : customer.email;
          ensureResumeVersion(current);
          db.exec("BEGIN");
          try {
            db.prepare("UPDATE customers SET profile = ?, name = ?, region = ?, email = ?, revision = revision + 1 WHERE id = ?")
              .run(JSON.stringify(profile), name, region, profileEmail, customer.id);
            db.prepare("UPDATE resume_versions SET profile = ?, updated_at = ? WHERE customer_id = ? AND id = ?")
              .run(JSON.stringify(profile), new Date().toISOString(), customer.id, current.resume_version_id);
            if(current.profile!==JSON.stringify(profile))businessAdmin.work(user,customer.id,"profile_updated");
            db.exec("COMMIT");
          } catch (error) { db.exec("ROLLBACK"); throw error; }
          sendJson(response, 200, { ok: true, customer: customerView(customerForUser(user, customer.id)) });
          return;
        }
        if (match[2] === "/applications" && request.method === "GET") {
          const applications = db.prepare("SELECT id, title, company, url, opened_at AS openedAt FROM application_opens WHERE customer_id = ? ORDER BY opened_at DESC LIMIT 100").all(customer.id);
          sendJson(response, 200, { ok: true, applications });
          return;
        }
        if (match[2] === "/applications" && request.method === "POST") {
          const body = await readJsonBody(request);
          const url = postingUrl(body.url);
          if (!url) fail(400, "A valid posting URL is required.");
          const previous = db.prepare("SELECT status FROM customer_job_records WHERE customer_id = ? AND posting_key = ?").get(customer.id, postingKey(body));
          updateJobRecord(customer.id, body, { status: previous?.status || "opened", viewed:true }, user, "posting_opened");
          sendJson(response, 201, { ok: true });
          return;
        }
      }
      fail(404, "Endpoint not found.");
    } catch (error) {
      if (!error.status) console.error("Account request failed:", error.message);
      sendJson(response, error.status || (error instanceof SyntaxError ? 400 : 500), { ok: false, error: error.status ? error.message : "Unable to complete the request. Please try again." });
    }
  }
  return { route, currentUser, checkOrigin, checkCsrf, ownerStatistics:request=>ownerStatistics(db,currentUser(request)),
    catalogDemand: () => catalogDemand(db),
    businessSearch(request,filters,fetchPage) {return businessAdmin.search(requireUser(request),filters,fetchPage);},
    businessSearchBatch(request,operation) {return businessAdmin.searchBatch(requireUser(request),operation);},
    recordBusinessWork(request,id,kind) {const user=requireUser(request);customerForUser(user,id);businessAdmin.work(user,id,kind);},
    getCustomer: (request, id) => customerView(customerForUser(requireUser(request), id)),
    getUploadedPdf(request,id,versionId) {
      const customer=customerForUser(requireUser(request),id);
      if(customer.resume_version_id!==versionId)fail(409,"Selected resume changed. Generate a new draft.");
      const file=db.prepare("SELECT name,content FROM resume_files WHERE customer_id=? AND version_id=?").get(id,versionId);
      return /\.pdf$/i.test(file?.name || "") ? Buffer.from(file.content) : null;
    },
    getJobSearch(request, id) {
      customerForUser(requireUser(request), id);
      const row = db.prepare("SELECT snapshot FROM customer_job_searches WHERE customer_id = ?").get(id);
      return row ? JSON.parse(row.snapshot) : null;
    },
    getJobSearchById(request, searchId) {
      const user = requireUser(request);
      const row = db.prepare("SELECT customer_id, snapshot FROM customer_job_searches WHERE search_id = ?").get(searchId);
      if (!row) return null;
      customerForUser(user, row.customer_id);
      return JSON.parse(row.snapshot);
    },
    saveJobSearch(request, id, snapshot, expectedSearchId) {
      customerForUser(requireUser(request), id);
      if (expectedSearchId) {
        db.prepare("UPDATE customer_job_searches SET snapshot = ? WHERE customer_id = ? AND search_id = ?")
          .run(JSON.stringify(snapshot), id, expectedSearchId);
      } else {
        db.prepare("INSERT INTO customer_job_searches VALUES (?, ?, ?) ON CONFLICT(customer_id) DO UPDATE SET search_id = excluded.search_id, snapshot = excluded.snapshot")
          .run(id, snapshot.result.searchId, JSON.stringify(snapshot));
      }
    },
    getAssessment(request, id, key) {
      customerForUser(requireUser(request), id);
      const row = db.prepare("SELECT assessment FROM job_assessment_cache WHERE customer_id = ? AND content_key = ?").get(id, key);
      if (!row) return null;
      db.prepare("UPDATE job_assessment_cache SET touched_at = ? WHERE customer_id = ? AND content_key = ?").run(Date.now(), id, key);
      return JSON.parse(row.assessment);
    },
    getAssessments(request, id, keys) {
      customerForUser(requireUser(request), id);
      if (!keys.length) return new Map();
      const placeholders = keys.map(() => "?").join(",");
      const rows = db.prepare(`SELECT content_key, assessment FROM job_assessment_cache WHERE customer_id = ? AND content_key IN (${placeholders})`).all(id, ...keys);
      if (rows.length) db.prepare(`UPDATE job_assessment_cache SET touched_at = ? WHERE customer_id = ? AND content_key IN (${placeholders})`).run(Date.now(), id, ...keys);
      return new Map(rows.map(row => [row.content_key, JSON.parse(row.assessment)]));
    },
    saveAssessment(request, id, key, assessment) {
      customerForUser(requireUser(request), id);
      db.prepare("INSERT INTO job_assessment_cache VALUES (?, ?, ?, ?) ON CONFLICT(customer_id, content_key) DO UPDATE SET assessment = excluded.assessment, touched_at = excluded.touched_at")
        .run(id, key, JSON.stringify(assessment), Date.now());
      db.prepare("DELETE FROM job_assessment_cache WHERE customer_id = ? AND content_key NOT IN (SELECT content_key FROM job_assessment_cache WHERE customer_id = ? ORDER BY touched_at DESC, rowid DESC LIMIT 500)").run(id, id);
    },
    backup: destination => backup(db,destination), close: () => db.close() };
}

module.exports = { createAccounts };
