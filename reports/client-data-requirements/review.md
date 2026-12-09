# Client-data requirements checked against local sources — 8 December 2026

Follow-up, 9 December: supplied ReturnDate/raw sale labels, supplier Paid Date and PO status/dates have now been implemented and safely backfilled for matching existing records. See [implementation and backfill notes](../../docs/maintenance/supplied-pharmacy-metadata.md). The missing-client-data findings below remain distinct from the development gaps recorded at the time of this review.

## Scope and limits

Read all 19 Excel workbooks / 68 sheets under data-files, including the two excluded overlapping source workbooks. Inspected sheet layouts, field presence, populated values/statuses and selected formulas; compared relevant fields with importer/storage code. See workbook-profile.json, field-completeness.json and workflow-evidence.json for evidence. Header candidate row numbers in the profile refer to nonblank-row arrays, not necessarily Excel row coordinates. This is a local source-capability review, not a fresh production audit or certification of every accounting formula. No client records or import policy changed.

## Corrections to earlier advice

- Return dates are not generally absent: the AR workbook has ReturnDate. June: 9 return rows / 9 dates; July: 11 / 11; August: 9 / 8. Receivable parsing/storage currently omits ReturnDate, a development gap. Latest-snapshot rows that already have dated returns should not require new client files merely to preserve those dates.
- Purchase Invoice sheets have Paid Date, due/arrival dates, credit term, credit note, commissions, discounts, tax and net fields. The parser reads paidDate, but PurchaseInvoice storage/import does not retain it. Do not ask for all paid dates again. An installment payment ledger remains different from a single settlement date.
- PO sheets have Status, Deliver Date, Arrival Date, Assigned Staff and delivered quantities. PurchaseOrder storage omits the status/date fields. Historical reference/status coverage can be improved without a new file; reliable current pending balances still need completeness/rule confirmation.
- AR Status already identifies some Consignment invoices. Preserve these explicit labels; blank rows cannot be assumed credit or COD. The iStock sales Type column contains percentages/FOC, not a usable COD/credit mapping.
- Purchase Ledger Report, Payable summary and Creditnote sheets already provide a supplier-ledger template and formulas. The COA sheet is supplier/staff/status reference data, not a full accounting chart of accounts. Approved By is a header with no populated approver values in all three COA sheets.
- Price inputs already exist: Price List, sales Sale Price/Unit price, STOCK BY PRICE Pur. Price, and EXP Unit Price/Unit Cost. A universal cost-versus-selling-price meaning is not established by a generic Unit Price label.
- Monthly active sales sources end around August, but the excluded consolidated sales workbook contains later dates: iStock through 20 November 2026; Mega/Zifam through 13 November. It overlaps and differs from monthly sources. Confirm source/version policy before importing; do not request an entirely new sales file just because active uploads end in August.

## What to request, and only why

| Feature | Already in supplied sources | Minimum outstanding request | Purpose / development work first |
| --- | --- | --- | --- |
| AR historical return adjustment | Company/customer/invoice, original/return/net amounts, Paid Date, ReturnDate on most returned rows | Confirm missing invoice 8952 return date or explicitly link the candidate return below | First preserve existing ReturnDate in importer/schema and apply dated-return eligibility. Do not re-request all return dates |
| Installment collections / supplier payments | Invoice-level paid status/date and net amounts; bank information on some AR rows | Only if payments occur in installments: invoice allocation, each payment date/amount and payment reference | A final Paid Date cannot establish the balance between installments. No installment transaction sheet found; no Partial payment statuses found in the three AR snapshots |
| Credit note / discount reconciliation | Purchase credit-note, commission, in-time discount, tax, charges and total columns | Confirm authoritative amount/formula, adjustment effective dates where historical balances are required, and whether a charge/credit is already netted | Avoid subtracting the same credit/discount twice. Use existing ledger formulas first |
| Weekly collection targets | Paid Date, net amount and sparse Person values | Week boundaries, company target amounts; staff assignment/targets only if collector-level reporting requested | Targets cannot be inferred from actual receipts or supplier Due This Week. AR Person is populated only 1/3/1 rows in June/July/August |
| Customer identity mapping | Names, company and region in AR/sales | Only uncertain name pairs: confirmed common customer ID/name; optional client master if already available | No stable cross-company customer-ID/mapping table found. Start by deriving an exception list from existing names, then request confirmations rather than a full manual remapping |
| Internal transfers | Customer names and some remarks | Confirm own-branch/customer accounts or a transaction flag and which reports should include them | No reliable transfer classification table found; similar names and consignment are not sufficient evidence |
| Consignment / credit / COD | August Status: 46 Consignment, 2 Waiting list, 2,606 blank | Meaning of blank/Waiting list and a code/rule for COD/credit | Import explicit existing labels first; Paid/Unpaid does not identify sale type |
| Incoming-order coverage | Ordered/delivered quantities, historical status/date/staff | Confirm blank delivered quantity meaning, whether Arrival Date is actual or expected, cancellation/partial-receipt rules; latest open orders only for current operations | August PO has 102 Pending/Not Delivered lines, all without delivered quantity or arrival date; 70 Received lines lack delivered quantity. July received blanks: 45; June: 90. Do not automatically interpret blanks as zero |
| Order requests / pricing | Staff names, item codes, PO quantities, price/cost columns | Request form fields, submit/approve roles and cost visibility; identify authoritative buying/selling price source | Existing PO form can guide the screen. Missing approval rules are not a demand for another historical transaction file |
| Supervisor approval | App uploader/time/history; staff references in COA | Who checks which imports, approve/reject rules, and whether unapproved data contributes | COA Approved By values are empty. Do not infer a real approval from a completed import or historical staff list |
| Supplier ledger | Purchase Ledger Report, Payable summary, Creditnote, supplied formulas | Confirm expected report/template and external bank reconciliation source if needed | Existing supplier-ledger template can be reviewed first. Some formulas link outside supplied workbooks to EDM/Stock Decision Report |
| Full P&L / Balance Sheet / Cash Flow | Purchase/AR/sales/stock and some tax/expense columns; supplier-level opening/return/payment summaries | Accounting report examples, full account mapping/opening trial balance, cash/bank/expense/journal details not represented in these files | Supplier opening balances are not a full trial balance; supplier COA is not a complete account chart |
| Current inventory decisions | Historical June–August stock/movement/min-max/expiry sources | Updated stock/open-PO/receipts only if current-day operational decisions are required | Historical month review needs no new files. Later sales alone do not update physical stock |

## Invoice 8952: narrow exception rather than a general new-file request

AR June/July: LuckyDay / Golden Crown Hospital / invoice 8952, invoice date 27 June, amount/net 130,500. August: return 46,500, net 84,000, Paid Date 5 August, ReturnDate empty.

RETURN QTY BY DETAIL(JUN-AUG).xlsx has Sheet1 row 34: code L070 / Trazapin-15 / 4 units / 46,500 / 7 August 2026. It does not carry customer or original invoice number. This is a candidate only, not a proven match; its date is also after the recorded AR paid date. Ask whether it belongs to invoice 8952 and how that timing should be interpreted, rather than assigning its date automatically.

## Additional data-quality / source-policy confirmations

- Missing AR invoice numbers: June 12, July 21, August 60; current missing-number handling retains records, but stable identifiers are needed for reliable future transaction allocation.
- PO Deliver Date precedes PO Date on 53 June, 15 July and 27 August reference lines. This may reflect field meaning, carried-forward orders or mistakes; confirm before using those dates for arrival forecasting.
- The consolidated PO file overlaps monthly PO sheets. Do not sum them as separate orders. Monthly invoice, weekly split, ledger, aging and Sheet1 summaries can represent the same purchases and must not all be ingested as independent transactions.
- Full physical stock is not established by EXP store-in/expiry records. Some EXP Storein Date values are future-dated relative to this review; clarify date meaning before interpreting them as received stock.

## Next action without waiting for the client

Preserve and expose supplied AR ReturnDate/explicit consignment status, purchase Paid Date and PO status/date fields; extend parsing/storage regression tests before any backfill. Review the supplied supplier-ledger formulas and prepare only unresolved customer/PO/date exceptions. Those are development tasks, not missing-client-data claims. This review did not implement those schema/import changes or authorize reuploading overlapping sources.
