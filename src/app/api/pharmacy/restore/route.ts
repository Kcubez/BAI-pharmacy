import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { onlyDeleted, restoreData } from "@/lib/soft-delete";
import { bumpCacheVersion, publishEvent } from "@/lib/upstash";
import { isAdminSession } from "@/lib/tenant-scope";
import { NextRequest, NextResponse } from "next/server";
import { PHARMA_DELETE_SCOPES, type PharmaDeleteScope } from "../delete-all/route";

function isScope(v: unknown): v is PharmaDeleteScope {
  return typeof v === "string" && (PHARMA_DELETE_SCOPES as readonly string[]).includes(v);
}

// POST /api/pharmacy/restore { scope } — restore the admin account’s own data.
// Note: product Min/Max levels are NOT restored (one-way reset) — re-import
// STOCK BY PRICE to bring them back.
export async function POST(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  if (!isAdminSession(session)) return NextResponse.json({ message: "Forbidden" }, { status: 403 });

  const body = (await req.json().catch(() => ({}))) as { scope?: unknown };
  if (!isScope(body.scope)) {
    return NextResponse.json({ message: "Valid scope required: purchase|sales|receivable|stock|levels|cash_bank|all" }, { status: 400 });
  }
  const scope = body.scope;

  const userId = session.user.id;
  const data = restoreData(userId);
  const counts: Record<string, number> = {};
  const back = async (key: string, fn: () => Promise<{ count: number }>) => {
    counts[key] = (await fn()).count;
  };

  await prisma.$transaction(async (tx) => {
    if (scope === "purchase" || scope === "all") {
      await back("purchaseOrders", () => tx.purchaseOrder.updateMany({ where: { userId, ...onlyDeleted }, data }));
      await back("purchaseInvoices", () => tx.purchaseInvoice.updateMany({ where: { userId, ...onlyDeleted }, data }));
      await tx.purchasePayableSnapshot.updateMany({ where: { userId, deletedAt: { not: null } }, data: { deletedAt: null } });
    }
    if (scope === "sales" || scope === "all") {
      await back("salesLines", () => tx.salesLine.updateMany({ where: { userId, ...onlyDeleted }, data }));
    }
    if (scope === "receivable" || scope === "all") {
      await back("receivables", () => tx.receivable.updateMany({ where: { userId, ...onlyDeleted }, data }));
      await tx.receivableSnapshot.updateMany({ where: { userId, deletedAt: { not: null } }, data: { deletedAt: null } });
    }
    if (scope === "stock" || scope === "all") {
      await back("stockSnapshots", () => tx.stockSnapshot.updateMany({ where: { userId, ...onlyDeleted }, data }));
      await back("stockMovements", () => tx.stockMovement.updateMany({ where: { userId, ...onlyDeleted }, data }));
    }
    // Keep restore symmetrical with the Inventory delete action: expiry and
    // related inventory rows are restored together with stock snapshots.
    if (scope === "stock" || scope === "levels" || scope === "all") {
      await back("expiryLots", () => tx.expiryLot.updateMany({ where: { userId, ...onlyDeleted }, data }));
      await back("stockReturns", () => tx.stockReturn.updateMany({ where: { userId, ...onlyDeleted }, data }));
      await back("storeInLots", () => tx.storeInLot.updateMany({ where: { userId, ...onlyDeleted }, data }));
    }
    if (scope === "cash_bank" || scope === "all") {
      await back("cashBankEntries", () => tx.cashBankEntry.updateMany({ where: { userId, ...onlyDeleted }, data }));
      await back("cashBankReconciliations", () => tx.cashBankReconciliation.updateMany({ where: { userId, ...onlyDeleted }, data }));
      await back("cashBankImportIssues", () => tx.cashBankImportIssue.updateMany({ where: { userId, ...onlyDeleted }, data }));
    }
    if (scope === "all") {
      await back("suppliers", () => tx.supplier.updateMany({ where: { userId, ...onlyDeleted }, data }));
      await back("products", () => tx.pharmaProduct.updateMany({ where: { userId, ...onlyDeleted }, data }));
    }
  }, { timeout: 30_000 });

  const total = Object.values(counts).reduce((s, n) => s + n, 0);
  await bumpCacheVersion("pharmacy", userId);
  await publishEvent(userId, "pharmacy");
  return NextResponse.json({ success: true, scope, counts, total });
}
