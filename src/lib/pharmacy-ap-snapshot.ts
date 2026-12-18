import { Prisma } from "@/generated/prisma/client";
import { arSnapshotPeriod } from "@/lib/pharmacy-ar-snapshot";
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
