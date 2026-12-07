# data-files — Actual distributor workbooks (dev seed + owner demo)

Upload via **Pharmacy Import**. Folders group files by domain. AR snapshots and sales source replacements require explicit type selection and confirmation; do not delete all data to switch source versions. See `docs/maintenance/ar-and-source-version-reimport.md`.

| Folder | Files | Answers demo question |
|---|---|---|
| `01-purchase/` | June/July/August Purchase Order And Invoice2026 + Purchase Order 6.7.8 (PO-only duplicate) | ⑤ Supplier payment priority (AP/Purchases) |
| `02-sales/` | june/july/august sales by items detail (iStock + MA EI + Mega) | ① Company health, ⑥ Target risk |
| `03-receivable/` | jun july aug receivable — select Receivable + Replace complete AR snapshot; latest August sheet only | ④ Customer AR follow-up |
| `04-stock/` | June,July,August 2026 Stock (snapshots) + JUNE/JULY/AUGUST 2026 STOCK (iStock movement) | ② Overstock, ③ Reorder qty |
| `05-lots-returns/` | STOCK BY PRICE (Min/Max) + Stock Status Exp Date (lots) + Exp Date Mega (lots) + EXP StoreIn List (name+batch lots) + RETURN QTY | ②/③ levels + near-expiry + returns |

> `Purchase Order 6.7.8.xlsx` duplicates the monthly PO sheets — safe to skip
> (importKey dedup skips it anyway).

Do not add the root consolidated `Sale By Details 2026(I Stock,Mega,Zifam).xlsx` to the monthly sales imports. It overlaps and differs from their totals. MA EI files cross calendar boundaries; review actual source dates in preview.
