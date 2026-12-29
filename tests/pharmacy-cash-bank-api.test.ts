// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import * as XLSX from "xlsx";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  limit: vi.fn(),
  bump: vi.fn(),
  publish: vi.fn(),
  preview: vi.fn(),
  confirm: vi.fn(),
  entryFindMany: vi.fn(),
  entryCount: vi.fn(),
  reconFindMany: vi.fn(),
  reconCount: vi.fn(),
  issueFindMany: vi.fn(),
  issueCount: vi.fn(),
  loadStatement: vi.fn(),
  cached: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/lib/upstash", () => ({
  checkRateLimit: mocks.limit,
  bumpCacheVersion: mocks.bump,
  publishEvent: mocks.publish,
  cached: mocks.cached,
}));
vi.mock("@/lib/pharmacy-cash-bank", () => ({
  previewCashBankImport: mocks.preview,
  confirmCashBankImport: mocks.confirm,
}));
vi.mock("@/lib/pharmacy-cash-bank-statement", () => ({
  loadCashBankStatement: mocks.loadStatement,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    cashBankEntry: { findMany: mocks.entryFindMany, count: mocks.entryCount },
    cashBankReconciliation: { findMany: mocks.reconFindMany, count: mocks.reconCount },
    cashBankImportIssue: { findMany: mocks.issueFindMany, count: mocks.issueCount },
  },
}));

import { POST as importPost } from "@/app/api/pharmacy/cash-bank/import/route";
import { GET as dataGet } from "@/app/api/pharmacy/cash-bank/route";
import { GET as exportGet } from "@/app/api/pharmacy/cash-bank/export/route";
import { GET as statementGet } from "@/app/api/pharmacy/cash-bank/statement/route";
import { ImportSourceError } from "@/lib/pharmacy-source-policy";
import { buildCashBankFilters } from "@/lib/pharmacy-cash-bank-query";

function makeUpload(mode: string, extra?: Record<string, string>) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["Date", "Company", "Bank", "Credit", "Debit"]]), "June");
  const body = new FormData();
  body.set("mode", mode);
  body.set("file", new File([XLSX.write(wb, { type: "buffer", bookType: "xlsx" })], "june.xlsx"));
  for (const [k, v] of Object.entries(extra ?? {})) body.set(k, v);
  return new NextRequest("http://localhost/api/pharmacy/cash-bank/import", { method: "POST", body });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "owner", name: "Owner", email: "o@example.com" } });
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.bump.mockResolvedValue(undefined);
  mocks.publish.mockResolvedValue(undefined);
  mocks.cached.mockImplementation(async (_ns: string, _uid: string, _key: string, _ttl: number, fn: () => Promise<unknown>) => ({
    data: await fn(),
    hit: false,
  }));
  mocks.entryFindMany.mockResolvedValue([]);
  mocks.entryCount.mockResolvedValue(0);
  mocks.reconFindMany.mockResolvedValue([]);
  mocks.reconCount.mockResolvedValue(0);
  mocks.issueFindMany.mockResolvedValue([]);
  mocks.issueCount.mockResolvedValue(0);
});

it("requires authentication across import, query, and export routes", async () => {
  mocks.session.mockResolvedValue(null);
  expect((await importPost(makeUpload("preview"))).status).toBe(401);
  expect((await dataGet(new NextRequest("http://localhost/api/pharmacy/cash-bank"))).status).toBe(401);
  expect((await exportGet(new NextRequest("http://localhost/api/pharmacy/cash-bank/export"))).status).toBe(401);
  expect((await statementGet(new NextRequest("http://localhost/api/pharmacy/cash-bank/statement"))).status).toBe(401);
  expect(mocks.limit).not.toHaveBeenCalled();
});

it("rate-limits imports and handles preview, stale token 409, and confirm with cache refresh", async () => {
  mocks.limit.mockResolvedValueOnce({ ok: false });
  expect((await importPost(makeUpload("preview"))).status).toBe(429);

  mocks.preview.mockResolvedValueOnce({ period: "2026-06", entryCount: 10, token: "tok-1" });
  const prevRes = await importPost(makeUpload("preview"));
  expect(prevRes.status).toBe(200);
  expect(await prevRes.json()).toMatchObject({ saved: false, period: "2026-06", token: "tok-1" });
  expect(mocks.bump).not.toHaveBeenCalled();

  mocks.confirm.mockRejectedValueOnce(new ImportSourceError("Existing Cash & Bank data changed since preview."));
  expect((await importPost(makeUpload("confirm", { token: "stale" }))).status).toBe(409);
  expect(mocks.bump).not.toHaveBeenCalled();

  mocks.confirm.mockResolvedValueOnce({
    batchId: "b1",
    summaries: [{ kind: "unknown", sheetName: "June", created: 10, updated: 0, skipped: 0, errors: [] }],
  });
  const okRes = await importPost(makeUpload("confirm", { token: "tok-1", replaceMonth: "true" }));
  expect(okRes.status).toBe(200);
  expect(await okRes.json()).toMatchObject({ saved: true, batchId: "b1", created: 10 });
  expect(mocks.confirm).toHaveBeenCalledWith(
    "owner",
    expect.any(Buffer),
    "june.xlsx",
    "Owner",
    "tok-1",
    true,
  );
  expect(mocks.bump).toHaveBeenCalledWith("pharmacy", "owner");
  expect(mocks.publish).toHaveBeenCalledWith("owner", "pharmacy");
});

it("filters transactions and exports a valid .xlsx workbook", async () => {
  mocks.entryCount.mockResolvedValueOnce(1);
  mocks.entryFindMany
    .mockResolvedValueOnce([{ period: "2026-06" }])
    .mockResolvedValueOnce([{ accountRaw: "AYA" }])
    .mockResolvedValueOnce([{ companyRaw: "Mega" }])
    .mockResolvedValueOnce([
      {
        id: "e1",
        period: "2026-06",
        entryDate: new Date("2026-06-05T00:00:00Z"),
        companyRaw: "Mega",
        voucherNo: "V1",
        pharmacyName: "Shop",
        customerName: "Cust",
        accountRaw: "AYA",
        remark: "Test",
        opening: null,
        credit: 1000,
        debit: null,
        bankCharge: null,
        debitTotal: 0,
        runningBalance: null,
        sourceFileName: "june.xlsx",
        sourceSheet: "June",
        sourceRowNumber: 5,
      },
    ]);

  const res = await dataGet(
    new NextRequest("http://localhost/api/pharmacy/cash-bank?tab=transactions&range=day&from=2026-06-05&account=AYA&page=1&limit=25"),
  );
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({
    total: 1,
    periods: ["2026-06"],
    counts: { entries: 1, reconciliations: 0, issues: 0 },
  });
  expect(body.rows[0]).toMatchObject({ entryDate: "2026-06-05", accountRaw: "AYA", sourceRowNumber: 5 });

  mocks.entryFindMany.mockResolvedValueOnce([]);
  const expRes = await exportGet(new NextRequest("http://localhost/api/pharmacy/cash-bank/export?range=day&from=2026-06-05"));
  expect(expRes.status).toBe(200);
  expect(expRes.headers.get("content-type")).toContain("spreadsheetml.sheet");
  const wb = XLSX.read(Buffer.from(await expRes.arrayBuffer()), { type: "buffer" });
  expect(wb.SheetNames).toEqual([
    "Cash Flow Statement",
    "Transactions",
    "COA Reconciliation",
    "Import Issues",
  ]);
});

it("serves cash flow statement and applies flowCategory drill-down filter", async () => {
  mocks.loadStatement.mockResolvedValueOnce({
    periods: ["2026-08"],
    filters: { accounts: ["AYA"], companies: ["Mega"] },
    counts: { entries: 2613, reconciliations: 21, issues: 2 },
    scope: { range: "month", period: "2026-08", from: null, to: null, account: null, company: null, label: "2026-08" },
    statement: { openingBalance: 1197067602.27, closingBalance: 1333005871.71 },
    tally: { arCollections: { available: false }, apPayments: { available: false } },
  });

  const stmtRes = await statementGet(
    new NextRequest("http://localhost/api/pharmacy/cash-bank/statement?range=month&period=2026-08"),
  );
  expect(stmtRes.status).toBe(200);
  expect(stmtRes.headers.get("X-Cache")).toBe("MISS");
  expect(await stmtRes.json()).toMatchObject({
    scope: { period: "2026-08" },
    statement: { openingBalance: 1197067602.27 },
  });
  expect(mocks.loadStatement).toHaveBeenCalledWith(
    "owner",
    expect.objectContaining({ range: "month", period: "2026-08" }),
  );

  const drillRes = await dataGet(
    new NextRequest(
      "http://localhost/api/pharmacy/cash-bank?tab=transactions&range=month&period=2026-08&flowCategory=customer_receipts&companies=Dr.reddy,Dr.Reddy",
    ),
  );
  expect(drillRes.status).toBe(200);
  const countCall = mocks.entryCount.mock.calls.at(-1)?.[0];
  expect(countCall?.where?.AND).toBeDefined();
});

it("filters reconciliation and issues by covered YYYY-MM periods on custom date ranges", () => {
  const midMonth = buildCashBankFilters("owner", {
    tab: "reconciliation",
    range: "custom",
    from: "2026-10-01",
    to: "2026-10-16",
    q: "",
    page: 1,
    limit: 25,
  });
  expect(midMonth.reconWhere.period).toBe("2026-10");
  expect(midMonth.reconWhere.reconcileDate).toBeUndefined();
  expect(midMonth.issueWhere.period).toBe("2026-10");

  const crossMonth = buildCashBankFilters("owner", {
    tab: "reconciliation",
    range: "custom",
    from: "2026-08-15",
    to: "2026-09-10",
    q: "",
    page: 1,
    limit: 25,
  });
  expect(crossMonth.reconWhere.period).toEqual({ gte: "2026-08", lte: "2026-09" });
  expect(crossMonth.issueWhere.period).toEqual({ gte: "2026-08", lte: "2026-09" });
});
