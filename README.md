# TalentTrail

Cloud deployment, secret configuration, and
backup/restore instructions are in [DEPLOYMENT.md](./DEPLOYMENT.md).

## Run locally

Requires Node.js 22.13 or newer (24 recommended). From this folder, run:

```sh
npm install
npm start
```

Open http://127.0.0.1:4173/. The app needs no AI model or other local service.
On a Mac you can also double-click `Restart TalentTrail.command`.
The HTTP listener defaults to `127.0.0.1` (this computer only) in development and
`0.0.0.0` in production. Set `HOST=0.0.0.0` to reach it from other devices on your
network. Host-header validation still accepts only local URLs unless a
PUBLIC_ORIGIN is configured. Backups run at startup and daily by default.

## Resume workspace

On wide screens the editor and the resume preview sit side by side; the job list is
below them. Save profile and Find jobs stay pinned to the bottom of the editor.
Total experience counts calendar months across dated roles, counts overlapping roles
once, and is the same figure the server uses for search and fit checks.
Autofill only replaces fields the resume supplies; fields it does not mention are kept.
Profile strength lists what is still missing, and each item opens the field that fixes it.
Run `npm test` after changes.

## Account settings and data removal

The gear button in the header opens Account settings. Any signed-in user can change
their password (current password required; other devices are signed out). Customers
and business admins can delete their account with their password. Deleting a customer
account removes its profile, resume versions, saved jobs and history. Deleting a
business removes every customer profile it manages and all employee accounts.
Business admins can delete a single customer from the directory. Admins can set a new
password for an employee from Employee accounts. There is no email-based "forgot
password" yet because the app does not send email.

## Job matching rules

A posting is shown when its stated minimum is below the candidate's experience plus one
year. Postings that state no minimum are kept and marked "Experience not stated". The
minimum is read only from phrases about the applicant ("requires 3 years of
experience"), not from phrases such as "founded 15 years ago". Closest matches rank
first. Opening a card shows the reason for each check. Expected package is a personal
note; Preferred keywords mark postings and do not filter the search.

## Accounts

Choose Customer or Business, then create an account on first use.
Customer accounts open their personal resume workspace.
Customer and business-managed workspaces share Save/Hide, Applied jobs, work-mode
filters, sorting, and editable application stages. Each workspace shows its own
progress totals and recent applications; customer accounts cannot access other
customers' data.

The Profile section includes a Resume version selector, a copy button to create
a named version, and a rename button. Up to 10 versions can be saved per customer.
New versions copy the currently selected profile, experience and search settings;
edits and resume autofill affect only the selected version. Existing profiles
become Main resume automatically. The selected version and its structured resume
details persist on the server; uploaded original files are not stored by this feature.
Switching saves pending edits, clears a search made with another version, and
requires Find jobs to match the new selection. Continuations from
the old selection are rejected. Saved/hidden/applied/viewed jobs remain shared
for the customer; historical assessments from other versions are not displayed.
Business accounts create customer profiles with a name, email, and region,
then open a selected customer's workspace to edit their resume and search jobs.
The email in the customer directory links to the customer's email address.
Business-created profiles belong to that business; they do not automatically
create login accounts or link to independently registered customers.

## Business Employees

Existing business accounts are business admins. The Employee accounts button in
the header opens an admin-only page to create employee logins using a name,
unique login email, and password (8-128 characters). Employees select Business
on the sign-in screen and use those credentials. They can work with all customers
belonging to their business, including creating profiles, but cannot manage
employee accounts or access another business. Their actions retain their own
identity in Activity history. Customer accounts do not have team administration.

Delete account revokes employee access immediately and invalidates every active
session. The account stays listed as Access revoked; customer data and audit
identity are preserved. The retired login email remains reserved. Passwords use
salted scrypt hashing and are never returned by the API. Admins must communicate
initial credentials securely; this app does not email passwords. Up to 100 active
employees are supported per business. Use HTTPS when deploying beyond localhost.

Business-managed workspaces include a read-only Activity history showing the
latest 100 posting opens and application-stage changes for that customer. Each
event stores the authenticated business user's ID, name and email, posting,
previous/new stage, and timestamp. Actor identity comes from the session, not
browser input. Re-saving an unchanged stage does not add an event. Job changes
and their audit events commit together; events persist across server restarts.
Only the owning business can read this history. Existing recorded posting opens
are imported using their actor account; past stage changes were not logged and
cannot be reconstructed. An opened posting is not a submitted application.

Each posting has Save and Hide controls. Saved jobs stay in a customer-specific
shortlist across searches and refreshes; hidden postings stay out of results until
restored from Hidden jobs. The View and Work mode filters operate on stored jobs
without another provider call. Sort by minimum experience (low to high), newest
posted, or best technology match; missing dates sort last. Sorting covers loaded
postings, not pages the provider has not returned yet.

Opening details or the Apply link marks a posting Viewed with a green highlight.
Viewed state persists per customer across searches and refreshes, independently
of the application stage.

Application progress tracks Opened, Applied, Interview, Offer, and Rejected.
Tick a posting's Applied checkbox to record submission and include it in Applied
jobs. Unticking returns its stage to Opened. Applied jobs also includes Interview,
Offer, and Rejected stages, and persists independently of the latest search.
Opening Apply records Opened; later stages are updated manually, since opening a
posting does not confirm submission. The business directory summarizes each
customer's saved jobs, current stages, and recent applications in one place.

Role categories in Search include Fullstack, Frontend, Backend, Cloud, DevOps,
Data, QA/Testing, and Mobile. Select multiple categories and optionally add
custom job titles; roles and common synonyms are grouped in one provider OR
filter. Role choices autosave per customer.

Add up to five preferred companies and reorder them with the arrow controls.
The first company has the highest priority. With Preferred companies only enabled,
all companies are grouped in one provider OR filter. Otherwise companies are ranking
preferences and the provider search stays open to all employers. Priorities apply to
the postings loaded so far; there is no separate request for each company.
Preferences are saved separately for each customer and can be
edited in both personal and business-managed workspaces.
Company-only results verify the actual employer, including regional/legal
name variants and supported abbreviations. Each preferred company shows its
matching posting count or search failure. General opportunities remain available.

Job search retrieves up to 200 raw postings per action using grouped filters.
It follows provider cursors when the plan caps pages below 200, with at most eight
requests per batch. Exhausted cursors, partial upstream failures, and filters can
leave fewer matches. Larger batches can spend more search/enrichment credits.
Partial batches retain their continuation so the next fetch resumes safely.
With technology preferences, search has two sequential stages. First it sends
`description_or` for any entered technology and its aliases. After that cursor is
exhausted, Next starts a role/company/location search with `description_not` to
avoid repeating technology matches. The second stage only appends postings with
an explicit empty enriched `technologies` list and no `technology_slugs` evidence.
Known nonmatching technologies are excluded, and missing technology data is not
classified as empty. Empty detection can mean extraction is incomplete, not proof
that a posting mentions no technologies. Both stages retain the strict YOE filter.
Duplicates are removed across both stages. New searches default to Best profile
match: 75% posting technology coverage and 25% experience proximity initially,
using the rule-based technology and experience checks.
This ranking is not a hiring probability. Other sort modes remain available.
Without technology preferences, one broad enriched search is used.
Up to 32 distinct technologies are accepted, with 100 characters per technology.
`include_technologies: true` enables billed enrichment: one extra credit per
returned posting naming technologies, once per job per calendar month. Posts with
no detected technologies have no extra enrichment charge; base search credits
still apply. There is no background provider prefetch. Run a new search to use
this workflow; older saved searches retain their original query plans.
Numbered pagination displays 20 jobs per page with Previous/Next controls and
ellipses for large page sets. Loaded pages switch locally without provider calls.
Next fetches another batch of up to 200 raw postings only when moving past the loaded pages; scrolling
does not trigger requests. The final page count is unknown while a cursor remains,
so trailing ellipses indicate more pages rather than inventing a last page number.
Existing cards retain their expansion state and duplicate postings are removed. Searches can show up to 500
postings and expire after 30 minutes; provider coverage, filters, and rate limits
can reduce the number of matching results.

Country, state/province, and city selectors use a bundled location dataset.
Selecting a country alone searches all its states and cities. State selection
narrows the search; up to ten cities are combined in a single city OR filter.
Changing country or state clears dependent selections. Job results are limited
to the postings returned by the job provider, not a census of every vacancy.

Profile, experience, search, and company-priority changes autosave to the server.
Search includes optional Years and Months experience overrides, saved separately
from dated work history. Leave both blank to use calculated experience; months
must be 0-11. Search and the fit check use the same effective experience value.
Jobs are grouped by stated minimum YOE: [user YOE - 1, user YOE) first, then
[user YOE, user YOE + 1). Upper bounds are strictly excluded. Best profile match
ranks within each group, keeping the lower-experience group first. Both groups
use the same provider results without duplicate fetches. Requirements without a stated YOE are
excluded, and low result counts never relax the filter. For a 3-5 YOE posting,
the minimum used for filtering is 3. Run a new search to apply changed criteria.
A tab-local draft protects changes during an immediate refresh and is removed
after successful saving or sign-out. The selected business customer also restores
after refresh. Save profile retries saving immediately if a request fails.
Returning to the business directory also saves the open customer's changes.

The latest successful job search, loaded pages, and their fit checks are
stored per customer in the database. Refreshing or reopening a workspace restores
these results without another JobsPipe request. Results remain until a new search
successfully replaces them, even across server restarts. The search-time profile
is retained so restored results and subsequent pages use the original criteria.
Next recovers the saved cursor if its in-memory session expired or the server
restarted, without re-fetching page one. An exhausted cursor returns the saved
results without another provider request. Failed requests leave loaded jobs intact.
Apply opens the original job posting and records an Opened activity for that
customer. Completing and submitting the application happens on the job site.

Accounts, password hashes, sessions, profiles, and activity are stored in
`.data/accounts.sqlite`, which is excluded from Git and cannot be served by
the web server. Use `APP_DATA_DIR` to choose another database directory.
JobsPipe credentials remain in `.env` on the server as `JOBSPIPE_API_KEY`.
The browser uses GET `/api/jobs`; the server sends authenticated POST requests
to `https://api.jobspipe.dev/v1/jobs/search` using the required Bearer header.
Country, city, state, remote, title and company filters use structured fields.
Common role equivalents and full-stack/frontend/backend spellings are included
in the provider's title OR filter; custom titles with seniority qualifiers are
left unchanged. Returned posting titles are never renamed. Company and location
constraints remain in place when role synonyms are expanded.
Pagination uses `metadata.next_cursor`, with up to 25 results per provider page
and one provider page per Find jobs or uncached Next action. Returned postings use
your plan's credits, including enabled technology-enrichment charges. No resume
or contact data is sent to JobsPipe. Original titles and descriptions are
preserved, and ATS posting links are preferred when available.
Expanded job details show validated recruiter emails supplied in JobsPipe's
`recruiter_emails` field. These contacts come from posting text, do not establish
the identity of the assigned hiring manager, and may be absent. No contacts are
guessed, generated, or fetched from a separate enrichment service. Email links
open the user's mail application; the app never sends an email automatically.

## Security

The local server enforces customer ownership, hashed passwords, CSRF tokens,
login throttling, request size and type limits, and safe HTTP/HTTPS posting links.
Sessions expire after 30 minutes of inactivity or seven days at most. Signing
out also clears other open tabs. Browser policy blocks inline and third-party
scripts, framing, camera, microphone, and geolocation access. Resume readers are
bundled locally; PDF evaluation is disabled and files are limited to 10 MB.

The app listens on loopback for local use. Public hosting needs HTTPS and
deployment-specific origin/proxy configuration. `COOKIE_SECURE=1` adds the
Secure cookie flag for an HTTPS deployment.

## Verify

```sh
npm test
```
# Job fit check

Every posting gets an instant fit check made by rules in `job-review.js`: minimum years against your dated experience, required technologies against your profile, role family, and degree or certificate requirements.

## AI reading (optional)

If a model is configured, the AI reads each posting once and the reading is stored by job id (`job_readings` table). After that, the stored reading is used for every search by every account, so a posting never costs a second read. The reading supplies what the posting asks for (minimum years, required and optional technologies, degree, certificates, other hard requirements, a one-line summary). Comparing that with a profile is still done by the rules, so it stays instant and nothing about a user is sent to the model.

- Postings on screen are read first. Until a reading arrives the card shows the rule check and says the AI is reading.
- `AI_READ_AHEAD=1` also reads every posting a search returns in the background. On a small server that means hours of CPU.
- A posting whose reading fails three times keeps the rule check.
- Settings: `OLLAMA_MODEL` (and `OLLAMA_BASE_URL`) for a local model, or `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` for a hosted service with the OpenAI chat format. With neither set, the rule check runs alone.

See `SECURITY.md` for how each level of the app is protected.

# Our own job table

Every posting the app receives is stored once by job id in the `jobs` table. With `JOB_SOURCE=database`, or with no `JOBSPIPE_API_KEY`, searches are answered from that table alone and no outside job service is called.

- `npm run export-jobs` collects every posting saved in the local database into `seed-jobs.json`.
- The server loads `seed-jobs.json` into the job table at start-up, so shipping that file with a deploy carries the postings to the live site.
- The page opens with every stored posting (`GET /api/jobs/all`, up to 500). Find jobs narrows the list to the details entered; a blank detail filters nothing. "Show all jobs" goes back.
- Stored postings are not refreshed. Old ones may already be closed.
