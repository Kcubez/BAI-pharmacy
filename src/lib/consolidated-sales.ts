import { createHash } from "node:crypto";
import { auditPharmacyImport, pharmacyImportDb } from "@/lib/pharmacy-import-audit";
import { ImportSourceError } from "@/lib/pharmacy-source-policy";
import {
  detectPharmaSheetKind, importSalesRows, parseIStockSalesSheet, parseMaEiSheet,
  parseMegaSheet, readPharmacyWorkbook, type ParsedSale,
} from "@/lib/pharmacy-import";
import { convertBurmeseDigits, normalizeHeaderKey, toNumber } from "@/lib/text-normalize";

const prefix = "Multi-month: ";
const day = (date: Date) => date.toISOString().slice(0, 10);
const groupId = (channel: string, date: Date) => channel + ":" + day(date).slice(0, 7);
type Group = { sheet: string; rows: ParsedSale[] };
type Stored = Omit<ParsedSale, "channel" | "importKey"> & {
  channel: string; importKey: string | null; sourceSheet: string | null; deletedAt: Date | null;
};

export function splitSales(file: Buffer, userId: string) {
  const groups = new Map<string, Group>();
  const channels = new Set<string>();
  for (const sheet of readPharmacyWorkbook(file)) {
    const kind = detectPharmaSheetKind(sheet);
    const parse = kind === "sales_istock" ? parseIStockSalesSheet :
      kind === "sales_mega" ? parseMegaSheet : kind === "sales_maei" ? parseMaEiSheet : null;
    if (!parse) continue;
    if (channels.has(kind)) throw new ImportSourceError("Use one sheet per sales channel.");
    channels.add(kind);
    const columns = Object.keys(sheet.rows[0] ?? {});
    const headers = columns.map(normalizeHeaderKey);
    const required = kind === "sales_mega" ? ["order date", "item code", "item name"] :
      kind === "sales_maei" ? ["date", "ref no", "sale qty", "item description"] :
      ["date", "code", "description", "qty"];
    if (![...required, "amount", "customer name"].every(h => headers.includes(h)) ||
        (kind === "sales_mega" && !headers.some(h => ["order no", "invoice no", "invoice no."].includes(h)))) {
      throw new ImportSourceError("Check the sales headers in " + sheet.sheetName);
    }
    const rows = parse(sheet, userId);
    // All rows from readPharmacyWorkbook share the same header keys.
    const identifiers = columns.filter((_, i) => [
      "item code", "code", "description", "item description", "item name", "invoice no", "invoice no.", "ref no", "order no",
    ].includes(headers[i]));
    const amountColumn = columns[headers.indexOf("amount")];
    let detailCount = 0;
    for (const record of sheet.rows) {
      if (!identifiers.some(key => record[key] != null && record[key] !== "")) continue;
      detailCount++;
      const value = record[amountColumn];
      if (value == null || value === "" || typeof value === "number") continue;
      if (toNumber(value) == null || !/^[+-]?(?:[\d,]+(?:\.\d*)?|\.\d+)$/.test(convertBurmeseDigits(String(value)).trim())) {
        throw new ImportSourceError("Invalid amount in " + sheet.sheetName);
      }
    }
    if (!rows.length || rows.length !== detailCount || !rows.some(row => row.amount !== null)) {
      throw new ImportSourceError("Check missing dates, items or invalid amounts in " + sheet.sheetName);
    }
    for (const row of rows) {
      if (!row.saleDate || !Number.isFinite(+row.saleDate)) throw new ImportSourceError("Invalid date in " + sheet.sheetName);
      const id = groupId(row.channel, row.saleDate);
      const group = groups.get(id) ?? { sheet: sheet.sheetName, rows: [] };
      group.rows.push(row);
      groups.set(id, group);
    }
  }
  if (!groups.size) throw new ImportSourceError("No supported sales sheets found.");
  return groups;
}

const amount = (rows: { amount: number | null }[]) =>
  Number(rows.reduce((sum, r) => sum + (r.amount ?? 0), 0).toFixed(2));

function signature(row: Stored | ParsedSale) {
  return JSON.stringify([row.saleDate, row.refNo, row.itemCode, row.itemName, row.customerName,
    row.amount, row.saleQty, row.focQty, row.returnQty, row.unitPrice, row.discountRate, row.principal, row.tspArea]);
}

export function planSales(groups: Map<string, Group>, stored: Stored[]) {
  const current = new Map<string, Stored[]>();
  const reserved = new Set<string>();
  for (const row of stored) {
    if (row.importKey) reserved.add(row.importKey);
    if (!row.saleDate || row.deletedAt) continue;
    const id = groupId(row.channel, row.saleDate);
    const list = current.get(id) ?? [];
    list.push(row);
    current.set(id, list);
  }
  return [...groups].map(([id, { sheet, rows }]) => {
    const old = current.get(id) ?? [];
    const incoming = new Map(rows.map(r => [r.importKey, r]));
    const existing = new Set(old.map(r => r.importKey));
    const additions = rows.filter(r => !existing.has(r.importKey));
    const missing = old.filter(r => !r.importKey || !incoming.has(r.importKey));
    const changed = old.filter(r => r.importKey && incoming.has(r.importKey) &&
      signature(r) !== signature(incoming.get(r.importKey)!));
    const dates = rows.map(r => day(r.saleDate!)).sort();
    const month = id.split(":")[1];
    const monthly = old.some(r => !r.sourceSheet?.startsWith(prefix));
    const lastSale = old.map(r => day(r.saleDate!)).sort().at(-1);
    // A monthly source may only be extended past its last recorded date.
    const extension = lastSale && additions.length > 0 && additions.every(r => day(r.saleDate!) > lastSale);
    const status = incoming.size !== rows.length ? "Duplicate keys" :
      !missing.length && !changed.length && !additions.length ? "Unchanged" :
      monthly && (missing.length || changed.length || !extension) ? "Protected monthly source" :
      missing.length ? "Missing previous lines" :
      changed.length ? "Changed previous lines" :
      additions.some(r => reserved.has(r.importKey)) ? "Key already used or in Trash" :
      monthly ? "Monthly upgrade" : old.length ? "Update" : "New";
    const before = amount(old), after = amount(rows);
    const preview = {
      id, month, sheet, status, lastSale, upgrade: status === "Monthly upgrade", eligible: status === "New" || status === "Update",
      from: dates[0], to: dates[dates.length - 1], count: rows.length, previous: old.length,
      before, after, difference: Number((after - before).toFixed(2)),
      missing: missing.length, changed: changed.length,
      noInvoice: rows.filter(r => !r.refNo).length, noAmount: rows.filter(r => r.amount === null).length,
    };
    return { preview, additions };
  }).sort((a,b) => a.preview.id.localeCompare(b.preview.id));
}

export type SalesPreview = Awaited<ReturnType<typeof previewSales>>["rows"][number];

async function inspect(userId: string, groups: Map<string, Group>, file: Buffer) {
  const stored = await pharmacyImportDb().salesLine.findMany({
    where: { userId, channel: { in: ["ISTOCK", "MEGA", "MAEI"] } },
    select: { channel: true, importKey: true, sourceSheet: true, deletedAt: true,
      saleDate: true, refNo: true, itemCode: true, itemName: true, customerName: true,
      amount: true, saleQty: true, focQty: true, returnQty: true, unitPrice: true,
      discountRate: true, principal: true, tspArea: true },
  });
  const plans = planSales(groups, stored);
  const rows = plans.map(p => p.preview);
  const token = createHash("sha256").update(userId).update(file).update(JSON.stringify(rows)).digest("hex");
  return { plans, rows, token };
}

export async function previewSales(userId: string, file: Buffer) {
  const { plans, token } = await inspect(userId, splitSales(file, userId), file);
  const rows = plans.map(({ preview, additions }) => ({
    ...preview,
    newLines: preview.upgrade ? additions.map(r => ({
      date: day(r.saleDate!), invoice: r.refNo, item: r.itemName ?? r.itemCode, qty: r.saleQty, amount: r.amount,
    })) : [],
  }));
  return { rows, token };
}

export async function confirmSales(userId: string, file: Buffer, name: string, uploadedByName: string,
  token: string, ids: string[], upgrades: string[] = []) {
  const groups = splitSales(file, userId);
  return auditPharmacyImport(userId, file, name, { source: "dashboard", uploadedByName }, async () => {
    const checked = await inspect(userId, groups, file);
    const selected = checked.plans.filter(p => ids.includes(p.preview.id));
    const approvals = new Set(upgrades);
    const required = selected.filter(p => p.preview.upgrade);
    if (required.length !== approvals.size || required.some(p => !approvals.has(p.preview.id))) {
      throw new ImportSourceError("Review and approve each monthly upgrade before importing.");
    }
    if (token !== checked.token || !selected.length || selected.length !== ids.length ||
        new Set(selected.map(p => p.preview.month)).size > 3 || selected.some(p => !p.preview.eligible && !p.preview.upgrade)) {
      throw new ImportSourceError("Selection unavailable or sales changed. Preview again and choose up to three months.");
    }
    const summaries = [];
    for (const { preview, additions } of selected) {
      const label = prefix + preview.sheet + " " + preview.month;
      const result = await importSalesRows(userId, label, name, additions[0].channel, additions);
      if (result.errors.length || result.created !== additions.length) {
        throw new ImportSourceError("Some sales lines could not be added. All selected changes were rolled back.");
      }
      summaries.push({ ...result, salesComparison: preview });
    }
    return summaries;
  });
}
