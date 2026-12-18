// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
const mocks=vi.hoisted(()=>({session:vi.fn(),raw:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:mocks.session}}}));
vi.mock("@/lib/prisma",()=>({prisma:{$queryRaw:mocks.raw}}));
import {GET} from "@/app/api/pharmacy/kpi-sources/route";
import {kpiSourcesQuery,parseKpiSourceParams} from "@/lib/pharmacy-kpi-sources";
const request=(query="metric=sales")=>new NextRequest(`http://localhost/api/pharmacy/kpi-sources?${query}`);
beforeEach(()=>{vi.clearAllMocks();mocks.session.mockResolvedValue({user:{id:"owner"}});mocks.raw.mockResolvedValue([{totalSources:0,totalRecords:0,amount:0,unavailableRecords:0,stockPeriod:null,rows:[]}]);});
it("requires authentication before reading file provenance",async()=>{mocks.session.mockResolvedValue(null);expect((await GET(request())).status).toBe(401);expect(mocks.raw).not.toHaveBeenCalled();});
it.each(["metric=unsafe","metric=sales&page=0","metric=sales&limit=101","metric=sales&reportAt=9999-01-01T00:00:00.000Z","metric=sales&period=custom&from=2026-02-30&to=2026-03-01","metric=sales&period=custom&from=2026-08-31&to=2026-08-01"])("rejects invalid source scope %s",async query=>{expect((await GET(request(query))).status).toBe(400);expect(mocks.raw).not.toHaveBeenCalled();});
it("keeps company, owner and source pagination in bound parameters",async()=>{
 const response=await GET(request("metric=stock&company=NOVA&period=month&year=2026&month=8&page=2&limit=10"));expect(response.status).toBe(200);
 const [query]=mocks.raw.mock.calls[0];expect(query.values).toContain("owner");expect(query.values).toContain("zifam");expect(query.values.slice(-2)).toEqual([10,10]);
 expect(await response.json()).toMatchObject({metric:"stock",company:"zifam",page:2,limit:10});expect(response.headers.get("Cache-Control")).toContain("no-store");
});
it("retains a captured report time across the end of a month",()=>{
 const input=parseKpiSourceParams(new URLSearchParams("metric=ar&period=month&year=2026&month=8&reportAt=2026-08-15T12:00:00.000Z"),new Date("2026-09-01T00:00:00Z"));
 expect(input.asOf).toBe("2026-08-15");expect(input.historical).toBe(false);
});
it("uses older debts for the AR card independently of invoice period",()=>{
 const input=parseKpiSourceParams(new URLSearchParams("metric=ar&period=month&year=2026&month=8&reportAt=2026-09-07T12:00:00.000Z"),new Date("2026-12-07"));
 const query=kpiSourcesQuery("owner",input);expect(input.asOf).toBe("2026-08-31");expect(input.historical).toBe(true);
 expect(query.text).not.toContain("invoice_date::date>=");expect(query.values).toContain("2026-08-31");
});
it("keeps hostile company text out of SQL",async()=>{const company="x' OR 1=1 --";await GET(request(`metric=sales&company=${encodeURIComponent(company)}`));const [query]=mocks.raw.mock.calls[0];expect(query.text).not.toContain(company);expect(query.values).toContain(company.toLowerCase());});
it("reads the saved month-end AR snapshot for AR KPI sources when available",async()=>{
 mocks.raw
  .mockResolvedValueOnce([{sourceFile:"jun july aug receivable.xlsx",sheetName:"June",rows:[{id:"snap-1",company_name:"Zifam",invoice_date:"2026-05-01",payment_status:"overdue",net_amount:5000}]}])
  .mockResolvedValueOnce([{totalSources:1,totalRecords:862,amount:535989052,unavailableRecords:0,stockPeriod:null,rows:[{component:"ar",fileName:"jun july aug receivable.xlsx",sheetName:"June",records:862,amount:535989052,unavailableRecords:0}]}]);
 const response=await GET(request("metric=ar&period=month&year=2026&month=6&reportAt=2026-09-07T12:00:00.000Z"));
 expect(response.status).toBe(200);
 expect(mocks.raw).toHaveBeenCalledTimes(2);
 expect(mocks.raw.mock.calls[0][0].text).toContain("FROM receivable_snapshot");
 expect(mocks.raw.mock.calls[0][0].values).toContain("2026-06");
 expect(mocks.raw.mock.calls[1][0].text).toContain("jsonb_populate_recordset");
 const body=await response.json();
 expect(body).toMatchObject({metric:"ar",asOf:"2026-06-30",amount:535989052,totalRecords:862});
 expect(body.description).toContain("Monthly AR snapshot (2026-06 · jun july aug receivable.xlsx · June)");
});
