// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  raw: vi.fn(),
  typed: vi.fn(),
  cached: vi.fn(),
  apSnapshot: vi.fn(),
  target: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: mocks.raw,
    $queryRawTyped: mocks.typed,
    periodTarget: { findFirst: mocks.target },
    receivable: { groupBy: async () => [] },
    purchasePayableSnapshot: { findFirst: mocks.apSnapshot },
  },
}));
vi.mock("@/lib/upstash", () => ({ cached: mocks.cached }));
vi.mock("@/generated/prisma/sql", () => Object.fromEntries([
  "pharmacyCompanySales", "pharmacyOverviewTotals", "pharmacyOpenArSummary", "pharmacyOpenApSummary",
  "pharmacyMonthlyCollections", "pharmacyMonthlyPurchases", "pharmacyMonthlySales",
  "pharmacyTeamCollected", "pharmacyTeamOutstanding", "pharmacyTeamAreas",
].map(kind => [kind, (...args: unknown[]) => ({ kind, args })])));

import { arSnapshotCollectionRows } from "@/lib/pharmacy-ar-snapshot";
import { GET as overview } from "@/app/api/pharmacy/overview/route";
import { GET as team } from "@/app/api/pharmacy/team/route";
import { kpiSourcesQuery, parseKpiSourceParams } from "@/lib/pharmacy-kpi-sources";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.session.mockResolvedValue({ user: { id: "owner" } });
  mocks.cached.mockImplementation(async (_scope, _user, _key, _ttl, work) => ({ data: await work(), hit: false }));
  mocks.target.mockResolvedValue(null);
  mocks.apSnapshot.mockResolvedValue(null);
  mocks.typed.mockImplementation(async ({ kind }) => {
    if (kind === "pharmacyOverviewTotals") return [{ sales: 100, salesLines: 1, collected: 0, collectionInvoices: 0, purchased: 50, purchaseInvoices: 1, collectionByBank: [] }];
    return [];
  });
});

it("extracts paid collection rows with date, bank, salesperson and net amount fallback", () => {
  const rows = arSnapshotCollectionRows([
    { companyName: "Zifam", bank: "KBZ", salesperson: "Aung", paidDate: new Date("2026-06-15T00:00:00Z"), netAmount: 1200, amount: 1500 },
    { companyName: "Mega", bank: "Cash", salesperson: null, paidDate: new Date("2026-06-20T00:00:00Z"), netAmount: null, amount: 800 },
    { companyName: "Alvor", bank: null, salesperson: "Su", paidDate: null, netAmount: 500, amount: 500 },
  ]);
  expect(rows).toEqual([
    { company_name: "Zifam", bank: "KBZ", salesperson: "Aung", paid_date: "2026-06-15", amount: 1200 },
    { company_name: "Mega", bank: "Cash", salesperson: null, paid_date: "2026-06-20", amount: 800 },
  ]);
});

it("reads historical collections, bank breakdown and cashflow from saved AR snapshots on CEO Overview", async () => {
  mocks.raw.mockImplementation(async (query: { text: string }) => {
    if (query.text.includes('AS "snapshotCount"')) {
      expect(query.text).toContain("rows->'collections'");
      expect(query.text).toContain("NOT EXISTS");
      return [{
        snapshotCount: 6,
        collected: 1_159_458_735,
        invoices: 1570,
        collectionByBank: [
          { bank: "KBZ", amount: 900_000_000, invoices: 1100 },
          { bank: "Cash", amount: 259_458_735, invoices: 470 },
        ],
        monthly: [{ month: "2026-06", total: 1_159_458_735 }],
      }];
    }
    return [{ snapshotFound: 0, sourceFile: null, sheetName: null, rows: [] }];
  });

  const res = await overview(new NextRequest("http://localhost/api/pharmacy/overview?period=month&year=2026&month=6"));
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.collection).toMatchObject({ total: 1_159_458_735, invoices: 1570 });
  expect(data.cash.net).toBe(1_159_458_735 - 50);
  expect(data.collectionByBank).toEqual([
    { bank: "KBZ", amount: 900_000_000, count: 1100 },
    { bank: "Cash", amount: 259_458_735, count: 470 },
  ]);
  expect(data.cashflow.find((row: { month: string }) => row.month === "2026-06")?.collection).toBe(1_159_458_735);
});

it("reads historical salesperson collections from saved AR snapshots on Team KPI", async () => {
  mocks.raw.mockResolvedValueOnce([{
    snapshotCount: 6,
    rows: [{ salesperson: "Aung", collected: 500_000, paidCount: 12 }],
  }]);
  const res = await team(new NextRequest("http://localhost/api/pharmacy/team?period=month&year=2026&month=6"));
  expect(res.status).toBe(200);
  const data = await res.json();
  expect(data.bySalesperson).toEqual([
    { salesperson: "Aung", collected: 500_000, paidCount: 12, outstanding: 0, overdue: 0, openCount: 0, collectionRate: 100 },
  ]);
});

it("deduplicates snapshot collections with live receivables in KPI sources", () => {
  const input = parseKpiSourceParams(new URLSearchParams("metric=collection&period=month&year=2026&month=6"), new Date("2026-12-18"));
  const query = kpiSourcesQuery("owner", input);
  expect(query.text).toContain("rows->'collections'");
  expect(query.text).toContain("NOT EXISTS");
});
