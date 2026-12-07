# Purchase source reconciliation

Code preparation only: no production repair or deployment is performed by this change. No schema push is required. Historical payment-ledger accounting is not added.

## Reupload after deployment

Do not Delete All. For each of the June, July and August files in `data-files/01-purchase/`:

1. Select **Purchase Invoice**.
2. Upload the corresponding `MONTH Purchase Order And Invoice2026.xlsx` file.
3. Review the reporting month, primary-row count and missing invoice count.
4. Check **Reconcile purchase source**, then confirm import.

Complete all three files before signing off the AP reconciliation. June → July → August is a straightforward sequence; tests also verify reverse order. Auto-detect cannot silently reconcile purchase sources. PO and Price List uploads are separate types and are not reimported by this operation.

## Primary and reference sheets

Only the main sheet named `Invoice` supplies purchase transactions for these distributor workbooks. Weekly sheets, June/July Prepaid Sheet1, August Payable Sheet1, Unpaid Invoice detail, WT and supplementary invoice tabs are explicitly identified as references. Preview explains the reference role rather than calling every skipped layout an unrecognized error. Their rows are not additional AP invoices.

This does not ignore a client's credit-note/expense workflow: those source references remain in the workbook for review, but are not posted a second time. The current imported net-amount formula is retained; allocation, payment timing and custom ledger treatment still require a separate agreed accounting workflow.

## Transaction and identity rules

The reporting month/year is taken from the source filename. Month/year must be present. Reconciliation archives owned purchase rows from that reporting source month, then imports the authoritative main sheet. Different source months are retained for historical purchases; they are not treated as additional copies of an invoice when the stable identity matches.

Purchase v2 identity includes supplier, supplied invoice number and actual invoice date. A corrected PO reference does not make a second numbered invoice. Different actual dates sharing the same invoice number remain separate. Repeated records within one invoice/date retain occurrence keys, preserving both source lines. Missing invoice numbers display **Not supplied**, with separate supplier/date/PO/occurrence keys; no real invoice number is invented.

Newer monthly source versions win for each invoice record group. Older reuploads cannot revert status or resurrect repeated lines omitted from the newer invoice version. Superseded groups are archived; unrelated historical invoices remain active. Matching v2 records in Trash can be restored with their original IDs. Legacy source-month records remain archived when migrated to v2.

Writes, restorations, removals and before/after audit records use the existing serializable transaction and per-owner import lock. Any recorded row error causes the reconciliation transaction to roll back. Sales, AR, stock and PO rows are not replaced by this operation. Existing supplier/product mapping enrichment can still run.

## Known cases covered

- August Zizawa: main Invoice `56008` is imported; weekly-only `13193` with the same 63,783,000 gross / 61,869,510 net is archived when its source month is reconciled. There is no general rule deleting equal-amount invoices.
- August Alvor: the unpaid 5,254,500 row without an invoice number is retained as Not supplied.
- Other paid invoices without numbers are retained, rather than silently excluded from purchase history.
- Main-sheet repeated numbers such as Mega 299 on different dates and multi-record Zifam invoices are preserved.
- June/July/August source order is tested; older rows cannot overwrite a newer paid state.

## Verification

Pure tests inspect all three actual client workbooks and classification/identity rules. The database test imports them in an outer transaction that always rolls back, checks primary-source rows, the Zizawa and Alvor cases, reverse-order status precedence, restored IDs, unchanged repeated reimports and shrinking repeated-line versions. Client production records are not modified by these tests.

Browser tests mock uploads to verify explicit confirmation, reference explanations and mobile light/dark layout. Production build and lint are checked separately.
