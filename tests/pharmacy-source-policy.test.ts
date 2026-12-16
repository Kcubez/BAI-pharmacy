// @vitest-environment node
import {existsSync,readFileSync} from "node:fs";
import {expect,it,vi} from "vitest";
vi.mock("@/lib/pharmacy-import-audit",()=>({pharmacyImportDb:()=>{throw Error("No DB in parser test");}}));
import {detectPharmaSheetKind,parseMonthlyArSnapshot,parseReceivableSheet,readPharmacyWorkbook} from "@/lib/pharmacy-import";
import {singleSalesMonth,snapshotPeriod,salesCoverage} from "@/lib/pharmacy-source-policy";
import { arSnapshotReturnRows } from "@/lib/pharmacy-ar-snapshot";
import * as XLSX from "xlsx";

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

it("resolves abbreviated month tabs without treating report names as abbreviations", () => {
  expect(snapshotPeriod(" Sep ", "Receivable 2026.xlsx", [])).toBe("2026-09");
  expect(snapshotPeriod("Sept", "Receivable 2026.xlsx", [])).toBe("2026-09");
  expect(snapshotPeriod("Oct 2026", "Receivable.xlsx", [])).toBe("2026-10");
  expect(snapshotPeriod("Nov", "Receivable.xlsx", [new Date("2026-10-12")])).toBe("2026-11");
  expect(() => snapshotPeriod("Sep Report", "Receivable 2026.xlsx", [])).toThrow();
});

const newReceivables = "data-files/new data files/Sep Oct Nov Receivable 2026.xlsx";
it.skipIf(!existsSync(newReceivables))("reconciles monthly snapshot returns to the three Excel Report totals", () => {
  const file = readFileSync(newReceivables);
  const workbook = XLSX.read(file);
  const sheets = readPharmacyWorkbook(file);
  for (const [month, report, expected] of [
    ["Sep", "Sep Report", 3852010],
    ["Oct", "Oct Report", 8886190.55],
    ["Nov", "NovReport", 4482652.7],
  ] as const) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[report], { header: 1 });
    const total = rows.find(row => row[0] === "Total");
    expect(Number(String(total?.[3]).replaceAll(",", "").trim())).toBeCloseTo(expected, 2);
    const source = sheets.find(sheet => sheet.sheetName === month)!;
    const returns = arSnapshotReturnRows(parseReceivableSheet(source, "audit"));
    expect(returns.reduce((sum, row) => sum + row.return_amount, 0)).toBeCloseTo(expected, 2);
  }
});

it.skipIf(!existsSync(newReceivables))("reconciles the three abbreviated month tabs to the client summaries", () => {
  const file = "Sep Oct Nov Receivable 2026.xlsx";
  const sheets = readPharmacyWorkbook(readFileSync(newReceivables)).filter(sheet => detectPharmaSheetKind(sheet) === "receivable");
  expect(sheets.map(sheet => sheet.sheetName)).toEqual(["Sep", "Oct", "Nov"]);
  for (const [name, period, count, total] of [
    ["Sep", "2026-09", 1052, 635881166],
    ["Oct", "2026-10", 1085, 711416959.05],
    ["Nov", "2026-11", 1056, 783649505],
  ] as const) {
    const sheet = sheets.find(sheet => sheet.sheetName === name)!;
    expect(snapshotPeriod(sheet.sheetName, file, [])).toBe(period);
    const rows = parseMonthlyArSnapshot(sheet, "audit", period, file);
    expect(rows).toHaveLength(count);
    expect(rows.reduce((sum, row) => sum + (row.net_amount ?? row.amount ?? 0), 0)).toBeCloseTo(total, 2);
  }
});
