# Customer Billing with Razorpay

| Customer Plan | Monthly INR Price | Daily Searches |
| --- | ---: | ---: |
| Starter | 100 | 2 |
| Plus | 500 | 12 |

Business accounts and employees are not charged or quota-limited by this feature.
Public Business registration remains available from the existing app. Before a
public paid launch, decide whether Business registration should be invitation-only
to prevent people choosing a free business account instead of a customer plan.

## Setup

1. Enable Razorpay Subscriptions on your merchant account. Start with Test Mode.
2. Create two plans in the Razorpay Dashboard: period `monthly`, interval `1`,
   quantity `1`, currency `INR`. Starter amount is **10000 paise**; Plus amount is
   **50000 paise**. The backend verifies these values before creating checkout.
3. Set the following in your hosting secret store (or local ignored `.env`):
   - `RAZORPAY_KEY_ID`
   - `RAZORPAY_KEY_SECRET`
   - `RAZORPAY_WEBHOOK_SECRET` (separate from the API secret)
   - `RAZORPAY_PLAN_STARTER` (the `plan_...` ID)
   - `RAZORPAY_PLAN_PLUS` (the `plan_...` ID)
4. Configure a Razorpay webhook pointing at
   `https://YOUR_DOMAIN/api/billing/webhook`, with the same webhook secret.
   Select `subscription.charged`, `subscription.cancelled`,
   `subscription.completed`, `subscription.halted`, `subscription.paused`,
   `subscription.pending`, `payment.refunded`, and `payment.dispute.created`.
5. Use a publicly reachable HTTPS test deployment for webhook delivery. Razorpay
   cannot deliver directly to your computer's localhost URL.
6. Test successful and failed payments, renewals, cancellation, retries, refunds,
   expiry and daily reset end-to-end in Razorpay Test Mode before switching keys.
   Keep test/live API keys, plan IDs and webhook configurations separate.

No live credentials or merchant configuration were supplied, and no real payments
were created during development. The included tests mock Razorpay. Checkout
buttons are disabled until the required configuration exists. Existing customers
are not automatically assigned a paid plan.

## Customer Flow

Customers open **Plans & billing** using the wallet icon, choose a plan, then
follow **Continue on Razorpay**. Payment and recurring mandate authorization happen
on Razorpay's hosted page, never inside TalentTrail. Refresh billing after payment;
only a valid signed `subscription.charged` event with a captured, correctly-priced
INR payment grants access. Browser callbacks and authorization events do not.
The app never receives or stores card numbers, CVV or bank login credentials.

Subscriptions run monthly for up to 12 charges. The page discloses this limit.
Cancellation stops future renewals; a captured paid period stays available until
its verified expiry. No automatic refund is issued by cancellation. Refunds and
disputes are handled in Razorpay, with full refunds/current-payment disputes
revoking the corresponding entitlement. A new plan cannot be created while an
existing subscription or mandate is unresolved, preventing parallel billing.
Changing tiers requires cancelling and waiting for paid access to expire; there
is no automatic proration or immediate paid upgrade in this implementation.

Prices are fixed as advertised. Do not add provider-side taxes, discounts or
addons without also updating price disclosures and payment verification. Set
your customer terms, privacy policy, tax/invoicing and refund policies before a
live launch. Those merchant decisions are not supplied by this code.

## Search Limits

- Limits belong to the customer **account**, not the resume version, browser or
  session. They reset at midnight **Asia/Kolkata**.
- One new search or one additional fetched batch uses one allowance. A batch can
  internally make multiple provider cursor requests for up to 200 raw postings.
- Switching between loaded 20-job pages, restoring saved results and an exhausted
  continuation do not consume allowance. A successful search with no matches does.
- The server reserves allowance transactionally before contacting JobsPipe. A
  failed request releases it; a partially successful batch consumes it.
- Reservations left by a crash conservatively count for that day because the
  provider may already have billed the request. Allowance is not reset by renewals
  or plan selection. Exhausted daily quotas return 429; unpaid/expired accounts 402.
- `BILLING_ENFORCED=1` is the default. `0` is a development/test-only bypass and is
  rejected when NODE_ENV is production. In development, `0` also removes the
  20-searches-per-10-minutes frequency cap on job searches. One search per account
  runs at a time; authentication, AI request limits and business employee
  allowances still apply. Keep the production default enabled.

## Verification and Operations

Webhook HMAC-SHA256 verification uses the exact raw body and a timing-safe
comparison. Stored subscription IDs determine account ownership; webhook notes
and browser-supplied user IDs do not. Event hashes and unique payment IDs make
retries idempotent; older payments cannot move expiry backwards or reset quota.
Refund/dispute revocations are retained to protect against out-of-order delivery.
Billing tables live in the existing SQLite database and its automatic backups.

Monitor Razorpay webhook delivery failures and reconcile captured payments with
subscription entitlements before launch and regularly afterward. There is no
automatic reconciliation job or email invoice sender in this version. If webhook
delivery fails, entitlement is not granted until the event is successfully retried.
Disputes resolved in the customer's favour require merchant review; this code
does not automatically reverse its dispute restriction.

Official references:
- https://razorpay.com/docs/api/payments/subscriptions/create-subscription/
- https://razorpay.com/docs/api/payments/subscriptions/create-plan/
- https://razorpay.com/docs/webhooks/subscriptions/
- https://razorpay.com/docs/webhooks/validate-test/
