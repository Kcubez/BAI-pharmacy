# Payables: existing-data improvements

The payment queue includes the original Excel filename, sheet and stored credit term. Missing provenance is shown explicitly.

A stored due date takes precedence. If absent, a non-negative credit term plus invoice date supplies the due date; the UI identifies this calculation. Reporting uses UTC calendar days: invoices due today are current, and due soon includes today through seven days ahead. Imported overdue status does not override an available due date. Missing due dates remain unknown.

`asOf` in this response identifies the current reporting day. It is informational, not a historical balance selector. PurchaseInvoice has no dated payment ledger or paid-date field, so past outstanding balances cannot be reliably reconstructed. No payment history, return allocation, credit-note timing or discount treatment has been invented. Existing imported net amounts remain unchanged; credit notes and discounts are not subtracted again.

Deferred requirements requiring client confirmation or additional usable data: historical payable balances and partial-payment reconciliation; return/credit-note allocation; weekly collection targets; customer identity mappings; internal-transfer classification; customized financial statements; and automatic current incoming-order balances. The manual inventory order scenario remains available using explicitly entered quantities.
