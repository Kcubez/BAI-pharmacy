# Inventory & Reorder

Reviewed current code, source-reconciliation notes and focused regression tests on 8 December 2026. This is a code/coverage review, not a fresh production browser or database audit. No business data was changed. December 7 live quantities below are dated evidence, not newly measured balances.

| Meeting requirement | Current coverage | Limit |
| --- | --- | --- |
| Company filter | Implemented in inventory queries, including expiry and order references | Canonical company and authenticated owner scope are enforced |
| Stock + incoming + proposed order cover | Manual Plan order scenario implemented | Incoming and proposed quantities must be explicitly entered; historical POs do not establish current pending orders |
| Order decision every two weeks/month | Scenario accepts target cover and delivery lead time | No approved default purchasing cadence or automatic arrival forecast |
| Fast-moving restock / slow-moving marketing or transfer | Implemented as advice | Existing thresholds: below minimum / under 14 days cover; overstock above 90 days; slow movement over 60 days or no recorded sales. No order or transfer is executed |
| Expiry groups | Expired, 0–90 days, 91–180 days | Day windows rather than exact calendar months; lots are source references, not guaranteed current physical stock |
| Price / stock-level inputs | Product enrichment and explicit min/max supported | December 7 audit found 65 products with min/max, not every SKU; do not infer missing thresholds |
| Staff order-request form and pricing approval | Not implemented | Requires a confirmed operational workflow; defer per user's instruction |
| Source information | Filename on inventory/expiry rows, PO file/sheet references | Inventory source sheets/folder paths are not persisted |

The December 7 audit recorded August stock at 781 SKUs / 1,670,459,799.04. These are historical month-end snapshots. Overall uses recent 90-day sales velocity, which may have no sales when all uploads end in August. Select an available historical sales period when reviewing these recommendations; do not interpret them as a December purchasing instruction.

# Supplier Payables

| Meeting requirement | Current coverage | Limit |
| --- | --- | --- |
| Company filter | Implemented across supplier aggregates and payment queue | Same owner/company scope in all queries |
| Outstanding / overdue / due soon | Implemented using imported net amounts | Due soon is shown in supplier rows, not a separate KPI card |
| As of Date | Current UTC reporting day is displayed | No historical payable balance selector or dated supplier-payment ledger |
| Due date / credit term | Stored due date first; invoice date + non-negative credit term fallback | Missing due dates remain Unknown; due today is not overdue; due soon includes today through day 7 |
| Partial payment / return / credit note / discount | Imported net amounts retained; discount-at-risk estimate exists | This does not establish dated allocation/reconciliation; no second subtraction of already-netted adjustments |
| Source file | File/sheet shown in payment queue | Missing provenance is disclosed |
| Ledger / P&L / balance sheet / cash flow | Not implemented for client-specific accounting | Defer pending confirmed mapping/formulas |

The December 7 purchase recheck supersedes the older blocking findings in meeting-review.md: 878 canonical main-Invoice records matched, no source/amount/status mismatches at cent precision, Zizawa counted once and the missing-number Alvor invoice retained. Its open-payables result was 244 records / 1,153,002,378.24 using the existing imported-net formula. This establishes source reconciliation, not full accounting correctness.

## Existing-data follow-ups

- Fixed: payment queue captions now describe earliest due date, then highest amount, with unknown due dates last. Supplier summary separately describes descending outstanding balance.
- Fixed: supplier search resets both supplier and payment-queue pages to page 1 so a filtered result does not remain on a previous later page.
- Keep current-day payables and historical invoice-period filtering explicitly distinct. Do not add a historical balance selector until dated settlement/adjustment history supports it.
- Keep the historical stock reporting warning and manual incoming-order confirmation. Do not turn historical ordered quantities into automatic pending quantities.

## Validation

Seven focused test files passed: inventory advice, inventory endpoint, inventory queries, purchase source reconciliation, cross-company API scope, order planning calculations and order-reference API. Database-only expiry/fixture tests were not rerun for this review. No deployment or reupload is required for this review document alone.
