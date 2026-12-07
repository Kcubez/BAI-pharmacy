# Inventory expiry and decision suggestions

`GET /api/pharmacy/inventory` accepts `expiryBucket=all|expired|90d|180d` when `tab=expiring`. The group is applied in SQL before text search and pagination, within the same authenticated owner, active records and company scope as inventory. The response includes `asOf` and `totals.expiring180` in addition to existing counts.

Existing reporting windows are retained: expired is before the reporting calendar day; 0–3 months means 0–90 days inclusive; 3–6 months means 91–180 days inclusive. Labels show the precise day ranges. These are day windows, not calendar-month arithmetic. Day 180 is included. Counts cover the company before text search. Source lots are references, not deduplicated physical batches or current stock guarantees.

Slow movement is an independent queue: positive stock and either no sales recorded in the selected sales window or the last recorded sale before the existing 60-day cutoff. A low-stock or overstock item can also qualify as slow-moving. Existing minimum, 14-day cover, 90-day overstock and suggested quantity rules remain unchanged.

Suggestions explain the relevant recorded signal. Low cover with recorded demand prompts restock review; absent demand prompts demand review; slow/overstock prompts marketing or transfer review. Expired stock is explicitly excluded from selling suggestions. Transfers, supplier returns, marketing and orders require human review; no operation is performed automatically.

Stock and expiry rows expose their stored `sourceFileName`. Inventory models do not persist source sheet names, so the UI states this explicitly instead of guessing. No schema or client-data request is required. The inventory stock snapshot month and reporting day are shown separately; overall sales velocity uses the existing last-90-days window.
