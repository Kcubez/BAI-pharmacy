// @vitest-environment node
import {readFileSync} from "node:fs";
import {expect,it,vi} from "vitest";
vi.mock("@/lib/pharmacy-import-audit",()=>({pharmacyImportDb:()=>{throw Error("No DB in parser test");}}));
import {parseReceivableSheet,readPharmacyWorkbook} from "@/lib/pharmacy-import";
import {singleSalesMonth,snapshotPeriod,salesCoverage} from "@/lib/pharmacy-source-policy";

it("uses source years, not the current year, and rejects ambiguous periods",()=>{
 expect(snapshotPeriod("August","receivable.xlsx",[new Date("2026-07-01")])).toBe("2026-08");
 expect(snapshotPeriod("June","2025 receivable.xlsx",[new Date("2024-12-31")])).toBe("2025-06");
 expect(()=>snapshotPeriod("Sheet1","unknown.xlsx",[])).toThrow();
 expect(()=>singleSalesMonth([new Date("2026-07-31"),new Date("2026-08-01")])).toThrow(/multiple months/);
});
it("preserves every August debt including missing invoice numbers and cross-company collisions",()=>{
 const sheet=readPharmacyWorkbook(readFileSync("data-files/03-receivable/jun july aug receivable.xlsx")).find(s=>s.sheetName==="August")!;
 const rows=parseReceivableSheet(sheet,"owner");
 expect(new Set(rows.map(r=>r.importKey)).size).toBe(rows.length);
 const invalid=rows.filter(row=>!row.companyName||!row.customerName||!row.invoiceDate||!Number.isFinite(row.netAmount??row.amount??NaN));
 expect(invalid).toEqual([]);
 const open=rows.filter(r=>["pending","overdue"].includes(r.paymentStatus??""));
 for(const [month,total] of [["06",2900500],["07",78935529.7],["08",484517800.85]] as const){
  expect(open.filter(r=>r.invoiceDate?.toISOString().startsWith(`2026-${month}`)).reduce((sum,r)=>sum+(r.netAmount??r.amount??0),0)).toBeCloseTo(total,2);
 }
 expect(open.filter(r=>r.invoiceNo==="Not supplied").length).toBeGreaterThan(0);
 expect(rows.filter(r=>r.invoiceNo==="429926001833"&&r.customerName==="Myint Mo")).toHaveLength(2);
});
it("retains separate repeated invoice rows and does not invent invoice numbers",()=>{
 const row={"Company Name":"MegaAD","Customer Name":"Customer","Invoice No.":"1","Invoice Date":46204,"Net Amount":100};
 const rows=parseReceivableSheet({sheetName:"July",titleHint:"",rows:[row,{...row,"Net Amount":200},{...row,"Company Name":"MegaSun"},{...row,"Invoice No.":null}]} ,"owner");
 expect(rows).toHaveLength(4);expect(new Set(rows.map(r=>r.importKey)).size).toBe(4);expect(rows[3].invoiceNo).toBe("Not supplied");
});

it("uses actual MA EI report dates while preserving adjacent source periods",()=>{
 const range=salesCoverage("MAEI",[new Date("2026-05-30"),new Date("2026-06-29")]);
 expect(range.from).toBe("2026-05-30");expect(range.to).toBe("2026-06-29");expect(range.end.toISOString().slice(0,10)).toBe("2026-06-30");
 expect(()=>salesCoverage("MAEI",[new Date("2026-01-01"),new Date("2026-08-30")])).toThrow(/multiple reporting periods/);
 expect(salesCoverage("MEGA",[new Date("2026-08-03"),new Date("2026-08-31")]).from).toBe("2026-08-01");
});

it("keeps partially paid invoices out of the fully paid classification",()=>{
 const rows=parseReceivableSheet({sheetName:"August",titleHint:"",rows:[{"Company Name":"RCP","Customer Name":"Customer","Invoice No.":"P","Invoice Date":46250,"Net Amount":100,"Payment Status":"Partially Paid"}]} ,"owner");
 expect(rows[0].paymentStatus).toBe("partial");
});
