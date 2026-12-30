// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import { confirmSales, previewSales, planSales, splitSales } from "@/lib/consolidated-sales";

const path = "data-files/99-do-not-upload/Sale By Details 2026(I Stock,Mega,Zifam).xlsx";
it.skipIf(!existsSync(path))("partitions the original workbook and reconciles each month", () => {
  const groups = splitSales(readFileSync(path), "owner");
  const plans = planSales(groups, []);
  const november = "data-files/99-do-not-upload/November 2026 sales by items detail (partial).xlsx";
  if (existsSync(november)) {
    const partial = splitSales(readFileSync(november), "owner");
    const stored = [...partial.values()].flatMap(group => group.rows.map(r => ({
      ...r, sourceSheet: group.sheet, deletedAt: null,
    })));
    expect(planSales(groups, stored).filter(p => p.preview.month === "2026-11")
      .map(p => p.preview.status)).toEqual(["Unchanged", "Unchanged", "Unchanged"]);
  }
  expect(plans).toHaveLength(33);
  expect(plans.reduce((n,p) => n+p.preview.count, 0)).toBe(33443);
  expect(plans.every(p => p.preview.status === "New")).toBe(true);
  for (const [id, group] of groups) {
    expect(group.rows.every(r => id === r.channel + ":" + r.saleDate?.toISOString().slice(0,7))).toBe(true);
  }
  expect(plans.find(p => p.preview.id === "MEGA:2026-11")?.preview.to).toBe("2026-11-13");
  expect(plans.find(p => p.preview.id === "ISTOCK:2026-11")?.preview.to).toBe("2026-11-20");
}, 30000);

function workbook() {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Order Date","Invoice No","Item Code","Item Name","Customer Name","Amount","Confirmed Qty"],
    [46174,1,"A","One","Customer",100,1],
    [46180,2,"B","Two","Customer",200,2],
    [46204,3,"C","Three","Customer",300,3],
  ]), "Mega");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}

it("skips identical records, locks monthly sources and appends only verified extensions", () => {
  const groups = splitSales(workbook(), "owner");
  const [a,b] = groups.get("MEGA:2026-06")!.rows.map(r => ({ ...r, deletedAt: null, sourceSheet: "Multi-month: Mega 2026-06" }));
  expect(planSales(groups,[a,b])[0].preview.status).toBe("Unchanged");
  expect(planSales(groups,[{ ...a, sourceSheet: "Mega" }])[0].preview.eligible).toBe(false);
  const update = planSales(groups,[a])[0];
  expect(update.preview).toMatchObject({ status: "Update", before: 100, after: 300, difference: 200 });
  expect(update.additions.map(r => r.refNo)).toEqual(["2"]);
  expect(planSales(groups,[{ ...a, amount: 99 }])[0].preview.status).toBe("Changed previous lines");
  expect(planSales(groups,[{ ...b, importKey: "missing" }])[0].preview.status).toBe("Missing previous lines");
  expect(planSales(groups,[{ ...a, deletedAt: new Date() }])[0].preview.eligible).toBe(false);
});

const mocks = vi.hoisted(() => ({ findMany: vi.fn(), write: vi.fn() }));
vi.mock("@/lib/pharmacy-import-audit", () => ({
  pharmacyImportDb: () => ({ salesLine: { findMany: mocks.findMany } }),
  auditPharmacyImport: async (_id: string, _file: Buffer, _name: string, _options: unknown, work: () => Promise<unknown>) =>
    ({ batchId: "test", summaries: await work() }),
}));
vi.mock("@/lib/pharmacy-import", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/pharmacy-import")>(),
  importSalesRows: mocks.write,
}));

it("rechecks the preview and writes only the selected month, failing on a partial write", async () => {
  const file = workbook();
  mocks.findMany.mockResolvedValue([]);
  const preview = await previewSales("owner", file);
  const save = () => confirmSales("owner", file, "sales.xlsx", "Owner", preview.token, ["MEGA:2026-07"]);
  const july = splitSales(file,"owner").get("MEGA:2026-07")!.rows[0];
  mocks.findMany.mockResolvedValueOnce([{ ...july, sourceSheet: "Mega", deletedAt: null }]);
  await expect(save()).rejects.toThrow("Preview again");
  expect(mocks.write).not.toHaveBeenCalled();
  mocks.write.mockResolvedValueOnce({ created: 0, errors: [] });
  await expect(save()).rejects.toThrow("rolled back");
  mocks.write.mockResolvedValueOnce({ created: 1, errors: [] });
  const result = await save();
  expect(mocks.write).toHaveBeenLastCalledWith("owner","Multi-month: Mega 2026-07","sales.xlsx","MEGA",[july]);
  expect(result.summaries).toMatchObject([{ salesComparison: { before: 0, after: 300, difference: 300 } }]);
});

it("requires explicit monthly approval and never writes old lines or accepts a modified quantity", async () => {
  const file = workbook();
  const [a,b] = splitSales(file,"owner").get("MEGA:2026-06")!.rows;
  const old = { ...a, sourceSheet: "Mega", deletedAt: null };
  mocks.findMany.mockResolvedValue([old]);
  mocks.write.mockClear();
  const preview = await previewSales("owner", file);
  const ids = ["MEGA:2026-06"];
  const save = (approval: string[]) => confirmSales("owner",file,"sales.xlsx","Owner",preview.token,ids,approval);
  expect(preview.rows[0]).toMatchObject({ upgrade: true, eligible: false, newLines: [{ invoice: "2", amount: 200 }] });
  await expect(save([])).rejects.toThrow("approve");
  await expect(save(["MEGA:2026-07"])).rejects.toThrow("approve");
  mocks.findMany.mockResolvedValueOnce([{ ...old, saleQty: 12 }]);
  await expect(save(ids)).rejects.toThrow();
  expect(mocks.write).not.toHaveBeenCalled();
  mocks.write.mockResolvedValueOnce({ created: 1, errors: [] });
  await save(ids);
  expect(mocks.write).toHaveBeenCalledWith("owner","Multi-month: Mega 2026-06","sales.xlsx","MEGA",[b]);
  const later = { ...b, sourceSheet: "Mega", deletedAt: null };
  expect(planSales(splitSales(file,"owner"),[later])[0].preview.status).toBe("Protected monthly source");
});
