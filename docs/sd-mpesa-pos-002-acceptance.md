# SD-MPESA-POS-002 — checkout readiness and credential boundary

Candidate only. No live credentials, provider requests, deployment settings or payment flags were changed.

## Implemented
- Canonical shop configuration remains the single checkout authority.
- Owner-only link from POS to existing M-Pesa settings in a separate tab; refresh status on return and before checkout. Cashiers receive a request to contact their owner.
- Status and payment-readiness endpoints distinguish configuration, API verification, environment, encrypted credential metadata, storage availability and platform pause. Sandbox cannot initiate a real POS charge. Server refuses initiation/retry before dispatch when unavailable.
- New verification records are bound to provider environment. Existing production configurations without provenance require review and verification; historic settlement queries are unchanged.
- Generic Shop document JSON/object serialization excludes the M-Pesa configuration. Dedicated endpoints return allowlisted metadata. The OAuth token cache keys no longer contain plaintext credentials.
- Existing AES-256-GCM writes fail closed when encryption key is unavailable. Existing mocked provider and checkout tests cover persisted attempts and ambiguity.

## Outstanding acceptance and risks
- Verify exact-head CI and authenticated POS mobile/desktop behavior with isolated fixtures (unconfigured, unavailable, paused, ready, stale shop context, return from setup).
- Audit all lean/aggregation exports and legacy configuration endpoints for secrets and ensure logging/telemetry does not capture credential bodies. Serialization transforms do not affect lean results.
- Existing shared encryption key and legacy ciphertext need a designed key-version, tenant/field binding and rotation/migration policy; no blind migration or rotation.
- The current settlement path reads the current merchant configuration. Immutable routing/credential version association and interlocks for changes while payment attempts remain unresolved are needed. Do not rotate in-flight credentials.
- OAuth acceptance alone does not establish Paybill/Till ownership, correct provider routing, passkey validity or actual settlement. Verify authorized merchant account/provider eligibility and end-to-end settlement in a separately controlled acceptance environment. Real POS must not represent a sandbox result as a paid sale.
- Secondary generic PaymentConfig verification is still a placeholder; it is not the canonical M-Pesa checkout authority.
- Confirm callbacks, provider query, reconciliation, duplicate events, timeout/unknown outcomes, stock/order/payment convergence, audit and coordinated API/web rollout. Do not remove emergency pause or enable production based only on these tests.
