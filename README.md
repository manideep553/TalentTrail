# TalentTrail

Cloud deployment, secret configuration, authenticated AI, queue limits, and
backup/restore instructions are in [DEPLOYMENT.md](./DEPLOYMENT.md).
Customer Razorpay plans, required keys, webhooks, and daily quota rules are in
[BILLING.md](./BILLING.md). Business billing remains unchanged.

## Run locally

Requires Node.js 24 or newer. From this folder, run:

```sh
npm install
npm start
```

Open http://127.0.0.1:4173/. This starts the app and attempts to start local Ollama.
Use `npm run start:app-only` to start without launching Ollama.
The HTTP listener defaults to `0.0.0.0`; set `HOST=127.0.0.1` for loopback-only
development. Host-header validation still accepts only local URLs unless a
PUBLIC_ORIGIN is configured. Backups run at startup and daily by default.

Set `OLLAMA_MODEL=qwen3:4b-instruct` in the server `.env` to use Qwen for both
resume extraction and job-fit review. `OLLAMA_BASE_URL` must point to the running
Ollama instance (normally `http://127.0.0.1:11434`). Model requests disable thinking
for concise structured output. A second port is not needed to switch models.

## Role-specific resume drafts

Use the file-and-pen **Tailor resume** action on a job posting. The backend reads
the selected customer's saved resume and the posting description, then asks local
Ollama for summary and experience wording and a relevant ordering of existing
skills. Review/edit the suggestions, deselect unwanted changes, and choose
**Save new version**. The original version is preserved. The saved draft becomes
the selected resume and can be copied, downloaded as HTML, or printed to PDF.

Titles, employers, employment dates and contact details are not changed by this
flow. Added skills are rejected; unsupported source quotes and numeric claims are
omitted. These checks do not establish semantic accuracy: a person must still
review the wording. Draft generation does not submit an application or upload a
resume to an employer. A posting description and existing summary or work details
are required. Oversized inputs are rejected rather than silently truncated.

`OLLAMA_RESUME_MODEL` optionally selects another installed model for drafting;
otherwise `OLLAMA_MODEL` is used. No cloud AI API key is needed for local Ollama.
Requests share the bounded AI queue. Identical pending drafts are coalesced and
up to 32 completed drafts are cached in server memory for 15 minutes, keyed by
customer, selected resume content, posting content, endpoint and model. Editing
the resume or posting invalidates reuse; stale drafts cannot overwrite newer
profiles. The cache is not persisted across server restarts. Configured models
skip the extra model-discovery request during matching and tailoring. Fresh
generation still takes time; cache hits do not require model inference.

### Llama 3.1 8B: Built with Llama

To use Llama for resume drafts while keeping the smaller model for extraction
and job matching, install it with `ollama pull llama3.1:8b`, then set
`OLLAMA_RESUME_MODEL=llama3.1:8b` in the server environment and restart the app.
To use it for every AI task, set `OLLAMA_MODEL=llama3.1:8b` as well. Llama's
larger model does not guarantee faster responses; benchmark your own workloads.
No model weights are bundled with this repository.

Llama 3.1 is licensed under the Llama 3.1 Community License, Copyright (c) Meta
Platforms, Inc. All Rights Reserved. Review the
[Community License](https://github.com/meta-llama/llama-models/blob/main/models/llama3_1/LICENSE)
and [Acceptable Use Policy](https://github.com/meta-llama/llama-models/blob/main/models/llama3_1/USE_POLICY.md)
before deployment or redistribution. Commercial use is subject to those terms,
including attribution, redistribution and applicable scale restrictions.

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
requires Find jobs to match the new selection. Continuations and AI reviews from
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
refined with verified AI technology and experience checks as reviews complete.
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
must be 0-11. Search and AI checks use the same effective experience value.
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

The latest successful job search, loaded pages, and completed AI assessments are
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
# Local job-fit review

Open the app through `http://127.0.0.1:4173/`, not as a standalone HTML file.
Opening `index.html` directly redirects to that local server; the server must
already be running. Authentication and saved data require same-origin HTTP.

Job reviews use an adaptive 4K/8K/16K/32K context window and concise structured explanations. Resume extraction and job review keep the selected model loaded for 30 minutes to reduce repeated cold starts (this retains model memory during that interval). The first review can still take longer. Existing per-search assessment caching avoids regenerating completed reviews; jobs continue to be processed sequentially to avoid overloading local hardware.

Completed reviews are also cached persistently by SHA-256 of the matching profile
snapshot, posting content, configured model setting, Ollama endpoint, and review
rules version. New searches attach cached reviews immediately, even when provider
IDs or URLs change. Contact-only profile edits do not invalidate reviews because
contact details are excluded from matching. Relevant profile edits, experience
overrides, or posting changes produce a new key. Each customer has an isolated
cache of up to 500 recently used reviews in the protected application database;
failures are never cached. Cache hits need no Ollama call and survive restarts.
With automatic model selection, the model namespace is `auto`; explicitly set
`OLLAMA_MODEL` when switching models to give each configured model its own cache.

After Find jobs, visible postings are assessed sequentially by local Ollama. The saved customer profile is captured at search time; run Find jobs again after changing it. Contact fields are excluded from the model input. No external AI or API key is used for assessment.

The review separates years of experience, technologies, selected role, and mandatory requirements. Overlapping employment dates count once. Role comparison uses all selected categories and custom job titles against the posting title and responsibilities; matching any one selected role is sufficient. Past roles alone cannot establish that the posting matches current role preferences. A verified experience shortfall, role mismatch, or mandatory gap prevents a Potential match verdict internally. Missing or unsupported evidence remains unknown; there are no synthetic match percentages. AI judgments are advisory, not a guarantee of eligibility.

Each job displays two labeled health bars in one row: YOE and technologies.
Role and requirements are excluded from the displayed health and ranking.
Green means matched; white means not matched or not yet confirmed.
The technologies bar fills proportionally: three of five required technologies
demonstrated in the profile means 60% green. Optional technologies are excluded
by the AI extraction prompt. Evidence is checked against the posting and profile;
repeated names are counted once. Other checks remain binary green/white bars.
YOE is green when calculated work experience is greater than or equal to the
posting's required minimum (the lower bound for a range such as 3-5 years).
Exceeding the range does not penalize YOE. Role and technology suitability remain
separate checks; missing numeric requirements or undated work history stay unknown.
No detailed gap labels or verdict badges are displayed. The count shows aligned checks out of two;
it is not a calibrated suitability score or a probability of being hired.
All four checks use a single AI assessment, not separate inference or provider calls.
Loaded jobs are ordered by minimum required YOE across all groups, lowest first.
Equal-YOE jobs prefer technology matches, then the sum of their two health-bar values, highest
first, including partial technology coverage. Completed reviews update the order without
rebuilding cards or closing expanded descriptions. Company preference breaks ties;
otherwise the original order is retained. Restored results and additional pages use
the same ranking. Ranking only considers loaded jobs, not unseen provider pages.
Saved assessments without individual technology checks are upgraded when their cards become visible.

If Ollama is unavailable, search and Apply continue working. Use Assess fit to retry. The server selects an installed model automatically, or uses `OLLAMA_MODEL` if configured. Active search sessions last 30 minutes; restoring saved results renews the session without querying JobsPipe. Completed assessments are persisted with the customer's latest search. Long descriptions/profile histories are bounded to fit local inference; review the original posting for completeness. Search pagination remains independent of assessment.

## Owner Dashboard

See [Owner Statistics Setup](OWNER.md) to grant your existing account server-configured access to platform-wide statistics. Business admin permissions do not grant platform owner access.

## Business Assignments

See [Business Workflow](BUSINESS.md) for employee customer assignments, upgrade behavior and duplicate-application tracking. Existing customers must be assigned by an admin before employees can access them.
