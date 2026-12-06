# SD-PRODUCT-001F1 — owner email action digest
Stacked on E6A a943910, cumulative CI baseline run #281: 991 API / 64 web tests passed. Not a production release.

## Design
Email-first, no WhatsApp integration. Existing ReportSchedulerService, ReportPreferencesService, renderer and EmailService are the sole new delivery path. F1 adds deterministic current owner-action insights to the existing daily digest (including HTML/text/PDF), never a separate send or cron. Requires REPORT_EMAILS_ENABLED=true, OWNER_ACTION_EMAILS_ENABLED=true, an enabled daily digest, explicit ownerActionsEnabled=true, and existing eligibility and verified recipient resolution. New preference and rollout flag default off. Existing idempotency, provider acceptance, suppression and retry mechanisms retained. Owner action preview is admin-only and read-only; no recipient details or customer-level personal data in preview/digest.

## Evidence
Uses existing shop-scoped OwnerActions, replenishment, inventory-risk, write-off, customer balance and supplier purchase services. Current evidence is distinct from prior-period report figures. No amounts are inferred; standalone invoices with positive supported recorded balances only, pending orders are not credit; supplier receipt is not supplier settlement. No automatic purchasing, disposal, customer contact or payment. Counts are bounded where applicable and incomplete/unavailable sources explicitly disclosed. Existing generic expiry cron and other legacy notification paths are unchanged; audit and resolve duplicate/consent risks before enabling F1. No provider configuration or production sends performed.

## Acceptance
New cumulative strict CI and DI/application boot verification; browser admin settings, tenant-switch and no-send preview; controlled seed inbox and mobile rendering; existing sender/DNS/webhook and opt-in/unsubscribe verification; confirm existing daily digest financial currency and scope correctness; review scheduler frequency-disable/recipient consent races and legacy expiry cron overlap before enabling. E6 browser/production acceptance remains open. No merge or production enablement until gates clear.
