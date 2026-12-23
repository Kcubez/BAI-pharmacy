import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { ImportSummary } from "@/lib/pharmacy-import";

const context = new AsyncLocalStorage<Prisma.TransactionClient>();
/** All importer reads and writes share the audit transaction, including enrichment. */
export function pharmacyImportDb() { return context.getStore() ?? prisma; }

/** Recover SQL errors before the bulk engine tries its existing per-row fallback. */
export async function importWrite<T>(work: () => Promise<T>): Promise<T> {
  const tx = context.getStore();
  if (!tx) return work();
  await tx.$executeRawUnsafe("SAVEPOINT pharmacy_import_write");
  try {
    const value = await work();
    await tx.$executeRawUnsafe("RELEASE SAVEPOINT pharmacy_import_write");
    return value;
  } catch (error) {
    await tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT pharmacy_import_write");
    await tx.$executeRawUnsafe("RELEASE SAVEPOINT pharmacy_import_write");
    throw error;
  }
}

// Trusted identifiers only. Read and compare inside Postgres to avoid loading
// the user's complete inventory/sales history into the application process.
const tables = ["supplier", "pharma_product", "purchase_order", "purchase_invoice", "stock_snapshot", "receivable", "sales_line", "stock_movement", "expiry_lot", "stock_return", "store_in_lot", "cash_bank_entry", "cash_bank_reconciliation", "cash_bank_import_issue"] as const;
export function importSnapshotSql(userId: string) {
  return Prisma.join(tables.map(table => Prisma.sql`
    SELECT ${table}::text AS entity, t.id AS record_id,
      to_jsonb(t) - ARRAY['id','user_id','created_at','updated_at','restored_at','restored_by_user_id']::text[] AS data
    FROM ${Prisma.raw(table)} t WHERE t.user_id=${userId}`), " UNION ALL ");
}

export class ImportBusyError extends Error {
  constructor() { super("Another pharmacy import is running. Please retry after it finishes."); }
}

export async function auditPharmacyImport(
  userId: string, file: Buffer, fileName: string,
  options: { overwrite?: boolean; source?: "dashboard" | "telegram"; uploadedByName?: string },
  work: () => Promise<ImportSummary[]>,
) {
  const batch = await prisma.pharmacyImportBatch.create({ data: {
    userId, fileName, fileHash: createHash("sha256").update(file).digest("hex"),
    overwrite: options.overwrite ?? false, source: options.source ?? "dashboard",
    uploadedByName: options.uploadedByName ?? null,
  } });
  try {
    const summaries = await prisma.$transaction(async tx => {
      const [lock] = await tx.$queryRaw<Array<{ locked: boolean }>>`SELECT pg_try_advisory_xact_lock(hashtextextended(${`pharmacy-import:${userId}`},0)) AS locked`;
      if (!lock?.locked) throw new ImportBusyError();
      await tx.$executeRaw(Prisma.sql`CREATE TEMP TABLE pharmacy_import_before ON COMMIT DROP AS ${importSnapshotSql(userId)}`);
      await tx.$executeRawUnsafe("CREATE UNIQUE INDEX ON pharmacy_import_before(entity,record_id)");
      const result = await context.run(tx, work);
      await tx.$executeRaw(Prisma.sql`
        WITH after_rows AS MATERIALIZED (${importSnapshotSql(userId)}), comparisons AS (
          SELECT COALESCE(a.entity,b.entity) AS entity, COALESCE(a.record_id,b.record_id) AS record_id,
            b.data AS before_data, a.data AS after_data,
            CASE WHEN b.record_id IS NULL THEN 'created'
              WHEN a.record_id IS NULL OR (b.data->>'deleted_at' IS NULL AND a.data->>'deleted_at' IS NOT NULL) THEN 'removed'
              WHEN b.data->>'deleted_at' IS NOT NULL AND a.data->>'deleted_at' IS NULL THEN 'restored'
              ELSE 'updated' END AS kind
          FROM pharmacy_import_before b FULL JOIN after_rows a USING(entity,record_id)
          WHERE (b.data - ARRAY['source_file_name','source_sheet']::text[])
            IS DISTINCT FROM (a.data - ARRAY['source_file_name','source_sheet']::text[])
        )
        INSERT INTO pharmacy_import_change(id,batch_id,entity,record_id,record_label,kind,source_sheet,before_data,after_data,changed_fields)
        SELECT ${batch.id}||':'||entity||':'||record_id, ${batch.id}, entity,record_id,
          COALESCE(after_data->>'invoice_no',after_data->>'invoice_number',after_data->>'item_code',after_data->>'po_number',after_data->>'account_raw',after_data->>'company_raw',after_data->>'name',after_data->>'item_name',before_data->>'invoice_no',before_data->>'item_code',before_data->>'account_raw',record_id),
          kind,COALESCE(after_data->>'source_sheet',before_data->>'source_sheet'),before_data,after_data,
          ARRAY(SELECT key FROM (SELECT jsonb_object_keys(COALESCE(before_data,'{}'::jsonb)) AS key UNION SELECT jsonb_object_keys(COALESCE(after_data,'{}'::jsonb)) AS key) keys
            WHERE key NOT IN ('source_file_name','source_sheet') AND COALESCE(before_data->key,'null'::jsonb) IS DISTINCT FROM COALESCE(after_data->key,'null'::jsonb) ORDER BY key)
        FROM comparisons`);
      const counts = await tx.pharmacyImportChange.groupBy({ by: ["kind"], where: { batchId: batch.id }, _count: true });
      const count = (kind: string) => counts.find(row => row.kind === kind)?._count ?? 0;
      await tx.pharmacyImportBatch.update({ where: { id: batch.id }, data: {
        status: result.some(sheet => sheet.errors.length) ? "completed_with_errors" : "completed",
        completedAt: new Date(), summaries: JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue,
        createdCount: count("created"), updatedCount: count("updated"), removedCount: count("removed"), restoredCount: count("restored"),
      } });
      return result;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 10_000, timeout: 120_000 });
    return { summaries, batchId: batch.id };
  } catch (error) {
    await prisma.pharmacyImportBatch.update({ where: { id: batch.id }, data: {
      status: "failed", completedAt: new Date(),
      errorMessage: error instanceof ImportBusyError ? error.message : "Import failed and its data changes were rolled back. Please review the file and retry.",
    } });
    throw error;
  }
}
