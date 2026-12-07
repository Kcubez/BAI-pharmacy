# CEO KPI data sources

Each of the seven CEO Overview KPI cards has a View source action. It opens a read-only, paginated breakdown by stored Excel filename and sheet, with contributing-record count and amount. The card styles, KPI formulas, limits and date controls are unchanged. Sources are queried only when opened.

`GET /api/pharmacy/kpi-sources?metric=sales|collection|purchases|ar|ap|stock|comparison` uses the standard reporting period and company parameters plus optional `reportAt` (ISO time captured by the overview response), `page` and `limit` (1–100). It requires a session and scopes all business/product lookups to the session owner. Responses are private/no-store. Company aliases use the same canonical mapping as the cards. No new tables or client files are required.

- Sales: sale-date period, active owned sales lines, including channel-based company mapping.
- Collection: paid-date period and imported net amount/amount, exactly as the existing KPI; no new payment-ledger assumptions.
- Purchases: invoice-date period, all payment statuses.
- AR: open receivables at the card's reporting cutoff, including older invoice dates. Shared AR eligibility SQL preserves partial-payment, invoice-date, settlement and historical-return availability checks. When the balance is unavailable, sources and record counts remain visible but all amounts are withheld.
- AP: currently open imported invoices in the selected invoice-date period, or all invoice dates for Overall. This is not a reconstructed historical payable balance.
- Stock: latest eligible global month-end snapshot before company filtering, with the same product ownership/deletion mapping as Overview. Sheet names are absent from this model and are shown as not recorded.
- Collection minus purchases: separate collection/purchase groups with purchases displayed as negative contributions. This is an invoice comparison, not cash balance.

A captured reporting time prevents a source dialog opened later from moving a current/as-of cutoff across midnight. It does not freeze database contents. The dialog compares its current total with the card's captured value and explains a difference if imports changed the records meanwhile. Pagination retains whole-selection counts/totals, not just page totals. Missing filenames/sheets form explicit source-not-recorded groups; they are never dropped. Folder paths and original workbook binaries are not retained or inferred.

Validation includes authenticated API tests, read-only PostgreSQL CTE fixtures comparing all metrics with the actual CEO TypedSQL (multiple companies, date boundaries, older debts, stock snapshots, missing sources and paging), and desktop/mobile browser checks for lazy loading, scope isolation, reconciliation warnings, keyboard dismissal and light/dark overflow.
