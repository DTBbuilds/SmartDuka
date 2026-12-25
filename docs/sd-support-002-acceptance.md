# SD-SUPPORT-002 — support reliability and acceptance

Status: candidate only, NO PRODUCTION RELEASE. This record extends PR #51, not a second support system.

## Acceptance boundaries
- Signed JWT HTTP integration: disposable MongoDB and stubbed session lookup; actual messaging controller, JWT strategy, role guard and persistence. No real shop credentials.
- Independent Playwright workflow: 390x844 and 1440x900, intercepted local API and synthetic authenticated state. No real email or production network.
- Email worker unit fixtures: routing, opt-in, invalid/missing recipient, provider acceptance vs delivery, ambiguous results, tenant isolation. Actual provider delivery is NOT demonstrated by these tests.
- Existing support data, legacy formal tickets, and payment settings are unchanged.

## Operational gate
1. Require exact-head green lint/type check, API/web unit suites, auth regression, all browser suites, and deployment builds. Do not waive inherited checkout/stock/loading failures.
2. Verify a disposable staging workspace and authenticated operator on mobile and desktop. Test new request, reply, resolve, reopen, unread, session expiry, foreign tenant rejection and retained history. Review legacy ticket routes and existing unresolved requests without auto-closing them.
3. Confirm the server-side SUPER_ADMIN_NOTIFICATION_EMAIL belongs to an authorized operations mailbox. Keep SUPPORT_EMAIL_ENABLED disabled until the operator explicitly approves a controlled test. Review queued items first: new intents created while disabled remain queued; do not bulk-send historical alerts.
4. Verify email provider configuration and signed webhook delivery events. In isolated staging send only to controlled test recipients, verify both directions, original ticket link, no sensitive message text, audit log and provider-reported outcome. Check bounced, failed, ambiguous and provider-down behavior.
5. Queue health is available under Super Admin > Support; counts are message intents, not unique tickets. Provider-ready means configured, not proven delivery. Accepted means provider acceptance, delivered means provider reports delivery, not a customer read receipt. Unconfirmed needs review; never blindly resend.
6. Resolve remaining non-atomic conversation/message persistence and client retry idempotency risks before declaring reliable production acceptance. A saved message plus failed summary write is possible on the inherited path; review and test transactional changes against the deployed Mongo topology. Legacy formal tickets have separate history and no new worker intent on their legacy write path.
7. Verify coordinated API and web rollout at the same release revision. Recheck support health and auth post-deploy. No payment flags or credentials should change.

## Evidence
Prior PR #51 run 51853542842: authentication regression and lint/type check passed; later candidate must rerun.
Prior run 51853542839: invoice repayment fixture passed, then unified loader assertion failed. Earlier PR #50 API run 51851864237 failed checkout-financial-integrity and stock-mutation-integrity suites. Investigate rather than weaken assertions.
All new checks remain unverified until completed on exact candidate.
