# Supplied source metadata — 9 December 2026

Six nullable columns were added without removing existing columns/data:

- receivable: return_date, sale_type (the raw Excel Status label, distinct from Payment Status).
- purchase_invoice: paid_date.
- purchase_order: source_status, deliver_date, arrival_date.

Workbook imports now retain these values. PO references expose the supplied status/dates, flag a delivery date earlier than its PO date in the planner, and keep blank delivered quantities unknown. Dates are source facts, not a forecast of expected arrivals. Conflicting repeated PO identities do not choose status/date metadata arbitrarily during import. No automatic pending-order quantity or approval state is inferred.

AR uses supplied return dates for historical balances and displays raw sale labels/return dates in collection priority and export. Missing/contradictory return timing stays in Needs review. The supplier settlement list exposes paid invoices separately from open balances; a final paid date is not an installment ledger or historical AP selector.

## Existing records

`tooling/backfill-pharmacy-metadata.cjs --owner=<id>` is read-only by default. `--apply` fills only NULL metadata on active records matched by exact stored source filename, sheet and import key. It reads the existing monthly purchase/AR files, uses the per-owner import lock and a serializable transaction, skips conflicting source identities, and stores before/after values in Import History. It does not restore/delete records, replace sources, change amounts/quantities, or infer invoice 8952's missing return date. Existing differing non-null metadata is not overwritten.

The connected owner was backfilled on 9 December 2026: 52 AR records (8 return dates / 48 raw labels, of which 46 Consignment), 634 supplier settlement dates, and 1,709 PO records (1,613 delivery dates / 1,574 arrival dates). There are 10 ambiguous repeated PO identities left untouched; see reports/source-metadata-backfill/applied.json. Import History contains the committed metadata batch. Repeated dry-run shows zero remaining safe fills. Client files do not need to be deleted or reuploaded for this backfill.

The update changes source metadata, not imported monetary or quantity fields. Historical AR results may change correctly when applying a now-known return date. No application deployment was performed by the maintenance operation.

Validation: source-file parser tests; installment/settlement endpoint ownership checks; read-only PostgreSQL fixtures for before/on/after return/paid boundaries and CEO/source parity; rollback-only import regression; production build; mobile browser checks for supplier settlements, AR and order planning.
