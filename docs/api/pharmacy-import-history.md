# Pharmacy import history

The Pharmacy Import page has Upload workbook and Import history sections. Tracking begins when this feature is enabled. Earlier uploads have no fabricated audit records. The list exposes filename, dashboard/Telegram source, uploader label, upload time, overwrite mode, completion/error status and actual changed-record counts. Approval is explicitly not recorded; completion is not supervisor approval.

## Storage and correctness

`PharmacyImportBatch` stores one validated upload attempt, SHA-256 content fingerprint, owner, server-provided uploader/source, summaries and outcome. `PharmacyImportChange` stores immutable committed before/after JSON values and changed field names, grouped by entity and record. Product/supplier enrichment is included and identified separately from imported transaction rows. A processed overwrite count from the import summary can exceed the actual changed count: identical values do not count as changes. `created_at`, `updated_at` and restoration bookkeeping timestamps are ignored in comparisons. Filename/sheet-only provenance updates do not count as business-value changes; each upload still has its own batch and source filename.

The importer runs in a serializable transaction with a per-owner advisory lock. Before images stay in a transaction-local PostgreSQL temporary table; after images are compared in the same transaction. Business writes, audit details and completed status commit together. Failures roll back business writes and audit details; the attempt remains marked failed. Write savepoints preserve the existing per-row fallback when a bulk write contains an invalid row. Audit failure is not silently ignored. Concurrent owner imports are rejected for retry rather than interleaved.

Ordinary additive imports do not remove missing rows. Explicit complete AR snapshot replacement and selected sales-period replacement can archive absent rows, with actual removals/restorations recorded. AR uses company/customer/date/record v2 keys; legacy identities are archived during snapshot replacement. See `docs/maintenance/ar-and-source-version-reimport.md` for source coverage, confirmation and restoration behavior. Removed/restored categories represent actual deletion-state changes performed within the import transaction, not assumptions based on file contents. Inventory sheet names are shown only where they are actually stored. Telegram uploads identify the bot channel, not a guessed human sender. Direct low-level sheet helper calls outside the workbook entry point remain tooling helpers and do not create a workbook audit batch.

## Read API

`GET /api/pharmacy/import/history?page=1&limit=10&q=filename` lists only the signed-in user's attempts. `batchId=…&kind=all|created|updated|removed|restored` returns a selected owned batch with paginated changes. Limits are 1–100, pages are positive, and foreign/nonexistent batch IDs return 404 before reading snapshots. Responses are private and not cached. No public history endpoint, deletion endpoint or automatic approval action is added.

Times are presented in Asia/Bangkok. Source filenames and row contents render as text. Amount and quantity comparisons preserve zero, negative values, decimals and nulls.

Each recorded change displays Previous source and Resulting source from its saved before/after snapshots. Missing provenance is explicitly marked rather than reconstructed from the latest file. Ordinary overwrite and confirmed replacement/reconciliation have separate omission behavior: the UI explains that confirmed AR/sales replacement or purchase reconciliation can archive omitted records. Source-only renames remain excluded from business change counts.

## Verification

Unit/API tests cover authentication, ownership, validation, pagination and value formatting. The opt-in `CHECK_IMPORT_AUDIT=1` database test imports synthetic stock workbooks and verifies new rows, skipped duplicates, changed quantities/amounts, identical overwrites, real restoration, absence of automatic removal, rollback and savepoint recovery. Every fixture is inside an outer transaction that deliberately rolls back; client business records are not modified.
