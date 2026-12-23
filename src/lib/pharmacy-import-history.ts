import { z } from "zod";

export const importHistorySchema = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  batchId: z.string().min(1).max(128).optional(),
  kind: z.enum(["all", "created", "updated", "removed", "restored"]).default("all"),
  q: z.string().trim().max(200).default(""),
});

export const IMPORT_ENTITIES: Record<string, string> = {
  supplier: "Supplier master", pharma_product: "Product master", purchase_order: "Purchase order",
  purchase_invoice: "Purchase invoice", stock_snapshot: "Stock snapshot", receivable: "Receivable",
  sales_line: "Sales line", stock_movement: "Stock movement", expiry_lot: "Expiry lot",
  stock_return: "Stock return", store_in_lot: "Store-in batch",
  cash_bank_entry: "Cash & Bank entry",
  cash_bank_reconciliation: "Cash & Bank reconciliation",
  cash_bank_import_issue: "Cash & Bank import issue",
};

export function importFieldLabel(value: string) {
  return value.replaceAll("_", " ").replace(/^./, c => c.toUpperCase());
}
export function importValue(value: unknown): string {
  if (value == null) return "—";
  if (typeof value === "number") return value.toLocaleString("en-US", { maximumSignificantDigits: 21 });
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
