# Business Customer Assignments

Employees created from Manage accounts sign in with the email and password set by the admin. Sign-in automatically identifies their stored account type; no account-type selection is needed. Employee access remains limited to assigned customers. Customer directory entries are profiles, not employee login accounts.

## Admin Operations

Business admins now land on Business overview when no customer workspace is selected. The customer directory also has an Admin operations link. All `/api/business/*` endpoints require the business admin's session; mutations additionally require CSRF verification. Employees and personal customers cannot access these screens or endpoints.

Customer rows have a visible Assign employees action with existing employees preselected. Admins can select several customers and use Assign selected. Team & search usage also has Assign customers beside each active employee, with searchable customer checkboxes and existing customers preselected. Saving that employee's list preserves all other employees' assignments. Employees see their assigned customers on their next directory refresh.

- Customers & follow-ups: filter by assigned employee, name/email/phone, overdue actions, missing resume fields, inactivity, or unassigned customers. Missing fields are summary, technologies/skills, and experience entries with role, company, start date and details. An absent end date is treated as a current role. No recent work means no recorded work in seven days (or none ever recorded).
- Last worked records profile edits, job updates, completed follow-ups and successful searches, with existing posting activity as a fallback. Opening the directory, changing assignments and creating a follow-up do not mark a customer as worked. Older profile edits without activity records cannot be reconstructed.
- Admins can add follow-ups for themselves or active employees assigned to that customer, and mark them complete or reopen them. Employee follow-up screens are a later phase; this release manages follow-ups on the admin side.
- Workload & usage shows active assignments, attention counts, applications marked submitted in the last seven days, and daily search usage for each employee. Revoked employees remain visible for attribution, but have no active assignments counted.
- Each customer's report button generates a rolling seven-day report or a seven-day period beginning on the selected date at midnight India time. Reports can be downloaded as text. Opened postings are separate from applications manually marked submitted. Reports use current application records, so undoing an application also removes it from a historical report. Missing fields and last worked are current. Reports are on demand; no emails or scheduled deliveries are sent.

## Import and Bulk Assignment

Import `.csv` or `.xlsx` files with Name (or First name / Last name), Email, Region, and optional Phone columns. The template can be downloaded from Import customers. Limits: 500 rows, 400 KB compressed file size; Excel reads the first worksheet and rejects formulas and workbooks expanded beyond 10 MB. Unsupported or invalid files return an error.

Preview reports invalid and duplicate rows before committing. Valid rows are imported, invalid/duplicate rows skipped. Email comparison is case-insensitive; phone comparison ignores formatting and treats `00` and `+` international prefixes alike. Include country codes consistently: country codes are never guessed from region text. Duplicate detection is scoped to the current business and checks both existing customers and previous valid rows in the file. Commit repeats validation in a database transaction, making retries safe without overwriting customers.

Import can assign all created customers to selected employees. The attention table supports selecting multiple customers and adding employees or replacing all assignments in one transaction. Every customer and employee must belong to the admin's business.

## Search Allowances and Shared Results

Employee allowances are unlimited initially. Admins can set 0 to pause fresh searches, a whole-number daily limit, or clear the field for unlimited. Limits persist in SQLite and reset at midnight India time. Pending reservations count against the limit, successful fresh batches consume one, and failures release it. A fetched batch may make multiple provider requests; the allowance is a batch limit, not an exact provider-credit budget. Reservations left pending after a crash count for the rest of that day.

Identical raw JobsPipe searches are cached within each business for 15 minutes (up to 100 batches). Keys include actual provider filters, cursor and batch size, with set-like filter arrays canonicalized. Concurrent identical requests share one in-flight fetch within the server process. Cache hits and browsing already loaded pages do not consume an allowance. Cache hits remain available when a fresh-search allowance is exhausted. Successful zero-result batches count; partial batches count but are not cached.

Only provider postings are shared. Each customer still receives separate experience filtering, matching, AI assessment storage and a separate search snapshot. Personal customers use their existing billing flow. All new tables are in the existing backed-up SQLite database. In-flight request sharing is process-local; use one app process with this SQLite deployment.

Business admins can select **Assign** beside a customer and select one or more active employees. Saving an empty selection leaves the customer available to admins only. Employees see and access only their assigned customers; admins retain access to all customers in their business. Assignments never cross business boundaries.

Existing customers are unassigned on upgrade. Admins must assign them before employees can access them. Customers created by an employee are assigned to that employee automatically. Assignment access is enforced for profiles, resume versions, job records, searches and AI review caches on the backend, not just the directory UI. Removed employee accounts cannot be assigned. Assignment changes take effect on subsequent server requests; a previously loaded browser view may remain visible until refreshed.

## Duplicate Applications

The same posting can be applied to independently for different customers. For each customer/posting pair, the first mark-as-applied stores the authenticated actor ID, name and time. Client-supplied attribution is ignored. A repeat mark-as-applied returns a conflict without overwriting the original attribution or adding another application-stage event. The update is transactional.

Applied postings show the actor and date when known, and opening them shows a confirmation warning. Opening a posting alone is not an application and does not change existing application attribution. A conflict refreshes saved job states. Only the original applicant or business admin can reset an applied posting to opened/not-tracked; resetting clears its application attribution so a corrected application can be recorded. Old records without attribution show a generic already-applied warning rather than an invented name.

Applications still happen outside TalentTrail. It cannot prevent submission on an external career website, and a warning based on loaded browser data can be stale. Server checks prevent duplicate tracking, not duplicate external submissions. Team members must accurately mark completed applications.
