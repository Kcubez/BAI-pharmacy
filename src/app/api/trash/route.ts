import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { onlyDeleted, restoreData } from "@/lib/soft-delete";
import { isAdminSession } from "@/lib/tenant-scope";
import { bumpCacheVersion, publishEvent } from "@/lib/upstash";
import { NextRequest, NextResponse } from "next/server";

const ID_BATCH_SIZE = 1000;

function chunkArray<T>(items: T[], size = ID_BATCH_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function encodeSnapshotId(userId: string, period: string) {
  return `${userId}:${period}`;
}

function decodeSnapshotId(id: string): { userId: string; period: string } | null {
  const sep = id.lastIndexOf(":");
  if (sep <= 0) return null;
  const userId = id.slice(0, sep);
  const period = id.slice(sep + 1);
  if (!userId || !/^\d{4}-\d{2}$/.test(period)) return null;
  return { userId, period };
}

function snapshotKeysFromIds(ids: string[]) {
  return ids.flatMap((id) => {
    const key = decodeSnapshotId(id);
    return key ? [key] : [];
  });
}

async function notifyPharmacyUsers(userIds: Iterable<string>) {
  const unique = new Set(userIds);
  await Promise.all(
    [...unique].map(async (uid) => {
      await bumpCacheVersion("pharmacy", uid).catch(() => {});
      await publishEvent(uid, "pharmacy").catch(() => {});
    }),
  );
}

const trashTypes = [
  "customers",
  "sales",
  "finance",
  "financeEntries",
  "products",
  "deals",
  "expenses",
  "marketing",
  "pharma_supplier",
  "pharma_product",
  "pharma_po",
  "pharma_invoice",
  "pharma_sales",
  "pharma_receivable",
  "pharma_ar_snapshot",
  "pharma_ap_snapshot",
  "pharma_stock",
  "pharma_movement",
  "pharma_expiry",
  "pharma_return",
  "pharma_storein",
  "pharma_cash_bank",
  "pharma_cash_bank_reconciliation",
] as const;

type TrashType = (typeof trashTypes)[number];

type TrashRecord = {
  id: string;
  name?: string | null;
  title?: string | null;
  customerName?: string | null;
  reporterName?: string | null;
  projectName?: string | null;
  phone?: string | null;
  company?: string | null;
  serviceName?: string | null;
  status?: string | null;
  cashType?: string | null;
  marketingChannel?: string | null;
  totalSalesAmount?: number | null;
  url?: string | null;
  packageName?: string | null;
  sku?: string | null;
  category?: string | null;
  subcategory?: string | null;
  amount?: number | null;
  expenseDate?: Date | null;
  entryDate?: Date | null;
  metricDate?: Date | null;
  // Pharma row fields (mapped into title/subtitle/recordDate by serialize).
  companyRaw?: string | null;
  accountRaw?: string | null;
  voucherNo?: string | null;
  credit?: number | null;
  debitTotal?: number | null;
  recordedBalance?: number | null;
  actualBankBalance?: number | null;
  reconcileDate?: Date | null;
  section?: string | null;
  itemCode?: string | null;
  itemName?: string | null;
  batchNo?: string | null;
  invoiceNo?: string | null;
  invoiceNumber?: string | null;
  poNumber?: string | null;
  supplierName?: string | null;
  principal?: string | null;
  qty?: number | null;
  netAmount?: number | null;
  saleDate?: Date | null;
  invoiceDate?: Date | null;
  poDate?: Date | null;
  dueDate?: Date | null;
  expDate?: Date | null;
  returnDate?: Date | null;
  paidDate?: Date | null;
  period?: string | null;
  sourceFile?: string | null;
  sheetName?: string | null;
  createdAt?: Date | null;
  reportDate?: Date | null;
  deletedAt?: Date | null;
  deletedByUserId?: string | null;
  deletedReason?: string | null;
  restoreRequested?: boolean;
  restoreRequestCount?: number;
};

type SerializedTrashRecord = ReturnType<typeof serialize>;

function isTrashType(value: string | null): value is TrashType {
  return !!value && trashTypes.includes(value as TrashType);
}

function parseBulkTrashType(value: unknown): TrashType | "all" | null {
  if (value === "all") return value;
  return typeof value === "string" && isTrashType(value) ? value : null;
}

function dateRangeWhere(dateFrom: string | null, dateTo: string | null) {
  const deletedAt: { gte?: Date; lte?: Date } = {};
  if (dateFrom) deletedAt.gte = new Date(`${dateFrom}T00:00:00.000Z`);
  if (dateTo) deletedAt.lte = new Date(`${dateTo}T23:59:59.999Z`);
  return Object.keys(deletedAt).length ? { deletedAt } : {};
}

function deletedWhere(dateQuery: ReturnType<typeof dateRangeWhere> = {}) {
  return dateQuery.deletedAt
    ? { deletedAt: { not: null, ...dateQuery.deletedAt } }
    : onlyDeleted;
}

function scopedWhere(
  type: TrashType,
  session: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>,
) {
  // Data isolation: every account (including admin) only sees its own trash.
  // Admin-only capabilities (restore_all, single restore) stay gated by
  // isAdminSession at their call sites — this scope only limits *whose* rows.
  switch (type) {
    case "customers":
      return { userId: session.user.id };
    case "sales":
      return { sender: { userId: session.user.id } };
    case "finance":
      return { uploadedByUserId: session.user.id };
    case "products":
    case "deals":
    case "expenses":
    case "financeEntries":
    case "marketing":
    case "pharma_supplier":
    case "pharma_product":
    case "pharma_po":
    case "pharma_invoice":
    case "pharma_sales":
    case "pharma_receivable":
    case "pharma_ar_snapshot":
    case "pharma_ap_snapshot":
    case "pharma_stock":
    case "pharma_movement":
    case "pharma_expiry":
    case "pharma_return":
    case "pharma_storein":
    case "pharma_cash_bank":
    case "pharma_cash_bank_reconciliation":
      return { userId: session.user.id };
  }
}

function trashWhere(
  type: TrashType,
  session: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>,
  dateFrom: string | null,
  dateTo: string | null,
) {
  return {
    ...scopedWhere(type, session),
    ...onlyDeleted,
    ...dateRangeWhere(dateFrom, dateTo),
  };
}

function displayDate(value: Date | null | undefined) {
  return value ? value.toISOString().slice(0, 10) : null;
}

function serialize(type: TrashType, record: TrashRecord) {
  const restoreRequestMeta = {
    restoreRequested: Boolean(record.restoreRequested),
    restoreRequestCount: record.restoreRequestCount ?? 0,
  };

  switch (type) {
    case "customers":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.name,
        subtitle: [record.phone, record.company].filter(Boolean).join(" · ") || "Customer",
        recordDate: displayDate(record.createdAt),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "sales":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.customerName || "Unnamed sales record",
        subtitle: [record.serviceName, record.status].filter(Boolean).join(" · ") || "Sales & Marketing",
        recordDate: displayDate(record.createdAt),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "finance":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.reporterName || record.marketingChannel || "Finance report",
        subtitle: [record.marketingChannel, record.totalSalesAmount ? `${record.totalSalesAmount.toLocaleString()} MMK` : null]
          .filter(Boolean)
          .join(" · ") || "Business KPI Report",
        recordDate: displayDate(record.reportDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "products":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.name || "Unnamed product",
        subtitle: [record.sku, record.category].filter(Boolean).join(" · ") || "Product & Inventory",
        recordDate: displayDate(record.createdAt),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "deals":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.customerName || "Unnamed deal",
        subtitle: record.status || "Sales deal",
        recordDate: displayDate(record.createdAt),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "expenses":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.category || "Expense",
        subtitle: [record.subcategory, record.amount ? `${record.amount.toLocaleString()} MMK` : null].filter(Boolean).join(" · ") || "Finance expense",
        recordDate: displayDate(record.expenseDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "financeEntries":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.title || "Finance ledger entry",
        subtitle: [record.cashType, record.amount ? `${record.amount.toLocaleString()} MMK` : null].filter(Boolean).join(" · ") || "Finance ledger",
        recordDate: displayDate(record.entryDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "marketing":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.marketingChannel || "Marketing metric",
        subtitle: record.amount ? `${record.amount.toLocaleString()} MMK spend` : "Marketing & Ads",
        recordDate: displayDate(record.metricDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_supplier":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.name || "Unnamed supplier",
        subtitle: "Pharmacy supplier",
        recordDate: displayDate(record.createdAt),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_product":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.itemName || record.itemCode || "Unnamed product",
        subtitle: [record.itemCode, record.principal].filter(Boolean).join(" · ") || "Pharmacy product",
        recordDate: displayDate(record.createdAt),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_po":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: `PO ${record.poNumber || record.id.slice(0, 8)}`,
        subtitle: [record.supplierName, record.itemCode, record.qty != null ? `qty ${record.qty}` : null].filter(Boolean).join(" · ") || "Purchase order",
        recordDate: displayDate(record.poDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_invoice":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: `INV ${record.invoiceNo || record.invoiceNumber || record.id.slice(0, 8)}`,
        subtitle: [record.supplierName, record.netAmount != null ? `${record.netAmount.toLocaleString()} MMK` : null].filter(Boolean).join(" · ") || "Purchase invoice",
        recordDate: displayDate(record.invoiceDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_sales":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.itemName || record.itemCode || "Sales line",
        subtitle: [record.customerName, record.amount != null ? `${record.amount.toLocaleString()} MMK` : null].filter(Boolean).join(" · ") || "Sales line",
        recordDate: displayDate(record.saleDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_receivable":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: `AR ${record.invoiceNo || record.id.slice(0, 8)}`,
        subtitle: [record.customerName, record.netAmount != null ? `${record.netAmount.toLocaleString()} MMK` : null].filter(Boolean).join(" · ") || "Receivable",
        recordDate: displayDate(record.invoiceDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_ar_snapshot":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: `AR Snapshot ${record.period || record.id}`,
        subtitle: [record.sourceFile, record.sheetName].filter(Boolean).join(" · ") || "Monthly AR snapshot",
        recordDate: record.period ?? null,
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: null,
        deletedReason: "Pharmacy delete-all",
      };
    case "pharma_ap_snapshot":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: `AP Snapshot ${record.period || record.id}`,
        subtitle: [record.sourceFile, record.sheetName].filter(Boolean).join(" · ") || "Monthly AP snapshot",
        recordDate: record.period ?? null,
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: null,
        deletedReason: "Pharmacy delete-all",
      };
    case "pharma_stock":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.itemName || record.itemCode || "Stock row",
        subtitle: [record.itemCode, record.qty != null ? `qty ${record.qty}` : null].filter(Boolean).join(" · ") || "Stock snapshot",
        recordDate: displayDate(record.createdAt),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_movement":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.itemName || record.itemCode || "Movement row",
        subtitle: [record.itemCode, record.qty != null ? `closing ${record.qty}` : null].filter(Boolean).join(" · ") || "Stock movement",
        recordDate: displayDate(record.createdAt),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_expiry":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.itemName || record.itemCode || "Expiry lot",
        subtitle: [record.expDate ? `exp ${record.expDate.toISOString().slice(0, 10)}` : null, record.qty != null ? `bal ${record.qty}` : null].filter(Boolean).join(" · ") || "Expiry lot",
        recordDate: displayDate(record.expDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_return":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.itemName || record.itemCode || "Return line",
        subtitle: [record.qty != null ? `qty ${record.qty}` : null, record.amount != null ? `${record.amount.toLocaleString()} MMK` : null].filter(Boolean).join(" · ") || "Stock return",
        recordDate: displayDate(record.returnDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_storein":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.itemName || "Store-in lot",
        subtitle: [record.batchNo ? `batch ${record.batchNo}` : null, record.qty != null ? `on hand ${record.qty}` : null, record.supplierName].filter(Boolean).join(" · ") || "Store-in lot",
        recordDate: displayDate(record.expDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_cash_bank":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: [record.accountRaw, record.companyRaw].filter(Boolean).join(" — ") || "Cash & Bank entry",
        subtitle: [
          record.voucherNo ? `#${record.voucherNo}` : null,
          record.credit != null && record.credit !== 0 ? `In ${record.credit.toLocaleString()}` : null,
          record.debitTotal != null && record.debitTotal !== 0 ? `Out ${record.debitTotal.toLocaleString()}` : null,
        ].filter(Boolean).join(" · ") || record.period || "Cash & Bank entry",
        recordDate: displayDate(record.entryDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
    case "pharma_cash_bank_reconciliation":
      return {
        ...restoreRequestMeta,
        type,
        id: record.id,
        title: record.accountRaw || "Bank reconciliation",
        subtitle: [
          record.period,
          record.section,
          record.recordedBalance != null ? `Recorded ${record.recordedBalance.toLocaleString()}` : null,
          record.actualBankBalance != null ? `Actual ${record.actualBankBalance.toLocaleString()}` : null,
        ].filter(Boolean).join(" · ") || "COA reconciliation",
        recordDate: displayDate(record.reconcileDate),
        deletedAt: record.deletedAt?.toISOString() ?? null,
        deletedByUserId: record.deletedByUserId,
        deletedReason: record.deletedReason,
      };
  }
}

async function attachRestoreRequestMeta(
  records: SerializedTrashRecord[],
  session: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>,
) {
  if (records.length === 0) return records;

  const OR = records.map((record) => ({ recordType: record.type, recordId: record.id }));
  const requests = await prisma.restoreRequest.groupBy({
    by: ["recordType", "recordId"],
    where: {
      status: "pending",
      OR,
      ...(isAdminSession(session) ? {} : { requestedByUserId: session.user.id }),
    },
    _count: { _all: true },
  });
  const countByRecord = new Map(
    requests.map((request) => [`${request.recordType}:${request.recordId}`, request._count._all]),
  );

  return records.map((record) => ({
    ...record,
    restoreRequested: countByRecord.has(`${record.type}:${record.id}`),
    restoreRequestCount: countByRecord.get(`${record.type}:${record.id}`) ?? 0,
  }));
}

async function listByType(
  type: TrashType,
  session: NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>,
  dateFrom: string | null,
  dateTo: string | null,
  skip: number,
  take: number,
) {
  const pending = isAdminSession(session)
    ? await prisma.restoreRequest.findMany({
        where: { recordType: type, status: "pending" },
        select: { recordId: true },
      })
    : [];
  // Admins need to see the same requested records they may restore. Keep
  // unrelated tenants' trash private and apply deletion/date filters to both.
  const where = {
    ...onlyDeleted,
    ...dateRangeWhere(dateFrom, dateTo),
    OR: [
      scopedWhere(type, session),
      ...(pending.length ? [{ id: { in: pending.map((request) => request.recordId) } }] : []),
    ],
  };

  switch (type) {
    case "customers": {
      const [records, total] = await Promise.all([
        prisma.customer.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.customer.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "sales": {
      const [records, total] = await Promise.all([
        prisma.demandRecord.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.demandRecord.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "finance": {
      const [records, total] = await Promise.all([
        prisma.businessReport.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.businessReport.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "products": {
      const [records, total] = await Promise.all([
        prisma.product.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.product.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "deals": {
      const [records, total] = await Promise.all([
        prisma.deal.findMany({ where, include: { customer: { select: { name: true } } }, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.deal.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, { ...record, customerName: record.customer?.name ?? null, status: record.stage })), total };
    }
    case "expenses": {
      const [records, total] = await Promise.all([
        prisma.expense.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.expense.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "financeEntries": {
      const [records, total] = await Promise.all([
        prisma.financeEntry.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.financeEntry.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "marketing": {
      const [records, total] = await Promise.all([
        prisma.marketingMetric.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.marketingMetric.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, { ...record, marketingChannel: record.channel, amount: record.spend })), total };
    }
    case "pharma_supplier": {
      const [records, total] = await Promise.all([
        prisma.supplier.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.supplier.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "pharma_product": {
      const [records, total] = await Promise.all([
        prisma.pharmaProduct.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.pharmaProduct.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "pharma_po": {
      const [records, total] = await Promise.all([
        prisma.purchaseOrder.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.purchaseOrder.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "pharma_invoice": {
      const [records, total] = await Promise.all([
        prisma.purchaseInvoice.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.purchaseInvoice.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "pharma_sales": {
      const [records, total] = await Promise.all([
        prisma.salesLine.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.salesLine.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "pharma_receivable": {
      const [records, total] = await Promise.all([
        prisma.receivable.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.receivable.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "pharma_ar_snapshot": {
      const pendingKeys = snapshotKeysFromIds(pending.map((request) => request.recordId));
      const snapWhere = {
        ...onlyDeleted,
        ...dateRangeWhere(dateFrom, dateTo),
        OR: [{ userId: session.user.id }, ...pendingKeys],
      };
      const [records, total] = await Promise.all([
        prisma.receivableSnapshot.findMany({
          where: snapWhere,
          select: { userId: true, period: true, sourceFile: true, sheetName: true, deletedAt: true },
          orderBy: { deletedAt: "desc" },
          skip,
          take,
        }),
        prisma.receivableSnapshot.count({ where: snapWhere }),
      ]);
      return {
        records: records.map((record) => serialize(type, { ...record, id: encodeSnapshotId(record.userId, record.period) })),
        total,
      };
    }
    case "pharma_ap_snapshot": {
      const pendingKeys = snapshotKeysFromIds(pending.map((request) => request.recordId));
      const snapWhere = {
        ...onlyDeleted,
        ...dateRangeWhere(dateFrom, dateTo),
        OR: [{ userId: session.user.id }, ...pendingKeys],
      };
      const [records, total] = await Promise.all([
        prisma.purchasePayableSnapshot.findMany({
          where: snapWhere,
          select: { userId: true, period: true, sourceFile: true, sheetName: true, deletedAt: true },
          orderBy: { deletedAt: "desc" },
          skip,
          take,
        }),
        prisma.purchasePayableSnapshot.count({ where: snapWhere }),
      ]);
      return {
        records: records.map((record) => serialize(type, { ...record, id: encodeSnapshotId(record.userId, record.period) })),
        total,
      };
    }
    case "pharma_stock": {
      const [records, total] = await Promise.all([
        prisma.stockSnapshot.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.stockSnapshot.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "pharma_movement": {
      const [records, total] = await Promise.all([
        prisma.stockMovement.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.stockMovement.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, { ...record, qty: record.closingQty })), total };
    }
    case "pharma_expiry": {
      const [records, total] = await Promise.all([
        prisma.expiryLot.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.expiryLot.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, { ...record, qty: record.balance })), total };
    }
    case "pharma_return": {
      const [records, total] = await Promise.all([
        prisma.stockReturn.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.stockReturn.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "pharma_storein": {
      const [records, total] = await Promise.all([
        prisma.storeInLot.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.storeInLot.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, { ...record, qty: record.qtyOnHand })), total };
    }
    case "pharma_cash_bank": {
      const [records, total] = await Promise.all([
        prisma.cashBankEntry.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.cashBankEntry.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
    case "pharma_cash_bank_reconciliation": {
      const [records, total] = await Promise.all([
        prisma.cashBankReconciliation.findMany({ where, orderBy: { deletedAt: "desc" }, skip, take }),
        prisma.cashBankReconciliation.count({ where }),
      ]);
      return { records: records.map((record) => serialize(type, record)), total };
    }
  }
}

type TrashSession = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;

// True when `id` names a trashed row of `type` owned by the session user.
// This is the ownership gate for single-record restore / permanent-delete /
// restore-request actions, so one tenant can never address another's rows.
async function isOwnedTrashedRecord(
  type: TrashType,
  session: TrashSession,
  id: string,
): Promise<boolean> {
  const where = { id, ...trashWhere(type, session, null, null) };

  switch (type) {
    case "customers":
      return Boolean(await prisma.customer.findFirst({ where, select: { id: true } }));
    case "sales":
      return Boolean(await prisma.demandRecord.findFirst({ where, select: { id: true } }));
    case "finance":
      return Boolean(await prisma.businessReport.findFirst({ where, select: { id: true } }));
    case "financeEntries":
      return Boolean(await prisma.financeEntry.findFirst({ where, select: { id: true } }));
    case "products":
      return Boolean(await prisma.product.findFirst({ where, select: { id: true } }));
    case "deals":
      return Boolean(await prisma.deal.findFirst({ where, select: { id: true } }));
    case "expenses":
      return Boolean(await prisma.expense.findFirst({ where, select: { id: true } }));
    case "marketing":
      return Boolean(await prisma.marketingMetric.findFirst({ where, select: { id: true } }));
    case "pharma_supplier":
      return Boolean(await prisma.supplier.findFirst({ where, select: { id: true } }));
    case "pharma_product":
      return Boolean(await prisma.pharmaProduct.findFirst({ where, select: { id: true } }));
    case "pharma_po":
      return Boolean(await prisma.purchaseOrder.findFirst({ where, select: { id: true } }));
    case "pharma_invoice":
      return Boolean(await prisma.purchaseInvoice.findFirst({ where, select: { id: true } }));
    case "pharma_sales":
      return Boolean(await prisma.salesLine.findFirst({ where, select: { id: true } }));
    case "pharma_receivable":
      return Boolean(await prisma.receivable.findFirst({ where, select: { id: true } }));
    case "pharma_ar_snapshot": {
      const key = decodeSnapshotId(id);
      if (!key || key.userId !== session.user.id) return false;
      return Boolean(await prisma.receivableSnapshot.findFirst({ where: { ...key, ...onlyDeleted }, select: { period: true } }));
    }
    case "pharma_ap_snapshot": {
      const key = decodeSnapshotId(id);
      if (!key || key.userId !== session.user.id) return false;
      return Boolean(await prisma.purchasePayableSnapshot.findFirst({ where: { ...key, ...onlyDeleted }, select: { period: true } }));
    }
    case "pharma_stock":
      return Boolean(await prisma.stockSnapshot.findFirst({ where, select: { id: true } }));
    case "pharma_movement":
      return Boolean(await prisma.stockMovement.findFirst({ where, select: { id: true } }));
    case "pharma_expiry":
      return Boolean(await prisma.expiryLot.findFirst({ where, select: { id: true } }));
    case "pharma_return":
      return Boolean(await prisma.stockReturn.findFirst({ where, select: { id: true } }));
    case "pharma_storein":
      return Boolean(await prisma.storeInLot.findFirst({ where, select: { id: true } }));
    case "pharma_cash_bank":
      return Boolean(await prisma.cashBankEntry.findFirst({ where, select: { id: true } }));
    case "pharma_cash_bank_reconciliation":
      return Boolean(await prisma.cashBankReconciliation.findFirst({ where, select: { id: true } }));
  }
}

// True when anyone holds a pending restore request for this record. Admins
// may act on foreign rows only through this channel (plus their own rows) —
// never by guessing IDs.
async function hasPendingRestoreRequest(type: TrashType, id: string): Promise<boolean> {
  const hit = await prisma.restoreRequest.findFirst({
    where: { recordType: type, recordId: id, status: "pending" },
    select: { id: true },
  });
  return Boolean(hit);
}

async function restoreRecord(
  type: TrashType,
  ids: string[],
  userId: string,
  dateQuery: ReturnType<typeof dateRangeWhere> = {},
) {
  if (ids.length === 0) return { count: 0 };
  const data = restoreData(userId);
  const deletedFilter = deletedWhere(dateQuery);
  let totalCount = 0;

  if (type === "pharma_ar_snapshot" || type === "pharma_ap_snapshot") {
    const keys = snapshotKeysFromIds(ids);
    for (const batch of chunkArray(keys)) {
      const where = { OR: batch, ...deletedFilter };
      const res = type === "pharma_ar_snapshot"
        ? await prisma.receivableSnapshot.updateMany({ where, data: { deletedAt: null } })
        : await prisma.purchasePayableSnapshot.updateMany({ where, data: { deletedAt: null } });
      totalCount += res.count;
    }
    if (totalCount > 0) await notifyPharmacyUsers(keys.map((k) => k.userId));
    return { count: totalCount };
  }

  for (const batch of chunkArray(ids)) {
    const where = { id: { in: batch }, ...deletedFilter };
    switch (type) {
      case "customers": {
        const result = await prisma.customer.updateMany({ where, data });
        await prisma.demandRecord.updateMany({
          where: { customerId: { in: batch }, deletedReason: "Deleted along with customer", ...onlyDeleted },
          data: restoreData(userId),
        });
        totalCount += result.count;
        break;
      }
      case "sales":
        totalCount += (await prisma.demandRecord.updateMany({ where, data })).count;
        break;
      case "finance":
        totalCount += (await prisma.businessReport.updateMany({ where, data })).count;
        break;
      case "products":
        totalCount += (await prisma.product.updateMany({ where, data })).count;
        break;
      case "deals":
        totalCount += (await prisma.deal.updateMany({ where, data })).count;
        break;
      case "expenses":
        totalCount += (await prisma.expense.updateMany({ where, data })).count;
        break;
      case "financeEntries":
        totalCount += (await prisma.financeEntry.updateMany({ where, data })).count;
        break;
      case "marketing":
        totalCount += (await prisma.marketingMetric.updateMany({ where, data })).count;
        break;
      case "pharma_supplier":
        totalCount += (await prisma.supplier.updateMany({ where, data })).count;
        break;
      case "pharma_product":
        totalCount += (await prisma.pharmaProduct.updateMany({ where, data })).count;
        break;
      case "pharma_po":
        totalCount += (await prisma.purchaseOrder.updateMany({ where, data })).count;
        break;
      case "pharma_invoice":
        totalCount += (await prisma.purchaseInvoice.updateMany({ where, data })).count;
        break;
      case "pharma_sales":
        totalCount += (await prisma.salesLine.updateMany({ where, data })).count;
        break;
      case "pharma_receivable":
        totalCount += (await prisma.receivable.updateMany({ where, data })).count;
        break;
      case "pharma_stock":
        totalCount += (await prisma.stockSnapshot.updateMany({ where, data })).count;
        break;
      case "pharma_movement":
        totalCount += (await prisma.stockMovement.updateMany({ where, data })).count;
        break;
      case "pharma_expiry":
        totalCount += (await prisma.expiryLot.updateMany({ where, data })).count;
        break;
      case "pharma_return":
        totalCount += (await prisma.stockReturn.updateMany({ where, data })).count;
        break;
      case "pharma_storein":
        totalCount += (await prisma.storeInLot.updateMany({ where, data })).count;
        break;
      case "pharma_cash_bank":
        totalCount += (await prisma.cashBankEntry.updateMany({ where, data })).count;
        break;
      case "pharma_cash_bank_reconciliation":
        totalCount += (await prisma.cashBankReconciliation.updateMany({ where, data })).count;
        break;
    }
  }
  return { count: totalCount };
}

async function permanentlyDeleteRecord(type: TrashType, ids: string[]) {
  if (ids.length === 0) return { count: 0 };
  let totalCount = 0;

  if (type === "pharma_ar_snapshot" || type === "pharma_ap_snapshot") {
    const keys = snapshotKeysFromIds(ids);
    for (const batch of chunkArray(keys)) {
      const where = { OR: batch, ...onlyDeleted };
      const res = type === "pharma_ar_snapshot"
        ? await prisma.receivableSnapshot.deleteMany({ where })
        : await prisma.purchasePayableSnapshot.deleteMany({ where });
      totalCount += res.count;
    }
    if (totalCount > 0) await notifyPharmacyUsers(keys.map((k) => k.userId));
    return { count: totalCount };
  }

  for (const batch of chunkArray(ids)) {
    const where = { id: { in: batch }, ...onlyDeleted };
    switch (type) {
      case "customers": {
        await prisma.demandRecord.deleteMany({
          where: { customerId: { in: batch }, deletedReason: "Deleted along with customer", ...onlyDeleted },
        });
        totalCount += (await prisma.customer.deleteMany({ where })).count;
        break;
      }
      case "sales":
        totalCount += (await prisma.demandRecord.deleteMany({ where })).count;
        break;
      case "finance":
        totalCount += (await prisma.businessReport.deleteMany({ where })).count;
        break;
      case "products":
        totalCount += (await prisma.product.deleteMany({ where })).count;
        break;
      case "deals":
        totalCount += (await prisma.deal.deleteMany({ where })).count;
        break;
      case "expenses":
        totalCount += (await prisma.expense.deleteMany({ where })).count;
        break;
      case "financeEntries":
        totalCount += (await prisma.financeEntry.deleteMany({ where })).count;
        break;
      case "marketing":
        totalCount += (await prisma.marketingMetric.deleteMany({ where })).count;
        break;
      case "pharma_supplier":
        totalCount += (await prisma.supplier.deleteMany({ where })).count;
        break;
      case "pharma_product":
        totalCount += (await prisma.pharmaProduct.deleteMany({ where })).count;
        break;
      case "pharma_po":
        totalCount += (await prisma.purchaseOrder.deleteMany({ where })).count;
        break;
      case "pharma_invoice":
        totalCount += (await prisma.purchaseInvoice.deleteMany({ where })).count;
        break;
      case "pharma_sales":
        totalCount += (await prisma.salesLine.deleteMany({ where })).count;
        break;
      case "pharma_receivable":
        totalCount += (await prisma.receivable.deleteMany({ where })).count;
        break;
      case "pharma_stock":
        totalCount += (await prisma.stockSnapshot.deleteMany({ where })).count;
        break;
      case "pharma_movement":
        totalCount += (await prisma.stockMovement.deleteMany({ where })).count;
        break;
      case "pharma_expiry":
        totalCount += (await prisma.expiryLot.deleteMany({ where })).count;
        break;
      case "pharma_return":
        totalCount += (await prisma.stockReturn.deleteMany({ where })).count;
        break;
      case "pharma_storein":
        totalCount += (await prisma.storeInLot.deleteMany({ where })).count;
        break;
      case "pharma_cash_bank":
        totalCount += (await prisma.cashBankEntry.deleteMany({ where })).count;
        break;
      case "pharma_cash_bank_reconciliation":
        totalCount += (await prisma.cashBankReconciliation.deleteMany({ where })).count;
        break;
    }
  }
  return { count: totalCount };
}

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const requestedType = searchParams.get("type");
  const dateFrom = searchParams.get("dateFrom");
  const dateTo = searchParams.get("dateTo");
  const page = Math.max(1, Number(searchParams.get("page") || 1));
  const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit") || 25)));
  const skip = (page - 1) * limit;

  if (requestedType && !isTrashType(requestedType)) {
    return NextResponse.json({ message: "Invalid trash type" }, { status: 400 });
  }

  const selectedType: TrashType | null = isTrashType(requestedType) ? requestedType : null;
  const types: readonly TrashType[] = selectedType ? [selectedType] : trashTypes;
  const results = await Promise.all(
    types.map((type) => listByType(type, session, dateFrom, dateTo, selectedType ? skip : 0, selectedType ? limit : skip + limit)),
  );

  const allRecords = results
    .flatMap((result) => result.records)
    .sort((a, b) => (b.deletedAt || "").localeCompare(a.deletedAt || ""));

  const pagedRecords = selectedType ? allRecords : allRecords.slice(skip, skip + limit);
  const records = await attachRestoreRequestMeta(pagedRecords, session);
  const total = results.reduce((sum, result) => sum + result.total, 0);

  return NextResponse.json({
    records,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    canRestore: isAdminSession(session),
    // Any signed-in user may permanently delete their own trashed rows
    // (single + bulk are scoped server-side); restore stays admin-only.
    canPermanentDelete: true,
  });
}

async function listTrashedIdsWhere(type: TrashType, where: Record<string, unknown>): Promise<string[]> {
  switch (type) {
    case "customers":
      return (await prisma.customer.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "sales":
      return (await prisma.demandRecord.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "finance":
      return (await prisma.businessReport.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "products":
      return (await prisma.product.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "deals":
      return (await prisma.deal.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "expenses":
      return (await prisma.expense.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "financeEntries":
      return (await prisma.financeEntry.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "marketing":
      return (await prisma.marketingMetric.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_supplier":
      return (await prisma.supplier.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_product":
      return (await prisma.pharmaProduct.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_po":
      return (await prisma.purchaseOrder.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_invoice":
      return (await prisma.purchaseInvoice.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_sales":
      return (await prisma.salesLine.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_receivable":
      return (await prisma.receivable.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_ar_snapshot":
      return (await prisma.receivableSnapshot.findMany({ where, select: { userId: true, period: true } })).map((r) =>
        encodeSnapshotId(r.userId, r.period),
      );
    case "pharma_ap_snapshot":
      return (await prisma.purchasePayableSnapshot.findMany({ where, select: { userId: true, period: true } })).map((r) =>
        encodeSnapshotId(r.userId, r.period),
      );
    case "pharma_stock":
      return (await prisma.stockSnapshot.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_movement":
      return (await prisma.stockMovement.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_expiry":
      return (await prisma.expiryLot.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_return":
      return (await prisma.stockReturn.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_storein":
      return (await prisma.storeInLot.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_cash_bank":
      return (await prisma.cashBankEntry.findMany({ where, select: { id: true } })).map((r) => r.id);
    case "pharma_cash_bank_reconciliation":
      return (await prisma.cashBankReconciliation.findMany({ where, select: { id: true } })).map((r) => r.id);
  }
}

async function listOwnedTrashedIds(
  type: TrashType,
  session: TrashSession,
  dateQuery: ReturnType<typeof dateRangeWhere>,
): Promise<string[]> {
  return listTrashedIdsWhere(type, { ...scopedWhere(type, session), ...deletedWhere(dateQuery) });
}

async function filterTrashedIdsByDate(
  type: TrashType,
  candidateIds: string[],
  dateQuery: ReturnType<typeof dateRangeWhere>,
): Promise<string[]> {
  const matched: string[] = [];
  const deletedFilter = deletedWhere(dateQuery);
  if (type === "pharma_ar_snapshot" || type === "pharma_ap_snapshot") {
    const keys = snapshotKeysFromIds(candidateIds);
    for (const batch of chunkArray(keys)) {
      matched.push(...(await listTrashedIdsWhere(type, { OR: batch, ...deletedFilter })));
    }
    return matched;
  }
  for (const batch of chunkArray(candidateIds)) {
    matched.push(...(await listTrashedIdsWhere(type, { id: { in: batch }, ...deletedFilter })));
  }
  return matched;
}

async function resolveRestoreRequests(
  recordType: TrashType,
  recordIds: string[],
  status: "approved" | "rejected",
  resolvedByUserId: string,
) {
  const resolvedAt = new Date();
  for (const batch of chunkArray(recordIds)) {
    await prisma.restoreRequest.updateMany({
      where: { recordType, recordId: { in: batch }, status: "pending" },
      data: { status, resolvedAt, resolvedByUserId },
    });
  }
}

export async function POST(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const { type, id, action, dateFrom, dateTo } = body;

  if (action === "restore_all") {
    if (!isAdminSession(session)) {
      return NextResponse.json({ message: "Admin access required to restore records" }, { status: 403 });
    }

    const bulkType = parseBulkTrashType(type);
    if (!bulkType) {
      return NextResponse.json({ message: "Invalid trash type" }, { status: 400 });
    }

    const types: readonly TrashType[] = bulkType === "all" ? trashTypes : [bulkType];
    const dateQuery = dateRangeWhere(dateFrom, dateTo);

    // Sequential per-type chunked writes instead of one huge interactive transaction.
    const restoredByType: Record<string, number> = {};
    try {
      for (const t of types) {
        const ownedIds = await listOwnedTrashedIds(t, session, dateQuery);
        const requested = await prisma.restoreRequest.findMany({
          where: { recordType: t, status: "pending" },
          select: { recordId: true },
        });
        const requestedIds = requested.map((r) => r.recordId);
        const matchingRequestedIds =
          requestedIds.length > 0 && dateQuery.deletedAt
            ? await filterTrashedIdsByDate(t, requestedIds, dateQuery)
            : requestedIds;
        const allIds = [...new Set([...ownedIds, ...matchingRequestedIds])];
        const restored = (await restoreRecord(t, allIds, session.user.id, dateQuery)).count;
        restoredByType[t] = restored;
        if (allIds.length > 0) {
          await resolveRestoreRequests(t, allIds, "approved", session.user.id);
        }
      }
    } catch (error) {
      console.error("Bulk trash restore failed:", error);
      return NextResponse.json(
        { message: "Bulk restore failed partway. Some records may already be restored — please retry.", restoredByType },
        { status: 500 },
      );
    }

    return NextResponse.json({ success: true, message: "All matching records restored", restoredByType });
  }

  if (action === "request_restore_all") {
    const bulkType = parseBulkTrashType(type);
    if (!bulkType) {
      return NextResponse.json({ message: "Invalid trash type" }, { status: 400 });
    }

    const types: readonly TrashType[] = bulkType === "all" ? trashTypes : [bulkType];
    const dateQuery = dateRangeWhere(dateFrom, dateTo);

    for (const t of types) {
      const ids = await listOwnedTrashedIds(t, session, dateQuery);
      for (const batch of chunkArray(ids)) {
        await prisma.restoreRequest.createMany({
          data: batch.map((recordId) => ({
            recordType: t,
            recordId,
            requestedByUserId: session.user.id,
            status: "pending",
          })),
          skipDuplicates: true,
        });
      }
    }

    return NextResponse.json({ success: true, message: "Restore request sent for all matching records" });
  }

  if (!isTrashType(type) || typeof id !== "string") {
    return NextResponse.json({ message: "Invalid trash record" }, { status: 400 });
  }

  if (action === "request_restore") {
    const exists = await isOwnedTrashedRecord(type, session, id);
    if (!exists) {
      return NextResponse.json({ message: "Trash record not found or access denied" }, { status: 404 });
    }

    await prisma.restoreRequest.upsert({
      where: {
        recordType_recordId_requestedByUserId_status: {
          recordType: type,
          recordId: id,
          requestedByUserId: session.user.id,
          status: "pending",
        },
      },
      update: { updatedAt: new Date() },
      create: {
        recordType: type,
        recordId: id,
        requestedByUserId: session.user.id,
      },
    });

    return NextResponse.json({
      success: true,
      message: "Restore request received. An admin must restore the record.",
    });
  }

  if (!isAdminSession(session)) {
    return NextResponse.json({ message: "Admin access required to restore records" }, { status: 403 });
  }

  // Admins may restore their own rows freely; foreign rows only when a
  // pending restore request names them (ID guessing alone is not enough).
  const owned = await isOwnedTrashedRecord(type, session, id);
  if (!owned && !(await hasPendingRestoreRequest(type, id))) {
    return NextResponse.json({ message: "Trash record not found or access denied" }, { status: 404 });
  }

  const result = await restoreRecord(type, [id], session.user.id);
  await resolveRestoreRequests(type, [id], "approved", session.user.id);
  return NextResponse.json({ success: true, restored: result.count });
}

export async function DELETE(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const { type, id, confirmation, action, dateFrom, dateTo } = body;

  // Bulk path enforces tenancy itself: its loop combines
  // scopedWhere(t, session) + onlyDeleted + date range, so every account
  // (including admin) can only ever delete its own trashed rows.
  if (action === "delete_all") {
    if (confirmation !== "PERMANENT DELETE ALL") {
      return NextResponse.json({ message: "Type PERMANENT DELETE ALL to confirm" }, { status: 400 });
    }

    const bulkType = parseBulkTrashType(type);
    if (!bulkType) {
      return NextResponse.json({ message: "Invalid trash type" }, { status: 400 });
    }

    const types: readonly TrashType[] = bulkType === "all" ? trashTypes : [bulkType];
    const dateQuery = dateRangeWhere(dateFrom, dateTo);

    const deletedByType: Record<string, number> = {};
    try {
      for (const t of types) {
        const ids = await listOwnedTrashedIds(t, session, dateQuery);
        const deleted = (await permanentlyDeleteRecord(t, ids)).count;
        deletedByType[t] = deleted;
        if (ids.length > 0) {
          await resolveRestoreRequests(t, ids, "rejected", session.user.id);
        }
      }
    } catch (error) {
      console.error("Bulk trash delete failed:", error);
      return NextResponse.json(
        { message: "Bulk delete failed partway. Some records may already be deleted — please retry.", deletedByType },
        { status: 500 },
      );
    }

    return NextResponse.json({ success: true, message: "All matching records permanently deleted", deletedByType });
  }

  if (!isTrashType(type) || typeof id !== "string") {
    return NextResponse.json({ message: "Invalid trash record" }, { status: 400 });
  }

  // Permanent delete is allowed for your own trashed rows. Admins may
  // additionally act on a foreign row named by a pending restore request
  // (e.g. rejecting the request by deleting); ID guessing alone is denied.
  const owned = await isOwnedTrashedRecord(type, session, id);
  let allowed = owned;
  if (!allowed && isAdminSession(session)) {
    allowed = await hasPendingRestoreRequest(type, id);
  }
  if (!allowed) {
    return NextResponse.json({ message: "Trash record not found or access denied" }, { status: 404 });
  }

  if (confirmation !== "PERMANENT DELETE") {
    return NextResponse.json({ message: "Type PERMANENT DELETE to confirm" }, { status: 400 });
  }

  const result = await permanentlyDeleteRecord(type, [id]);
  await resolveRestoreRequests(type, [id], "rejected", session.user.id);
  return NextResponse.json({ success: true, deleted: result.count });
}
