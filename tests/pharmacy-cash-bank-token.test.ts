// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";

const mocks = vi.hoisted(() => {
  const entryFindMany = vi.fn();
  const reconFindMany = vi.fn();
  const issueFindMany = vi.fn();
  const entryUpdateMany = vi.fn();
  const reconUpdateMany = vi.fn();
  const issueUpdateMany = vi.fn();
  const dbMock = {
    cashBankEntry: { findMany: entryFindMany, updateMany: entryUpdateMany },
    cashBankReconciliation: { findMany: reconFindMany, updateMany: reconUpdateMany },
    cashBankImportIssue: { findMany: issueFindMany, updateMany: issueUpdateMany },
  };
  return { entryFindMany, reconFindMany, issueFindMany, entryUpdateMany, reconUpdateMany, issueUpdateMany, dbMock };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.dbMock }));
vi.mock("@/lib/pharmacy-import-audit", () => ({
  pharmacyImportDb: () => mocks.dbMock,
  auditPharmacyImport: async (
    _userId: string,
    _file: Buffer,
    _fileName: string,
    _opts: unknown,
    work: () => Promise<unknown>,
  ) => ({ summaries: await work(), batchId: "batch-test" }),
}));

import { confirmCashBankImport, previewCashBankImport } from "@/lib/pharmacy-cash-bank";

function makeWorkbookBuffer() {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Date", "Company", "Bank", "Credit", "Debit"],
      [46204, "Mega", "AYA", 1000, 0],
    ]),
    "July",
  );
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.entryUpdateMany.mockResolvedValue({ count: 0 });
  mocks.reconUpdateMany.mockResolvedValue({ count: 0 });
  mocks.issueUpdateMany.mockResolvedValue({ count: 0 });
});

it("invalidates preview tokens when record IDs or updatedAt change even with identical row counts", async () => {
  const buf = makeWorkbookBuffer();
  const t1 = new Date("2026-07-10T01:00:00.000Z");
  const t2 = new Date("2026-07-10T02:00:00.000Z");

  // State A: 1 entry (id-a, t1), 1 recon (r-a, t1), 0 issues
  mocks.entryFindMany
    .mockResolvedValueOnce([{ id: "id-a", importKey: "k1", updatedAt: t1 }])
    .mockResolvedValueOnce([]); // duplicate check
  mocks.reconFindMany.mockResolvedValueOnce([{ id: "r-a", importKey: "rk1", updatedAt: t1 }]);
  mocks.issueFindMany.mockResolvedValueOnce([]);
  const previewA = await previewCashBankImport("owner", buf, "july.xlsx");

  // State B: EXACT SAME COUNTS (1, 1, 0), different entry id (concurrent replacement)
  mocks.entryFindMany
    .mockResolvedValueOnce([{ id: "id-b", importKey: "k1", updatedAt: t1 }])
    .mockResolvedValueOnce([]);
  mocks.reconFindMany.mockResolvedValueOnce([{ id: "r-a", importKey: "rk1", updatedAt: t1 }]);
  mocks.issueFindMany.mockResolvedValueOnce([]);
  const previewB = await previewCashBankImport("owner", buf, "july.xlsx");
  expect(previewB.token).not.toBe(previewA.token);

  // State C: EXACT SAME COUNTS & IDs, different updatedAt
  mocks.entryFindMany
    .mockResolvedValueOnce([{ id: "id-a", importKey: "k1", updatedAt: t2 }])
    .mockResolvedValueOnce([]);
  mocks.reconFindMany.mockResolvedValueOnce([{ id: "r-a", importKey: "rk1", updatedAt: t1 }]);
  mocks.issueFindMany.mockResolvedValueOnce([]);
  const previewC = await previewCashBankImport("owner", buf, "july.xlsx");
  expect(previewC.token).not.toBe(previewA.token);

  // Attempting to confirm previewA against State C must reject with changed-since-preview error
  mocks.entryFindMany.mockResolvedValueOnce([{ id: "id-a", importKey: "k1", updatedAt: t2 }]);
  mocks.reconFindMany.mockResolvedValueOnce([{ id: "r-a", importKey: "rk1", updatedAt: t1 }]);
  mocks.issueFindMany.mockResolvedValueOnce([]);
  await expect(
    confirmCashBankImport("owner", buf, "july.xlsx", "Owner", previewA.token, true),
  ).rejects.toThrow(/changed since preview/i);
  expect(mocks.entryUpdateMany).not.toHaveBeenCalled();
});
