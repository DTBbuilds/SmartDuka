# SD-MPESA-POS-004 — atomic payment authority and release verification

Development candidate on PR #52 only. No production payment enablement, credentials, customer transactions or deployment changes.

## Authority invariant

The canonical shop document contains a shared monotonic M-Pesa authority revision. A MongoDB transaction writes that fence before either (a) checking and inserting a payment reservation or (b) checking outstanding attempts and changing merchant configuration. Majority write concern and primary reads are requested. No external provider operation is inside a transaction callback. A competing writer must retry against a fresh snapshot or fail. The transaction reservation also checks existing created, pending, expired, completed and reversed attempts for the same shop/order; a duplicate is unresolved rather than a new dispatch.

An unsuccessful reservation or unknown database commit result never dispatches a payment. The ambiguous commit path preserves the order intent for review. The provider outcome is recorded outside the database transaction, with the ended session detached. Settlement remains a separate convergence process; no cross-system ACID guarantee is claimed.

## Acceptance tests

The existing convergence suite now uses a disposable MongoDB replica set with mocked network responses. New cases exercise same-order competing requests, disable during pre-reservation OAuth, rollback of the shared fence on insert failure, unresolved routing edit rejection and routing revision mismatch. Existing cases cover duplicate callbacks, uncertain outcomes, tenant scope and projection convergence. Unit fixtures use a mock transaction boundary; they do not independently prove database atomicity.

## Release gates

- Exact-head CI, replica-set integration, browser and build results must be green. Earlier phase success is not exact-head evidence.
- Verify the deployed database supports multi-document transactions, appropriate write concern and operational monitoring. Standalone fallback is intentionally absent.
- Test API/browser acceptance against an isolated test workspace; no real accounts or payment requests used.
- Audit every legacy path that can mutate merchant routing or initiate a transaction; all must use the same authority. Mixed-version rollout is not proven safe. Existing settlement and order projection operations are not one atomic transaction across systems.
- Credential key versioning, custody, legacy migration, receipt provenance, provider settlement and recovery of unresolved or ambiguous commit cases remain separate gates. Never delete unresolved transactions or bypass the platform pause.
- No production release or live provider activation is authorized by this evidence.
