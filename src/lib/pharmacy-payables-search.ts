import { Prisma } from "@/generated/prisma/client";

export function filterPayableSuppliers<T extends { supplier: string }>(suppliers: T[], search: string): T[] {
  const term = search.toLowerCase();
  return term ? suppliers.filter(row => row.supplier.toLowerCase().includes(term)) : suppliers;
}

export function payableQueueSearch(search: string): Prisma.Sql {
  if (!search) return Prisma.empty;
  const escaped = search.replace(/[\\%_]/g, "\\$&");
  return Prisma.sql`AND CONCAT_WS(' ', COALESCE(supplier_name, ''), invoice_number, COALESCE(po_number, '')) ILIKE ${`%${escaped}%`}`;
}
