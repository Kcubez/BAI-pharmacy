# AR restore and source-version imports

This change prepares imports. It does not repair production records or deploy code automatically. Do not delete data to switch versions; use the explicit replacement options after deployment.

## AR: one complete current snapshot

Choose **Receivable**, select `03-receivable/jun july aug receivable.xlsx`, review the selected **August 2026-08** snapshot, and check **Replace complete AR snapshot**. Confirm import. Only the latest dated sheet is imported; June and July snapshot sheets are skipped, rather than merged as additional current debts.

Replacement archives the owner's current receivables and imports the complete incoming list in one audited transaction. Matching v2 rows in Trash are restored with the same IDs. Legacy rows with the old customer/invoice key remain archived; new company/customer/date/record identities avoid cross-company collisions. An older snapshot cannot replace a newer active snapshot. Missing rows are archived only in this explicitly selected replacement mode. Ordinary AR overwrite without snapshot confirmation is rejected.

The August source contains 2,654 actual records and 60 missing invoice numbers. Those records retain their balances and display **Not supplied**; the importer does not fabricate invoice numbers. Same invoice/company combinations with distinct customers and repeated source records are retained separately. This is source preservation, not a confirmed customer merge.

Source open balances grouped by invoice month reconcile as follows:

| Invoice month | August-source open balance |
| --- | ---: |
| June 2026 | 2,900,500.00 |
| July 2026 | 78,935,529.70 |
| August 2026 | 484,517,800.85 |

These are balances in the August snapshot grouped by invoice month, not reconstructed balances at each historical month end. The file also contains older debts. As of Date remains separate from invoice-date filters. Existing incomplete-payment-history guards continue to withhold unreliable historical balances.

## Sales: preserve source coverage

Use the three files in `02-sales/`, selecting one sales type at a time. To switch versions or restore deleted sales, check **Replace selected sales period** and review the dates shown in preview. Only that channel and date coverage are replaced; other channels/dates remain active. Omitted rows within that coverage are archived. Replacements roll back completely if any row fails.

- iStock and Mega use calendar-month source scopes.
- MA EI uses actual reporting dates: June file May 30–June 29; July file June 30–July 30; August file July 31–August 30. Rows are still reported by their actual sale dates.
- Corrected files that remove the first or last dated MA EI row have a narrower preview coverage; rows outside that visible range remain unchanged. Review this boundary before confirming a replacement.
- Ordinary imports reject another filename covering the same channel/date range. An explicit replacement is required to switch sources.
- MA EI v2 keys include dates/customer/record occurrence. Existing legacy MA EI identities require explicit replacement to prevent migration duplicates.
- Long consolidated reports are rejected rather than mixed with the monthly source files. `99-do-not-upload/Sale By Details 2026(I Stock,Mega,Zifam).xlsx` is not an additional sales upload.

The consolidated file genuinely differs: August iStock is 292,770 above the monthly source; MA EI calendar July differs by -5,310,620 and August by +109,896,961. The importer does not silently decide those differences are corrections. The monthly files are the reference set for this reimport procedure.

## Review and verification

`node tooling/preview-source-versions.cjs` reads local files only and writes `reports/source-version-review/source-comparison.xlsx` and `summary.json`, including source coverage, calendar totals, AR balances and consolidated differences. No database access is performed.

Replacement writes and before/after audit records commit atomically under the existing per-owner import lock. Bulk typed updates support restoring thousands of records without a database roundtrip per invoice. The database regression creates a temporary owner, imports the actual August workbook, verifies the three balances, restores all 2,654 IDs after deletion, checks identical reimport produces no business changes, and rejects an older source; its outer transaction always rolls back.
