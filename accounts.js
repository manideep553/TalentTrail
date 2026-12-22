const { DatabaseSync, backup } = require("node:sqlite");
const {allowedOrigin} = require("./hosting-config");
const { randomBytes, randomUUID, timingSafeEqual, createHash, createHmac } = require("node:crypto");
const { createRateLimiter, clientAddress, hashPassword, verifyPassword: checkPassword, passwordProblem } = require("./security");
const { postingUrl } = require("./safe-links");
const { effectiveYears } = require("./experience-options");
const { postingKey, cleanJob, statuses: applicationStatuses } = require("./job-library");
const fs = require("node:fs");
const path = require("node:path");

const maxSessionsPerUser = 10;
const auditRetention = 180 * 24 * 60 * 60 * 1000;
const sessionLifetime = 7 * 24 * 60 * 60 * 1000;
const idleLifetime = 30 * 60 * 1000;

function createAccounts({ directory, sendJson, readJsonBody }) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const dbPath = path.join(directory, "accounts.sqlite");
  const db = new DatabaseSync(dbPath);
  fs.chmodSync(dbPath, 0o600);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    PRAGMA trusted_schema = OFF;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('customer', 'business')),
      salt TEXT NOT NULL, password_hash TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS customers (
      id TEXT PRIMARY KEY, business_id TEXT REFERENCES users(id),
      user_id TEXT UNIQUE REFERENCES users(id), name TEXT NOT NULL,
      email TEXT NOT NULL, region TEXT NOT NULL, profile TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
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
  if (!db.prepare("PRAGMA table_info(customers)").all().some(column => column.name === "resume_version_id")) {
    db.exec("ALTER TABLE customers ADD COLUMN resume_version_id TEXT NOT NULL DEFAULT 'default'");
  }
  if (!db.prepare("PRAGMA table_info(customer_job_records)").all().some(column => column.name === "viewed")) {
    db.exec("ALTER TABLE customer_job_records ADD COLUMN viewed INTEGER NOT NULL DEFAULT 0");
    db.exec("UPDATE customer_job_records SET viewed = 1 WHERE status IS NOT NULL");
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
  if (!userColumns.some(column => column.name === "kdf")) db.exec("ALTER TABLE users ADD COLUMN kdf TEXT NOT NULL DEFAULT ''");
  // Security events: who signed in, failed to, changed a password or removed an account, and from where.
  db.exec(`CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, event TEXT NOT NULL,
    user_id TEXT, email TEXT, address TEXT, detail TEXT
  );
  CREATE INDEX IF NOT EXISTS audit_log_at ON audit_log(at DESC);
  -- One AI reading per job posting, shared by every account. A finished row is never read again.
  CREATE TABLE IF NOT EXISTS job_readings (
    job_id TEXT PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('done', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 1, model TEXT NOT NULL DEFAULT '', content_hash TEXT NOT NULL DEFAULT '',
    reading TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL
  )`);
  db.exec("CREATE INDEX IF NOT EXISTS job_readings_content ON job_readings(content_hash)");
  // Our own store of job postings: one row per job id, shared by every account.
  db.exec(`CREATE TABLE IF NOT EXISTS jobs (
    provider_id TEXT PRIMARY KEY, country_code TEXT NOT NULL DEFAULT '', title TEXT NOT NULL, company TEXT NOT NULL DEFAULT '',
    posted_at TEXT NOT NULL DEFAULT '', stored_at INTEGER NOT NULL, job TEXT NOT NULL
  )`);
  db.prepare("DELETE FROM audit_log WHERE at < ?").run(Date.now() - auditRetention);
  const attempts = new Map();
  function audit(event, request, user, detail = "") {
    try {
      db.prepare("INSERT INTO audit_log (at, event, user_id, email, address, detail) VALUES (?, ?, ?, ?, ?, ?)")
        .run(Date.now(), event, user?.id || null, String(user?.email || "").slice(0, 254), request ? clientAddress(request) : "", String(detail).slice(0, 200));
    } catch { /* The audit trail must never break the request it describes. */ }
  }
  if (!db.prepare("PRAGMA table_info(customers)").all().some(column => column.name === "revision")) {
    db.exec("ALTER TABLE customers ADD COLUMN revision INTEGER NOT NULL DEFAULT 0");
  }
  const allowAuth = createRateLimiter();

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
  const profileLabels = { firstName: "First name", lastName: "Last name", fullName: "Name", mobile: "Mobile", email: "Email", profileRegion: "Region",
    summary: "Professional summary", skills: "Core skills", technologies: "Technologies", experienceSummary: "Experience summary", links: "Links",
    education: "Education", certifications: "Certifications", packageDetails: "Expected package", resumeHeadline: "Headline", resumeTemplate: "Template", jobTitles: "Additional job titles",
    mustHaveKeywords: "Preferred keywords", preferredCompanies: "Preferred companies", cities: "Cities", location: "Cities" };
  const validEmail = value => typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
  function cleanProfile(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) fail(400, "A profile is required.");
    const limits = { firstName: 100, lastName: 100, fullName: 200, mobile: 100, email: 254, profileRegion: 200,
      summary: 20000, skills: 10000, technologies: 10000, experienceSummary: 20000, links: 2000, education: 10000, certifications: 10000,
      country: 200, countryCode: 2, state: 200, stateCode: 10, cities: 10000, location: 2000, packageDetails: 200, jobTitles: 2000, roleCategories: 200, mustHaveKeywords: 2000,
      preferredCompanies: 1000, totalExperience: 200, experienceOverrideYears: 2, experienceOverrideMonths: 2, jobView: 20, jobSort: 20, jobWorkMode: 20, resumeHeadline: 120, resumeTemplate: 20 };
    const result = {};
    for (const [key, limit] of Object.entries(limits)) {
      if (input[key] === undefined) continue;
      if (typeof input[key] !== "string") fail(400, `${profileLabels[key] || key} has an invalid value.`);
      if (input[key].length > limit) fail(400, `${profileLabels[key] || key} is too long. Keep it under ${limit} characters.`);
      result[key] = input[key];
    }
    try { effectiveYears(result); } catch (error) { fail(400, error.message); }
    for (const [key, choices] of Object.entries({ jobView: ["results", "saved", "applied", "hidden"], jobSort: ["best", "experience", "newest", "technology"], jobWorkMode: ["all", "Remote", "Hybrid", "On-site"], resumeTemplate: ["", "modern", "classic", "first", "labelled", "panels", "editorial", "sidebar"] })) {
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
          if (typeof entry[key] !== "string") fail(400, "A role has an invalid value.");
          if (entry[key].length > limit) fail(400, `A role's ${{ title: "title", company: "company", startDate: "start date", endDate: "end date", details: "details" }[key]} is too long. Keep it under ${limit} characters.`);
          if ((key === "startDate" || key === "endDate") && entry[key] && !/^\d{4}-(0[1-9]|1[0-2])$/.test(entry[key])) fail(400, "Role dates must be a month and a year.");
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
    const name = `${cookieName(request)}=`;
    return (request.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith(name))?.slice(name.length) || "";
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
      isAdmin:row.role === "business" && !row.business_owner_id};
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
  function secureCookies(request) { return Boolean(request.socket?.encrypted || process.env.COOKIE_SECURE === "1" || process.env.NODE_ENV === "production"); }
  // The __Host- prefix makes browsers refuse the cookie unless it is Secure, host-only and Path=/,
  // so another subdomain or a plain-HTTP page cannot plant or overwrite it.
  function cookieName(request) { return secureCookies(request) ? "__Host-resume_session" : "resume_session"; }
  function cookieFlags(request) {
    return `HttpOnly; SameSite=Strict; Path=/${secureCookies(request) ? "; Secure" : ""}`;
  }
  function startSession(user, request, response) {
    const token = randomBytes(32).toString("hex");
    db.prepare("DELETE FROM sessions WHERE expires <= ?").run(Date.now());
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sessionHash(sessionToken(request)));
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires, last_seen) VALUES (?, ?, ?, ?)")
      .run(sessionHash(token), user.id, Date.now() + sessionLifetime, Date.now());
    // Keep only the most recent sign-ins for one account.
    db.prepare(`DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN
      (SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY last_seen DESC, rowid DESC LIMIT ?)`).run(user.id, user.id, maxSessionsPerUser);
    response.setHeader("Set-Cookie", `${cookieName(request)}=${token}; ${cookieFlags(request)}; Max-Age=${sessionLifetime / 1000}`);
    return csrfToken(token);
  }
  function customerView(row) {
    return { id: row.id, name: row.name, email: row.email, region: row.region, revision: row.revision, resumeVersionId:row.resume_version_id, profile: JSON.parse(row.profile) };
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
    const row = user.role === "business"
      ? db.prepare("SELECT * FROM customers WHERE id = ? AND business_id = ?").get(id, user.businessId)
      : db.prepare("SELECT * FROM customers WHERE id = ? AND user_id = ?").get(id, user.id);
    if (!row) fail(404, "Customer not found.");
    return row;
  }
  function listCustomers(user) {
    const rows = user.role === "business"
      ? db.prepare("SELECT * FROM customers WHERE business_id = ? ORDER BY name COLLATE NOCASE").all(user.businessId)
      : db.prepare("SELECT * FROM customers WHERE user_id = ?").all(user.id);
    const totals = db.prepare("SELECT COALESCE(SUM(saved), 0) AS saved, COALESCE(SUM(hidden), 0) AS hidden FROM customer_job_records WHERE customer_id = ?");
    const byStatus = db.prepare("SELECT status, COUNT(*) AS count FROM customer_job_records WHERE customer_id = ? AND status IS NOT NULL GROUP BY status");
    const recent = db.prepare("SELECT posting_key AS key, json_extract(job, '$.title') AS title, json_extract(job, '$.company') AS company, json_extract(job, '$.url') AS url, status, updated_at AS updatedAt FROM customer_job_records WHERE customer_id = ? AND status IS NOT NULL ORDER BY updated_at DESC LIMIT 20");
    return rows.map(row => {
      const sums = totals.get(row.id);
      const progress = { saved: sums.saved, hidden: sums.hidden, opened: 0, applied: 0, interview: 0, offer: 0, rejected: 0 };
      for (const item of byStatus.all(row.id)) if (applicationStatuses.includes(item.status)) progress[item.status] = item.count;
      return { ...customerView(row), progress, applications: recent.all(row.id).map(item => ({ ...item })) };
    });
  }
  async function verifyPassword(userId, password) {
    const stored = db.prepare("SELECT salt, password_hash, kdf FROM users WHERE id = ?").get(userId);
    return (await checkPassword(password, stored)).ok;
  }
  function newPassword(value, owner = {}) {
    const problem = passwordProblem(value, owner);
    if (problem) fail(400, problem);
    return value;
  }
  async function setPassword(userId, password) {
    const { salt, hash, kdf } = await hashPassword(password);
    db.prepare("UPDATE users SET salt = ?, password_hash = ?, kdf = ? WHERE id = ?").run(salt, hash, kdf, userId);
  }
  function deleteCustomerRows(customerId) {
    for (const table of ["application_opens", "business_activity", "customer_job_searches", "job_assessment_cache", "customer_job_records", "resume_versions"]) {
      db.prepare(`DELETE FROM ${table} WHERE customer_id = ?`).run(customerId);
    }
    db.prepare("DELETE FROM customers WHERE id = ?").run(customerId);
  }
  function inTransaction(work) {
    db.exec("BEGIN");
    try { const result = work(); db.exec("COMMIT"); return result; }
    catch (error) { db.exec("ROLLBACK"); throw error; }
  }
  const maxJobRecords = 1000;
  function recordView(row) {
    return { key: row.posting_key, job: JSON.parse(row.job), saved: Boolean(row.saved), hidden: Boolean(row.hidden), viewed: Boolean(row.viewed), status: row.status, updatedAt: row.updated_at };
  }
  function updateJobRecord(customerId, input, changes = {}, actor = null, action = "") {
    let job;
    try { job = cleanJob(input); } catch (error) { fail(400, error.message); }
    const key = postingKey(job);
    const previous = db.prepare("SELECT * FROM customer_job_records WHERE customer_id = ? AND posting_key = ?").get(customerId, key);
    for (const flag of ["saved", "hidden", "viewed"]) if (changes[flag] !== undefined && typeof changes[flag] !== "boolean") fail(400, "Invalid job preference.");
    if (changes.status !== undefined && changes.status !== null && !applicationStatuses.includes(changes.status)) fail(400, "Invalid application stage.");
    const saved = changes.saved === undefined ? previous?.saved || 0 : Number(changes.saved);
    const hidden = changes.hidden === undefined ? previous?.hidden || 0 : Number(changes.hidden);
    const viewed = changes.viewed === undefined ? previous?.viewed || 0 : Number(changes.viewed);
    const status = changes.status === undefined ? previous?.status || null : changes.status;
    const previousJob = previous ? JSON.parse(previous.job) : {};
    if (job.resumeVersionId && job.resumeVersionId !== (previousJob.resumeVersionId || "default")) {
      delete previousJob.assessment;
      delete previousJob.profileMatch;
      delete previousJob.experienceGroup;
    }
    const now = new Date().toISOString();
    if (!previous && db.prepare("SELECT COUNT(*) AS count FROM customer_job_records WHERE customer_id = ?").get(customerId).count >= maxJobRecords) {
      // Make room by dropping the oldest postings that were only looked at.
      db.prepare("DELETE FROM customer_job_records WHERE customer_id = ? AND posting_key IN (SELECT posting_key FROM customer_job_records WHERE customer_id = ? AND saved = 0 AND hidden = 0 AND (status IS NULL OR status = 'opened') ORDER BY updated_at ASC LIMIT 100)").run(customerId, customerId);
      if (db.prepare("SELECT COUNT(*) AS count FROM customer_job_records WHERE customer_id = ?").get(customerId).count >= maxJobRecords) fail(400, `Up to ${maxJobRecords} tracked postings are kept per profile. Remove some saved or hidden jobs first.`);
    }
    db.exec("BEGIN");
    try {
      db.prepare("INSERT INTO customer_job_records (customer_id, posting_key, job, saved, hidden, status, updated_at, viewed) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(customer_id, posting_key) DO UPDATE SET job = excluded.job, saved = excluded.saved, hidden = excluded.hidden, status = excluded.status, updated_at = excluded.updated_at, viewed = excluded.viewed")
        .run(customerId, key, JSON.stringify({ ...previousJob, ...job }), saved, hidden, status, now, viewed);
      const eventId = randomUUID();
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
        // The once-a-minute keep-alive only needs to know the session is still valid.
        const light = new URL(request.url, "http://localhost").searchParams.get("light") === "1";
        sendJson(response, 200, { ok: true, user, csrfToken: user ? csrfToken(sessionToken(request)) : "", customers: user && !light ? listCustomers(user) : [] });
        return;
      }
      if (["/api/auth/register", "/api/auth/login"].includes(pathname) && request.method === "POST") {
        if (!allowAuth(`auth:${clientAddress(request)}`, 40, 600000)) {
          response.setHeader("Retry-After", "600");
          fail(429, "Too many sign-in attempts. Try again in 10 minutes.");
        }
        const body = await readJsonBody(request);
        const accountEmail = email(body.email);
        const role = body.role;
        if (!["customer", "business"].includes(role)) fail(400, "Choose Customer or Business.");
        const password = typeof body.password === "string" ? body.password : "";
        if (password.length < 8 || password.length > 128) fail(400, "Use a password between 8 and 128 characters.");
        const registering = pathname.endsWith("register");
        if (registering && process.env.REGISTRATION === "closed") fail(403, "New sign-ups are closed. Ask the site owner for an account.");
        // One account cannot be guessed from many addresses at once either.
        if (!registering && !allowAuth(`account:${accountEmail}`, 30, 3600000)) {
          audit("login_throttled", request, { email: accountEmail });
          response.setHeader("Retry-After", "3600");
          fail(429, "Too many attempts on this account. Try again in an hour.");
        }
        const attemptKey = `${clientAddress(request)}:${accountEmail}`;
        let attempt = attempts.get(attemptKey);
        if (attempt?.until <= Date.now()) { attempts.delete(attemptKey); attempt = undefined; }
        if (attempt?.until > Date.now() && attempt.count >= 8) { audit("login_throttled", request, { email: accountEmail }); fail(429, "Too many attempts. Try again in 10 minutes."); }
        for (const [key, value] of attempts) if (value.until <= Date.now()) attempts.delete(key);
        let user;
        if (registering) {
          const name = string(body.name);
          newPassword(password, { email: accountEmail, name });
          const region = string(body.region);
          if (!name || (role === "customer" && !region)) fail(400, "Name and region are required.");
          if (db.prepare("SELECT id FROM users WHERE email = ?").get(accountEmail)) fail(409, "An account with this email already exists.");
          const { salt, hash, kdf } = await hashPassword(password);
          user = userView({ id: randomUUID(), name, email: accountEmail, role });
          db.exec("BEGIN");
          try {
            db.prepare("INSERT INTO users (id, name, email, role, salt, password_hash, kdf) VALUES (?, ?, ?, ?, ?, ?, ?)").run(user.id, name, accountEmail, role, salt, hash, kdf);
            if (role === "customer") {
              db.prepare("INSERT INTO customers (id, business_id, user_id, name, email, region, profile) VALUES (?, NULL, ?, ?, ?, ?, ?)")
                .run(randomUUID(), user.id, name, accountEmail, region, JSON.stringify({ fullName: name, email: accountEmail, profileRegion: region }));
            }
            db.exec("COMMIT");
          } catch (error) { db.exec("ROLLBACK"); throw error; }
          audit("account_created", request, user, role);
        } else {
          attempts.set(attemptKey, { count: (attempt?.count || 0) + 1, until: attempt?.until || Date.now() + 600000 });
          const stored = db.prepare("SELECT * FROM users WHERE email = ?").get(accountEmail);
          const check = await checkPassword(password, stored);
          if (!check.ok || stored.role !== role || stored.disabled) {
            audit("login_failed", request, { id: stored?.id, email: accountEmail });
            fail(401, "Email, password, or account type is incorrect.");
          }
          // Older hashes are upgraded to the current settings now that the password is known to be right.
          if (check.needsRehash) await setPassword(stored.id, password);
          user = userView(stored);
          attempts.delete(attemptKey);
          audit("login", request, user);
        }
        const csrf = startSession(user, request, response);
        sendJson(response, 200, { ok: true, user, csrfToken: csrf, customers: listCustomers(user) });
        return;
      }
      if (pathname === "/api/auth/logout" && request.method === "POST") {
        const leaving = currentUser(request);
        if (leaving) audit("logout", request, leaving);
        db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sessionHash(sessionToken(request)));
        response.setHeader("Set-Cookie", `${cookieName(request)}=; ${cookieFlags(request)}; Max-Age=0`);
        sendJson(response, 200, { ok: true });
        return;
      }
      const user = requireUser(request);
      if (["/api/auth/password", "/api/auth/account"].includes(pathname) && !allowAuth(`password:${user.id}`, 10, 600000)) {
        // A stolen session must not be able to guess the password quickly.
        response.setHeader("Retry-After", "600");
        fail(429, "Too many attempts. Try again in 10 minutes.");
      }
      if (pathname === "/api/auth/password" && request.method === "POST") {
        const body = await readJsonBody(request);
        const password = newPassword(body.newPassword, user);
        if (!await verifyPassword(user.id, body.currentPassword)) { audit("password_change_failed", request, user); fail(403, "Current password is incorrect."); }
        await setPassword(user.id, password);
        audit("password_changed", request, user);
        // Every other device is signed out. This session stays.
        db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(user.id, sessionHash(sessionToken(request)));
        sendJson(response, 200, { ok: true }); return;
      }
      if (pathname === "/api/auth/account" && request.method === "DELETE") {
        const body = await readJsonBody(request);
        if (user.role === "business" && !user.isAdmin) fail(403, "Ask your business admin to remove this account.");
        if (!await verifyPassword(user.id, body.password)) { audit("account_delete_failed", request, user); fail(403, "Password is incorrect."); }
        audit("account_deleted", request, user);
        inTransaction(() => {
          const members = user.role === "business" ? db.prepare("SELECT id FROM users WHERE business_owner_id = ?").all(user.id).map(row => row.id) : [];
          const customerIds = user.role === "business"
            ? db.prepare("SELECT id FROM customers WHERE business_id = ?").all(user.id).map(row => row.id)
            : db.prepare("SELECT id FROM customers WHERE user_id = ?").all(user.id).map(row => row.id);
          for (const id of customerIds) deleteCustomerRows(id);
          for (const id of [...members, user.id]) {
            db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
            db.prepare("DELETE FROM users WHERE id = ?").run(id);
          }
        });
        response.setHeader("Set-Cookie", `${cookieName(request)}=; ${cookieFlags(request)}; Max-Age=0`);
        sendJson(response, 200, { ok: true }); return;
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
          newPassword(password, { email: accountEmail, name });
          if (db.prepare("SELECT id FROM users WHERE email = ?").get(accountEmail)) fail(409,"An account with this email already exists.");
          if (db.prepare("SELECT COUNT(*) AS count FROM users WHERE business_owner_id = ? AND disabled = 0").get(user.id).count >= 100) fail(400,"A business can have up to 100 active employees.");
          const { salt, hash, kdf } = await hashPassword(password);
          const id = randomUUID();
          db.prepare("INSERT INTO users (id, name, email, role, salt, password_hash, kdf, business_owner_id) VALUES (?, ?, ?, 'business', ?, ?, ?, ?)")
            .run(id,name,accountEmail,salt,hash,kdf,user.id);
          audit("employee_created", request, user, accountEmail);
          sendJson(response,201,{ok:true,employee:{id,name,email:accountEmail,active:true}}); return;
        }
        if (employeeMatch[1] && request.method === "PUT") {
          const body = await readJsonBody(request);
          const employee = db.prepare("SELECT id, name, email FROM users WHERE id = ? AND business_owner_id = ? AND disabled = 0").get(employeeMatch[1],user.id);
          if (!employee) fail(404,"Active employee account not found.");
          await setPassword(employee.id, newPassword(body.password, employee));
          audit("employee_password_reset", request, user, employee.email);
          db.prepare("DELETE FROM sessions WHERE user_id = ?").run(employee.id);
          sendJson(response,200,{ok:true}); return;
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
          audit("employee_disabled", request, user, employee.id);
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
        if (!name || !region) fail(400, "Customer name and region are required.");
        const id = randomUUID();
        const profile = { fullName: name, email: accountEmail, profileRegion: region };
        db.prepare("INSERT INTO customers (id, business_id, user_id, name, email, region, profile) VALUES (?, ?, NULL, ?, ?, ?, ?)").run(id, user.businessId, name, accountEmail, region, JSON.stringify(profile));
        sendJson(response, 201, { ok: true, customer: customerView(customerForUser(user, id)) });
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
          const current = customerForUser(user, customer.id);
          if (body.expectedRevision !== current.revision) fail(409, "Profile changed. Reload before changing resume versions.");
          let version;
          let name;
          const tailored = !versionMatch[2] && body.profile !== undefined ? JSON.stringify(cleanProfile(body.profile)) : "";
          if (versionMatch[2]) {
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
          db.exec("BEGIN");
          try {
            const now = new Date().toISOString();
            if (!version) {
              // A tailored version arrives with its own content; otherwise the current resume is copied.
              version = {id:randomUUID(), profile:tailored || current.profile};
              db.prepare("INSERT INTO resume_versions VALUES (?, ?, ?, ?, ?)").run(customer.id, version.id, name, version.profile, now);
            } else if (name) db.prepare("UPDATE resume_versions SET name = ?, updated_at = ? WHERE customer_id = ? AND id = ?").run(name, now, customer.id, version.id);
            if (!versionMatch[2] || body.activate === true) {
              const profile = JSON.parse(version.profile);
              db.prepare("UPDATE customers SET resume_version_id = ?, profile = ?, name = ?, email = ?, region = ?, revision = revision + 1 WHERE id = ?")
                .run(version.id, version.profile, string(profile.fullName) || current.name, validEmail(profile.email) ? profile.email.trim().toLowerCase() : current.email, string(profile.profileRegion) || current.region, customer.id);
            } else db.prepare("UPDATE customers SET revision = revision + 1 WHERE id = ?").run(customer.id);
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
          sendJson(response, 200, { ok: true, record: updateJobRecord(customer.id, body.job, body, user) }); return;
        }
        if (!match[2] && request.method === "GET") {
          sendJson(response, 200, { ok: true, customer: customerView(customer) });
          return;
        }
        if (!match[2] && request.method === "DELETE") {
          if (user.role !== "business") fail(403, "Delete your account from Account settings instead.");
          if (!user.isAdmin) fail(403, "Only the business admin can delete a customer.");
          inTransaction(() => deleteCustomerRows(customer.id));
          sendJson(response, 200, { ok: true });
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
          // The resume email is stored as typed. The directory email only follows it once it is complete.
          const profileEmail = validEmail(profile.email) ? profile.email.trim().toLowerCase() : customer.email;
          ensureResumeVersion(current);
          db.exec("BEGIN");
          try {
            db.prepare("UPDATE customers SET profile = ?, name = ?, region = ?, email = ?, revision = revision + 1 WHERE id = ?")
              .run(JSON.stringify(profile), name, region, profileEmail, customer.id);
            db.prepare("UPDATE resume_versions SET profile = ?, updated_at = ? WHERE customer_id = ? AND id = ?")
              .run(JSON.stringify(profile), new Date().toISOString(), customer.id, current.resume_version_id);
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
  return { route, currentUser, checkOrigin, checkCsrf,
    getCustomer: (request, id) => customerView(customerForUser(requireUser(request), id)),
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
    // Stores postings in our own job table. A posting already stored keeps its row and is refreshed.
    storeJobs(jobs, countryCode = "") {
      const insert = db.prepare(`INSERT INTO jobs (provider_id, country_code, title, company, posted_at, stored_at, job) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider_id) DO UPDATE SET title = excluded.title, company = excluded.company, posted_at = excluded.posted_at, job = excluded.job,
          country_code = CASE WHEN excluded.country_code != '' THEN excluded.country_code ELSE jobs.country_code END`);
      let stored = 0;
      inTransaction(() => {
        for (const job of jobs) {
          if (!job?.providerId || !job.title) continue;
          const text = JSON.stringify(job);
          if (text.length > 200000) continue;
          insert.run(String(job.providerId).slice(0, 200), String(countryCode || "").toUpperCase().slice(0, 2), String(job.title).slice(0, 300), String(job.company || "").slice(0, 300), String(job.postedAt || "").slice(0, 40), Date.now(), text);
          stored += 1;
        }
      });
      return stored;
    },
    storedJobs() {
      const rows = [];
      for (const row of db.prepare("SELECT country_code, job FROM jobs ORDER BY posted_at DESC LIMIT 20000").all()) {
        try { rows.push({ countryCode: row.country_code, job: JSON.parse(row.job) }); } catch { /* skip an unreadable row */ }
      }
      return rows;
    },
    storedJobCount() { return db.prepare("SELECT COUNT(*) AS count FROM jobs").get().count; },
    // AI readings of job postings. They hold public posting facts only, so no account check applies.
    jobReadings(ids) {
      const wanted = [...new Set(ids.filter(id => typeof id === "string" && id))];
      const found = new Map();
      for (let start = 0; start < wanted.length; start += 400) {
        const chunk = wanted.slice(start, start + 400);
        for (const row of db.prepare(`SELECT job_id, status, attempts, model, reading FROM job_readings WHERE job_id IN (${chunk.map(() => "?").join(",")})`).all(...chunk)) {
          let reading = null;
          try { reading = row.status === "done" ? JSON.parse(row.reading) : null; } catch { reading = null; }
          found.set(row.job_id, { status: reading ? "done" : "failed", attempts: row.attempts, model: row.model, reading });
        }
      }
      return found;
    },
    // Stores a finished reading. An existing finished reading is kept: each posting is read once.
    saveJobReading(jobId, { reading, model = "", contentHash = "" }) {
      db.prepare(`INSERT INTO job_readings (job_id, status, attempts, model, content_hash, reading, created_at) VALUES (?, 'done', 1, ?, ?, ?, ?)
        ON CONFLICT(job_id) DO UPDATE SET status = 'done', attempts = attempts + 1, model = excluded.model, content_hash = excluded.content_hash,
          reading = excluded.reading, created_at = excluded.created_at WHERE job_readings.status != 'done'`)
        .run(String(jobId).slice(0, 200), String(model).slice(0, 100), String(contentHash).slice(0, 64), JSON.stringify(reading), Date.now());
    },
    // The same posting text is often listed under several job ids. Its reading is reused, not repeated.
    jobReadingByContent(contentHash) {
      const row = contentHash ? db.prepare("SELECT model, reading FROM job_readings WHERE content_hash = ? AND status = 'done' LIMIT 1").get(contentHash) : null;
      try { return row ? { model: row.model, reading: JSON.parse(row.reading) } : null; } catch { return null; }
    },
    failJobReading(jobId, model = "") {
      db.prepare(`INSERT INTO job_readings (job_id, status, attempts, model, created_at) VALUES (?, 'failed', 1, ?, ?)
        ON CONFLICT(job_id) DO UPDATE SET attempts = attempts + 1, created_at = excluded.created_at WHERE job_readings.status != 'done'`)
        .run(String(jobId).slice(0, 200), String(model).slice(0, 100), Date.now());
    },
    jobReadingCount() { return db.prepare("SELECT COUNT(*) AS count FROM job_readings WHERE status = 'done'").get().count; },
    auditEvents(limit = 200) {
      return db.prepare("SELECT at, event, user_id AS userId, email, address, detail FROM audit_log ORDER BY id DESC LIMIT ?").all(Math.min(Math.max(1, Number(limit) || 200), 5000));
    },
    backup: destination => backup(db,destination), close: () => db.close() };
}

module.exports = { createAccounts };
