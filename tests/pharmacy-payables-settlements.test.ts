// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
const mocks=vi.hoisted(()=>({session:vi.fn(),raw:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:mocks.session}}}));
vi.mock("@/lib/prisma",()=>({prisma:{$queryRaw:mocks.raw}}));
import {GET} from "@/app/api/pharmacy/payables/route";
const req=(view="settled")=>new NextRequest(`http://localhost/api/pharmacy/payables?view=${view}&company=NOVA&period=month&year=2026&month=8&page=2&limit=10`);
beforeEach(()=>{mocks.session.mockResolvedValue({user:{id:"owner"}});mocks.raw.mockResolvedValue([]);});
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
