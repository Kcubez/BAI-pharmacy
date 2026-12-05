# Pharmacy company filtering

Cookie-authenticated, user-scoped GET endpoints:

- `/api/pharmacy/companies`: `{companies: [{value, label}]}` from active sales,
  products, receivables and purchase invoices. Options are independent of date
  and top-N so a company remains selectable in an empty period.
- `/api/pharmacy/overview`, `/api/pharmacy/sales-analysis`,
  `/api/pharmacy/recommendations`: optional `company` alongside existing date
  parameters. Omitted/empty means All Companies. Trimmed, case-insensitive names;
  ZIFAM and its space/hyphen/underscore divisions, plus NOVA, resolve to `zifam`.
  Missing company resolves to `unknown`. Only the client-confirmed sales sources are authoritative: MEGA sales belong to Mega; MAEI/ZIFAM sales belong to Zifam. Other missing company values remain Unknown. Stored channel values and import labels are unchanged.
  Sales can use an owned, active product's principal when the sales principal is
  blank. Stock/expiry attribution uses owned, active products by ID/code.

Every KPI, date comparison, bank split, chart and recommendation uses the same
company scope. Company health aggregates divisions before calculating growth;
all companies are returned (no top-eight truncation). Sales top-product/customer
limits remain unchanged. API responses include the canonical selected company.

Company-specific targets and limits are null because stored targets are workspace
wide. Overview labels this as unavailable and disables Set Targets in that scope.
The invoice comparison remains Collection minus Purchases, explicitly not a
cash/bank balance. No company cash allocation is invented.

400: invalid/overlong company (max 200 characters); 401: missing session.
Cache/query keys include company. UI persists the shared selection in the URL
and the current browser session; new server requests remain scoped by auth.
No schema changes, DB writes or external AI calls are required.
Links to other pages only carry company when that page supports the filter.

## Client company master

`src/lib/pharmacy-company-master.json` defines the main-company labels and exact
supplier aliases from the client-provided Company/Sub Category table.
Ni Ni Myo Myo groups Glanmark, Hetero, Himalaya and IPCA; Hero groups Dr. Reddy,
USV and Wockhardt; KCL groups Emcure and Icon(Sun); Medizone groups Surgeway.
Known spelling/abbreviation variants (Luckyday, Dr.Reddy's, Alvor Healthcare,
HTHP, Royal Care Plus, MegaAD/BC/Sun) use those same parent companies.
Unconfirmed names such as EVER/GRACE ONCO are not globally assigned to Zifam.

The dropdown distinguishes mapped Companies from names that Need mapping; it
never deletes or hides unconfirmed records from totals. The popup scrolls within
320px. Sales/AR/AP/stock and comparisons apply the same mapping, before summing.

After editing the master, run `node tooling/sync-pharmacy-company-sql.mjs` then
`npx prisma generate --sql`. A unit check detects SQL/master drift. No database
schema or stored-record mutation is needed. Existing imports and channel labels
are outside this change. Server/client cache revisions prevent old company
options/totals being reused after this update.

The company-options endpoint always includes all 18 client-master companies, even with no imported records. Imported unresolved names remain under Needs mapping. Selecting a master company with no records uses the existing empty-data response; no sample amounts are added.

## Company filter across pharmacy dashboards

The shared selection now scopes Overview, Sales Analysis, AR & Collection, Inventory & Reorder (including expiry tabs), Supplier Payables, and Team KPI. Company uses the client master aliases and is validated before database reads. Every aggregate, pagination count and detail query uses the selected company. Summary and page caches are isolated by company. Selecting another company resets AR, inventory and payable pagination; it retains dates, search and tab selections. Previous-company placeholder data is not shown while loading.

Inventory uses the product company for stock/expiry and confirmed source company for sales velocity. Store-in lots use a unique canonical company from exact product-name matches, falling back to the supplier name; ambiguous unmatched lots are not assigned to a named company. All Companies still includes all records.

Verification: unit API tests reject invalid companies and verify summary/count scoping; the read-only PostgreSQL fixture test covers all four added APIs and every inventory tab; browser tests cover company/date changes and pagination reset. No database schema changes are required.
