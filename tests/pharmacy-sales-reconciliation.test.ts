// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
vi.mock("@/lib/pharmacy-import-audit", () => ({ pharmacyImportDb: () => { throw Error("Parser must not write"); } }));
import { readPharmacyWorkbook, detectPharmaSheetKind, parseIStockSalesSheet, parseMegaSheet, parseMaEiSheet } from "@/lib/pharmacy-import";

it.each([
  ["june", "06", 1395, 551893415, 1067, 600303480.11],
  ["july", "07", 1485, 552165626, 983, 695848887.74],
  ["August", "08", 1511, 602353834, 1141, 669843714.80],
] as const)("reconciles every monthly sales line in %s", (name, month, count, amount, megaCount, megaAmount) => {
  const sheets = readPharmacyWorkbook(readFileSync(`data-files/02-sales/${name} sales by items detail.xlsx`));
  const stock = sheets.find(s => detectPharmaSheetKind(s) === "sales_istock")!;
  expect(stock).toBeDefined();
  const rows = parseIStockSalesSheet(stock, "audit");
  expect(rows).toHaveLength(count);
  expect(rows.reduce((sum, r) => sum + (r.amount ?? 0), 0)).toBeCloseTo(amount, 2);
  expect(new Set(rows.map(r => r.importKey)).size).toBe(count);
  expect(rows.every(r => r.saleDate?.toISOString().startsWith(`2026-${month}-`))).toBe(true);
  expect(rows.every(r => r.principal && r.channel === "ISTOCK")).toBe(true);
  const mega = parseMegaSheet(sheets.find(s => detectPharmaSheetKind(s) === "sales_mega")!, "audit");
  expect(mega).toHaveLength(megaCount);
  expect(new Set(mega.map(r => r.importKey)).size).toBe(megaCount);
  expect(mega.reduce((sum, r) => sum + (r.amount ?? 0), 0)).toBeCloseTo(megaAmount, 2);
});

it("retains the paid legacy key regardless of bonus row order", () => {
  const paid = {"Order No":"INV", "Item Code":"P", "Ordered Qty":10, "Bonus Qty":0, "Amount":913500};
  const bonus = {...paid,"Ordered Qty":0,"Bonus Qty":1,"Amount":0};
  const sheet = {sheetName:"Mega",headers:Object.keys(paid),rows:[bonus,paid],titleHint:"Mega"};
  const parsed = parseMegaSheet(sheet,"owner");
  expect(parsed.map(r=>[r.importKey,r.amount])).toEqual([["ph:sale-mega:owner:INV:P",913500],["ph:sale-mega:owner:INV:P:line:bonus:1",0]]);
  expect(parseMegaSheet({...sheet,rows:[paid,bonus]},"owner")).toEqual(parsed);
  expect(parseMegaSheet({...sheet,rows:[{...paid,Amount:900000},bonus]},"owner")[0].importKey).toBe(parsed[0].importKey);
});

it("normalizes date1904 serial dates before parsing", () => {
  const wb=XLSX.utils.book_new();wb.Workbook={WBProps:{date1904:true}};
  const ws=XLSX.utils.aoa_to_sheet([["Date","Customer Name","Invoice No.","Category","Code","Description","Qty","Sale Price","Amount"],[44712,"Customer","I","RCP","P","Product",1,2,2]]);
  ws.A2.z="yyyy-mm-dd";XLSX.utils.book_append_sheet(wb,ws,"iStock");
  const rows=parseIStockSalesSheet(readPharmacyWorkbook(XLSX.write(wb,{type:"buffer",bookType:"xlsx"}))[0],"owner");
  expect(rows[0].saleDate?.toISOString().slice(0,10)).toBe("2026-06-01");
});

it("monthly MA EI files are separate source versions and preserve every month",()=>{
 const all=[];
 for(const [name,amount] of [["june",391025450],["july",470769659],["August",433534086]] as const) {
  const sheet=readPharmacyWorkbook(readFileSync(`data-files/02-sales/${name} sales by items detail.xlsx`)).find(s=>detectPharmaSheetKind(s)==="sales_maei")!;
  const rows=parseMaEiSheet(sheet,"owner");
  expect(rows.reduce((sum,row)=>sum+(row.amount??0),0)).toBeCloseTo(amount,2);
  expect(rows.every(row=>row.saleDate && Number.isFinite(row.saleDate.getTime()))).toBe(true);
  all.push(...rows);
 }
 expect(new Set(all.map(row=>row.importKey)).size).toBe(all.length);
});
