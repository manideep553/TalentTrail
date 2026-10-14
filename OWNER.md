# Platform Owner Statistics

The statistics page is restricted to explicit existing account IDs in the server's `PLATFORM_OWNER_IDS` environment setting. Business admins and employees do not gain platform access automatically. No public registration field or client-supplied flag grants this permission.

## Enable access

1. Register your own account normally and sign out.
2. In the app directory, run `npm run owner:accounts` in your private server terminal. It lists existing non-employee accounts, including IDs and emails. Do not publish this output.
3. Put your account's ID in `.env`, or your hosting environment secrets:

   ```dotenv
   PLATFORM_OWNER_IDS=your-existing-account-id
   ```

4. Restart the server and sign in again. Open **Owner statistics** using the chart icon in the header.

Multiple trusted owner IDs can be comma-separated. Remove an ID and restart to revoke access, including existing sessions. Do not grant access based on an unverified email. No owner account is selected automatically.

## Metrics

- Active customer accounts, businesses, employees; total customer profiles and resume versions.
- Unique customers with unexpired paid access and per-plan counts. Cancelled renewals with remaining paid time are included.
- All-time captured payments verified by signed Razorpay events, and the subset later fully refunded or disputed. Amounts use the fixed verified plan prices. These are not settlement balances, net revenue, taxes, or provider fees. Payments that are both refunded and disputed are counted once in the revoked subset. Test mode is labelled.
- Fourteen days of quota-counted customer search batches in India time. Released failed searches do not count; in-progress or crash-left reservations do count. Business searches and development billing-bypass searches are not metered by this table.
- Saved/viewed postings, current applied status, and stored AI assessment cache entries. Totals count each customer's records separately.

The statistics endpoint returns aggregates only. The separate owner account directory lists names and emails of all customer login accounts, business admins and employees, with their parent business. Its Customer profiles view also lists business-managed profiles that may not have logins. Both views are paginated and searchable, and require a platform owner session. Password hashes, API keys and session tokens are never returned.

Removal requires the current owner's password and matching target email. It disables access and revokes sessions rather than permanently deleting records. Removing a business admin also disables its employees. Owners cannot remove themselves or a business whose removal would revoke their own owner access. Account changes are audited. Restoration does not revive old sessions, automatically restore employees or restart cancelled subscriptions. Employees cannot be restored while their business admin remains disabled.

Customer removal first cancels unresolved Razorpay subscriptions; provider failures leave account access unchanged. No automatic refund is issued. Partial cancellation across multiple mandates may require merchant reconciliation. Customer profiles and billing history are retained; removal is not privacy-data erasure.

Provider calls, historical model inference counts, compute costs and bank settlement reconciliation are not recorded and are not estimated.

The provider mode label reflects the current key, not each historical payment. Historical test and live charges are not separated in the stored ledger. Use separate test and production data directories to keep financial totals meaningful.

Use a dedicated strong-password owner account, HTTPS in production, and protect server environment access. MFA is not implemented yet.
