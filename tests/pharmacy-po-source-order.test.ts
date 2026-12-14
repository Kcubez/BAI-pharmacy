// @vitest-environment node
import { expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  purchaseOrder: { findMany: vi.fn(), createMany: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
}));
vi.mock("@/lib/pharmacy-import-audit", () => ({
  pharmacyImportDb: () => db,
  importWrite: (work: () => unknown) => work(),
}));

import { importPOSheet } from "@/lib/pharmacy-import";

it.each([["June", "August"], ["August", "June"]])(
  "keeps the August PO values when files arrive as %s then %s",
  async (...months) => {
    const records: Array<{ id: string; importKey: string; sourceFileName: string; deletedAt: null }> = [];
    db.purchaseOrder.findMany.mockImplementation(async () => records.map(row => ({ ...row })));
    db.purchaseOrder.createMany.mockImplementation(async ({ data }) => {
      for (const row of data) records.push({ ...row, id: String(records.length), deletedAt: null });
      return { count: data.length };
    });
    db.purchaseOrder.update.mockImplementation(async ({ where, data }) =>
      Object.assign(records.find(row => row.id === where.id)!, data)
    );

    for (const month of months) {
      await importPOSheet("fixture", {
        sheetName: `${month} PO`,
        titleHint: "",
        rows: [{
          "PO Number": "PO-1",
          "Item Code": 0,
          "Item Name": "Drug A",
          Status: month === "August" ? "Received" : "Pending",
          "Quantity Ordered": month === "August" ? 20 : 10,
          "Quantity Delivered": month === "August" ? 20 : null,
        }],
      }, `${month} Purchase Order And Invoice2026.xlsx`, { overwrite: true });
    }
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      sourceFileName: "August Purchase Order And Invoice2026.xlsx",
      sourceStatus: "Received",
      qtyOrdered: 20,
      qtyDelivered: 20,
    });
  },
);
