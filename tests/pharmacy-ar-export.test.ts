// @vitest-environment node
import {beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
import * as XLSX from "xlsx";
const mocks=vi.hoisted(()=>({session:vi.fn(),read:vi.fn()}));
vi.mock("@/lib/auth",()=>({auth:{api:{getSession:mocks.session}}}));
vi.mock("@/lib/pharmacy-ar",async()=>{const actual=await vi.importActual<typeof import("@/lib/pharmacy-ar")>("@/lib/pharmacy-ar");return {...actual,readArReport:mocks.read};});
import {GET} from "@/app/api/pharmacy/ar-aging/export/route";
const request=()=>new NextRequest("http://localhost/api/pharmacy/ar-aging/export?period=overall&asOf=2026-08-31&company=NOVA&sort=overdue&q=test&page=2&limit=10");
beforeEach(()=>{mocks.session.mockResolvedValue({user:{id:"owner"}});mocks.read.mockResolvedValue({available:true,priority:[{companyName:"ZIFAM-GRACE",customerName:"=1+1",invoiceNo:"INV-1",invoiceDate:"2026-08-01",dueDate:"2026-08-15",creditTerms:14,region:"Yangon",amount:1500,overdueDays:16,bucket:"1-30",paymentStatus:"pending"}]});});
it("exports all matching rows with numeric amounts, as-of date and company",async()=>{
 const response=await GET(request());expect(response.status).toBe(200);expect(mocks.read).toHaveBeenCalledWith("owner",expect.objectContaining({company:"zifam",asOf:"2026-08-31",search:"test",sort:"overdue"}),true);
 const book=XLSX.read(Buffer.from(await response.arrayBuffer()),{type:"buffer"});const rows=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]]);
 expect(rows[0]).toMatchObject({Company:"Zifam",Customer:"=1+1","Outstanding (MMK)":1500,"As of Date":"2026-08-31","Overdue Days":16});
 expect(book.Sheets[book.SheetNames[0]].D2.t).toBe("s");expect(book.Sheets[book.SheetNames[0]].D2.f).toBeUndefined();
});
it("blocks export when settlement history is incomplete",async()=>{mocks.read.mockResolvedValue({available:false,reason:"Missing history"});expect((await GET(request())).status).toBe(409);});
it("rejects unauthenticated export",async()=>{mocks.session.mockResolvedValue(null);expect((await GET(request())).status).toBe(401);expect(mocks.read).not.toHaveBeenCalled();});
