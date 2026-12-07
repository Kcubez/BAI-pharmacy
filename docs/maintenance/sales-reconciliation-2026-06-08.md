# June–August 2026 sales repair preparation

Status: code prepared; read-only production backup and dry run completed. No live data repair or deployment executed.

The monthly files in `data-files/02-sales/` are the references for this repair. iStock was previously skipped. Category supplies company attribution through the existing company aliases. Imported Amount is used without applying the footer discount again.

| Month | iStock lines | iStock Amount | Mega Amount |
| --- | ---: | ---: | ---: |
| June | 1,395 | 551,893,415 | 600,303,480.11 |
| July | 1,485 | 552,165,626 | 695,848,887.74 |
| August | 1,511 | 602,353,834 | 669,843,714.80 |

Mega paid and bonus lines sharing invoice/item identifiers now have separate keys. The paid line retains the legacy key, allowing overwrite to correct the two zero-amount records. The plan contains 4,391 iStock inserts, three zero-amount Mega bonus inserts and two Mega paid-line updates (+913,500 each).

Company Health seeds all 18 master companies; absent sales/AR activity displays No activity. Existing non-master records remain visible. The As of Date cutoff remains independent from invoice dates; native input commits immediately, period navigation retains the current cutoff, and reports with a mismatched cutoff are withheld.

## Review artifacts

Run `node tooling/dry-run-sales-repair.cjs --owner=<confirmed-owner-id>` from the repository. It uses a repeatable-read, read-only transaction, saves owner-scoped pharmacy tables (including soft-deleted rows and import history), then produces a proposed sales comparison. Auth, settings and unrelated domains are excluded. Private backups and row-level plans are gitignored under `reports/sales-repair-dry-run/`. There is no apply mode.

The 2026-12-07 dry run reconciled both sales channels to all three monthly references with zero difference. Product candidates are listed separately; enrichment has not been applied. Before any future repair, review product enrichment and use explicit monthly sales-only imports, rather than reimporting every sheet or the consolidated workbook.

## Deferred data work

AR exceptions remain unchanged: missing invoice numbers, customer-name key changes, cross-company invoice collisions and obsolete source rows require a separately reviewed repair plan. The MAEI/consolidated workbook discrepancy also remains unchanged. In particular, consolidated August iStock Amount exceeds the monthly reference by 292,770; do not import both as separate data sets.
