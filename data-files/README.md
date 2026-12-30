# Pharmacy source workbooks

Open **Pharmacy Import** (`/pharmacy/import`) and use the tab listed for the files you need.

| Folder | Import tab and file scope |
|---|---|
| `01-purchase/` | **Upload workbook**. Use **Purchase Invoice → Reconcile purchase source** for invoice repairs. Select **Purchase Order** or **Price List** separately when needed. |
| `02-sales/` | **Upload workbook**. The June–August monthly workbooks are the reference for those months. Review each channel and its dates before choosing **Replace selected sales period**. The derived September and October files are grouped separately. |
| `03-receivable/` | **Upload workbook → Receivable**. Use **Replace complete AR snapshot** only for the complete snapshot that should be current. Use the historical AR option for earlier snapshots. |
| `04-stock/` | **Upload workbook**. The combined workbook supplies stock snapshots. The individual monthly iStock files supply stock movement. |
| `05-lots-returns/` | **Upload workbook**. These exports cover stock min/max, expiry, store-in and returns. |
| `06-cash-bank/` | **Cash & Bank**. Check the reporting month in preview. |
| `07-mega-customer-mapping/` | **Mega Customer Mapping** for the Mega credit workbook. |

## Skip during routine uploads

`99-do-not-upload/` holds the overlapping PO-only file, another combined stock version, the consolidated sales source, the partial November sales extract, and an Excel temporary lock file. It also holds `older-purchase-versions/` containing the superseded September 21 June–August purchase workbooks (the latest December 14 June–December versions are in `01-purchase/`). The older purchase and stock files have different contents from their counterparts. Keep them for comparison and verify the intended source before switching versions.

See the [AR and sales repair instructions](../docs/maintenance/ar-and-source-version-reimport.md) and [purchase reconciliation instructions](../docs/maintenance/purchase-source-reconciliation.md) for source replacement.
