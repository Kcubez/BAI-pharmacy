# Inventory order-planning scenario

Inventory rows in non-expiry tabs expose Plan order. This is a read-only, unsaved scenario; it does not place an order or change stock, targets or classification thresholds.

Inputs are the displayed stock snapshot and full-precision sales velocity, a manually confirmed incoming quantity, a proposed new quantity, and optional client-approved target days / lead days. Unknown incoming or proposed quantity is not treated as zero. The UI displays the stock snapshot month and sales-velocity period (Overall uses the existing trailing 90-day window).

- Supply cover equivalent = (snapshot stock + confirmed incoming + proposed order) / daily sales.
- New quantity for the entered target = max(0, ceil(daily sales × target days − stock − incoming)). It is a new-order quantity, not an amount added on top of the proposed order.
- Current-stock lead gap = max(0, lead days − stock / daily sales). This comparison excludes pending arrivals because arrival dates are unknown.

Cover is not an availability guarantee: receipt timing, expiry, lost sales and backlog are not modeled. Zero sales leaves cover and target quantities unmeasurable. Negative, non-finite or overflowing inputs are rejected. Company/date changes reset the scenario.

`GET /api/pharmacy/order-planning?itemCode=...&company=...` returns up to 50 owned, nondeleted historical PO lines matching the item code/product link, canonical company filter, source filenames and ordered/delivered quantities. It preserves null delivery quantities as unknown. It deliberately does not infer current pending quantity: the imported PO model does not yet persist delivery status or arrival dates. Empty reference results do not establish that no orders are pending. Authentication and user scope apply to both the PO and product lookup.

Next dependency: confirm stock/reorder thresholds and lead times with the client, then persist PO status, arrival dates and source-as-of dates before automating incoming-order availability. Staff order entry and cost/selling-price workflows remain separate meeting requirements. No schema push is required for this calculator.
