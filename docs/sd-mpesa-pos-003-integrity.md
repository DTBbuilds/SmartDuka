# SD-MPESA-POS-003 — transaction integrity and credential isolation

Status: development candidate only; no production activation. Builds on SD-MPESA-POS-002 in PR #52.

## Implemented
- Merchant credential ciphertext uses AES-256-GCM with authenticated associated data bound to canonical shop ID, field name and binding format version. The canonical shop configuration remains authoritative. All three credentials must be replaced together, and legacy records are not silently rewritten. Existing settlement and isolated sandbox fixture reads retain legacy compatibility; unbound credentials cannot qualify for live POS checkout.
- Readiness authenticates the stored ciphertext, verifies the provider environment and rejects unavailable, disabled or paused shops. Metadata presence is not enough.
- Routing edits check unresolved created/pending/expired attempts and require a configured active merchant to disable checkout before changing credentials or routing. Configuration writes use optimistic comparison with the prior update timestamp. Each changed routing configuration gets a new random revision.
- New transaction records retain the routing revision and provider environment. Before dispatch, a recorded attempt with a routing revision rechecks the shop. Settlement queries locate the owned transaction before provider I/O, compare routing revision, short code and environment, and leave incompatible or unknown outcomes unresolved. Query has bounded timeout; non-success HTTP responses never establish settlement.
- Tests cover tenant/field ciphertext substitution, missing binding, unreadable ciphertext, predispatch routing drift, pending-payment edit rejection and post-initiation revision mismatch, alongside existing mocked provider callback/query/order-convergence tests.

## Remaining release gates
- Exact-head CI and authenticated mobile/desktop POS acceptance (including cart preservation and stale status).
- The config-change preflight and attempt creation span different documents. Disabling checkout, optimistic updates and final re-read reduce but do not fully eliminate cross-process races. An atomic multi-document interlock or immutable versioned credential store is still required before production-grade rotation can be claimed.
- Legacy attempts have no routing revision or environment evidence. They retain existing settlement compatibility and require controlled review; no blind migration, deletion or reset.
- Binding version is not key rotation. Multi-key versioning, backup/restore, key custody and a reviewed migration plan remain outstanding. Do not rotate active merchant credentials with unresolved transactions.
- Audit remaining lean/aggregation exports, generic PaymentConfig and telemetry. Verify provider callback evidence, receipt provenance, merchant settlement and full order/stock/ledger convergence in a separately authorized isolated acceptance environment. No real payment was initiated in this work.
- Platform emergency pause, sandbox configuration and existing production data remain unchanged. No claim of live readiness, actual merchant settlement or certification is made.
