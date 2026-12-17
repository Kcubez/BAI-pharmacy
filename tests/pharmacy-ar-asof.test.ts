// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
const mocks=vi.hoisted(()=>({raw:vi.fn()}));
vi.mock("@/lib/prisma",()=>({prisma:{$queryRaw:mocks.raw}}));
import {arQueries,parseArParams,readArReport} from "@/lib/pharmacy-ar";
const now=new Date("2026-12-05T12:00:00Z");
beforeEach(()=>{mocks.raw.mockResolvedValue([]);});
it.each(["2026-02-30","2026-13-01","2026-12-06","bad","0000-01-01"])("rejects invalid or future as-of date %s",date=>{
 expect(()=>parseArParams(new URLSearchParams({asOf:date}),now)).toThrow();
});
it("keeps the invoice range separate from the as-of date and supports leap days",()=>{
 const input=parseArParams(new URLSearchParams("period=month&year=2024&month=2&asOf=2024-02-29&company=NOVA"),now);
 expect(input).toMatchObject({from:"2024-02-01",to:"2024-03-01",asOf:"2024-02-29",company:"zifam",historical:true});
});
it("rejects invalid invoice ranges",()=>{
 expect(()=>parseArParams(new URLSearchParams("period=custom&from=2026-02-30&to=2026-03-01"),now)).toThrow();
});
it("binds reporting dates as DATE and applies sort before pagination",()=>{
 const q=arQueries("owner",parseArParams(new URLSearchParams("asOf=2026-08-31&sort=amount&page=2&limit=10"),now));
 expect(q.priority.values).toContain("2026-08-31");expect(q.priority.text).toContain("::date");
 expect(q.priority.text).toContain("ORDER BY outstanding DESC");expect(q.priority.values.slice(-2)).toEqual([10,10]);
});
it("withholds totals instead of reporting zero when history is incomplete",async()=>{
 mocks.raw.mockImplementation(async(q:{text:string})=>q.text.includes("GROUP BY bucket")?[{bucket:"unavailable",count:BigInt(1),amount:100}]:[]);
 const data=await readArReport("owner",parseArParams(new URLSearchParams("asOf=2026-08-31"),now));
 expect(data).toMatchObject({available:false,unavailableCount:1,total:{amount:null,count:null},overdue:{amount:null,count:null},priority:[]});
});
it("defaults as-of to today independently of the invoice range",()=>{
 expect(parseArParams(new URLSearchParams("period=custom&from=2026-08-01&to=2026-08-31"),now).asOf).toBe("2026-12-05");
 expect(parseArParams(new URLSearchParams("period=month&year=2026&month=12"),now).asOf).toBe("2026-12-05");
 expect(parseArParams(new URLSearchParams("period=custom&from=2026-08-01&to=2026-08-31&asOf=2026-09-05"),now).asOf).toBe("2026-09-05");
});

it("keeps verified priority and subtotal when another invoice needs review",async()=>{
 mocks.raw.mockImplementation(async(q:{text:string})=>q.text.includes("GROUP BY bucket")?[{bucket:"unavailable",count:BigInt(1),amount:84000},{bucket:"1-30",count:BigInt(1),amount:100}]:q.text.includes('AS reasons')?[{id:"review",invoiceNo:"8952",reasons:["missing_return_date"]}]:q.text.includes('AS priority')?[{id:"verified",amount:100}]:[{count:BigInt(1)}]);
 const data=await readArReport("owner",parseArParams(new URLSearchParams("period=overall&asOf=2026-06-30"),now));
 expect(data.available).toBe(false);expect(data.total.amount).toBeNull();expect(data.verified.total).toEqual({amount:100,count:1});expect(data.priority[0].id).toBe("verified");expect(data.review[0].invoiceNo).toBe("8952");
});

it("uses the saved month-end snapshot for an Overall invoice scope", async () => {
  mocks.raw.mockImplementation(async (query: {text:string; values:unknown[]}) => {
    if (query.text.includes("FROM receivable_snapshot")) {
      expect(query.values).toContain("2026-06");
      return [{ sourceFile: "AR.xlsx", sheetName: "June", rows: [{ id: "older-invoice" }] }];
    }
    expect(query.text).toContain("jsonb_populate_recordset");
    expect(query.values).toContain('[{"id":"older-invoice"}]');
    return query.text.includes("GROUP BY bucket") ? [{ bucket: "1-30", count: BigInt(1), amount: 100 }] : [];
  });
  const data = await readArReport("owner", parseArParams(new URLSearchParams("period=overall&asOf=2026-06-30"), now));
  expect(data).toMatchObject({
    snapshot: { period: "2026-06", sourceFile: "AR.xlsx", sheetName: "June" },
    total: { count: 1, amount: 100 },
  });
});
