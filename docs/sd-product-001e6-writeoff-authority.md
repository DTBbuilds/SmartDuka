# SD-PRODUCT-001E6 — Inventory write-off authority

Stacked on E5 PR #35 (1f85ee4). Draft only; no production deployment.

## Contract
- Admin, authenticated tenant and actor. Shared whole-piece non-batch products, active shop, no separate branches or unresolved stock receipts.
- GET /inventory/write-offs/snapshot/:id; POST /inventory/write-offs/:id with stable UUID, product version, observed quantity, positive whole quantity, reason, notes, currency and unit-cost snapshot; GET /inventory/write-offs for 30 shop-local days.
- Transaction updates stock and inserts the existing StockAdjustment audit with deterministic ID. No fallback, no duplicate mutation. Exact replay returns persisted witness; altered intent conflicts. Costs are product-record costs at write-off, not FIFO or weighted-average acquisition costs. Zero/default, invalid or over-precision cost is unvalued, not fabricated zero. Historical currency and decimals are preserved; no conversion.
- New write-offs only in valued loss totals. Legacy damage/loss records are counted separately, stocktake corrections are excluded, and incomplete/invalid report totals are unavailable. Bounded 200 returned records. No integration into cashbook or net profit until recognition policy and duplicate prevention are verified.
- Old disposal endpoint remains fail-closed. Legacy generic adjustments remain legacy evidence, not certified write-offs.
- Owner UI uses current theme and retains exact retry request locally; product details and inventory risk link to the form.

## Acceptance gates before merge/release
- Required API/web CI and builds; replica-set test execution; browser acceptance under real admin/cashier sessions and retry/timeout conditions.
- Test direct API guards, stale cost/currency changes, competing distinct writes, simultaneous stocktake/sale, missing currency, cross-shop reports, report limit/invalid evidence, and same-request recovery.
- Verify production MongoDB transaction support, audit indexes and cache/stock consistency without production writes.
- Review currency immutability policy for shops whose first monetary evidence is a write-off; close concurrent currency-change/write-off gap before release.
- Review generic loss/damage adjustment paths and legacy expiry estimate labeling; do not allow users to mistake estimated exposure for recorded loss.
- Batch, branch and variant disposal, approval/reversal, accounting recognition and complete historical valuation are excluded. Do not re-deduct stocktake discrepancies or infer legacy costs.
