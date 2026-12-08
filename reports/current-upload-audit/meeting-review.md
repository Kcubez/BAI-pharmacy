# Live upload audit and meeting review — 7 December 2026

Checked production UI and the connected owner's database read-only. No business records were modified. Live data read at 10:22 UTC (17:22 Asia/Bangkok). All 17 expected uploads have completed import batches with no recorded row errors. A completed batch does not mean every source row was imported or supervisor-approved.

Follow-up: the purchase source/import findings below were subsequently reconciled and verified at 18:24 Asia/Bangkok. See [purchase recheck](purchase-recheck.md). The remaining meeting requirements are unchanged.

## Senior's reported problems

| Check                    |           June |           July |         August | Result                       |
| ------------------------ | -------------: | -------------: | -------------: | ---------------------------- |
| iStock sales             | 551,893,415.00 | 552,165,626.00 | 602,353,834.00 | Matches monthly source       |
| Mega sales               | 600,303,480.11 | 695,848,887.74 | 669,843,714.80 | Matches monthly source       |
| Open AR by invoice month |   2,900,500.00 |  78,935,529.70 | 484,517,800.85 | Matches August-source status |

Mega invoice 139026001255 / ML1-G023892 retains both the zero-amount bonus record and the 913,500 paid record. July invoices 139026000940 and 139026001041 also retain both records. There are 4,391 iStock lines across the three months.

Company Health and dropdown both visibly contain all 18 current master companies. Ashro, Maharloka, Roasis and ABC display No activity rather than disappearing. Zifam is grouped into one company. The meeting's earlier reference to 20 companies is not fulfilled by inventing two names: the actual current master has 18.

The live AR cutoff was tested at 2026-08-31, then changed through the input to 2026-08-30. URL, input and report cutoff all changed together; balances and aging recalculated. August 31 showed 572,476,580.55 (rounded on the card) and 914 open records. August 30 showed a different balance and 918 open records, consistent with date-dependent eligibility.

**AR interpretation:** the three monthly figures above are August-snapshot open debts grouped by invoice month. They are not historical June/July month-end balances. Overall AR 572,476,580.55 includes 6,122,750 of debts from earlier invoice months. Only the August snapshot is active: 2,654 records, including 60 explicitly marked Not supplied invoice numbers.

## Meeting-minute coverage

| Requirement                                                            | Status                                  | Evidence / remaining work                                                                                                                                     |
| ---------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Group Zifam divisions and NOVA                                         | Implemented                             | Canonical company mapping; one Zifam group in live sales/health                                                                                               |
| Sales MoM                                                              | Implemented                             | Current calendar month compared with previous calendar month; zero baseline displays no invented percentage                                                   |
| All companies scrollable                                               | Implemented for 18 masters              | 18 rows visible in live health data; four inactive companies retained. Confirm names if 20 distinct masters remain intended                                   |
| Company filter for sales totals, transactions, top products/customers  | Live verified                           | August All Companies 1,629,782,939.80; selecting Mega gives 669,843,714.80, 1,141 lines and Mega-specific lists                                               |
| Company filter across AR, inventory, payables and Team KPI             | Implemented; code/test coverage checked | Shared canonical filter and owner scope in the respective endpoints                                                                                           |
| AR aging and oldest-debt priority                                      | Live verified                           | Current/1–30/31–60/61–90/90+ buckets; oldest overdue debts appear first                                                                                       |
| AR company/date/region/credit term and independent As of Date          | Live verified                           | Fields visible in collection queue; cutoff change updates report                                                                                              |
| AR Excel export                                                        | Implemented                             | Export control visible; authenticated export implementation/test coverage exists. No live file downloaded in this audit                                       |
| Consignment / credit / COD classification                              | Remaining                               | No dedicated imported sale-type field/mapping for this requirement                                                                                            |
| Weekly collection target attainment                                    | Remaining                               | Needs weekly target configuration and reliable dated collection allocation                                                                                    |
| Stock + incoming + proposed order coverage                             | Partial                                 | Manual confirmed incoming/proposed quantities and cover calculator exist; automatic pending-order balances/arrival timing are not established                 |
| Staff order request and cost/selling-price workflow                    | Remaining                               | No pharmacy staff order-request workflow implemented                                                                                                          |
| Fast/slow/overstock suggestions                                        | Implemented with limits                 | Restock and marketing/transfer review suggestions; advisory, not automatic orders/transfers                                                                   |
| Expiry groups                                                          | Implemented                             | Expired, 0–90 and 91–180 day windows; these are day windows, not exact calendar-month arithmetic                                                              |
| Supplier As of Date, due date and credit terms                         | Implemented with limits                 | Current reporting day, supplied due dates and credit-term fallback; not a historical payable ledger                                                           |
| Supplier partial payments/returns/credit notes/discount reconciliation | Partial / unresolved                    | Source net amounts and some adjustment fields retained; dated allocation and reconciliation are incomplete. Purchase source defects below also block sign-off |
| Customized ledger/P&L/balance sheet/cash flow                          | Remaining                               | No client-specific pharmacy accounting mapping/formulas approved or implemented                                                                               |
| Cross-company customer mapping column and exception workflow           | Remaining                               | Source customer names are preserved; company/product mapping does not resolve customer identity aliases                                                       |
| Internal shop transfers excluded from AR                               | Remaining                               | Needs explicit transfer/customer classification; no guessed exclusions                                                                                        |
| Reupload overwrite and before/after differences                        | Implemented                             | Explicit AR/sales source replacement and Import history change records                                                                                        |
| Uploader/time/source and supervisor approval                           | Partial                                 | Upload history exists; import completion is explicitly not supervisor approval                                                                                |
| Source file/folder on every card                                       | Partial                                 | CEO's seven View source actions and inventory/payables row provenance exist; folder paths are not persisted and every card on every page is not covered       |
| Mega delayed name-correction process                                   | Remaining                               | Source-version controls exist, but the client's written correction flow and confirmed customer mappings are still needed                                      |

## Upload and inventory evidence

- Monthly sales sources are active; the two excluded duplicate/consolidated workbooks are absent from active source lists.
- Stock snapshots: June 692 SKUs / 1,674,989,861.90; July 759 / 1,765,423,239.73; August 781 / 1,670,459,799.04.
- Product master: 2,020 active products, zero blank company mappings. 65 products currently have explicit min/max values. STOCK BY PRICE.xlsx has a completed import; its presence must not be confused with min/max being defined for every SKU.
- Movement files, both expiry workbooks (575 active expiry rows total), EXP store-in (263 rows), and returns (26 rows) are present.
- Inventory is a historical August snapshot, not December physical stock. Overall velocity uses a trailing 90-day sales window; no post-August sales have been uploaded. Review recommendations against an available reporting period rather than interpreting them as current operations.

## Blocking purchase/payable findings

1. **Zizawa source conflict is active in live data.** The same company, 2026-07-20 invoice date and gross amount 63,783,000 appear as invoice 56008 from the August main Invoice sheet and invoice 13193 from Purchase first week. Both are open, each with net amount 61,869,510. The workbook's main sheet and weekly sheets disagree about the invoice number. If these represent one purchase, AP counts 61,869,510 twice. Do not delete either record based only on matching amount/date; resolve the source-version identity first.
2. **Alvor unpaid balance is missing.** August main Invoice has an unpaid 5,254,500 row dated 2026-08-05 with no invoice number. There is no active Alvor purchase record with that gross amount. The purchase parser still skips blank invoice numbers; AR's missing-number fix does not apply to purchase invoices.
3. **Purchase upload order affects source versions.** Batches were uploaded August, then July, then June with overwrite off. Older-only invoices and weekly sheets can remain alongside the August main Invoice set. Earlier monthly statuses and corrected invoice numbers are not governed by the new AR/sales source policy.
4. Equal company/date/amount pairs for Lucky Day and Giant Wave are review candidates only, not confirmed duplicates; distinct invoices can legitimately have equal amounts.

**Recommended next action:** resolve purchase main/weekly source priority, missing invoice identities and a reviewed AP reconciliation before relying on Supplier Payables, Purchases, or Collection minus Purchases. No further Delete All or automatic invoice merging was performed by this audit.
