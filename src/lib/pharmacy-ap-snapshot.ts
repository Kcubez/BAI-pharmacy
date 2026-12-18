import { Prisma } from "@/generated/prisma/client";
import { arSnapshotPeriod } from "@/lib/pharmacy-ar-snapshot";
import { companyWhere } from "@/lib/pharmacy-company-sql";
import { prisma } from "@/lib/prisma";

export async function readApSnapshot(userId: string, asOf: string, overall: boolean) {
  const period = overall ? arSnapshotPeriod(asOf) : null;
  if (!period) return null;
  const snapshot = await prisma.purchasePayableSnapshot.findFirst({
    where: { userId, period, deletedAt: null },
    select: { sourceFile: true, sheetName: true, rows: true },
  });
  return snapshot ? { ...snapshot, period } : null;
}

export function apSnapshotRelation(rows: Prisma.JsonValue) {
  return Prisma.sql`jsonb_populate_recordset(NULL::public.purchase_invoice, ${JSON.stringify(rows)}::jsonb)`;
}

export type ApSnapshot = NonNullable<Awaited<ReturnType<typeof readApSnapshot>>>;

export const apSnapshotOverdue = Prisma.sql`(status = 'overdue')`;

export function apSnapshotCompanyScope(company: string) {
  return Prisma.sql`TRUE ${companyWhere(Prisma.sql`company_name`, company)}`;
}

export async function readApSnapshotSummary(userId: string, asOf: string, company: string) {
  const snapshot = await readApSnapshot(userId, asOf, true);
  if (!snapshot) return null;
  const [totals] = await prisma.$queryRaw<Array<{ outstanding: number; overdue: number; invoices: bigint }>>(Prisma.sql`
    SELECT COALESCE(SUM(amount), 0)::double precision AS outstanding,
      COALESCE(SUM(amount) FILTER (WHERE ${apSnapshotOverdue}), 0)::double precision AS overdue,
      COUNT(*)::bigint AS invoices
    FROM ${apSnapshotRelation(snapshot.rows)} WHERE ${apSnapshotCompanyScope(company)}
  `);
  return { totals, snapshot: { period: snapshot.period, sourceFile: snapshot.sourceFile, sheetName: snapshot.sheetName } };
}
