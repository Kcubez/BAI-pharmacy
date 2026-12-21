import * as XLSX from "xlsx";
import { parseExcelDate } from "@/lib/demand-parser";
import { makeRowAccessor, normalizeName } from "@/lib/text-normalize";

export type MegaMapping = { invoiceKey: string; voucherName: string; originalName: string };
export type MegaSale = { saleDate: Date | null; refNo: string | null; customerName: string | null };

function invoiceKey(date: Date, ref: string) {
  return date.toISOString().slice(0, 10) + "|" + ref.trim();
}

export function parseMegaMapping(workbook: XLSX.WorkBook) {
  const entries = new Map<string, MegaMapping>();
  const conflicts = new Set<string>();
  let blank = 0;
  const invalid: string[] = [];
  for (const sheet of workbook.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[sheet]);
    for (const row of rows) {
      const get = makeRowAccessor(row);
      const ref = String(get("order no", "invoice no") ?? "").trim();
      const original = get("original name");
      if (!ref && (!original || normalizeName(get("order date")) === "total")) continue;
      if (!String(original ?? "").trim()) { blank++; continue; }
      const date = parseExcelDate(get("order date"));
      const voucher = get("customer name");
      if (!date || !Number.isFinite(date.getTime()) || !/^\d+$/.test(ref) ||
          typeof voucher !== "string" || !voucher.trim() ||
          typeof original !== "string" || !/\p{L}/u.test(original)) {
        invalid.push(sheet + " row " + (Number(row.__rowNum__) + 1));
        continue;
      }
      const key = invoiceKey(date, ref);
      const previous = entries.get(key);
      if (previous && (normalizeName(previous.originalName) !== normalizeName(original) ||
          normalizeName(previous.voucherName) !== normalizeName(voucher))) conflicts.add(key);
      entries.set(key, { invoiceKey: key, voucherName: voucher.trim(), originalName: original.trim() });
    }
  }
  for (const key of conflicts) entries.delete(key);
  return { mappings: [...entries.values()], conflicts: [...conflicts], blank, invalid };
}

export function megaCustomers(sales: MegaSale[], mappings: MegaMapping[]) {
  const lookup = new Map(mappings.map(m => [m.invoiceKey, m]));
  return sales.map(({ saleDate, refNo, customerName }) => {
    const key = saleDate && refNo ? invoiceKey(saleDate, refNo) : "";
    const m = lookup.get(key);
    const matched = m && [m.originalName, m.voucherName].some(name => normalizeName(name) === normalizeName(customerName));
    return {
      date: saleDate?.toISOString().slice(0, 10), refNo, customerName,
      voucherName: matched ? m.voucherName : null,
      originalName: matched ? m.originalName : null,
    };
  });
}
