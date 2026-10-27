# TalentTrail

Cloud deployment, secret configuration, authenticated AI, queue limits, and
backup/restore instructions are in [DEPLOYMENT.md](./DEPLOYMENT.md).
Customer Razorpay plans, required keys, webhooks, and daily quota rules are in
[BILLING.md](./BILLING.md). Business billing remains unchanged.

Shared PostgreSQL job collection, the global 500-credit daily budget, resumable
updates, catalog-only searches and optional closure monitors are documented in
[JOB_CATALOG.md](./JOB_CATALOG.md). With JOB_CATALOG_DATABASE_URL configured,
searches use the catalog instead of making paid JobsPipe requests per customer.
The provider-pagination details below describe the optional legacy live mode;
catalog mode pages through PostgreSQL and preserves the same matching controls.

Job cards show advertised salary directly after the posted date. Source salary
text retains its pay period; an explicit structured annual range is used only
when the original text is absent and its currency is known. Estimated benchmark
salaries and missing pay show nothing. Salary is retained in new/refreshed catalog
postings and saved jobs; older catalog rows gain this metadata through regular
reconciliation rather than an extra paid bulk refetch.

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

Install the selected model with `ollama pull qwen3.5:4b` if it is not already
listed by `ollama list`. Set `OLLAMA_MODEL=qwen3.5:4b` in the server `.env` to use Qwen for both
resume extraction and job-fit review. `OLLAMA_BASE_URL` must point to the running
Ollama instance (normally `http://127.0.0.1:11434`). Model requests disable thinking
for concise structured output. A second port is not needed to switch models.
Restart the app after changing its model configuration. Existing AI cache keys
include the configured model, so assessments from another model are not reused.
Changing models does not add image input to the current text-extraction pipeline.

For less RAM use on a laptop, use the same smaller model for every task, for
example `OLLAMA_MODEL=qwen3.5:4b` and
`OLLAMA_RESUME_MODEL=qwen3.5:4b`. Set `OLLAMA_KEEP_ALIVE=0` to unload
after each response and `OLLAMA_MAX_CONTEXT=8192` to limit context memory.
This trades repeated model-loading time and maximum input length for less RAM.
Qwen3.5 4B can use more memory than the previous Qwen3 4B package; download size
is not total runtime memory, and a model change does not guarantee faster responses.
Oversized inputs receive an error rather than being silently cut off. Keep
`AI_CONCURRENCY=1`. Requests use a smaller inference batch of 128. When the app
starts its own Ollama server, it defaults to one loaded model and one parallel
generation; these startup defaults do not reconfigure an already running Ollama.
The default idle residency is now one minute, configurable with
`OLLAMA_KEEP_ALIVE`; the default maximum context remains 32768.

## Uploaded resumes

Uploaded PDF, Word, and text documents (up to 10 MB) are saved in the account
database with the selected customer's resume version. Wait for **Resume saved**
before refreshing. The filename, autofill action, and original-file download
return when the profile opens again. Uploading another file replaces the file
for that version. Other versions and customers keep their own uploads.
Database backups include these files. Files uploaded before this feature need
to be uploaded once more because the browser previously held them only in memory.

## Role-specific resume drafts

Use the file-and-pen **Tailor resume** action on a job posting to generate a draft
directly. No per-skill selection, placement form or example entry is required.
The backend automatically compares the posting with the selected resume, recovers
relevant technologies from existing work, summary and skill evidence, and
prioritizes required technologies before other supported matches. The draft shows
a compact, read-only skill focus and includes the prioritized technology list.

Local Ollama chooses suitable wording and sections for supported skills: relevant
work examples stay with the same employer, important demonstrated skills may be
highlighted in the summary, and skills-only evidence stays out of invented work
history. Technologies found only in the posting are not added. Learning, negated
usage and familiarity are not automatically upgraded into demonstrated experience.
The save and PDF-export endpoints independently validate new technology additions
against the original profile and, when applicable, its uploaded PDF summary.
Review/edit the suggestions and deselect unwanted wording changes. The draft
dialog offers **View resume** and **Download PDF** before saving; both use the
current edits and checked suggestions without creating a version or rerunning AI.
Choose **Save new version** to keep the draft. The original version is preserved. The saved draft becomes
the selected resume and opens in a dedicated viewer with **Download PDF**.
The view and download icons beside the resume-version selector reopen or export
the selected version later, including after refresh, for customers and authorized
business employees. If the version has an uploaded PDF, viewing and exporting
use that PDF, not the generated profile template. Tailoring replaces only matched
summary, skills and experience text objects in a copy of the PDF. Other sections,
page graphics, links and employment facts remain in the original document.
Saving a tailored version stores its edited PDF separately, so the original
upload is unchanged and future downloads retain the edited document.
For PDFs with a single clearly labeled Summary/Profile section and a following
section heading, tailoring reads the summary directly from the document rather
than relying on a paraphrased profile field. Matching reconstructs text by its
page position, including PDFs exported as separate letter objects, and preserves
the effective font size of scaled text. The review shows that original PDF wording.
Duplicate sections or unclear boundaries are not guessed.
If a profile's flat skill list does not occur as one text block, the PDF editor
can use a single bounded Skills/Technical Skills section instead. It preserves
the original categories and their order, recognizes aliases such as React/ReactJS
and Git Hub/GitHub, and adds only missing terms in an empty area below the rows.
Changes to both profile skill lists share one deduplicated addition. It will not
overwrite existing text or graphics or shrink the original skill groups to fit.
If all requested skills already appear, the categorized section stays unchanged.

PDF updates require uniquely identifiable text, no overlapping edits and enough
space for the replacement. Rewritten sections use embedded Noto Sans and can be
slightly smaller (never below 9 pt unless the original was already smaller).
Scanned, signed, encrypted, ambiguous or unsupported PDFs are rejected with an
explanation instead of silently switching templates. Review the actual PDF in
the dialog; shorten or uncheck a suggestion that does not fit. Experience bullet
counts must stay unchanged. PDF editing uses one bounded local worker, with a
30-second timeout and a 20-page limit. No AI or job-provider call is needed for
previewing, downloading or saving a reviewed draft.

Install the PDF worker dependency when setting up another machine or host:

```sh
python3 -m venv .venv
.venv/bin/python3 -m pip install -r requirements-pdf.txt
```

Set `RESUME_PDF_PYTHON` to that environment's Python executable if it is not
`<project>/.venv/bin/python3`. It defaults to `python3` when no environment exists.
The PDFium-backed editor is provided by [pypdfium2](https://pypdfium2.readthedocs.io/en/stable/).
Without an uploaded PDF, the existing profile-based PDF export remains available
with automatic page breaks. Resume
previews appear only in the dialog, not below the job results.

Titles, employers, employment dates and contact details are not changed by this
flow. New technologies require existing resume evidence; unrelated new skills are rejected.
Unsupported source quotes, technology placements and numeric claims are omitted.
Resume examples are self-reported facts, not independently verified work.
These checks do not establish semantic accuracy: a person must still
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
Draft checks track the selected version and the actual summary, skills,
technologies and work history. An identical autosave or job-board filter update
does not invalidate a pending draft. Genuine resume edits or version switches
still block outdated suggestions; saving a reviewed version retains the normal
profile revision check.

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

Applications opens a separate customer-scoped page at `/#applications`, with
posting search, status/date filters and editable stages. The workspace's Opened
and Applied totals link to that page; Saved jobs stays in the job board. Browser
Back and refresh preserve page navigation, and Back to workspace returns to the
previous workspace section. The page is available in personal and business-managed
customer workspaces.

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

Job search targets at least 400 eligible postings per action using grouped filters.
It follows provider cursors in rounds of up to 400 raw postings, including when the
provider plan caps individual pages at 25 or 100. Collection stops at 400 new
eligible jobs, provider exhaustion, a partial failure, 10 rounds, a 60-second time
budget, or 2,000 stored raw jobs. Each round makes at most eight provider requests.
Consequently narrow searches or limited provider coverage may return fewer than
400; no postings are fabricated and no matching rules are relaxed. Larger batches
can spend more search/enrichment credits. Partial batches retain their continuation.
With technology preferences, every batch fetches two streams together. One sends
`description_or` for any entered technology and its aliases; the other uses the
same role/company/location scope with `description_not`. The shared 400-posting
budget and eight-request cap are divided between streams. Each stream keeps its
own continuation cursor. Both are combined before experience filtering, ranking,
and pagination. The second stream only appends postings with
an explicit empty enriched `technologies` list and no `technology_slugs` evidence.
Known nonmatching technologies are excluded, and missing technology data is not
classified as empty. Empty detection can mean extraction is incomplete, not proof
that a posting mentions no technologies. Both streams retain the strict YOE filter.
Duplicates are removed by posting identity and canonical URL across both streams.
The entire multi-round action uses one customer/employee search allowance. Raw
pages are cached independently of customer experience and resume, so another
customer can reuse them while receiving their own matching and assessments.
New searches default to newest posting date first, then the highest count of
shared technologies. Technology coverage, matching percentage, required experience
and company preference break remaining ties. Unknown/future posting dates sort
last. The provider is explicitly asked for newest-first results. Other sort modes
remain available.
Without technology preferences, one broad enriched search is used.
Up to 32 distinct technologies are accepted, with 100 characters per technology.
`include_technologies: true` enables billed enrichment: one extra credit per
returned posting naming technologies, once per job per calendar month. Posts with
no detected technologies have no extra enrichment charge; base search credits
still apply. There is no background provider prefetch. Run a new search to use
this workflow; older saved searches retain their original query plans.
Numbered pagination displays 20 jobs per page with Previous/Next controls and
ellipses for large page sets. Loaded pages switch locally without provider calls.
The left sidebar contains view, work-mode and sorting controls, plus a searchable
company list with posting counts. Selecting one company filters all loaded pages
locally by the employer name, not by words in the posting. All companies clears
the selection. The filter combines with saved/applied views and work mode, persists
per customer/resume version, and resets for a new Find jobs search. Company-list
search only narrows the choices; it never fetches postings. On narrow screens the
sidebar becomes a filter band above the results.
Next targets another 400 eligible postings only when moving past the loaded pages; scrolling
does not trigger requests. The final page count is unknown while a cursor remains,
so trailing ellipses indicate more pages rather than inventing a last page number.
Existing cards retain their expansion state and duplicate postings are removed. Searches retain up to 2,000
raw postings and expire after 30 minutes; provider coverage, filters, and rate limits
can reduce the number of matching results.

Country, state/province, and city selectors use a bundled location dataset.
Role filters accept short job titles, not resume responsibilities or section
paragraphs. Both AI/fallback extraction and search validate titles. A request with
no valid role is rejected before spending provider credits; select a role category
or enter a concise job title. Custom titles and titles from work history use the
same validation, without rewriting actual posting titles.
Selecting a country alone searches all its states and cities. State selection
narrows the search; up to ten cities are combined in a single city OR filter.
Changing country or state clears dependent selections. Job results are limited
to the postings returned by the job provider, not a census of every vacancy.

Profile, experience, search, and company-priority changes autosave to the server.
Find jobs waits for pending saves and constructs its request from the confirmed
saved profile, including edits made while a save was in flight. A profile-revision
check rejects stale new-search requests rather than mixing old filters with a
newer server profile. Contact edits do not trigger paid searches automatically;
Find jobs starts a new search and pagination keeps the original search snapshot.
Browser and backend share one experience-date calculation, including overlap
handling, so displayed YOE and request/server YOE stay consistent.
Search includes optional Years and Months experience overrides, saved separately
from dated work history. Leave both blank to use calculated experience; months
must be 0-11. Search and AI checks use the same effective experience value.
Jobs match when the stated minimum YOE is between user YOE - 1 and user YOE + 1,
including both endpoints, with the lower bound clamped at zero. For 4 YOE this
includes requirements from 3 through 5 years. Newest postings rank first across
both experience groups, followed by shared technologies. Both groups
use the same provider results without duplicate fetches. Jobs without a stated YOE
are included in a separate unspecified-experience group, without experience-score
credit. Known requirements outside the YOE window remain excluded. Saved searches
reapply this rule to their existing raw postings on refresh without a provider call.
For a 3-5 YOE posting,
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

The review separates years of experience, technologies, selected role, and mandatory requirements. Overlapping employment dates count once. Role comparison uses all selected categories and custom job titles against the posting title and responsibilities; matching any one selected role is sufficient. Past roles alone cannot establish that the posting matches current role preferences. A verified experience shortfall, role mismatch, or mandatory gap prevents a Potential match verdict internally. Missing or unsupported evidence remains unknown. AI judgments are advisory, not a guarantee of eligibility.

Each job shows two green/white progress bars side by side: Technology and Profile fit.
Technology shows the fraction of distinct listed technologies matched by the profile,
refined by validated AI technology checks when available. Profile fit equally weights
numeric experience, AI-reviewed role alignment and mandatory requirements. Unknown
or missing checks earn no credit, so a missing requirement cannot inflate the bar.
Posting age contributes to neither bar. Newest-first ordering and technology-match
priority are unchanged; the mean of both components breaks remaining score ties.
Experience gets full credit at or above the posting's stated minimum; a shortfall
of up to one year reduces that component linearly to zero. Technology coverage
is independent of experience. Missing technologies earn no technology credit.
The percentages describe matching evidence, not hiring probabilities. Scores appear
immediately and still work when AI is unavailable. Reviews can update scores
without rebuilding cards or closing descriptions. Earliest posted, Newest posted,
Experience and Technology sort options can override the default ranking.
Restored results and additional pages use the same scoring. Ranking only considers
loaded jobs, not unseen provider pages.
Saved assessments without individual technology checks are upgraded when their cards become visible.

If Ollama is unavailable, search, the base matching percentage and Apply continue working. A new search can retry AI reviews. The server selects an installed model automatically, or uses `OLLAMA_MODEL` if configured. Active search sessions last 30 minutes; restoring saved results renews the session without querying JobsPipe. Completed assessments are persisted with the customer's latest search. Long descriptions/profile histories are bounded to fit local inference; review the original posting for completeness. Search pagination remains independent of assessment.

## Owner Dashboard

See [Owner Statistics Setup](OWNER.md) to grant your existing account server-configured access to platform-wide statistics. Business admin permissions do not grant platform owner access.

## Business Assignments

See [Business Workflow](BUSINESS.md) for employee customer assignments, upgrade behavior and duplicate-application tracking. Existing customers must be assigned by an admin before employees can access them.
