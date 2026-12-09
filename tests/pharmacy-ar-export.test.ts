// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
import * as XLSX from "xlsx";
const mocks=vi.hoisted(()=>({session:vi.fn(),read:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:mocks.session}}}));
vi.mock("@/lib/pharmacy-ar",async()=>{const actual=await vi.importActual<typeof import("@/lib/pharmacy-ar")>("@/lib/pharmacy-ar");return {...actual,readArReport:mocks.read};});
import {GET} from "@/app/api/pharmacy/ar-aging/export/route";
const request=()=>new NextRequest("http://localhost/api/pharmacy/ar-aging/export?period=overall&asOf=2026-08-31&company=NOVA&sort=overdue&q=test&page=2&limit=10");
beforeEach(()=>{mocks.session.mockResolvedValue({user:{id:"owner"}});mocks.read.mockResolvedValue({available:true,total:{amount:1500,count:1},unavailableCount:0,review:[],priority:[{companyName:"ZIFAM-GRACE",customerName:"=1+1",invoiceNo:"INV-1",invoiceDate:"2026-08-01",dueDate:"2026-08-15",creditTerms:14,region:"Yangon",amount:1500,overdueDays:16,bucket:"1-30",paymentStatus:"pending"}]});});
it("exports all matching rows with numeric amounts, as-of date and company",async()=>{
 const response=await GET(request());expect(response.status).toBe(200);expect(mocks.read).toHaveBeenCalledWith("owner",expect.objectContaining({company:"zifam",asOf:"2026-08-31",search:"test",sort:"overdue"}),true);
 const book=XLSX.read(Buffer.from(await response.arrayBuffer()),{type:"buffer"});const rows=XLSX.utils.sheet_to_json(book.Sheets["Collection Priority"]);
 expect(rows[0]).toMatchObject({Company:"Zifam",Customer:"=1+1","Verified outstanding (MMK)":1500,"As of Date":"2026-08-31","Overdue Days":16});
 expect(XLSX.utils.sheet_to_json(book.Sheets["Collection Priority"],{header:1})[0]).toEqual(expect.arrayContaining(["Source file","Source sheet"]));
 expect(book.Sheets["Collection Priority"].E2.t).toBe("s");expect(book.Sheets["Collection Priority"].E2.f).toBeUndefined();
});
it("exports a labelled verified subtotal and unresolved invoices separately",async()=>{
 mocks.read.mockResolvedValue({available:false,total:{amount:null,count:null},verified:{total:{amount:100,count:1}},unavailableCount:1,priority:[{companyName:"Zifam",customerName:"Confirmed",invoiceNo:"V",amount:100}],review:[{companyName:"LuckyDay",customerName:"Golden Crown Hospital",invoiceNo:"8952",amount:130500,netAmount:84000,returnAmount:46500,reasons:["missing_return_date"],sourceFileName:"AR.xlsx",sourceSheet:"August"}]});
 const response=await GET(request());expect(response.status).toBe(200);
 const book=XLSX.read(Buffer.from(await response.arrayBuffer()),{type:"buffer"});
 expect(book.SheetNames).toEqual(["Report Summary","Collection Priority","Needs review"]);
 const summary=XLSX.utils.sheet_to_json<{Field:string;Value:unknown}>(book.Sheets["Report Summary"]);
 expect(summary.find(row=>row.Field==="Full AR total")?.Value).toMatch(/Unavailable/);
 expect(summary.find(row=>row.Field.startsWith("Verified subtotal"))?.Value).toBe(100);
 const review=XLSX.utils.sheet_to_json<Record<string,unknown>>(book.Sheets["Needs review"]);
 expect(review[0]).toMatchObject({Invoice:"8952","Excluded from verified subtotal":"Yes","Imported net (not historical balance)":84000});
 expect(review[0].Reason).toMatch(/Return date not supplied/);
});
it("rejects unauthenticated export",async()=>{mocks.session.mockResolvedValue(null);expect((await GET(request())).status).toBe(401);expect(mocks.read).not.toHaveBeenCalled();});
