import { arSnapshotCollectionRows, arSnapshotReturnRows, arSnapshotRows } from "@/lib/pharmacy-ar-snapshot";
import { purchaseSheetRole, purchaseSourcePeriod } from "@/lib/pharmacy-purchase-source";
import { ImportSourceError, snapshotPeriod, salesCoverage } from "@/lib/pharmacy-source-policy";
import { companyEvidenceFromSheets, confirmedProductCompany, createCompanyMatcher, isStockArtifact } from "@/lib/pharmacy-product-company";
import * as XLSX from "xlsx";
import { pharmacyImportDb, importWrite, auditPharmacyImport } from "@/lib/pharmacy-import-audit";
import { conflictingPoMetadata } from "@/lib/pharmacy-po-metadata";
import { Prisma } from "@/generated/prisma/client";
import { parseExcelDate } from "@/lib/demand-parser";
import { restoreData } from "@/lib/soft-delete";
import {
  makeRowAccessor,
  normalizeCode,
  normalizeHeaderKey,
  normalizeName,
  toNumber,
  toRate,
} from "@/lib/text-normalize";

// ─── Pharmacy Excel import ─────────────────────────────────────────────────
// Parses the distributor's monthly workbooks:
//   Purchase Order (June/July/August PO sheets) · Invoice (+weekly splits are
//   skipped — the main Invoice sheet holds all rows) · Price List · Stock
//   snapshots · Receivable sheets · MA EI + Mega sales-detail sheets ·
//   iStock POS exports (movement history, min/max levels, expiry lots,
//   return-in lines — sparse merged headers handled by deep header scan).
//
// Convention: every row gets a stable importKey
//   `ph:<source>:<userId>:<natural-key>` so re-imports upsert instead of
//   duplicating. Suppliers / products are auto-created as stubs and enriched
//   on later imports.

export type PharmaSheetKind =
  | "po"
  | "invoice"
  | "price_list"
  | "stock"
  | "receivable"
  | "sales_maei"
  | "sales_mega"
  | "sales_istock"
  | "movement"
  | "minmax"
  | "expiry"
  | "storein"
  | "returns"
  | "unknown";

export interface SheetRef {
  sheetName: string;
  rows: Record<string, unknown>[];
  /** Text above the header row (iStock titles like "Sales History" /
   *  "ReturnIn History") — disambiguates same-column layouts. */
  titleHint: string;
}

/** Read a workbook and return each sheet's rows with its real header row.
 *  Some sheets (MA EI) have title/blank rows above the header, so the first
 *  row containing a known anchor column is used as the header. */
export function readPharmacyWorkbook(fileBuffer: Buffer): SheetRef[] {
  // Keep Excel serial dates: XLSX's Date conversion depends on host timezone
  // and can move June 1 into May 31. parseExcelDate handles serials in UTC.
  const workbook = XLSX.read(fileBuffer, { type: "buffer", cellDates: false, cellNF: true });
  const out: SheetRef[] = [];
  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    const dateOffset = workbook.Workbook?.WBProps?.date1904 ? 1462 : 0;
    // SheetJS also converts formatted dates during sheet_to_json, even with raw output.
    for (const address of Object.keys(ws)) {
      if (address.startsWith("!")) continue;
      const cell = ws[address];
      if (!cell?.z || !XLSX.SSF.is_date(cell.z)) continue;
      if (cell.t === "n" && typeof cell.v === "number") cell.v += dateOffset;
      delete cell.z;
    }
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: true,
      defval: null,
    }) as unknown[][];
    if (grid.length === 0) continue;
    // Find header row: first of the top 6 rows containing a known anchor
    // column. iStock POS exports (movement / min-max / expiry / returns)
    // have title + From/To + group rows above the header, so fall back to a
    // deep scan (top 12 rows) for a row with >=2 recognised columns.
    const FAST_ANCHORS = new Set([
      "po number", "invoice number", "item code", "invoice no.", "invoice no",
      "ref no", "order no",
    ]);
    const BROAD_ANCHORS = new Set([
      ...FAST_ANCHORS,
      "code", "product code", "description", "product name", "item name",
      "opening", "closing", "purchase", "sale", "exp date", "expire date",
      "max", "min", "balance", "physical (qty)",
      "date", "qty", "qty on hand", "quantity", "amount", "sale price",
      "unit price", "unit cost", "batch no", "packing size",
      "storein date", "mfg date", "supplier name",
    ]);
    let headerIdx = 0;
    let found = false;
    for (let i = 0; i < Math.min(6, grid.length); i++) {
      const keys = (grid[i] ?? []).map(normalizeHeaderKey);
      if (keys.some((k) => FAST_ANCHORS.has(k))) {
        headerIdx = i;
        found = true;
        break;
      }
    }
    if (!found) {
      for (let i = 0; i < Math.min(12, grid.length); i++) {
        const keys = (grid[i] ?? []).map(normalizeHeaderKey);
        if (keys.filter((k) => BROAD_ANCHORS.has(k)).length >= 2) {
          headerIdx = i;
          found = true;
          break;
        }
      }
    }
    if (!found) continue;
    const titleHint = grid
      .slice(0, headerIdx)
      .flatMap((r) => (r ?? []).map((c) => String(c ?? "").trim()).filter(Boolean))
      .join(" ")
      .toLowerCase();
    const headers = (grid[headerIdx] ?? []).map((h) =>
      h === null || h === undefined || h === "" ? `__col` : String(h),
    );
    const rows: Record<string, unknown>[] = [];
    for (let r = headerIdx + 1; r < grid.length; r++) {
      const line = grid[r] ?? [];
      const row: Record<string, unknown> = {};
      let nonEmpty = 0;
      headers.forEach((h, c) => {
        const v = line[c] ?? null;
        row[h] = v;
        if (v !== null && v !== "" && !String(h).startsWith("__col")) nonEmpty++;
      });
      if (nonEmpty > 0) rows.push(row);
    }
    out.push({ sheetName, rows, titleHint });
  }
  return out;
}

export function detectPharmaSheetKind(sheet: SheetRef): PharmaSheetKind {
  const name = sheet.sheetName.trim().toLowerCase();
  const first = sheet.rows[0] ?? {};
  const h = Object.keys(first).map(normalizeHeaderKey);

  const purchaseRole = purchaseSheetRole(sheet);
  if (purchaseRole && purchaseRole !== "main") return "unknown";

  // Name-based fast path for the known workbook layouts.
  if (/^(june|july|august) po$/.test(name) || name === "auguest po") return "po";
  if (name === "invoice") return "invoice";
  if (name === "price list") return "price_list";
  if (/^(june|july|august)$/.test(name) && h.includes("item code") && h.includes("qty"))
    return "stock";
  if (/^(june|july|august)$/.test(name) && h.includes("invoice no.")) return "receivable";
  if (name.startsWith("ma ei")) return "sales_maei";
  if (name === "zifam" && ["date", "ref no", "item description", "sale qty", "amount"].every(key => h.includes(key))) return "sales_maei";
  if (name.startsWith("mega")) return "sales_mega";

  if (!/return/.test(sheet.titleHint) && h.includes("category") && h.includes("code")
      && h.includes("description") && h.includes("date") && h.includes("amount")
      && (h.includes("invoice no.") || h.includes("invoice no"))) return "sales_istock";

  // Header-based fallback.
  if (h.includes("po number") && h.includes("quantity ordered")) return "po";
  if (h.includes("invoice number") && h.includes("credit term")) return "invoice";
  if (h.includes("item code") && h.includes("old price")) return "price_list";
  if (h.includes("invoice no.") && h.includes("payment status")) return "receivable";
  if (h.includes("ref no") && h.includes("tsp(area)")) return "sales_maei";
  if (h.includes("order no") && h.includes("confirmed qty")) return "sales_mega";
  if (h.includes("item code") && h.includes("qty") && h.includes("unit price"))
    return "stock";
  // iStock POS-export family (sparse merged headers, picked up by deep scan).
  if (
    (h.includes("opening") || h.includes("opening qty")) &&
    (h.includes("closing") || h.includes("closing qty"))
  ) return "movement";
  // "Expire Date (DD-MMM-YYYY)" (Mega file) normalizes with the suffix —
  // match by prefix.
  const hasExpDate = h.includes("exp date") || h.some((k) => k.startsWith("expire date"));
  if (hasExpDate) {
    // Store-in lists carry batches (no item codes) — separate kind.
    if (h.includes("batch no")) return "storein";
    return "expiry";
  }
  if (h.includes("max") && h.includes("min")) return "minmax";
  if (h.includes("sale price") && h.includes("code") && h.includes("date")) {
    // Return-in exports are separate from the category/invoice sales layout.
    return /return/.test(sheet.titleHint) ? "returns" : "unknown";
  }
  return "unknown";
}

// ─── Supplier / product resolvers (per-import cached) ────────────────────────

export interface ImportCtx {
  userId: string;
  sourceFileName: string;
  sheetName: string;
  overwrite: boolean;
  restore: Record<string, unknown>;
  supplierCache: Map<string, string | null>;
  productCache: Map<string, string | null>;
}

export function createImportCtx(
  userId: string,
  sourceFileName: string,
  sheetName: string,
  overwrite = false,
): ImportCtx {
  return {
    userId, sourceFileName, sheetName, overwrite,
    restore: restoreData(userId),
    supplierCache: new Map(),
    productCache: new Map(),
  };
}

async function resolveSupplierId(
  ctx: ImportCtx,
  name: unknown,
  extra?: { creditTermDays?: number | null; dealerCommRate?: number | null; inTimeDiscRate?: number | null },
): Promise<string | null> {
  const nameNormalized = normalizeName(name);
  if (!nameNormalized) return null;
  const cached = ctx.supplierCache.get(nameNormalized);
  if (cached !== undefined) return cached;
  const display = String(name ?? "").trim();
  const row = await pharmacyImportDb().supplier.upsert({
    where: { userId_nameNormalized: { userId: ctx.userId, nameNormalized } },
    update: {
      ...(extra?.creditTermDays != null ? { creditTermDays: extra.creditTermDays } : {}),
      ...(extra?.dealerCommRate != null ? { dealerCommRate: extra.dealerCommRate } : {}),
      ...(extra?.inTimeDiscRate != null ? { inTimeDiscRate: extra.inTimeDiscRate } : {}),
      ...ctx.restore,
    },
    create: {
      userId: ctx.userId,
      name: display,
      nameNormalized,
      creditTermDays: extra?.creditTermDays ?? null,
      dealerCommRate: extra?.dealerCommRate ?? null,
      inTimeDiscRate: extra?.inTimeDiscRate ?? null,
    },
    select: { id: true },
  });
  ctx.supplierCache.set(nameNormalized, row.id);
  return row.id;
}

async function resolveProductId(
  ctx: ImportCtx,
  itemCode: unknown,
  itemName?: unknown,
  extra?: { principal?: string | null; unitPrice?: number | null },
): Promise<string | null> {
  const itemCodeNormalized = normalizeCode(itemCode);
  if (!itemCodeNormalized || isStockArtifact(itemCode, itemName)) return null;
  const cached = ctx.productCache.get(itemCodeNormalized);
  if (cached !== undefined) return cached;
  const row = await pharmacyImportDb().pharmaProduct.upsert({
    where: { userId_itemCodeNormalized: { userId: ctx.userId, itemCodeNormalized } },
    update: {
      ...(itemName ? { itemName: String(itemName).trim() } : {}),
      ...(extra?.principal ? { principal: String(extra.principal).trim() } : {}),
      ...(extra?.unitPrice != null ? { unitPrice: extra.unitPrice } : {}),
      ...ctx.restore,
    },
    create: {
      userId: ctx.userId,
      itemCode: String(itemCode ?? "").trim(),
      itemCodeNormalized,
      itemName: itemName ? String(itemName).trim() : String(itemCode ?? "").trim(),
      principal: extra?.principal ? String(extra.principal).trim() : null,
      unitPrice: extra?.unitPrice ?? null,
    },
    select: { id: true },
  });
  ctx.productCache.set(itemCodeNormalized, row.id);
  return row.id;
}

/** Bulk-create missing products in one shot (first import of a sheet is
 *  then ~3 queries instead of ~1500 upserts). Existing products are left
 *  untouched unless overwrite=true (per-row enrichment, opt-in slow path). */
async function bulkEnsureProducts(
  ctx: ImportCtx,
  items: Array<{ code: unknown; name?: unknown; principal?: string | null; unitPrice?: number | null }>,
  overwrite: boolean,
): Promise<void> {
  const byCode = new Map<string, { name?: unknown; principal?: string | null; unitPrice?: number | null }>();
  for (const it of items) {
    const code = normalizeCode(it.code);
    if (!code || isStockArtifact(it.code, it.name) || ctx.productCache.has(code)) continue;
    if (!byCode.has(code)) byCode.set(code, it);
  }
  const codes = [...byCode.keys()];
  if (codes.length === 0) return;
  // Insert genuinely-new products in bulk (skipDuplicates guards races).
  const toCreate = [];
  for (let i = 0; i < codes.length; i += 1000) {
    const chunk = codes.slice(i, i + 1000);
    const found = await pharmacyImportDb().pharmaProduct.findMany({
      where: { userId: ctx.userId, itemCodeNormalized: { in: chunk } },
      select: { id: true, itemCodeNormalized: true },
    });
    const have = new Set(found.map((f) => f.itemCodeNormalized));
    for (const f of found) if (f.itemCodeNormalized) ctx.productCache.set(f.itemCodeNormalized, f.id);
    for (const code of chunk) {
      if (have.has(code)) continue;
      const it = byCode.get(code);
      if (!it) continue;
      toCreate.push({
        userId: ctx.userId,
        itemCode: code,
        itemCodeNormalized: code,
        itemName: it.name ? String(it.name).trim() : code,
        principal: it.principal ? String(it.principal).trim() : null,
        unitPrice: it.unitPrice ?? null,
      });
    }
  }
  for (let i = 0; i < toCreate.length; i += 500) {
    await pharmacyImportDb().pharmaProduct.createMany({
      data: toCreate.slice(i, i + 500),
      skipDuplicates: true,
    });
  }
  if (toCreate.length > 0) {
    // Refill cache ids for the just-created rows.
    for (let i = 0; i < codes.length; i += 1000) {
      const chunk = codes.slice(i, i + 1000);
      const found = await pharmacyImportDb().pharmaProduct.findMany({
        where: { userId: ctx.userId, itemCodeNormalized: { in: chunk } },
        select: { id: true, itemCodeNormalized: true },
      });
      for (const f of found) if (f.itemCodeNormalized) ctx.productCache.set(f.itemCodeNormalized, f.id);
    }
  }
  if (overwrite) {
    const enrich: Array<{ id: string; name: string | null; principal: string | null; unitPrice: number | null }> = [];
    for (const [code, it] of byCode) {
      const id = ctx.productCache.get(code);
      if (!id) continue;
      enrich.push({
        id,
        name: it.name ? String(it.name).trim() : code,
        principal: it.principal ? String(it.principal).trim() : null,
        unitPrice: it.unitPrice ?? null,
      });
    }
    await bulkEnrichProducts(ctx, enrich);
  }
}

/** Bulk enrichment for products: one UPDATE...FROM(VALUES) per 500 rows
 *  instead of per-row updates (~2s vs ~70s for 2k rows over the pooler).
 *  Values are parameterised via Prisma.join — no string interpolation. */
async function bulkEnrichProducts(
  ctx: ImportCtx,
  rows: Array<{ id: string; name: string | null; principal: string | null; unitPrice: number | null }>,
): Promise<number> {
  let n = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    if (chunk.length === 0) break;
    const values = Prisma.join(
      chunk.map((r) => Prisma.sql`(${r.id}::TEXT, ${r.name}::TEXT, ${r.principal}::TEXT, ${r.unitPrice}::DOUBLE PRECISION)`),
    );
    n += await pharmacyImportDb().$executeRaw`
      UPDATE pharma_product AS p SET
        item_name = v.name,
        principal = COALESCE(v.principal, p.principal),
        unit_price = COALESCE(v.unit_price, p.unit_price),
        updated_at = NOW(),
        deleted_at = NULL,
        deleted_by_user_id = NULL,
        deleted_reason = NULL,
        restored_at = NOW(),
        restored_by_user_id = ${ctx.userId}
      FROM (VALUES ${values}) AS v(id, name, principal, unit_price)
      WHERE p.id = v.id AND p.user_id = ${ctx.userId}`;
  }
  return Number(n);
}

/** Bulk-load existing supplier/product ids into the ctx caches so the
 *  per-row resolvers only hit the DB on cache miss (new records). */
async function prewarmCaches(
  ctx: ImportCtx,
  supplierNames: unknown[],
  itemCodes: unknown[],
): Promise<void> {
  const supKeys = [...new Set(
    supplierNames.map((n) => normalizeName(n)).filter((k): k is string => !!k),
  )].filter((k) => !ctx.supplierCache.has(k));
  if (supKeys.length > 0) {
    for (let i = 0; i < supKeys.length; i += 1000) {
      const chunk = supKeys.slice(i, i + 1000);
      const rows = await pharmacyImportDb().supplier.findMany({
        where: { userId: ctx.userId, nameNormalized: { in: chunk } },
        select: { id: true, nameNormalized: true },
      });
      for (const r of rows) if (r.nameNormalized) ctx.supplierCache.set(r.nameNormalized, r.id);
    }
  }
  const codeKeys = [...new Set(
    itemCodes.map((c) => normalizeCode(c)).filter((k): k is string => !!k),
  )].filter((k) => !ctx.productCache.has(k));
  if (codeKeys.length > 0) {
    for (let i = 0; i < codeKeys.length; i += 1000) {
      const chunk = codeKeys.slice(i, i + 1000);
      const rows = await pharmacyImportDb().pharmaProduct.findMany({
        where: { userId: ctx.userId, itemCodeNormalized: { in: chunk } },
        select: { id: true, itemCodeNormalized: true },
      });
      for (const r of rows) if (r.itemCodeNormalized) ctx.productCache.set(r.itemCodeNormalized, r.id);
    }
  }
}

// ─── Row parsers (pure — no DB) ──────────────────────────────────────────────

export interface ParsedPO {
  importKey: string;
  legacyImportKey?: string;
  supplierName: string | null;
  companyName: string | null;
  assignedStaff: string | null;
  poNumber: string;
  poDate: Date | null;
  sourceStatus: string | null;
  deliverDate: Date | null;
  arrivalDate: Date | null;
  itemCode: string | null;
  itemName: string | null;
  qtyOrdered: number | null;
  qtyDelivered: number | null;
  focQty: number | null;
  discountRate: number | null;
  discountAmount: number | null;
  unitPrice: number | null;
  netAmount: number | null;
}

export function parsePOSheet(sheet: SheetRef, userId: string): ParsedPO[] {
  const rows: ParsedPO[] = sheet.rows.flatMap((row) => {
    const get = makeRowAccessor(row);
    const poNumber = String(get("po number") ?? "").trim();
    if (!poNumber) return [];
    const rawCode = get("item code");
    const itemCode = rawCode ? String(rawCode).trim() : null;
    const itemName = String(get("item name") ?? "").trim() || null;
    const useItemName = normalizeCode(rawCode) === "0";
    const normalizedItemName = normalizeName(itemName);
    if (useItemName && !normalizedItemName) return [];
    const legacyImportKey = `ph:po:${userId}:${poNumber}:${itemCode ?? "noline"}`;
    return [
      {
        importKey: useItemName
          ? `ph:po-name:${userId}:${JSON.stringify([poNumber, normalizedItemName])}`
          : legacyImportKey,
        ...(useItemName ? { legacyImportKey } : {}),
        supplierName: get("supplier name") ? String(get("supplier name")).trim() : null,
        companyName: get("company name") ? String(get("company name")).trim() : null,
        assignedStaff: get("assigned staff") ? String(get("assigned staff")).trim() : null,
        poNumber,
        poDate: parseExcelDate(get("po date")),
        sourceStatus: String(get("status") ?? "").trim() || null,
        deliverDate: parseExcelDate(get("deliver date")),
        arrivalDate: parseExcelDate(get("arrival date")),
        itemCode: useItemName ? "0" : itemCode,
        itemName,
        qtyOrdered: toNumber(get("quantity ordered")),
        qtyDelivered: toNumber(get("quantity delivered")),
        focQty: toNumber(get("foc")),
        discountRate: toRate(get("discount")),
        discountAmount: toNumber(get("discount amount")),
        unitPrice: toNumber(get("unit price")),
        netAmount: toNumber(get("net amount", "gross amount")),
      },
    ];
  });
  const groups = new Map<string, Set<string>>();
  return rows.flatMap(row => {
    const { legacyImportKey, ...line } = row;
    const signature = JSON.stringify({ ...line, itemName: normalizeName(line.itemName) });
    const seen = groups.get(row.importKey) ?? new Set<string>();
    if (seen.has(signature)) return [];
    seen.add(signature);
    groups.set(row.importKey, seen);
    return [{ ...line, legacyImportKey, importKey: seen.size === 1 ? row.importKey : `${row.importKey}:line:${seen.size}` }];
  });
}

export interface ParsedInvoice {
  importKey: string;
  supplierName: string | null;
  poNumber: string | null;
  invoiceNumber: string;
  creditTermDays: number | null;
  invoiceDate: Date | null;
  arrivalDate: Date | null;
  dueDate: Date | null;
  amount: number | null;
  dealerCommRate: number | null;
  dealerCommAmt: number | null;
  inTimeDiscRate: number | null;
  inTimeDiscAmt: number | null;
  taxAmount: number | null;
  netAmount: number | null;
  creditNote: number | null;
  status: string | null;
  overdueDays: number | null;
  paidDate: Date | null;
}

function mapInvoiceStatus(raw: unknown): string {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s.includes("partial")) return "partial";
  if (s.includes("paid") && !s.includes("unpaid")) return "paid";
  if (s.includes("overdue")) return "overdue";
  if (s.includes("partial")) return "partial";
  return "unpaid";
}

export function parseInvoiceSheet(sheet: SheetRef, userId: string): ParsedInvoice[] {
  const occurrences = new Map<string,number>();
  return sheet.rows.flatMap((row) => {
    const get = makeRowAccessor(row);
    const suppliedInvoice = String(get("invoice number") ?? "").trim();
    const invoiceDate = parseExcelDate(get("invoice date"));
    const gross = toNumber(get("amount"));
    const purchaseOrder = String(get("purchase order") ?? "").trim();
    if (/^(?:grand\s+)?total$/i.test(purchaseOrder) && !get("company name") && !invoiceDate) return [];
    const poNumber = purchaseOrder || null;
    if (!suppliedInvoice && !get("company name") && !invoiceDate) return [];
    if (!suppliedInvoice && (!invoiceDate || gross == null)) return [];
    const invoiceNumber = suppliedInvoice || "Not supplied";
    const supplierName = get("company name") ? String(get("company name")).trim() : null;
    const keyBase = JSON.stringify([normalizeName(supplierName),suppliedInvoice || "missing",invoiceDate?.toISOString().slice(0,10) ?? null,suppliedInvoice ? null : normalizeName(poNumber)]);
    const base = `ph:inv-v2:${userId}:${keyBase}`;
    const occurrence=(occurrences.get(base)??0)+1;occurrences.set(base,occurrence);
    return [
      {
        importKey: occurrence===1?base:`${base}:record:${occurrence}`,
        supplierName,
        poNumber,
        invoiceNumber,
        creditTermDays: toNumber(get("credit term")),
        invoiceDate,
        arrivalDate: parseExcelDate(get("arrival date")),
        dueDate: parseExcelDate(get("due date")),
        amount: toNumber(get("amount")),
        dealerCommRate: toRate(get("dealer comm:")),
        dealerCommAmt: toNumber(get("comm: amount")),
        inTimeDiscRate: toRate(get("in time payment percent")),
        inTimeDiscAmt: toNumber(get("in time payment amount")),
        taxAmount: toNumber(get("tax")),
        netAmount: toNumber(get("total(amount after dealer+in tiime)", "total(amount after dealer+in time)"))
          ?? toNumber(get("amount after dealer comm")),
        creditNote: toNumber(get("credit note")),
        status: mapInvoiceStatus(get("status")),
        overdueDays: toNumber(get("overdue days")),
        paidDate: parseExcelDate(get("paid date")),
      },
    ];
  });
}

export interface ParsedPriceRow {
  importKey: string;
  companyName: string | null;
  itemName: string;
  itemCode: string | null;
  unitPrice: number | null;
  oldPrice: number | null;
}

export function parsePriceListSheet(sheet: SheetRef, userId: string): ParsedPriceRow[] {
  return sheet.rows.flatMap((row) => {
    const get = makeRowAccessor(row);
    const itemCode = get("item code") ? String(get("item code")).trim() : null;
    const itemName = get("item name") ? String(get("item name")).trim() : null;
    if (!itemCode && !itemName) return [];
    return [
      {
        importKey: `ph:price:${userId}:${itemCode ?? itemName}`,
        companyName: get("company name") ? String(get("company name")).trim() : null,
        itemName: itemName ?? itemCode ?? "",
        itemCode,
        unitPrice: toNumber(get("unit price")),
        oldPrice: toNumber(get("old price")),
      },
    ];
  });
}

export interface ParsedStock {
  importKey: string;
  itemCode: string;
  itemName: string | null;
  qty: number;
  unitPrice: number | null;
  amount: number | null;
}

export function parseStockSheet(
  sheet: SheetRef,
  userId: string,
  year: number,
  month: number,
): ParsedStock[] {
  const parsed = sheet.rows.flatMap((row) => {
    const get = makeRowAccessor(row);
    const itemCode = normalizeCode(get("item code"));
    if (!itemCode || isStockArtifact(itemCode, get("item name"))) return [];
    return [
      {
        importKey: `ph:stock:${userId}:${year}-${month}:${String(get("item code")).trim()}`,
        itemCode,
        itemName: get("item name") ? String(get("item name")).trim() : null,
        qty: toNumber(get("qty")) ?? 0,
        unitPrice: toNumber(get("unit price")),
        amount: toNumber(get("amount")) ?? (
          toNumber(get("qty")) != null && toNumber(get("unit price")) != null
            ? toNumber(get("qty"))! * toNumber(get("unit price"))! : null
        ),
      },
    ];
  });
  // The same SKU may have multiple price/lot rows in a monthly snapshot.
  // Persist one weighted aggregate, rather than silently dropping later rows.
  const byCode = new Map<string, ParsedStock>();
  for (const row of parsed) {
    const existing = byCode.get(row.itemCode);
    if (!existing) { byCode.set(row.itemCode, { ...row }); continue; }
    existing.qty += row.qty;
    existing.amount = existing.amount == null || row.amount == null ? null : existing.amount + row.amount;
    existing.unitPrice = existing.qty !== 0 && existing.amount != null
      ? existing.amount / existing.qty : null;
  }
  return [...byCode.values()];
}

export interface ParsedReceivable {
  importKey: string;
  companyName: string | null;
  customerName: string | null;
  region: string | null;
  salesperson: string | null;
  invoiceNo: string;
  invoiceDate: Date | null;
  dueDate: Date | null;
  creditTerms: number | null;
  amount: number | null;
  returnAmount: number | null;
  returnDate: Date | null;
  saleType: string | null;
  netAmount: number | null;
  paidDate: Date | null;
  paymentStatus: string | null;
  overdueDays: number | null;
  bank: string | null;
}

export function parseReceivableSheet(sheet: SheetRef, userId: string): ParsedReceivable[] {
  const occurrences = new Map<string, number>();
  return sheet.rows.flatMap((row, index) => {
    const get = makeRowAccessor(row);
    const suppliedInvoice = String(get("invoice no.") ?? "").trim();
    const companyName = String(get("company name") ?? "").trim() || null;
    const invoiceDate = parseExcelDate(get("invoice date"));
    const customer = String(get("customer name") ?? "").trim() || null;
    // Skip blank/footer rows, not real debts with missing invoice numbers.
    if (!suppliedInvoice && !customer && !invoiceDate) return [];
    const base = `ph:ar-v2:${userId}:${JSON.stringify([normalizeName(companyName), normalizeName(customer), suppliedInvoice || `missing-record:${index + 1}`, invoiceDate?.toISOString().slice(0,10) ?? null])}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1;
    occurrences.set(base, occurrence);
    const invoiceNo = suppliedInvoice || "Not supplied";
    const customerName = get("customer name") ? String(get("customer name")).trim() : null;
    const rawStatus = String(get("payment status") ?? "").trim().toLowerCase();
    const paymentStatus = rawStatus.includes("partial") ? "partial"
      : rawStatus.includes("paid") && !rawStatus.includes("unpaid")
      ? "paid"
      : rawStatus.includes("overdue")
        ? "overdue"
        : rawStatus === "unpaid" ? "pending" : rawStatus || "pending";
    const paidDate = parseExcelDate(get("paid date"));
    const bank = String(get("bank") ?? "").trim();
    return [
      {
        importKey: occurrence === 1 ? base : `${base}:record:${occurrence}`,
        companyName,
        customerName,
        region: get("region") ? String(get("region")).trim() : null,
        salesperson: get("person") ? String(get("person")).trim() : null,
        invoiceNo,
        invoiceDate,
        dueDate: parseExcelDate(get("due date")),
        creditTerms: toNumber(get("credit terms")),
        amount: toNumber(get("amount")),
        returnAmount: toNumber(get("return amount")),
        returnDate: parseExcelDate(get("returndate", "return date")),
        saleType: String(get("status") ?? "").trim() || null,
        netAmount: toNumber(get("net amount", "amount")),
        paidDate,
        paymentStatus,
        overdueDays: toNumber(get("overdue days")),
        bank: bank.toLowerCase() === "cash" ? "Cash" : bank || (paidDate ? "Cash" : null),
      },
    ];
  });
}

export function parseMonthlyArSnapshot(sheet: SheetRef, userId: string, period: string, fileName: string) {
  const openRows = sheet.rows.filter(row => {
    const status = String(makeRowAccessor(row)("payment status") ?? "").trim().toLowerCase();
    return status === "unpaid" || status === "overdue";
  });
  return arSnapshotRows(parseReceivableSheet({ ...sheet, rows: openRows }, userId), period, fileName, sheet.sheetName);
}

export interface ParsedSale {
  importKey: string;
  channel: "MAEI" | "MEGA" | "ISTOCK";
  saleDate: Date | null;
  customerName: string | null;
  refNo: string | null;
  itemCode: string | null;
  itemName: string | null;
  saleQty: number | null;
  focQty: number | null;
  returnQty: number | null;
  unitPrice: number | null;
  amount: number | null;
  discountRate: number | null;
  principal: string | null;
  tspArea: string | null;
}

export function parseMaEiSheet(sheet: SheetRef, userId: string): ParsedSale[] {
  const occurrences = new Map<string, number>();
  return sheet.rows.flatMap((row, idx) => {
    const get = makeRowAccessor(row);
    const itemName = get("item description") ? String(get("item description")).trim() : null;
    const refNo = get("ref no") ? String(get("ref no")).trim() : null;
    if (!itemName && !refNo) return [];
    const saleDate = parseExcelDate(get("date"));
    const customerName = get("customer name") ? String(get("customer name")).trim() : null;
    const base = `ph:sale-maei-v2:${userId}:${JSON.stringify([refNo ?? `record:${idx+1}`,normalizeName(itemName),normalizeName(customerName),saleDate?.toISOString().slice(0,10) ?? null])}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1; occurrences.set(base,occurrence);
    return [
      {
        importKey: occurrence===1 ? base : `${base}:record:${occurrence}`,
        channel: "MAEI" as const,
        saleDate,
        customerName,
        refNo,
        itemCode: null, // MA EI has no item code — matched to products by name later
        itemName,
        saleQty: toNumber(get("sale qty")),
        focQty: toNumber(get("foc qty")),
        returnQty: toNumber(get("return qty")),
        unitPrice: toNumber(get("unit price")),
        amount: toNumber(get("amount")),
        discountRate: toRate(get("trade discount")),
        principal: get("principal(supplier)") ? String(get("principal(supplier)")).trim() : null,
        tspArea: get("tsp(area)") ? String(get("tsp(area)")).trim() : null,
      },
    ];
  });
}

export function parseMegaSheet(sheet: SheetRef, userId: string): ParsedSale[] {
  const lines = sheet.rows.flatMap((row, idx) => {
    const get = makeRowAccessor(row);
    const orderNo = get("order no", "invoice no", "invoice no.") != null ? String(get("order no", "invoice no", "invoice no.")).trim() : null;
    const itemCode = get("item code") ? String(get("item code")).trim() : null;
    if (!orderNo && !itemCode) return [];
    return [
      {
        importKey: `ph:sale-mega:${userId}:${orderNo ?? `row${idx}`}:${itemCode ?? "noline"}`,
        channel: "MEGA" as const,
        bonusLine: (toNumber(get("ordered qty")) ?? 0) === 0 && (toNumber(get("bonus qty")) ?? 0) > 0,
        saleDate: parseExcelDate(get("order date")),
        customerName: get("customer name") ? String(get("customer name")).trim() : null,
        refNo: orderNo,
        itemCode,
        itemName: get("item name") ? String(get("item name")).trim() : null,
        saleQty: toNumber(get("confirmed qty", "ordered qty")),
        focQty: toNumber(get("bonus qty")),
        returnQty: toNumber(get("discount qty")),
        unitPrice: null, // derived: amount / confirmedQty when needed
        amount: toNumber(get("amount")),
        discountRate: null,
        principal: null,
        tspArea: null,
      },
    ];
  });
  const groups = new Map<string, typeof lines>();
  for (const row of lines) {
    const group = groups.get(row.importKey) ?? [];
    group.push(row); groups.set(row.importKey, group);
  }
  return [...groups.values()].flatMap(group => {
    const ordered = [...group.filter(row => !row.bonusLine), ...group.filter(row => row.bonusLine)];
    let sale = 0, bonus = 0;
    return ordered.map((line,index) => {
      const { bonusLine, ...row } = line;
      const sequence = bonusLine ? ++bonus : ++sale;
      return { ...row, importKey: index === 0 ? row.importKey : `${row.importKey}:line:${bonusLine ? "bonus" : "sale"}:${sequence}` };
    });
  });
}

export function parseIStockSalesSheet(sheet: SheetRef, userId: string): ParsedSale[] {
  const occurrences = new Map<string,number>();
  return sheet.rows.flatMap(row => {
    const get = makeRowAccessor(row);
    const itemCode = normalizeCode(get("code"));
    const itemName = String(get("description") ?? "").trim();
    const saleDate = parseExcelDate(get("date"));
    if (isIStockGroupRow(itemCode,itemName) || !saleDate || !Number.isFinite(saleDate.getTime())) return [];
    const customerName = String(get("customer name") ?? "").trim() || null;
    const refNo = String(get("invoice no.","invoice no") ?? "").trim() || null;
    const principal = String(get("category") ?? "").trim() || null;
    const base = `ph:sale-istock:${userId}:${saleDate.toISOString().slice(0,10)}:${normalizeName(principal) ?? "unknown"}:${refNo ?? `customer:${normalizeName(customerName) ?? "unknown"}`}:${itemCode}`;
    const occurrence = (occurrences.get(base) ?? 0) + 1; occurrences.set(base,occurrence);
    const discount = get("type");
    return [{importKey:occurrence===1 ? base : `${base}:line:${occurrence}`,channel:"ISTOCK" as const,
      saleDate,customerName,refNo,itemCode,itemName,saleQty:toNumber(get("qty")),
      focQty:null,returnQty:toNumber(get("return qty")),unitPrice:toNumber(get("sale price")),
      amount:toNumber(get("amount")),discountRate:typeof discount==="number" || /%/.test(String(discount ?? "")) ? toRate(discount) : null,
      principal,tspArea:null}];
  });
}

// ─── iStock POS-export parsers ─────────────────────────────────────────────
// Sparse merged headers (Code=A, Description=D/E…), title + From/To + group
// rows ("Class : X", supplier banners) mixed into the data. Group rows never
// have BOTH a real code and a description, so parsers require both.

/** True for iStock group/banner rows that must be skipped. */
function isIStockGroupRow(itemCode: string | null, itemName: string | null): boolean {
  if (!itemCode || !itemName) return true;
  return /^(class|category)\s*:/i.test(itemCode) || /^(class|category)\s*:/i.test(itemName);
}

export interface ParsedMovement {
  importKey: string;
  itemCode: string;
  itemName: string;
  unit: string | null;
  openingQty: number | null;
  purchaseQty: number | null;
  saleQty: number | null;
  closingQty: number | null;
}

export function parseMovementSheet(
  sheet: SheetRef,
  userId: string,
  year: number,
  month: number,
): ParsedMovement[] {
  return sheet.rows.flatMap((row) => {
    const get = makeRowAccessor(row);
    const itemCode = get("code", "item code") ? String(get("code", "item code")).trim() : null;
    const itemName = get("description", "item name") ? String(get("description", "item name")).trim() : null;
    if (isIStockGroupRow(itemCode, itemName)) return [];
    const openingQty = toNumber(get("opening", "opening qty"));
    const purchaseQty = toNumber(get("purchase", "purchase qty"));
    const saleQty = toNumber(get("sale", "sale qty"));
    const closingQty = toNumber(get("closing", "closing qty"));
    if (openingQty == null && purchaseQty == null && saleQty == null && closingQty == null) return [];
    return [
      {
        importKey: `ph:movement:${userId}:${year}-${month}:${normalizeCode(itemCode)}`,
        itemCode: itemCode!,
        itemName: itemName!,
        unit: get("unit") ? String(get("unit")).trim() : null,
        openingQty, purchaseQty, saleQty, closingQty,
      },
    ];
  });
}

export interface ParsedMinMax {
  importKey: string;
  itemCode: string;
  itemName: string;
  minQty: number | null;
  maxQty: number | null;
  balance: number | null;
}

export function parseMinMaxSheet(sheet: SheetRef, userId: string): ParsedMinMax[] {
  return sheet.rows.flatMap((row) => {
    const get = makeRowAccessor(row);
    const itemCode = get("code") ? String(get("code")).trim() : null;
    const itemName = get("description") ? String(get("description")).trim() : null;
    if (isIStockGroupRow(itemCode, itemName)) return [];
    const balance = toNumber(get("balance"));
    const minQty = toNumber(get("min"));
    const maxQty = toNumber(get("max"));
    if (balance == null && minQty == null && maxQty == null) return [];
    return [
      {
        importKey: `ph:minmax:${userId}:${normalizeCode(itemCode)}`,
        itemCode: itemCode!,
        itemName: itemName!,
        minQty, maxQty, balance,
      },
    ];
  });
}

export interface ParsedExpiry {
  importKey: string;
  itemCode: string;
  itemName: string;
  expDate: Date | null;
  balance: number | null;
}

export function parseExpirySheet(sheet: SheetRef, userId: string): ParsedExpiry[] {
  // Mega file header "Expire Date (DD-MMM-YYYY)" keeps its suffix after
  // normalization — resolve the real key once per sheet.
  const expKey = Object.keys(sheet.rows[0] ?? {}).find((k) => {
    const n = normalizeHeaderKey(k);
    return n === "exp date" || n.startsWith("expire date");
  });
  return sheet.rows.flatMap((row) => {
    const get = makeRowAccessor(row);
    // Mega Exp-Date file uses Product Code / Product Name / Expire Date /
    // Physical (Qty) headers — same grain (code + exp date).
    const itemCode = (get("code", "product code") ? String(get("code", "product code")).trim() : null);
    const itemName = (get("description", "product name") ? String(get("description", "product name")).trim() : null);
    if (isIStockGroupRow(itemCode, itemName)) return [];
    const rawExp = get("exp date") ?? (expKey ? row[expKey] : null);
    const expDate = parseExcelDate(rawExp);
    const balance = toNumber(get("balance", "physical (qty)"));
    if (expDate == null && (balance == null || balance === 0)) return [];
    const stamp = expDate
      ? `${expDate.getFullYear()}-${String(expDate.getMonth() + 1).padStart(2, "0")}-${String(expDate.getDate()).padStart(2, "0")}`
      : "nodate";
    return [
      {
        importKey: `ph:expiry:${userId}:${normalizeCode(itemCode)}:${stamp}`,
        itemCode: itemCode!,
        itemName: itemName!,
        expDate, balance,
      },
    ];
  });
}

export interface ParsedReturn {
  importKey: string;
  itemCode: string;
  itemName: string;
  returnDate: Date | null;
  qty: number | null;
  unitPrice: number | null;
  amount: number | null;
}

export function parseReturnsSheet(sheet: SheetRef, userId: string): ParsedReturn[] {
  return sheet.rows.flatMap((row, idx) => {
    const get = makeRowAccessor(row);
    const returnDate = parseExcelDate(get("date"));
    // Group banners ("Giant Wave") and the Currency sub-header have no date.
    if (returnDate == null) return [];
    const itemCode = get("code") ? String(get("code")).trim() : null;
    const itemName = get("description") ? String(get("description")).trim() : null;
    if (!itemCode || !itemName || /^(currency)$/i.test(itemCode)) return [];
    const stamp = `${returnDate.getFullYear()}-${String(returnDate.getMonth() + 1).padStart(2, "0")}-${String(returnDate.getDate()).padStart(2, "0")}`;
    return [
      {
        importKey: `ph:return:${userId}:${stamp}:${normalizeCode(itemCode)}:${idx}`,
        itemCode, itemName, returnDate,
        qty: toNumber(get("qty")),
        unitPrice: toNumber(get("sale price")),
        amount: toNumber(get("amount")),
      },
    ];
  });
}

export interface ParsedStoreIn {
  importKey: string;
  itemName: string;
  batchNo: string | null;
  packing: string | null;
  qtyOnHand: number | null;
  unitPrice: number | null;
  unitCost: number | null;
  storeinDate: Date | null;
  mfgDate: Date | null;
  expDate: Date | null;
  supplierName: string | null;
}

export function parseStoreInSheet(sheet: SheetRef, userId: string): ParsedStoreIn[] {
  return sheet.rows.flatMap((row, idx) => {
    const get = makeRowAccessor(row);
    const itemName = get("item name") ? String(get("item name")).trim() : null;
    if (!itemName || /^(class|category)\s*:/i.test(itemName)) return [];
    const batchNo = get("batch no") ? String(get("batch no")).trim() : null;
    const expDate = parseExcelDate(get("exp date"));
    const stamp = expDate
      ? `${expDate.getFullYear()}-${String(expDate.getMonth() + 1).padStart(2, "0")}-${String(expDate.getDate()).padStart(2, "0")}`
      : `row${idx}`;
    return [
      {
        importKey: `ph:storein:${userId}:${normalizeName(itemName)}:${batchNo ?? "nobatch"}:${stamp}`,
        itemName, batchNo,
        packing: get("packing size", "packing") ? String(get("packing size", "packing")).trim() : null,
        qtyOnHand: toNumber(get("qty on hand", "qty")),
        unitPrice: toNumber(get("unit price")),
        unitCost: toNumber(get("unit cost")),
        storeinDate: parseExcelDate(get("storein date")),
        mfgDate: parseExcelDate(get("mfg date")),
        expDate,
        supplierName: get("supplier name") ? String(get("supplier name")).trim() : null,
      },
    ];
  });
}

// ─── Importers (DB writes, idempotent via importKey) ─────────────────────────

export interface ImportError {
  row: number;
  reason: string;
}

const MAX_IMPORT_ERRORS = 50;

export interface ImportSummary {
  kind: PharmaSheetKind;
  sheetName: string;
  snapshotPeriod?: string;
  payableSnapshotPeriod?: string;
  total: number;
  created: number;
  updated: number;
  skipped: number;
  errors: ImportError[];
}

function collectError(errors: ImportError[], row: number, e: unknown): void {
  if (errors.length >= MAX_IMPORT_ERRORS) return;
  errors.push({ row, reason: e instanceof Error ? e.message.slice(0, 200) : "Unknown error" });
}

function emptySummary(kind: PharmaSheetKind, sheetName: string, total: number): ImportSummary {
  return { kind, sheetName, total, created: 0, updated: 0, skipped: total, errors: [] };
}

// ─── Bulk write engine ───────────────────────────────────────────────────────
// One keys pre-check + createMany chunks for new rows; per-row updates only
// when overwrite=true (opt-in). Keeps a 3k-row sheet to a handful of queries.

interface BulkEntry<TCreate, TUpdate> {
  rowIdx: number;
  importKey: string;
  create: TCreate;
  update: TUpdate;
}

interface BulkOps<TCreate, TUpdate> {
  findExisting(keys: string[]): Promise<Map<string, string>>;
  createMany(rows: TCreate[]): Promise<number>;
  updateOne(id: string, data: TUpdate): Promise<void>;
  updateBatch?: (rows: Array<{id:string;data:TUpdate}>) => Promise<number>;
}

function opsFor<TCreate, TUpdate>(userId: string, delegate: {
  findMany(args: {
    where: { userId: string; importKey: { in: string[] } };
    select: { id: boolean; importKey: boolean };
  }): Promise<Array<{ id: string; importKey: string | null }>>;
  createMany(args: { data: TCreate[]; skipDuplicates: boolean }): Promise<{ count: number }>;
  update(args: { where: { id: string }; data: TUpdate }): Promise<unknown>;
}, table?: "receivable" | "sales_line" | "purchase_invoice"): BulkOps<TCreate, TUpdate> {
  return {
    findExisting: async (keys: string[]) => {
      const map = new Map<string, string>();
      for (let i = 0; i < keys.length; i += 1000) {
        const chunk = keys.slice(i, i + 1000);
        if (chunk.length === 0) break;
        const rows = await delegate.findMany({
          where: { userId, importKey: { in: chunk } },
          select: { id: true, importKey: true },
        });
        for (const r of rows) if (r.importKey) map.set(r.importKey, r.id);
      }
      return map;
    },
    createMany: async (rows: TCreate[]) => {
      let n = 0;
      for (let i = 0; i < rows.length; i += 500) {
        const chunk = rows.slice(i, i + 500);
        if (chunk.length === 0) break;
        n += (await importWrite(() => delegate.createMany({ data: chunk, skipDuplicates: true }))).count;
      }
      return n;
    },
    updateBatch: table ? async (rows) => {
      let count = 0;
      for(let offset=0;offset<rows.length;offset+=500) {
        const chunk=rows.slice(offset,offset+500);
        const keys=Object.keys(chunk[0].data as object);
        const column=(key:string)=>key.replace(/[A-Z]/g,c=>`_${c.toLowerCase()}`);
        if(keys.some(key=>! /^[a-zA-Z]+$/.test(key))) throw new Error("Invalid internal update field");
        const records=chunk.map(row=>Object.fromEntries([["id",row.id],...Object.entries(row.data as object).map(([key,value])=>[column(key),value])]));
        const assignments=Prisma.join(keys.map(key=>Prisma.sql`${Prisma.raw(column(key))}=v.${Prisma.raw(column(key))}`));
        count += await importWrite(()=>pharmacyImportDb().$executeRaw(Prisma.sql`UPDATE ${Prisma.raw(table)} t SET ${assignments},updated_at=NOW()
          FROM jsonb_populate_recordset(NULL::${Prisma.raw(table)},${JSON.stringify(records)}::jsonb) v
          WHERE t.id=v.id AND t.user_id=${userId}`));
      }
      return count;
    } : undefined,
    updateOne: async (id: string, data: TUpdate) => {
      await importWrite(() => delegate.update({ where: { id }, data }));
    },
  };
}

async function bulkWrite<TCreate, TUpdate>(
  ctx: ImportCtx,
  kind: PharmaSheetKind,
  total: number,
  entries: Array<BulkEntry<TCreate, TUpdate>>,
  ops: BulkOps<TCreate, TUpdate>,
): Promise<ImportSummary> {
  const errors: ImportError[] = [];
  let created = 0, updated = 0, skipped = 0;
  const existing = await ops.findExisting(entries.map((e) => e.importKey));
  const fresh = entries.filter((e) => !existing.has(e.importKey));
  const dups = entries.filter((e) => existing.has(e.importKey));
  try {
    created += await ops.createMany(fresh.map((e) => e.create));
  } catch {
    // Fall back to per-row creates for error attribution.
    for (const e of fresh) {
      try {
        created += await ops.createMany([e.create]);
      } catch (err) { skipped++; collectError(errors, e.rowIdx, err); }
    }
  }
  if (ctx.overwrite && ops.updateBatch && dups.length > 1) {
    // Source replacements can restore thousands of rows; avoid one network
    // roundtrip per invoice. The enclosing snapshot transaction is atomic.
    updated += await ops.updateBatch(dups.map(entry=>({id:existing.get(entry.importKey)!,data:entry.update})));
  } else if (ctx.overwrite) {
    for (const e of dups) {
      try {
        const id = existing.get(e.importKey);
        if (!id) { skipped++; continue; }
        await ops.updateOne(id, e.update);
        updated++;
      } catch (err) { skipped++; collectError(errors, e.rowIdx, err); }
    }
  } else {
    skipped += dups.length;
  }
  return { kind, sheetName: ctx.sheetName, total, created, updated, skipped, errors };
}

export async function importPOSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const parsed = parsePOSheet(sheet, userId);
  let rows = parsed;
  const orders = pharmacyImportDb().purchaseOrder;
  const nameBased = rows.flatMap(row => row.legacyImportKey ? [{ ...row, legacyImportKey: row.legacyImportKey }] : []);
  if (nameBased.length) {
    const existing = await orders.findMany({
      where: { userId, importKey: { in: nameBased.flatMap(row => [row.importKey, row.legacyImportKey]) } },
      select: { id: true, importKey: true, itemName: true },
    });
    const byKey = new Map(existing.map(row => [row.importKey, row]));
    for (const row of nameBased) {
      const prior = byKey.get(row.legacyImportKey);
      if (!prior || byKey.has(row.importKey) || normalizeName(prior.itemName) !== normalizeName(row.itemName)) continue;
      await orders.update({
        where: { id: prior.id },
        data: { importKey: row.importKey, itemCode: "0", productId: null },
      });
      byKey.delete(row.legacyImportKey);
      byKey.set(row.importKey, prior);
    }
  }
  // Monthly workbooks contain carry-forward order lines. Use the source
  // month, since the order date itself stays the same across versions.
  const sourcePeriod = (file: string | null) => {
    if (!file) return "";
    try { return purchaseSourcePeriod(file, []); }
    catch (error) {
      if (!(error instanceof ImportSourceError)) throw error;
      return "";
    }
  };
  const period = sourcePeriod(sourceFileName);
  const groupKey = (key: string) => key.replace(/:line:\d+$/, "");
  const supersededReason = "Superseded by newer monthly PO source";
  const newerKeys = new Set<string>();
  const restorableKeys = new Set<string>();
  if (period && parsed.length) {
    const groups = new Map<string, string>();
    const keys = new Set(parsed.map(row => groupKey(row.importKey)));
    const existing = await orders.findMany({
      where: { userId, poNumber: { in: [...new Set(parsed.map(row => row.poNumber))] } },
      select: { id: true, importKey: true, sourceFileName: true, deletedAt: true, deletedReason: true },
    });
    for (const row of existing) {
      if (!row.importKey || row.deletedAt) continue;
      const key = groupKey(row.importKey);
      if (!keys.has(key)) continue;
      const previous = sourcePeriod(row.sourceFileName);
      if (previous > (groups.get(key) ?? "")) groups.set(key, previous);
    }
    rows = parsed.filter(row => (groups.get(groupKey(row.importKey)) ?? "") <= period);
    const incoming = new Set(rows.map(row => row.importKey));
    const acceptedGroups = new Set(rows.map(row => groupKey(row.importKey)));
    const archive: string[] = [];
    for (const row of existing) {
      if (!row.importKey || !acceptedGroups.has(groupKey(row.importKey))) continue;
      if (row.deletedReason === supersededReason && incoming.has(row.importKey)) restorableKeys.add(row.importKey);
      const previousPeriod = sourcePeriod(row.sourceFileName);
      if (previousPeriod === period && !opts?.overwrite) continue;
      if (previousPeriod > period) continue;
      if (incoming.has(row.importKey)) newerKeys.add(row.importKey);
      else if (!row.deletedAt) archive.push(row.id);
    }
    if (archive.length) await orders.updateMany({
      where: { userId, id: { in: archive }, deletedAt: null },
      data: { deletedAt: new Date(), deletedByUserId: userId, deletedReason: supersededReason },
    });
  }
  const metadataConflicts = conflictingPoMetadata(rows);
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, opts?.overwrite);
  await prewarmCaches(
    ctx,
    rows.map((r) => r.supplierName ?? r.companyName),
    [],
  );
  await bulkEnsureProducts(
    ctx,
    rows.filter(r => !r.legacyImportKey).map(r => ({ code: r.itemCode, name: r.itemName })),
    ctx.overwrite,
  );
  const entries: Array<BulkEntry<Prisma.PurchaseOrderCreateManyInput, Prisma.PurchaseOrderUpdateInput>> = [];
  for (const [rowIdx, r] of rows.entries()) {
    const supplierId = await resolveSupplierId(ctx, r.supplierName ?? r.companyName);
    const productId = r.legacyImportKey ? null : await resolveProductId(ctx, r.itemCode, r.itemName);
    const data = {
      supplierId, supplierName: r.supplierName, companyName: r.companyName,
      assignedStaff: r.assignedStaff, poNumber: r.poNumber, poDate: r.poDate,
      ...(!metadataConflicts.has(r.importKey) ? { sourceStatus: r.sourceStatus, deliverDate: r.deliverDate, arrivalDate: r.arrivalDate } : {}),
      productId, itemCode: r.itemCode, itemName: r.itemName,
      qtyOrdered: r.qtyOrdered, qtyDelivered: r.qtyDelivered, focQty: r.focQty,
      discountRate: r.discountRate, discountAmount: r.discountAmount,
      unitPrice: r.unitPrice, netAmount: r.netAmount,
      sourceFileName, sourceSheet: sheet.sheetName,
    };
    entries.push({
      rowIdx, importKey: r.importKey,
      create: { ...data, userId, importKey: r.importKey },
      update: { ...data, ...(restorableKeys.has(r.importKey) ? restoreData(userId) : {}) },
    });
  }
  const ops = opsFor(userId, orders);
  const shouldRefresh = (entry: (typeof entries)[number]) => newerKeys.has(entry.importKey) || restorableKeys.has(entry.importKey);
  const result = await bulkWrite(ctx, "po", parsed.length, entries.filter(entry => !shouldRefresh(entry)), ops);
  const refresh = entries.filter(shouldRefresh);
  if (refresh.length) {
    const updated = await bulkWrite({ ...ctx, overwrite: true }, "po", refresh.length, refresh, ops);
    result.created += updated.created;
    result.updated += updated.updated;
    result.skipped += updated.skipped;
    result.errors.push(...updated.errors);
  }
  result.skipped += parsed.length - rows.length;
  if (period && result.errors.length) {
    throw new ImportSourceError("Monthly purchase orders could not be reconciled. No changes were saved.");
  }
  return result;
}

export async function importInvoiceSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  asOf: Date = new Date(),
  opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const parsed = parseInvoiceSheet(sheet,userId);
  const incomingPeriod=purchaseSourcePeriod(sourceFileName,parsed.map(row=>row.invoiceDate));
  const groupKey=(key:string)=>key.replace(/:record:\d+$/,"");
  const incomingGroups=new Set(parsed.map(row=>groupKey(row.importKey)));
  const existing=await pharmacyImportDb().purchaseInvoice.findMany({
    where:{userId,OR:[{deletedAt:null},{importKey:{in:parsed.map(row=>row.importKey)}}]},
    select:{id:true,importKey:true,sourceFileName:true,invoiceDate:true,deletedAt:true},
  });
  const relevant=existing.filter(row=>row.importKey && incomingGroups.has(groupKey(row.importKey)));
  const groupVersion=new Map<string,string>();
  for(const old of relevant) {
    const group=groupKey(old.importKey!);
    const period=purchaseSourcePeriod(old.sourceFileName??"",[old.invoiceDate]);
    if(period>(groupVersion.get(group)??""))groupVersion.set(group,period);
  }
  const rows=parsed.filter(row=>(groupVersion.get(groupKey(row.importKey))??"")<=incomingPeriod);
  // A newer invoice version replaces that invoice's complete record group,
  // including older repeated lines no longer supplied. Unrelated historical
  // invoices are retained. This makes forward/reverse upload order agree.
  const acceptedGroups=new Set(rows.map(row=>groupKey(row.importKey)));
  const archiveIds=relevant.filter(row=>!row.deletedAt && acceptedGroups.has(groupKey(row.importKey!)) && purchaseSourcePeriod(row.sourceFileName??"",[row.invoiceDate])<incomingPeriod).map(row=>row.id);
  if(archiveIds.length)await pharmacyImportDb().purchaseInvoice.updateMany({where:{userId,id:{in:archiveIds}},data:{deletedAt:new Date(),deletedByUserId:userId,deletedReason:"Superseded by newer main invoice version"}});
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, opts?.overwrite);
  await prewarmCaches(ctx, rows.map((r) => r.supplierName), []);
  const entries: Array<BulkEntry<Prisma.PurchaseInvoiceCreateManyInput, Prisma.PurchaseInvoiceUpdateInput>> = [];
  for (const [rowIdx, r] of rows.entries()) {
    const supplierId = await resolveSupplierId(ctx, r.supplierName, {
      creditTermDays: r.creditTermDays,
      dealerCommRate: r.dealerCommRate,
      inTimeDiscRate: r.inTimeDiscRate,
    });
    // Recompute overdue from dueDate when the sheet leaves it blank.
    let status = r.status;
    let overdueDays = r.overdueDays;
    if (r.dueDate && status !== "paid" && status !== "partial") {
      const diff = Math.floor((asOf.getTime() - r.dueDate.getTime()) / 86400000);
      if (diff > 0) {
        status = "overdue";
        if (overdueDays == null) overdueDays = diff;
      }
    }
    const data = {
      supplierId, supplierName: r.supplierName, companyName: r.supplierName,
      poNumber: r.poNumber, invoiceNumber: r.invoiceNumber,
      creditTermDays: r.creditTermDays, invoiceDate: r.invoiceDate,
      paidDate: r.paidDate,
      arrivalDate: r.arrivalDate, dueDate: r.dueDate, amount: r.amount,
      dealerCommRate: r.dealerCommRate, dealerCommAmt: r.dealerCommAmt,
      inTimeDiscRate: r.inTimeDiscRate, inTimeDiscAmt: r.inTimeDiscAmt,
      taxAmount: r.taxAmount, netAmount: r.netAmount, creditNote: r.creditNote,
      status: status ?? "unpaid", sourceFileName, sourceSheet: sheet.sheetName,
    };
    entries.push({
      rowIdx, importKey: r.importKey,
      create: { ...data, userId, importKey: r.importKey },
      update: { ...data, ...ctx.restore },
    });
  }
  const result=await bulkWrite(ctx, "invoice", rows.length, entries,
    opsFor(userId, pharmacyImportDb().purchaseInvoice,"purchase_invoice"));
  result.total=parsed.length;result.skipped+=parsed.length-rows.length;return result;
}

export async function importPriceListSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
): Promise<ImportSummary> {
  void sourceFileName;
  const rows = parsePriceListSheet(sheet, userId);
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, true);
  const errors: ImportError[] = [];
  let created = 0, updated = 0, skipped = 0;
  await bulkEnsureProducts(
    ctx,
    rows.map((r) => ({ code: r.itemCode ?? r.itemName, name: r.itemName, principal: r.companyName, unitPrice: r.unitPrice })),
    true, // price list is the product master — always enrich
  );
  // Bulk pre-check for accurate created/updated counts.
  const keyOf = (r: { itemCode: string | null; itemName: string }) =>
    normalizeCode(r.itemCode ?? r.itemName) ?? "";
  const keys = [...new Set(rows.map(keyOf).filter(Boolean))];
  const known = new Set<string>();
  for (let i = 0; i < keys.length; i += 1000) {
    const chunk = keys.slice(i, i + 1000);
    if (!chunk.length) break;
    const found = await pharmacyImportDb().pharmaProduct.findMany({
      where: { userId, itemCodeNormalized: { in: chunk } },
      select: { itemCodeNormalized: true },
    });
    for (const f of found) if (f.itemCodeNormalized) known.add(f.itemCodeNormalized);
  }
  for (const [rowIdx, r] of rows.entries()) {
    if (!r.itemCode && !r.itemName) { skipped++; continue; }
    try {
      const id = ctx.productCache.get(keyOf(r));
      if (!id) throw new Error(`product not ensured: ${keyOf(r)}`);
      if (known.has(keyOf(r))) updated++; else { created++; known.add(keyOf(r)); }
    } catch (e) { skipped++; collectError(errors, rowIdx, e); }
  }
  return { kind: "price_list", sheetName: sheet.sheetName, total: rows.length, created, updated, skipped, errors };
}

export async function importStockSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  year: number,
  month: number,
  opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const rows = parseStockSheet(sheet, userId, year, month);
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, opts?.overwrite);
  await bulkEnsureProducts(
    ctx,
    rows.map((r) => ({ code: r.itemCode, name: r.itemName, unitPrice: r.unitPrice })),
    ctx.overwrite,
  );
  const entries: Array<BulkEntry<Prisma.StockSnapshotCreateManyInput, Prisma.StockSnapshotUpdateInput>> = [];
  for (const [rowIdx, r] of rows.entries()) {
    const productId = await resolveProductId(ctx, r.itemCode, r.itemName, {
      unitPrice: r.unitPrice,
    });
    const data = {
      year, month, productId, itemCode: r.itemCode, itemName: r.itemName,
      qty: r.qty, unitPrice: r.unitPrice, amount: r.amount, sourceFileName,
    };
    entries.push({
      rowIdx, importKey: r.importKey,
      create: { ...data, userId, importKey: r.importKey },
      update: data,
    });
  }
  return bulkWrite(ctx, "stock", rows.length, entries,
    opsFor(userId, pharmacyImportDb().stockSnapshot));
}

export async function importReceivableSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  asOf: Date = new Date(),
  opts?: { overwrite?: boolean; snapshotReplace?: boolean },
): Promise<ImportSummary> {
  const parsedRows = parseReceivableSheet(sheet, userId);
  const incomingKey = snapshotPeriod(sheet.sheetName, sourceFileName, parsedRows.map(row => row.invoiceDate));
  const existing = new Map<string, { sourceSheet: string | null; sourceFileName: string | null; invoiceDate: Date | null; deletedAt: Date | null }>();
  for (let i = 0; i < parsedRows.length; i += 1000) {
    const found = await pharmacyImportDb().receivable.findMany({
      where: { userId, importKey: { in: parsedRows.slice(i, i + 1000).map(row => row.importKey) } },
      select: { importKey: true, sourceSheet: true, sourceFileName: true, invoiceDate: true, deletedAt: true },
    });
    for (const record of found) if (record.importKey) existing.set(record.importKey, record);
  }
  const rows = parsedRows.filter(row => {
    if (opts?.snapshotReplace) return true;
    const previous = existing.get(row.importKey);
    if (!previous) return true;
    const previousKey = snapshotPeriod(previous.sourceSheet ?? "", previous.sourceFileName ?? "", [previous.invoiceDate]);
    // A tombstone does not bypass source version protection.
    return incomingKey > previousKey || (incomingKey === previousKey && Boolean(opts?.overwrite));
  });
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, true);
  const entries: Array<BulkEntry<Prisma.ReceivableCreateManyInput, Prisma.ReceivableUpdateInput>> = [];
  for (const [rowIdx, r] of rows.entries()) {
    let { paymentStatus, overdueDays } = r;
    if (r.dueDate && (paymentStatus === "pending" || paymentStatus === "overdue")) {
      const diff = Math.floor((asOf.getTime() - r.dueDate.getTime()) / 86400000);
      if (diff > 0) {
        paymentStatus = "overdue";
        if (overdueDays == null) overdueDays = diff;
      }
    }
    const data = {
      companyName: r.companyName, customerName: r.customerName, region: r.region,
      salesperson: r.salesperson, invoiceNo: r.invoiceNo, invoiceDate: r.invoiceDate,
      dueDate: r.dueDate, creditTerms: r.creditTerms, amount: r.amount,
      returnAmount: r.returnAmount, returnDate: r.returnDate, saleType: r.saleType, netAmount: r.netAmount, paidDate: r.paidDate,
      paymentStatus, overdueDays, bank: r.bank,
      sourceFileName, sourceSheet: sheet.sheetName, ...ctx.restore,
    };
    entries.push({
      rowIdx, importKey: r.importKey,
      create: { ...data, userId, importKey: r.importKey },
      update: data,
    });
  }
  const result = await bulkWrite(ctx, "receivable", rows.length, entries,
    opsFor(userId, pharmacyImportDb().receivable,"receivable"));
  result.total = parsedRows.length;
  result.skipped += parsedRows.length - rows.length;
  return result;
}

export async function importSalesSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  channel: "MAEI" | "MEGA" | "ISTOCK",
  opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const rows = channel === "MAEI" ? parseMaEiSheet(sheet, userId) : channel === "MEGA" ? parseMegaSheet(sheet, userId) : parseIStockSalesSheet(sheet,userId);
  return importSalesRows(userId, sheet.sheetName, sourceFileName, channel, rows, opts);
}

export async function importSalesRows(
  userId: string, sheetName: string, sourceFileName: string,
  channel: ParsedSale["channel"], rows: ParsedSale[], opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const ctx = createImportCtx(userId, sourceFileName, sheetName, opts?.overwrite);
  await bulkEnsureProducts(
    ctx,
    rows.filter((r) => r.itemCode).map((r) => ({ code: r.itemCode, name: r.itemName, principal: r.principal })),
    ctx.overwrite,
  );
  const entries: Array<BulkEntry<Prisma.SalesLineCreateManyInput, Prisma.SalesLineUpdateInput>> = [];
  for (const [rowIdx, r] of rows.entries()) {
    const productId = r.itemCode
      ? await resolveProductId(ctx, r.itemCode, r.itemName, { principal: r.principal })
      : null;
    const data = {
      channel: r.channel, saleDate: r.saleDate, customerName: r.customerName,
      refNo: r.refNo, productId, itemCode: r.itemCode, itemName: r.itemName,
      saleQty: r.saleQty, focQty: r.focQty, returnQty: r.returnQty,
      unitPrice: r.unitPrice, amount: r.amount, discountRate: r.discountRate,
      principal: r.principal, tspArea: r.tspArea,
      sourceFileName, sourceSheet: sheetName,
    };
    entries.push({
      rowIdx, importKey: r.importKey,
      create: { ...data, userId, importKey: r.importKey },
      update: { ...data, ...ctx.restore },
    });
  }
  return bulkWrite(
    ctx,
    channel === "MAEI" ? "sales_maei" : channel === "MEGA" ? "sales_mega" : "sales_istock",
    rows.length,
    entries,
    opsFor(userId, pharmacyImportDb().salesLine,"sales_line"),
  );
}

/** Bulk-set product min/max levels: one UPDATE...FROM(VALUES) per 500 rows
 *  (STOCK BY PRICE enrichment without per-row updates). */
async function bulkSetMinMax(
  ctx: ImportCtx,
  rows: Array<{ id: string; minQty: number | null; maxQty: number | null }>,
): Promise<number> {
  let n = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    if (chunk.length === 0) break;
    const values = Prisma.join(
      chunk.map((r) => Prisma.sql`(${r.id}::TEXT, ${r.minQty}::DOUBLE PRECISION, ${r.maxQty}::DOUBLE PRECISION)`),
    );
    n += await pharmacyImportDb().$executeRaw`
      UPDATE pharma_product AS p SET
        min_qty = v.min_qty,
        max_qty = v.max_qty,
        updated_at = NOW(),
        deleted_at = NULL,
        deleted_by_user_id = NULL,
        deleted_reason = NULL,
        restored_at = NOW(),
        restored_by_user_id = ${ctx.userId}
      FROM (VALUES ${values}) AS v(id, min_qty, max_qty)
      WHERE p.id = v.id AND p.user_id = ${ctx.userId}`;
  }
  return Number(n);
}

export async function importMovementSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  year: number,
  month: number,
  opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const rows = parseMovementSheet(sheet, userId, year, month);
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, opts?.overwrite);
  await bulkEnsureProducts(
    ctx,
    rows.map((r) => ({ code: r.itemCode, name: r.itemName })),
    ctx.overwrite,
  );
  const entries: Array<BulkEntry<Prisma.StockMovementCreateManyInput, Prisma.StockMovementUpdateInput>> = [];
  for (const [rowIdx, r] of rows.entries()) {
    const productId = await resolveProductId(ctx, r.itemCode, r.itemName);
    const data = {
      year, month, productId, itemCode: r.itemCode, itemName: r.itemName,
      unit: r.unit, openingQty: r.openingQty, purchaseQty: r.purchaseQty,
      saleQty: r.saleQty, closingQty: r.closingQty, sourceFileName,
    };
    entries.push({
      rowIdx, importKey: r.importKey,
      create: { ...data, userId, importKey: r.importKey },
      update: data,
    });
  }
  return bulkWrite(ctx, "movement", rows.length, entries,
    opsFor(userId, pharmacyImportDb().stockMovement));
}

// Preview and write must agree. Never let row order select a conflicting value.
export function reviewStockRows<T extends ParsedMinMax | ParsedStoreIn>(input: T[]) {
  const unique = new Map<string, T>();
  const conflicts = new Set<string>();
  function signature(row: T) {
    // Balance is informational only. This importer writes product levels.
    return "itemCode" in row
      ? JSON.stringify([normalizeName(row.itemName), row.minQty, row.maxQty])
      : JSON.stringify(row);
  }
  for (const row of input) {
    if ("itemCode" in row && isStockArtifact(row.itemCode, row.itemName)) continue;
    const first = unique.get(row.importKey);
    if (!first) unique.set(row.importKey, row);
    else if (signature(first) !== signature(row)) conflicts.add(row.importKey);
  }
  const rows = Array.from(unique.values()).filter(row => !conflicts.has(row.importKey));
  const labels = Array.from(conflicts, key => {
    const row = unique.get(key)!;
    return "itemCode" in row ? row.itemCode : [row.itemName, row.batchNo, row.expDate?.toISOString().slice(0, 10)].filter(Boolean).join(" · ");
  });
  return { rows, conflicts: labels, skipped: input.length - rows.length };
}

export async function importMinMaxSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const parsed = parseMinMaxSheet(sheet, userId);
  const { rows, skipped } = reviewStockRows(parsed);
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, opts?.overwrite);
  await bulkEnsureProducts(
    ctx,
    rows.map((r) => ({ code: r.itemCode, name: r.itemName })),
    false,
  );
  // Min/max levels live on the product itself — set in bulk. No snapshot
  // rows: these would pollute the latest-stock valuation.
  const levels: Array<{ id: string; minQty: number | null; maxQty: number | null }> = [];
  for (const r of rows) {
    const code = normalizeCode(r.itemCode);
    const id = code ? ctx.productCache.get(code) : undefined;
    if (id) levels.push({ id, minQty: r.minQty, maxQty: r.maxQty });
  }
  const enriched = levels.length > 0 ? await bulkSetMinMax(ctx, levels) : 0;
  return {
    kind: "minmax", sheetName: ctx.sheetName, total: parsed.length,
    created: enriched, updated: 0, skipped: skipped + rows.length - enriched, errors: [],
  };
}

export async function importExpirySheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const rows = parseExpirySheet(sheet, userId);
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, opts?.overwrite);
  await bulkEnsureProducts(
    ctx,
    rows.map((r) => ({ code: r.itemCode, name: r.itemName })),
    ctx.overwrite,
  );
  const entries: Array<BulkEntry<Prisma.ExpiryLotCreateManyInput, Prisma.ExpiryLotUpdateInput>> = [];
  for (const [rowIdx, r] of rows.entries()) {
    const productId = await resolveProductId(ctx, r.itemCode, r.itemName);
    const data = {
      productId, itemCode: r.itemCode, itemName: r.itemName,
      expDate: r.expDate, balance: r.balance, sourceFileName,
    };
    entries.push({
      rowIdx, importKey: r.importKey,
      create: { ...data, userId, importKey: r.importKey },
      update: data,
    });
  }
  return bulkWrite(ctx, "expiry", rows.length, entries,
    opsFor(userId, pharmacyImportDb().expiryLot));
}

export async function importReturnsSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const rows = parseReturnsSheet(sheet, userId);
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, opts?.overwrite);
  await bulkEnsureProducts(
    ctx,
    rows.map((r) => ({ code: r.itemCode, name: r.itemName })),
    ctx.overwrite,
  );
  const entries: Array<BulkEntry<Prisma.StockReturnCreateManyInput, Prisma.StockReturnUpdateInput>> = [];
  for (const [rowIdx, r] of rows.entries()) {
    const productId = await resolveProductId(ctx, r.itemCode, r.itemName);
    const data = {
      returnDate: r.returnDate, productId, itemCode: r.itemCode, itemName: r.itemName,
      qty: r.qty, unitPrice: r.unitPrice, amount: r.amount, sourceFileName,
    };
    entries.push({
      rowIdx, importKey: r.importKey,
      create: { ...data, userId, importKey: r.importKey },
      update: data,
    });
  }
  return bulkWrite(ctx, "returns", rows.length, entries,
    opsFor(userId, pharmacyImportDb().stockReturn));
}

export async function importStoreInSheet(
  userId: string,
  sheet: SheetRef,
  sourceFileName: string,
  opts?: { overwrite?: boolean },
): Promise<ImportSummary> {
  const parsed = parseStoreInSheet(sheet, userId);
  const { rows, skipped } = reviewStockRows(parsed);
  const ctx = createImportCtx(userId, sourceFileName, sheet.sheetName, opts?.overwrite);
  const entries: Array<BulkEntry<Prisma.StoreInLotCreateManyInput, Prisma.StoreInLotUpdateInput>> = [];
  for (const [rowIdx, r] of rows.entries()) {
    const data = {
      itemName: r.itemName, batchNo: r.batchNo, packing: r.packing,
      qtyOnHand: r.qtyOnHand, unitPrice: r.unitPrice, unitCost: r.unitCost,
      storeinDate: r.storeinDate, mfgDate: r.mfgDate, expDate: r.expDate,
      supplierName: r.supplierName, sourceFileName,
    };
    entries.push({
      rowIdx, importKey: r.importKey,
      create: { ...data, userId, importKey: r.importKey },
      update: data,
    });
  }
  const result = await bulkWrite(ctx, "storein", parsed.length, entries,
    opsFor(userId, pharmacyImportDb().storeInLot));
  result.skipped += skipped;
  return result;
}

const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

/** Infer (year, month) for a stock sheet: explicit opts win, otherwise the
 *  sheet name (June/July/August…), otherwise the file name; year falls back
 *  to the current year. Returns null when no month can be determined. */
export function detectStockPeriod(
  sheetName: string,
  sourceFileName: string,
  opts?: { stockYear?: number; stockMonth?: number },
): { year: number; month: number } | null {
  if (opts?.stockYear && opts?.stockMonth) {
    return { year: opts.stockYear, month: opts.stockMonth };
  }
  const haystacks = [sheetName.toLowerCase(), sourceFileName.toLowerCase()];
  let month: number | null = null;
  for (const h of haystacks) {
    const idx = MONTH_NAMES.findIndex((m) => h.includes(m));
    if (idx >= 0) { month = idx + 1; break; }
  }
  if (month == null) return null;
  const yearMatch = `${sheetName} ${sourceFileName}`.match(/(19|20)\d{2}/);
  return { year: yearMatch ? Number(yearMatch[0]) : new Date().getFullYear(), month };
}

export function purchaseLedgerPayableTotal(fileBuffer: Buffer): number | null {
  const options = { type: "buffer" as const };
  const { SheetNames } = XLSX.read(fileBuffer, { ...options, bookSheets: true });
  const sheets = SheetNames.filter(name => /^(?:purchase|prchase) ledger report$/i.test(name.trim()));
  if (sheets.length !== 1) return null;
  const workbook = XLSX.read(fileBuffer, { ...options, sheets });
  const totals = Object.entries(workbook.Sheets[sheets[0]] ?? {})
    .filter(([address, cell]) => /^K\d+$/.test(address) && /SUBTOTAL.+\[(?:Total )?Payable\]/i.test(cell.f ?? ""))
    .map(([, cell]) => toNumber(cell.v));
  return totals.length === 1 ? totals[0] : null;
}

export function purchasePayableOpenRows(sheet: SheetRef, userId: string) {
  const rows = sheet.rows.filter(row => /^(unpaid|overdue)$/i.test(String(makeRowAccessor(row)("status") ?? "").trim()));
  return parseInvoiceSheet({ ...sheet, rows }, userId);
}

async function savePurchasePayableSnapshot(
  userId: string, period: string, sourceFileName: string, sheet: SheetRef, fileBuffer: Buffer,
) {
  const ledgerTotal = purchaseLedgerPayableTotal(fileBuffer);
  if (ledgerTotal === null) return;
  // Preserve the workbook's close before live invoice versions supersede it.
  const openRows = purchasePayableOpenRows(sheet, userId);
  const sheetName = sheet.sheetName;
  if (openRows.some((row) => row.amount == null)) {
    throw new ImportSourceError("Open purchase invoices need a gross Amount for the monthly AP snapshot.");
  }
  const grossTotal = openRows.reduce((sum, row) => sum + (row.amount ?? 0), 0);
  if (Math.abs(grossTotal - ledgerTotal) > 0.01) {
    // A filtered or incomplete workbook may still update live invoice records.
    // Preserve the last verified monthly close until a matching workbook is supplied.
    return;
  }
  const snapshot = {
    sourceFile: sourceFileName,
    sheetName,
    rows: openRows.map((row, index) => ({
      id: `${period}:${index}`,
      supplier_name: row.supplierName,
      company_name: row.supplierName,
      invoice_number: row.invoiceNumber,
      po_number: row.poNumber,
      invoice_date: row.invoiceDate?.toISOString() ?? null,
      due_date: row.dueDate?.toISOString() ?? null,
      paid_date: row.paidDate?.toISOString() ?? null,
      credit_term_days: row.creditTermDays,
      amount: row.amount,
      in_time_disc_amt: row.inTimeDiscAmt,
      in_time_disc_rate: row.inTimeDiscRate,
      status: row.status,
      source_file_name: sourceFileName,
      source_sheet: sheetName,
    })),
  };
  await pharmacyImportDb().purchasePayableSnapshot.upsert({
    where: { userId_period: { userId, period } },
    create: { userId, period, ...snapshot },
    update: { ...snapshot, deletedAt: null },
  });
  return period;
}

/** Route every sheet of an uploaded workbook to the right importer. */
async function importPharmacyWorkbookContents(
  userId: string,
  fileBuffer: Buffer,
  sourceFileName: string,
  opts?: PharmacyWorkbookOptions,
): Promise<ImportSummary[]> {
  const overwrite = opts?.overwrite ?? false;
  const sheets = readPharmacyWorkbook(fileBuffer);
  const summaries: ImportSummary[] = [];
  const selected = sheets.filter(sheet => !opts?.onlyKind || detectPharmaSheetKind(sheet) === opts.onlyKind);
  if (!selected.some(sheet => detectPharmaSheetKind(sheet) !== "unknown")) throw new ImportSourceError("No sheets match the selected import type.");
  if(opts?.replaceReceivables && (opts.onlyKind !== "receivable" || opts.replaceSales)) throw new ImportSourceError("AR replacement requires Receivable only and cannot be combined with sales replacement.");
  if (opts?.backfillReceivables && (opts.onlyKind !== "receivable" || opts.replaceReceivables || opts.replaceSales || opts.reconcilePurchases || opts.overwrite)) {
    throw new ImportSourceError("Historical AR backfill requires Receivable only. Select historical backfill by itself.");
  }
  let payableSnapshotPeriod: string | undefined;
  const purchaseSheets=selected.filter(sheet=>detectPharmaSheetKind(sheet)==="invoice");
  if(purchaseSheets.length && (!opts?.reconcilePurchases || opts.onlyKind!=="invoice")) throw new ImportSourceError("Select Purchase Invoice and confirm Reconcile purchase source. Weekly/prepaid summaries are references, not additional invoices.");
  if(opts?.reconcilePurchases && (opts.onlyKind!=="invoice" || opts.replaceSales || opts.replaceReceivables)) throw new ImportSourceError("Purchase reconciliation requires Purchase Invoice only.");
  if(purchaseSheets.length>1 || (purchaseSheets.length && purchaseSheetRole(purchaseSheets[0])!=="main")) throw new ImportSourceError("Provide one authoritative main Invoice sheet.");
  if(purchaseSheets.length) {
    const rows=parseInvoiceSheet(purchaseSheets[0],userId);
    if(!rows.length || rows.some(row=>!row.supplierName||!row.invoiceDate||!Number.isFinite(row.netAmount??row.amount??NaN)))throw new ImportSourceError("Purchase Invoice contains incomplete supplier, date or amount fields. No invoices were reconciled.");
    const period=purchaseSourcePeriod(sourceFileName,rows.map(row=>row.invoiceDate));
    payableSnapshotPeriod = await savePurchasePayableSnapshot(userId, period, sourceFileName, purchaseSheets[0], fileBuffer);
    // Archive only this source month's imported versions. Keep historical main
    // invoices from other months, then update shared identities newest-first.
    const current=await pharmacyImportDb().purchaseInvoice.findMany({where:{userId,deletedAt:null},select:{id:true,sourceFileName:true,invoiceDate:true}});
    const ids=current.filter(row=>{if(!row.sourceFileName)return false;try{return purchaseSourcePeriod(row.sourceFileName,[row.invoiceDate])===period;}catch{return false;}}).map(row=>row.id);
    if(ids.length)await pharmacyImportDb().purchaseInvoice.updateMany({where:{userId,id:{in:ids}},data:{deletedAt:new Date(),deletedByUserId:userId,deletedReason:"Reconciled authoritative main Purchase Invoice source"}});
  }
  const arSheets = selected.filter(sheet => detectPharmaSheetKind(sheet) === "receivable");
  let chosenAr: SheetRef | undefined;
  if (arSheets.length) {
    if ((!opts?.replaceReceivables && !opts?.backfillReceivables) || opts.onlyKind !== "receivable") {
      throw new ImportSourceError("Select Receivable and choose an AR snapshot import option.");
    }
    const versions = arSheets.map(sheet => ({sheet, rows: parseReceivableSheet(sheet,userId)})).map(item => ({...item,period:snapshotPeriod(item.sheet.sheetName,sourceFileName,item.rows.map(row=>row.invoiceDate))})).sort((a,b)=>b.period.localeCompare(a.period));
    if (new Set(versions.map(version => version.period)).size !== versions.length) throw new ImportSourceError("Multiple AR sheets have the same snapshot month. Supply one authoritative version.");
    const latest = versions[0];
    if (versions.some(version => !version.rows.length || version.rows.some(row => !row.companyName || !row.customerName || !row.invoiceDate || !Number.isFinite(row.netAmount ?? row.amount ?? NaN)))) throw new ImportSourceError("AR snapshot has incomplete company, customer, date or balance fields. No records were replaced.");
    const current = await pharmacyImportDb().receivable.findMany({where:{userId,deletedAt:null},select:{sourceSheet:true,sourceFileName:true,invoiceDate:true}});
    // Use the same sheet-wide year inference as preview, including carry-overs.
    const activeSources = new Map<string, { sheet: string; file: string; dates: (Date | null)[] }>();
    for (const row of current) {
      const sheet = row.sourceSheet ?? "";
      const file = row.sourceFileName ?? "";
      const key = JSON.stringify([file, sheet]);
      const source = activeSources.get(key) ?? { sheet, file, dates: [] };
      source.dates.push(row.invoiceDate);
      activeSources.set(key, source);
    }
    const activePeriods = Array.from(activeSources.values(), source => snapshotPeriod(source.sheet, source.file, source.dates));
    if (opts.backfillReceivables && activePeriods.some(period => period <= latest.period)) {
      throw new ImportSourceError("Historical AR backfill requires every uploaded month to precede the active AR snapshot.");
    }
    if (!opts.backfillReceivables && activePeriods.some(period => period > latest.period)) {
      throw new ImportSourceError("An AR snapshot newer than this file is already active. Older versions cannot replace it.");
    }
    for (const version of versions) {
      const snapshot = {
        sourceFile: sourceFileName,
        sheetName: version.sheet.sheetName,
        rows: {
          balances: parseMonthlyArSnapshot(version.sheet, userId, version.period, sourceFileName),
          returns: arSnapshotReturnRows(version.rows),
          collections: arSnapshotCollectionRows(version.rows),
        },
      };
      await pharmacyImportDb().receivableSnapshot.upsert({
        where: { userId_period: { userId, period: version.period } },
        create: { userId, period: version.period, ...snapshot },
        update: { ...snapshot, deletedAt: null },
      });
    }
    if (opts.backfillReceivables) {
      return versions.map(({ sheet, period, rows }) => ({
        ...emptySummary("receivable", sheet.sheetName, rows.length),
        skipped: 0,
        snapshotPeriod: period,
      }));
    }
    chosenAr = latest.sheet;
  }
  // Validate every selected sales sheet before changing products or transactions.
  const salesPlans: Array<{sheet:SheetRef;month:string;channel:ParsedSale["channel"];start:Date;end:Date}> = [];
  for(const sheet of selected) {
    const kind = detectPharmaSheetKind(sheet);
    if(!["sales_maei","sales_mega","sales_istock"].includes(kind)) continue;
    const rows = kind==="sales_maei"?parseMaEiSheet(sheet,userId):kind==="sales_mega"?parseMegaSheet(sheet,userId):parseIStockSalesSheet(sheet,userId);
    const channel=rows[0]?.channel;
    const {label:month,start,end} = salesCoverage(channel ?? "",rows.map(row=>row.saleDate));
    if(salesPlans.some(plan=>plan.start < end && plan.end > start && plan.channel===channel)) throw new ImportSourceError("Multiple sales sheets overlap the same channel and reporting dates. Choose one source version.");
    const current=await pharmacyImportDb().salesLine.findMany({where:{userId,deletedAt:null,channel,saleDate:{gte:start,lt:end}},select:{sourceFileName:true,importKey:true}});
    if(channel === "MAEI" && !opts?.replaceSales && current.some(row=>!row.importKey?.startsWith(`ph:sale-maei-v2:${userId}:`))) throw new ImportSourceError("Existing MA EI sales use legacy row identities. Select Replace selected sales period to migrate without duplicating totals.");
    if(!opts?.replaceSales && current.some(row=>row.sourceFileName!==sourceFileName)) throw new ImportSourceError(`Another ${channel} source already covers ${month}. Review and select Replace selected sales period to change versions.`);
    salesPlans.push({sheet,month,channel:channel!,start,end});
  }
  if(opts?.replaceSales && (!opts.onlyKind || !["sales_maei","sales_mega","sales_istock"].includes(opts.onlyKind))) throw new ImportSourceError("Sales replacement requires one selected sales type.");
  if(chosenAr) await pharmacyImportDb().receivable.updateMany({where:{userId,deletedAt:null},data:{deletedAt:new Date(),deletedByUserId:userId,deletedReason:"Replaced by complete AR snapshot"}});
  if(opts?.replaceSales) for(const plan of salesPlans) await pharmacyImportDb().salesLine.updateMany({where:{userId,deletedAt:null,channel:plan.channel,saleDate:{gte:plan.start,lt:plan.end}},data:{deletedAt:new Date(),deletedByUserId:userId,deletedReason:"Replaced by selected monthly sales source"}});
  for (const sheet of sheets) {
    const kind = detectPharmaSheetKind(sheet);
    if (opts?.onlyKind && kind !== opts.onlyKind) {
      summaries.push(emptySummary(kind, sheet.sheetName, sheet.rows.length));
      continue;
    }
    const started = Date.now();
    const push = (s: Promise<ImportSummary>) =>
      s.then((r) => {
        console.log(
          `[pharmacy-import] ${sourceFileName} :: ${r.sheetName} [${r.kind}] ` +
            `total=${r.total} created=${r.created} updated=${r.updated} skipped=${r.skipped} ` +
            `errors=${r.errors.length} in ${Date.now() - started}ms`,
        );
        summaries.push(r);
      });
    switch (kind) {
      case "po":
        await push(importPOSheet(userId, sheet, sourceFileName, { overwrite }));
        break;
      case "invoice":
        await push(importInvoiceSheet(userId, sheet, sourceFileName, opts?.asOf, { overwrite: true })
          .then(summary => ({ ...summary, payableSnapshotPeriod })));
        break;
      case "price_list":
        await push(importPriceListSheet(userId, sheet, sourceFileName));
        break;
      case "stock": {
        const period = detectStockPeriod(sheet.sheetName, sourceFileName, opts);
        if (period) {
          await push(
            importStockSheet(userId, sheet, sourceFileName, period.year, period.month, { overwrite }),
          );
        } else {
          summaries.push(emptySummary(kind, sheet.sheetName, sheet.rows.length));
        }
        break;
      }
      case "receivable":
        if(sheet !== chosenAr) { summaries.push(emptySummary(kind,sheet.sheetName,sheet.rows.length)); break; }
        await push(importReceivableSheet(userId, sheet, sourceFileName, opts?.asOf, { overwrite: true, snapshotReplace: true }));
        break;
      case "sales_maei":
        await push(importSalesSheet(userId, sheet, sourceFileName, "MAEI", { overwrite: overwrite || opts?.replaceSales }));
        break;
      case "sales_mega":
        await push(importSalesSheet(userId, sheet, sourceFileName, "MEGA", { overwrite: overwrite || opts?.replaceSales }));
        break;
      case "sales_istock":
        await push(importSalesSheet(userId, sheet, sourceFileName, "ISTOCK", { overwrite: overwrite || opts?.replaceSales }));
        break;
      case "movement": {
        const period = detectStockPeriod(sheet.sheetName, sourceFileName, opts);
        if (period) {
          await push(
            importMovementSheet(userId, sheet, sourceFileName, period.year, period.month, { overwrite }),
          );
        } else {
          summaries.push(emptySummary(kind, sheet.sheetName, sheet.rows.length));
        }
        break;
      }
      case "minmax":
        await push(importMinMaxSheet(userId, sheet, sourceFileName, { overwrite }));
        break;
      case "expiry":
        await push(importExpirySheet(userId, sheet, sourceFileName, { overwrite }));
        break;
      case "returns":
        await push(importReturnsSheet(userId, sheet, sourceFileName, { overwrite }));
        break;
      case "storein":
        await push(importStoreInSheet(userId, sheet, sourceFileName, { overwrite }));
        break;
      default:
        summaries.push(emptySummary("unknown", sheet.sheetName, sheet.rows.length));
    }
  }
  if ((chosenAr || opts?.replaceSales || opts?.reconcilePurchases) && summaries.some(summary=>summary.errors.length)) throw new ImportSourceError("Replacement import failed validation. All replacement changes were rolled back.");
  // Reconcile missing companies after every upload, independent of file order.
  const products = await pharmacyImportDb().pharmaProduct.findMany({
    where: { userId, deletedAt: null },
    select: { id: true, itemCode: true, itemName: true, principal: true },
  });
  const evidence = companyEvidenceFromSheets(sheets, sourceFileName);
  for (const product of products) {
    if (product.principal?.trim()) evidence.push({ code: product.itemCode, name: product.itemName, company: product.principal, source: "existing product master" });
  }
  const match = createCompanyMatcher(evidence);
  for (const product of products) {
    const confirmed = confirmedProductCompany(product.itemCode, product.itemName);
    if ((!confirmed && product.principal?.trim()) || isStockArtifact(product.itemCode, product.itemName)) continue;
    const result = match(product);
    if (!result.company || product.principal === result.company) continue;
    await pharmacyImportDb().pharmaProduct.updateMany({
      where: { id: product.id, userId, deletedAt: null, ...(confirmed ? { principal: product.principal } : { OR: [{ principal: null }, { principal: "" }] }) },
      data: { principal: result.company },
    });
  }
  return summaries;
}


export type PharmacyWorkbookOptions = {
  stockYear?: number; stockMonth?: number; asOf?: Date; overwrite?: boolean; onlyKind?: PharmaSheetKind;
  replaceReceivables?: boolean; backfillReceivables?: boolean; replaceSales?: boolean; reconcilePurchases?: boolean;
  source?: "dashboard" | "telegram"; uploadedByName?: string;
};

export async function importPharmacyWorkbookWithHistory(userId: string, fileBuffer: Buffer, sourceFileName: string, opts: PharmacyWorkbookOptions = {}) {
  // Parsing before the transaction rejects malformed workbooks without taking a lock.
  readPharmacyWorkbook(fileBuffer);
  return auditPharmacyImport(userId, fileBuffer, sourceFileName, {...opts,overwrite:Boolean(opts.overwrite || opts.replaceReceivables || opts.replaceSales || opts.reconcilePurchases)},
    () => importPharmacyWorkbookContents(userId, fileBuffer, sourceFileName, opts));
}

export async function importPharmacyWorkbook(userId: string, fileBuffer: Buffer, sourceFileName: string, opts: PharmacyWorkbookOptions = {}) {
  return (await importPharmacyWorkbookWithHistory(userId, fileBuffer, sourceFileName, opts)).summaries;
}
