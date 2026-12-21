// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  receivable: { findMany: vi.fn(), updateMany: vi.fn() },
  receivableSnapshot: { upsert: vi.fn() },
}));
vi.mock("@/lib/pharmacy-import-audit", () => ({
  pharmacyImportDb: () => db,
  auditPharmacyImport: async (_user: string, _file: Buffer, _name: string, _options: unknown, work: () => Promise<unknown>) =>
    ({ summaries: await work(), batchId: "fixture" }),
}));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { importPharmacyWorkbookWithHistory } from "@/lib/pharmacy-import";

const file = "jun july aug receivable.xlsx";
const source = "data-files/03-receivable/" + file;
const opts = { onlyKind: "receivable", backfillReceivables: true } as const;

beforeEach(() => {
  vi.clearAllMocks();
  db.receivable.findMany.mockResolvedValue([{ sourceSheet: "Nov", sourceFileName: "Sep Oct Nov Receivable 2026.xlsx", invoiceDate: new Date("2026-10-10") }]);
});

it.skipIf(!existsSync(source))("backfills the three reporting months and their returns with November active", async () => {
  const { summaries } = await importPharmacyWorkbookWithHistory("owner", readFileSync(source), file, opts);
  expect(summaries.map(sheet => sheet.snapshotPeriod).sort()).toEqual(["2026-06", "2026-07", "2026-08"]);
  expect(db.receivable.updateMany).not.toHaveBeenCalled();
  expect(db.receivableSnapshot.upsert).toHaveBeenCalledTimes(3);
  const calls = db.receivableSnapshot.upsert.mock.calls.map(([args]) => args.create);
  for (const [period, returns, collections, paidRows] of [
    ["2026-06", 3390994, 1159458734.97, 1570],
    ["2026-07", 2141700, 1366431538.37, 1838],
    ["2026-08", 6852045.9, 1250005871.74, 1734],
  ] as const) {
    const snapshot = calls.find(row => row.period === period);
    expect(snapshot.userId).toBe("owner");
    expect(snapshot.rows.returns.reduce((sum: number, row: { return_amount: number }) => sum + row.return_amount, 0)).toBeCloseTo(returns, 2);
    expect(snapshot.rows.collections).toHaveLength(paidRows);
    expect(snapshot.rows.collections.reduce((sum: number, row: { amount: number }) => sum + row.amount, 0)).toBeCloseTo(collections, 2);
  }
});

const sepOctNovSource = "data-files/new data files/Sep Oct Nov Receivable 2026.xlsx";
it.skipIf(!existsSync(sepOctNovSource))("stores monthly collections for Sep, Oct and Nov during backfill when Dec is active", async () => {
  db.receivable.findMany.mockResolvedValue(["2025-12-01", "2026-12-01"].map(date => ({
    sourceSheet: "Dec", sourceFileName: "Dec Receivable.xlsx", invoiceDate: new Date(date),
  })));
  const { summaries } = await importPharmacyWorkbookWithHistory("owner", readFileSync(sepOctNovSource), "Sep Oct Nov Receivable 2026.xlsx", opts);
  expect(summaries.map(sheet => sheet.snapshotPeriod).sort()).toEqual(["2026-09", "2026-10", "2026-11"]);
  const calls = db.receivableSnapshot.upsert.mock.calls.map(([args]) => args.create);
  for (const [period, collections, paidRows] of [
    ["2026-09", 1464428529.69, 1946],
    ["2026-10", 1273537588.0, 1898],
    ["2026-11", 1341064280.0, 1846],
  ] as const) {
    const snapshot = calls.find(row => row.period === period);
    expect(snapshot.rows.collections).toHaveLength(paidRows);
    expect(snapshot.rows.collections.reduce((sum: number, row: { amount: number }) => sum + row.amount, 0)).toBeCloseTo(collections, 2);
  }
});

it.skipIf(!existsSync(source))("rejects a backfill that includes the active reporting month", async () => {
  db.receivable.findMany.mockResolvedValue([{ sourceSheet: "August", sourceFileName: "AR 2026.xlsx", invoiceDate: new Date("2026-08-01") }]);
  await expect(importPharmacyWorkbookWithHistory("owner", readFileSync(source), file, opts)).rejects.toThrow("precede the active AR snapshot");
  expect(db.receivableSnapshot.upsert).not.toHaveBeenCalled();
  expect(db.receivable.updateMany).not.toHaveBeenCalled();
});

it.skipIf(!existsSync(source))("rejects combining backfill with active AR replacement", async () => {
  await expect(importPharmacyWorkbookWithHistory("owner", readFileSync(source), file, { ...opts, replaceReceivables: true })).rejects.toThrow("by itself");
  expect(db.receivableSnapshot.upsert).not.toHaveBeenCalled();
  expect(db.receivable.updateMany).not.toHaveBeenCalled();
});
