// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
const mocks=vi.hoisted(()=>({session:vi.fn(),raw:vi.fn(), snapshot:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:mocks.session}}}));
vi.mock("@/lib/prisma",()=>({prisma:{$queryRaw:mocks.raw, purchasePayableSnapshot: {findFirst:mocks.snapshot}}}));
import {GET} from "@/app/api/pharmacy/payables/route";
import { GET as exportPayables } from "@/app/api/pharmacy/payables/export/route";
import * as XLSX from "xlsx";
const req=(view="settled")=>new NextRequest(`http://localhost/api/pharmacy/payables?view=${view}&company=NOVA&period=month&year=2026&month=8&page=2&limit=10`);
beforeEach(()=>{mocks.session.mockResolvedValue({user:{id:"owner"}});mocks.raw.mockResolvedValue([]);mocks.snapshot.mockResolvedValue(null);});
it("retains paid dates and unknown dates in an owner/company/invoice-period scoped queue",async()=>{
 mocks.raw.mockImplementation(async q=>q.text.includes('AS count')?[{count:BigInt(12)}]:[{id:"paid",paidDate:"2026-08-20",amount:100},{id:"unknown",paidDate:null,amount:50}]);
 const response=await GET(req()),data=await response.json();expect(response.status).toBe(200);
 expect(data).toMatchObject({page:2,limit:10,total:12});expect(data).not.toHaveProperty("totals");
 expect(data.rows[1].paidDate).toBeNull();
 for(const [q]of mocks.raw.mock.calls){expect(q.values).toContain("owner");expect(q.values).toContain("zifam");expect(q.text).toContain("status='paid'");expect(q.text).toContain("deleted_at IS NULL");expect(q.text).toContain("invoice_date>=");}
 expect(mocks.raw.mock.calls[0][0].values.slice(-2)).toEqual([10,10]);
});
it("rejects an invalid view before querying invoices",async()=>{expect((await GET(req("invalid"))).status).toBe(400);expect(mocks.raw).not.toHaveBeenCalled();});
it("requires authentication for settlement history",async()=>{mocks.session.mockResolvedValue(null);expect((await GET(req())).status).toBe(401);expect(mocks.raw).not.toHaveBeenCalled();});

it("scopes historical payables by invoice and settlement date", async () => {
  const request = new NextRequest(req("open").url + "&asOf=2026-08-31");
  const response = await GET(request);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ asOf: "2026-08-31", historical: true, reviewCount: 0 });
  const queries = mocks.raw.mock.calls.map(([query]) => query);
  const balances = queries.find(query => query.text.includes("AS outstanding"));
  expect(balances.values).toContain("2026-08-31");
  expect(balances.text).toContain("invoice_date::date <=");
  expect(balances.text).toContain("paid_date::date >");
  expect(balances.text).toContain("status IN ('unpaid', 'overdue')");
  expect(queries.some(query => query.text.includes("status = 'partial'"))).toBe(true);
});

it("rejects an invalid cutoff before querying open payables", async () => {
  const request = new NextRequest(req("open").url + "&asOf=2026-02-30");
  expect((await GET(request)).status).toBe(400);
  expect(mocks.raw).not.toHaveBeenCalled();
});

it.each(["aLvOr", "INV-42", "PO-17", "100%_"])(
  "exports dashboard totals and preserves payment queue search for %s",
  async search => {
    const suppliers = [
      { supplier: "Alvor", outstanding: 120, overdue: 80, dueSoon: 40, discountAtRisk: 4, invoices: BigInt(2) },
      { supplier: "Zifam", outstanding: 50, overdue: 50, dueSoon: 0, discountAtRisk: 1, invoices: BigInt(1) },
    ];
    const invoice = { supplierName: "Alvor", invoiceNumber: "INV-42", poNumber: "PO-17", amount: 60 };
    const pattern = search === "100%_" ? "%100\\%\\_%" : `%${search}%`;
    const queue = search === "100%_" ? [] : [invoice];
    mocks.raw.mockImplementation(async query => {
      if (query.text.includes(" AS outstanding")) {
        expect(query.values).not.toContain(pattern);
        return suppliers;
      }
      if (query.text.includes("CONCAT_WS")) {
        expect(query.values).toContain(pattern);
        return query.text.includes("COUNT(*)") ? [{ count: BigInt(queue.length) }] : queue;
      }
      return [];
    });
    const query = new URLSearchParams({ period: "overall", asOf: "2026-08-31", q: search });
    const dashboard = await (await GET(new NextRequest(`http://localhost/api/pharmacy/payables?${query}`))).json();
    const exportResponse = await exportPayables(new NextRequest(`http://localhost/api/pharmacy/payables/export?${query}`));
    expect(exportResponse.status).toBe(200);
    const book = XLSX.read(Buffer.from(await exportResponse.arrayBuffer()));
    const summary = Object.fromEntries(XLSX.utils.sheet_to_json<{ Field: string; Value: string | number }>(book.Sheets["Report Summary"])
      .map(row => [row.Field, row.Value]));
    expect(summary).toMatchObject({
      "Total AP Outstanding (MMK)": dashboard.totals.outstanding,
      "Total Overdue (MMK)": dashboard.totals.overdue,
      "Total Discount at Risk (MMK)": dashboard.totals.discountAtRisk,
      "Open Invoices": dashboard.totals.openCount,
      "Payment Queue matches": queue.length,
    });
    expect(XLSX.utils.sheet_to_json(book.Sheets["Supplier Summary"])).toHaveLength(dashboard.bySupplier.length);
    expect(XLSX.utils.sheet_to_json(book.Sheets["Payment Queue"])).toHaveLength(queue.length);
  },
);

it("uses the same gross month-end snapshot for the dashboard and Excel export", async () => {
  const rows = [{ supplier_name: "Zifam", amount: 100, status: "overdue" }];
  mocks.snapshot.mockResolvedValue({ sourceFile: "August.xlsx", sheetName: "Invoice", rows });
  mocks.raw.mockImplementation(async query => {
    if (query.text.includes("AS outstanding")) {
      return [{ supplier: "Zifam", outstanding: 100, overdue: 100, dueSoon: 0, discountAtRisk: 0, invoices: BigInt(1) }];
    }
    return [];
  });
  const request = new NextRequest("http://localhost/api/pharmacy/payables?period=overall&asOf=2026-08-31&company=zifam");
  const dashboard = await GET(request);
  expect(await dashboard.json()).toMatchObject({
    snapshot: { period: "2026-08", sourceFile: "August.xlsx" },
    totals: { outstanding: 100, overdue: 100, openCount: 1 },
  });
  expect((await exportPayables(request)).status).toBe(200);
  expect(mocks.snapshot).toHaveBeenCalledTimes(2);
  const dayQueries = mocks.raw.mock.calls.map(([query]) => query)
    .filter(query => query.text.includes('AS priority') || query.text.includes('AS "overdueDays"'));
  expect(dayQueries).toHaveLength(2);
  for (const query of dayQueries) expect(query.text).toContain("THEN GREATEST(0,");

  for (const [query] of mocks.raw.mock.calls) {
    expect(query.text).toContain("jsonb_populate_recordset");
    expect(query.text).not.toContain("COALESCE(net_amount");
    expect(query.values).toContain("zifam");
    expect(query.values).toContain(JSON.stringify(rows));
  }
});
