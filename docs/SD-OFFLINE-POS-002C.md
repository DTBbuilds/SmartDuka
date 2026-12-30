# SD-OFFLINE-POS-002C — offline cold start security boundary

Status: provisional cash receipt implementation and signed-grant verifier committed; cold-start activation NOT READY.

The offline recovery document is public and contains no shop data. A cached JWT, a decoded role, an installed app, or a cached catalogue is not an offline login grant. The offline grant verifier is intentionally not called by a public route or by the checkout authority. No production signing keys, grant issuance endpoints, or enablement configuration have been added.

## Required cold-start acceptance
- Online enrolment with fresh owner authentication and a user-verifying device credential; explicit owner opt-in.
- API issuance only for an active authorised shop, user, branch and eligible device; server-selected catalogue digest, cash-only authority, bounded 15-minute expiration, asymmetric signing key held only by the API.
- Build-pinned verification key and key rotation; never trust a public key provided by a cached envelope.
- Fresh local user-presence/user-verification proof on reopening, bound to the enrolled credential and exact signed scope. Verify a fresh challenge, RP ID, origin and authenticator flags. A valid grant alone is insufficient.
- Protect local catalogue confidentiality and pending-sale visibility on shared devices. Explicit logout, switch, lock, or invalid scope must fail closed. Offline revocation cannot be instantaneous; bound the window and revalidate on reconnect.
- Do not extend access by changing device clocks or renewing a grant offline. Establish a conservative clock rollback policy; fail closed on uncertain time. Native Android and installed browser paths require separate real-device acceptance.
- Keep offline payment capability cash-only, with quote integrity, original currency, stock reservations and server-authoritative reconciliation. Do not mark a queued sale as confirmed, tax-compliant or a provider-settled transaction.
- No cashier cold-start or shift bypass; a separate shift continuity policy and tests are required.
- Browser acceptance: first online enrolment, close browser, restart while offline, local credential verification, correct scoped catalogue, expiry and wrong-user/branch/device tests, logout, queue exactly once, reconnect, canonical order proof. No production data used.

## Receipts
New cash intents carry receipt currency in local-only outbox metadata. It is not sent as a new field to the checkout API. A provisional receipt is generated only for an existing durable scoped record, and explicitly labels pending/reconciliation status. Old records without a known original currency are not guessed. The original sale and idempotency key are preserved. A final receipt requires server confirmation.

## 002E issuer foundation
The internal server-only signer now implements the ES256 grant envelope and requires an explicit enable flag, matching pinned issuer public-key digest, current owner/shop/session/credential evidence, fresh reauthentication and credential proof, and exact catalogue bytes. It has no public route, production key, database enrolment implementation or configuration wiring. It cannot issue a live grant. The trusted evidence loader, atomic challenge consumption, authoritative catalogue preparation (including tax/currency and checkout eligibility), pinned key distribution and server/client interoperability test remain release gates. Never map request-body fields directly into the evidence contract.

## 002F challenge ledger
The AuthModule now registers an internal hashed, 60-second assertion challenge store and server-side ES256 assertion verifier. Redemption uses a MongoDB compare-and-set including full scope and expiration, consumes invalid proofs, and rejects origin/RP/credential-key/UV/backup mismatches. This initial profile requires an explicit nonempty branch. Disposable MongoDB tests cover concurrent redemption, scope, expiry, invalid assertions, and fixture proof-to-grant integration. No public endpoint or signing key is provisioned. The credential registration ceremony (including fresh owner reauthentication and trusted authenticator verification), durable enrolled credential registry, authoritative evidence loader, clock policy, encrypted workspace and actual browser unlock remain unimplemented. No live grant issuance or offline cold-start checkout is permitted. Consider releasing independently verified offline recovery changes separately from experimental cold-start authorization, after release acceptance.

## 003A device registry
The full offline branch has incorporated the stable production recovery release (4ac5cae), preserving its prior feature tree. The internal device credential registry binds an immutable credential identity, branch, owner, shop, device, ES256 public key and digest. Challenge preparation and verification load the enrolled key from MongoDB rather than accepting a caller-supplied key, and recheck revocation after proof consumption. Database fixtures exercise isolation, replay and revocation. The actual registration ceremony, verified fresh reauthentication, trusted server evidence loader, pinned-key provisioning, workspace confidentiality and offline register integration remain blocked; there is no public registration or issuance endpoint. Already-issued offline grants cannot be revoked remotely until reconnection/expiry. Do not enable live issuance or workspace unlock.
