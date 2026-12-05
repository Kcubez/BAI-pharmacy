# AR reporting by as-of date

`GET /api/pharmacy/ar-aging` accepts `asOf=YYYY-MM-DD` alongside the existing company, invoice-period, search, pagination and sort parameters. As-of dates are inclusive UTC reporting dates; invalid and future dates are rejected. As of Date is independent of the invoice-date range and defaults to today when omitted. Changing custom, monthly or other invoice ranges preserves the selected as-of date. Use Overall to include older invoices. Company aliases resolve through the client master.

The report includes invoices issued on or before the as-of date. Fully settled invoices on or before that date are excluded. A later dated settlement restores the full imported invoice value for an earlier report date. Due date falls back to invoice date plus credit-term days. An invoice due on the report date is current; overdue days start the next day. Stale imported overdue-day counters do not determine historical aging.

Buckets are Current, 1–30, 31–60, 61–90, and more than 90 days (displayed 90+). Missing due dates/terms are unaged, included in Total AR and explicitly disclosed rather than treated as current. Default collection priority puts the oldest overdue invoices first, then amount. Sort applies before database pagination.

Missing invoice dates/amounts, partial-payment rows, paid historical invoices without settlement dates, and historical returns without adjustment history make the report unavailable. The API returns `available:false` and null balance totals. The UI withholds totals/priority/export rather than showing zero or incomplete totals. This does not create a payment ledger or infer COD/credit/consignment status. The same balance rules are used by CEO Overview.

`GET /api/pharmacy/ar-aging/export` uses the same filters and sort, exports all matching rows rather than the current page, and includes company, source company, invoice/customer, invoice date, region, terms, due date, outstanding value, overdue days, bucket and as-of date. It rejects unavailable reports (409) and more than 50,000 matching rows (413, with a request to narrow filters). Values are XLSX strings/numbers, not formulas. Both routes require a session and constrain every read to that user; neither writes business data.

Weekly collection targets and sales type (consignment/credit/COD) remain separate requirements needing client data and confirmed business rules.
