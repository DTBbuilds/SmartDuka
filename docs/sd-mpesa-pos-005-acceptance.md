# SD-MPESA-POS-005 · Isolated release review

**Decision — blocked for production.** Keep new STK requests paused. This review covers draft [PR #52](https://github.com/DTBbuilds/SmartDuka/pull/52). It grants no deployment, credential migration or live payment approval.

## What the checkout trusts

- The signed session determines the merchant and cashier. The server resolves the shop's order and amount, then reserves the merchant route and attempt before dispatch. A platform subscription account cannot substitute for a shop.
- A callback can trigger a query. Its receipt, amount and success claim cannot credit an order. Match the stored request and the independent shop query. Only a correlated provider query can supply a new receipt. A verified success can have no receipt. Late receipt updates require a completed payment entry with the same checkout ID and amount. Older entries without that link require manual reconciliation. Re-check when evidence becomes available and never invent a reference.
- An uncertain commit, incomplete provider reply, expired prompt or failed lookup leaves the order for review. Do not repeat the prompt or collect another tender for the same sale. Use the original order and transaction IDs to investigate. A missing checkout ID requires operator review.
- Leaving a pending order removes that cart from the active till. A shop- and cashier-specific browser reminder contains only order IDs. Clearing browser storage can remove the reminder. The authoritative order and attempt remain on the server.
- Branch settings direct owners to shop settings. The branch writer is retired, generic branch updates accept only branch fields, and historical branch credentials stay out of normal reads and audit snapshots. Review historical exports and audit data separately. Existing data was not rewritten.

## Isolated verification

Use the checks attached to the exact candidate revision. The browser workflow includes the POS and invoice flows. The API suite runs real Nest guards, locally signed temporary sessions, a test session registry, real schemas and a disposable single-member MongoDB replica set. Daraja responses are controlled fixtures. Browser sessions and API routes in the Playwright POS test are synthetic. These exercises do not establish that a deployed service can accept or settle payments.

| Gate | Required evidence |
| --- | --- |
| Payment and auth | Reject expired or revoked access, wrong shops and cashier edits. Confirm rollback, commit uncertainty, concurrent reservation, replay, late settlement, receipt provenance and key rotation tests. |
| POS and regressions | Desktop owner and mobile cashier flows, setup, pause, stale availability, mismatched order, uncertain response, reload, read-only recheck, support, invoices, full API and web suites, lint and builds. |
| Dependencies | Both production and workspace audits must pass the high-severity threshold. Keep the security job mandatory for deployment. |
| Deployed database | Confirm the target's capabilities and permissions, required indexes and majority semantics. Verify commit, abort and failover with a disposable database using equivalent topology and access. |
| Provider and operations | Confirm the callback route, credential custody, reconciliation, ambiguous-attempt recovery and independent settlement evidence under separate release controls. |

Run the payment suite from the workspace root after a frozen install and shared business-types build.

```sh
NODE_OPTIONS=--experimental-vm-modules pnpm --filter @smartduka/api exec jest --runInBand src/payments/ src/cashier-p0-mpesa-callback.spec.ts
pnpm audit --prod --audit-level=high
pnpm audit --audit-level=high
```

The Node option is for the driver's dynamic OS import in Jest ([NODE-7832](https://jira.mongodb.org/browse/NODE-7832)). No production driver options change. The preflight uses MongoDB `hello` to require a writable replica set or supported router with sessions. A passing preflight cannot replace a successful transaction. A standalone database cannot take the fallback path.

## Merchant key rotation and legacy records

1. Keep `MPESA_PAYMENTS_PAUSED=true` across all instances. Confirm that the emergency pause is effective. An unset value can still allow a canary shop. Preserve settlement workers and existing key access. Identify unresolved attempts by shop and routing revision before making changes.
2. Keep `MPESA_ENCRYPTION_KEY` available to read v1 records, v2 records labelled `legacy` and existing system credentials. Configure `MPESA_SHOP_KEYS_JSON` through the secret store as a map of unique key IDs to independently generated 32-byte keys encoded as 64 hexadecimal characters. Keep key material out of logs, tickets and source control. Reserve the name `legacy`.
3. Stage all required read keys on every instance before changing `MPESA_SHOP_ACTIVE_KEY_ID`. Both named-key settings are required together. If both are absent, a valid legacy key is used for new v2 records. Unknown keys, damaged tags and cross-shop or mixed-field records must fail closed. Avoid mixed-version writers.
4. Disable the merchant and drain created, pending and expired attempts. Retain the original routing and record throughout investigation. Resolve unknown outcomes from independent evidence. Never delete an attempt or mark it failed solely to permit a rotation.
5. For authenticated v1 or v2 records, use the internal `rewrapShopCredentials(shopId)` service under controlled maintenance. It refreshes the set and routing revision behind the same database transaction fence. There is no public rewrap endpoint. The old blind copy script exits without connecting. Unbound records require owner replacement of the full credential set after review. Never import branch or generic credentials automatically.
6. Read back the version, key ID and verification state without exporting secrets. Reverify the merchant for the intended environment. Keep checkout disabled until separate release approval. Rehearse restoring old and new records before retiring any read key. A rollback must retain all keys needed by existing ciphertext.

## Outstanding evidence

The dependency trial still flagged the MongoDB driver under Mongoose 8. The [Mongoose 9 build trial](https://github.com/DTBbuilds/SmartDuka/actions/runs/51860914174/job/160335469290) failed compilation. Resolve the schema, middleware and query compatibility issues before changing the driver major. Workspace findings also cover Android and the archive tool used by the mobile CLI. No advisory is suppressed by the gate.

Check that the server-owned HTTPS origin from `API_BASE_URL` or `RENDER_EXTERNAL_URL` actually reaches the deployed callback. Validate current provider response shapes, settlement and recovery separately. No real merchant secrets, target database, customer funds or provider accounts are needed for the isolated tests.
