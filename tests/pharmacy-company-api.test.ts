// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ session: vi.fn(), raw: vi.fn(), queryRaw: vi.fn(), target: vi.fn(), cached: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRawTyped: mocks.raw, $queryRaw: mocks.queryRaw, purchasePayableSnapshot: { findFirst: async () => null }, periodTarget: { findFirst: mocks.target }, receivable: { groupBy: async () => [] } } }));
vi.mock("@/lib/upstash", () => ({ cached: mocks.cached }));
vi.mock("@/generated/prisma/sql", () => Object.fromEntries([
  "pharmacyCompanies", "pharmacyCompanySales", "pharmacySalesAnalysis", "pharmacyOverviewTotals", "pharmacyOpenArSummary", "pharmacyOpenApSummary", "pharmacyMonthlyCollections", "pharmacyMonthlyPurchases", "pharmacyMonthlySales",
].map(kind => [kind, (...args: unknown[]) => ({ kind, args })])));
import { GET as overview } from "@/app/api/pharmacy/overview/route";
import { GET as sales } from "@/app/api/pharmacy/sales-analysis/route";
import { GET as companies } from "@/app/api/pharmacy/companies/route";
import master from "@/lib/pharmacy-company-master.json";
const req = (path: string) => new NextRequest(`http://localhost/api/pharmacy/${path}`);
beforeEach(() => {
  mocks.session.mockResolvedValue({ user: { id: "owner" } });
  mocks.cached.mockImplementation(async (_scope, _user, _key, _ttl, work) => ({ data: await work(), hit: false }));
  mocks.target.mockResolvedValue({ targetSalesAmount: 1000 });
  mocks.queryRaw.mockResolvedValue([]);
  mocks.raw.mockImplementation(async ({ kind }) => {
    if (kind === "pharmacyCompanies") return [{ company: "other" }, { company: "unknown" }, { company: "zifam" }];
    if (kind === "pharmacyCompanySales") return [{ company: "zifam", total: 175 }];
    if (kind === "pharmacyOverviewTotals") return [{ sales: 175, salesLines: 3, collected: 100, purchased: 70, stockValue: 100, stockSkus: 1, collectionByBank: [{ bank: "Bank A", amount: 100, invoices: 1 }] }];
    if (kind === "pharmacySalesAnalysis") return [{ kind: "total", amount: 175, qty: 17, lines: 3 }, { kind: "company", key: "zifam", amount: 175, qty: 17, lines: 3 }];
    return [];
  });
});
it.each([overview, sales, companies])("requires a session before querying company data", async handler => {
  mocks.session.mockResolvedValue(null);
  expect((await handler(req("overview?company=zifam"))).status).toBe(401);
  expect(mocks.raw).not.toHaveBeenCalled();
});
it("returns date-independent, uncapped company options", async () => {
  const data = await (await companies(req("companies"))).json();
  expect(data.companies.filter((c: { mapped: boolean }) => c.mapped)).toHaveLength(18);
  expect(data.companies.map((c: { value: string }) => c.value)).toEqual(expect.arrayContaining(master.map(c => c.key)));
  expect(data.companies.slice(-2)).toEqual([{ value: "other", label: "Other", mapped: false }, { value: "unknown", label: "Unknown", mapped: false }]);
  expect(mocks.raw.mock.calls[0][0].args).toEqual(["owner"]);
});
it("passes one canonical company and owner to every overview read and suppresses workspace targets", async () => {
  const data = await (await overview(req("overview?company=NOVA&period=month&year=2026&month=8"))).json();
  expect(data.company).toBe("zifam");
  expect(data.targetScope).toBe("unavailable");
  expect(data.sales).toMatchObject({ total: 175, target: null });
  expect(data.targets).toEqual({ sales: null, collection: null, expense: null, arLimit: null, apLimit: null });
  expect(mocks.target).not.toHaveBeenCalled();
  for (const [query] of mocks.raw.mock.calls) {
    expect(query.args).toContain("owner");
    expect(query.args.at(-1)).toBe("zifam");
  }
});
it("preserves workspace targets for All Companies and separates cache keys", async () => {
  const all = await (await overview(req("overview?period=month&year=2026&month=8"))).json();
  expect(all.sales.target).toBe(1000);
  await overview(req("overview?period=month&year=2026&month=8&company=other"));
  expect(mocks.cached.mock.calls[0][2]).not.toBe(mocks.cached.mock.calls[1][2]);
});
it("filters sales server-side and returns the grouped company label", async () => {
  mocks.queryRaw.mockResolvedValueOnce([{ company: "zifam", amount: 25, count: BigInt(2) }]);
  const result = await (await sales(req("sales-analysis?company=ZIFAM-ERA&limit=10"))).json();
  expect(result.company).toBe("zifam");
  expect(result.totals).toMatchObject({ amount: 175, returnAmount: 25, returnCount: 2, netAmount: 150 });
  expect(result.byCompany[0]).toMatchObject({ key: "Zifam", amount: 175, returnAmount: 25, netAmount: 150 });
  expect(mocks.raw.mock.calls[0][0].args.slice(-2)).toEqual(["zifam", "{}"]);
});

it("selects return snapshots by complete reporting month", async () => {
  await sales(req("sales-analysis?period=month&year=2026&month=10&company=Zifam"));
  const [query] = mocks.queryRaw.mock.calls[0];
  expect(query.text).toContain("FROM receivable_snapshot");
  expect(query.text).toContain("snapshot.rows->'returns'");
  expect(query.text).toContain("INTERVAL '1 month'");
  expect(query.text).not.toContain("return_date");
  expect(query.values).toEqual(expect.arrayContaining([
    "owner", "zifam", new Date("2026-10-01"), new Date("2026-11-01"),
  ]));
});
it.each([overview, sales])("rejects an invalid company before running aggregates", async handler => {
  expect((await handler(req(`overview?company=${"x".repeat(201)}`))).status).toBe(400);
  expect(mocks.raw).not.toHaveBeenCalled();
});

it("deduplicates aliases into main company options and marks unresolved names", async () => {
  mocks.raw.mockResolvedValue([{ company: "Dr Reddy" }, { company: "Dr.Reddy" }, { company: "USV" }, { company: "Hetero" }, { company: "NNMM" }, { company: "Ever" }]);
  const data = await (await companies(req("companies"))).json();
  expect(data.companies).toHaveLength(19);
  expect(data.companies.filter((c: { value: string }) => c.value === "hero")).toHaveLength(1);
  expect(data.companies.at(-1)).toEqual({ value: "ever", label: "Ever", mapped: false });
});

it("returns every master company even before any records are imported", async () => {
  mocks.raw.mockResolvedValue([]);
  const data = await (await companies(req("companies"))).json();
  expect(data.companies).toHaveLength(18);
  expect(data.companies.every((c: { mapped: boolean }) => c.mapped)).toBe(true);
});

it("shows every master company, including inactive companies, without inventing health",async()=>{
 const data=await(await overview(req("overview?period=month&year=2026&month=8"))).json();
 expect(data.companyHealth).toHaveLength(18);
 expect(data.companyHealth.map((row:{company:string})=>row.company)).toEqual(expect.arrayContaining(master.map(row=>row.label)));
 for(const name of ["Ashro","Maharloka","Roasis","ABC"]) expect(data.companyHealth.find((row:{company:string})=>row.company===name)).toMatchObject({hasActivity:false,sales:0,prevSales:0,arOverdue:0,momPct:null});
 expect(data.companyHealth.find((row:{company:string})=>row.company==="Zifam").hasActivity).toBe(true);
 const selected=await(await overview(req("overview?company=zifam"))).json();
 expect(selected.companyHealth).toHaveLength(1);expect(selected.companyHealth[0].company).toBe("Zifam");
});
