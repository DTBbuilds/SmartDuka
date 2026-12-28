# SD-RETAIL-CONTINUITY-001F — Controlled release gates

Status: candidate only. Do not activate pilot flags or merge a failing candidate.
This is a release checklist, not a claim that acceptance has passed.

## Production deployment (features off)
- Pin PR head and require CI/CD, API and web compilation, Vercel preview and all browser acceptance workflows to pass for that exact head.
- Confirm existing auth/login, Stripe, M-Pesa, Airtel and Pochi regressions remain green.
- Verify production service deployment identities, frontend alias, API health and no unintended feature activation.
- No change to current absolute or idle session lifetime. No automatic idle-lock rollout yet.
- REGISTER_LOCK_ENABLED and CASH_OUTBOX_ENABLED default off. A valid explicit shop ID allowlist is required for either pilot; do not use wildcard or global enablement.
- Never clear device data or IndexedDB as a troubleshooting step when unsynchronised sales may exist.

## Isolated pilot acceptance (before activation)
Use authorised test shop, test identities and controlled non-provider cash fixtures. No real payment provider calls.
- Mobile and desktop shop selection: intentional choice, remembered shop, suspended shop, keyboard and screen reader.
- Login, registration, DTB brand credit and safe external navigation.
- Session renewal: simultaneous tabs, network error, explicit revocation, expiry, different user, logout during refresh; never adopt another account.
- Register lock: no API access while locked, invalid PIN and exhausted attempts, expired ticket, concurrent unlock, stale session after unlock, branch/price/stock change, safe cart restoration.
- Cash outbox: persist before request, interrupted response, retry same original identity, reject mismatched canonical order/tender, no duplicate stock or payment projections, storage failure, multi-tab claims, tenant isolation.
- Inspect actual database uniqueness indexes, stock audit evidence, payment projections and terminal order completion. A mocked browser result alone is not database-level evidence.
- Preserve legacy records, unresolved device-only sales and review cases. No automatic stock or financial corrections.
- Read-only cashbook and Hyper Engine alert checks; backlog reports cover server-observed records, not invisible device queues.

## Remaining limitations
- Full cold-start offline operation is not supported. No offline PIN unlock. Access-token renewal and sign-out still depend on internet connectivity.
- Extended trusted-device sessions and cookie-only migration are not yet implemented. Cross-origin local credential fallback remains.
- Current outbox is cash-only, for eligible simple sales; electronic payments require their own confirmation path.
- Unresolved server records require manual reconciliation; no automated completion or repair is authorised.
- A feature-off deployment is distinct from pilot acceptance. Obtain explicit operational acceptance before changing pilot configuration. Stop the pilot on unexpected duplicate, scope mismatch, missing sale or inventory discrepancy; preserve all evidence.
