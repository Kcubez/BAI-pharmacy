// @vitest-environment node
import {readFileSync} from "node:fs";
import {expect,it,vi} from "vitest";
vi.mock("@/lib/pharmacy-import-audit",()=>({pharmacyImportDb:()=>{throw Error("Pure parser test");}}));
import {readPharmacyWorkbook,detectPharmaSheetKind,parseInvoiceSheet,purchaseLedgerPayableTotal,purchasePayableOpenRows} from "@/lib/pharmacy-import";
import {purchaseSheetRole,purchaseSourcePeriod} from "@/lib/pharmacy-purchase-source";
it.each(["June","July","August"])("selects only main Invoice as payable source in %s",month=>{
 const file=`data-files/01-purchase/${month} Purchase Order And Invoice2026.xlsx`;
 const sheets=readPharmacyWorkbook(readFileSync(file));
 expect(sheets.filter(s=>detectPharmaSheetKind(s)==="invoice").map(s=>s.sheetName)).toEqual(["Invoice"]);
 expect(purchaseSheetRole(sheets.find(s=>s.sheetName==="Sheet1")!)).toBe(month==="August"?"payable_summary":"prepaid");
 const rows=parseInvoiceSheet(sheets.find(s=>s.sheetName==="Invoice")!,"owner");
 expect(new Set(rows.map(r=>r.importKey)).size).toBe(rows.length);
 expect(rows.filter(r=>!r.supplierName||!r.invoiceDate||!Number.isFinite(r.netAmount??r.amount??NaN))).toEqual([]);
 expect(purchaseSourcePeriod(file,rows.map(r=>r.invoiceDate))).toBe(`2026-${{June:"06",July:"07",August:"08"}[month]}`);
});
it("keeps the missing Alvor debt and separate Mega invoice dates",()=>{
 const sheet=readPharmacyWorkbook(readFileSync("data-files/01-purchase/August Purchase Order And Invoice2026.xlsx")).find(s=>s.sheetName==="Invoice")!;
 const rows=parseInvoiceSheet(sheet,"owner");
 expect(rows.find(r=>r.supplierName==="Alvor"&&r.amount===5254500)).toMatchObject({invoiceNumber:"Not supplied",netAmount:5254500,status:"unpaid"});
 expect(rows.filter(r=>r.supplierName==="Mega"&&r.invoiceNumber==="299")).toHaveLength(2);
 expect(rows.filter(r=>r.supplierName==="Zizawa"&&["13193","56008"].includes(r.invoiceNumber)).map(r=>r.invoiceNumber)).toEqual(["56008"]);
});

it("skips October dated invoice references in preview and reconciliation", () => {
  const file = "data-files/new data files/October Purchase order and Invoice 2026.xlsx";
  const sheets = readPharmacyWorkbook(readFileSync(file));
  for (const name of ["31.10.26", "16.10.26"]) {
    const sheet = sheets.find(item => item.sheetName === name)!;
    expect(purchaseSheetRole(sheet)).toBe("supporting");
    expect(detectPharmaSheetKind(sheet)).toBe("unknown");
  }
  const invoiceSheets = sheets.filter(sheet => detectPharmaSheetKind(sheet) === "invoice");
  expect(invoiceSheets.map(sheet => sheet.sheetName)).toEqual(["Invoice"]);
  const rows = parseInvoiceSheet(invoiceSheets[0], "owner");
  expect(rows).toHaveLength(481);
  expect(rows.every(row => row.supplierName && row.invoiceDate && Number.isFinite(row.netAmount ?? row.amount))).toBe(true);
  expect(purchaseSourcePeriod(file, rows.map(row => row.invoiceDate))).toBe("2026-10");
});

it("excludes the November Invoice total row from purchase reconciliation", () => {
  const file = "data-files/new data files/November Purchase Order and Invoice2026(new).xlsx";
  const invoices = readPharmacyWorkbook(readFileSync(file)).filter(sheet => detectPharmaSheetKind(sheet) === "invoice");
  expect(invoices.map(sheet => sheet.sheetName)).toEqual(["Invoice"]);
  const rows = parseInvoiceSheet(invoices[0], "owner");
  expect(rows).toHaveLength(433);
  expect(rows.filter(row => row.invoiceNumber === "Not supplied")).toHaveLength(6);
  expect(rows.filter(row => !row.supplierName || !row.invoiceDate || !Number.isFinite(row.netAmount ?? row.amount ?? NaN))).toEqual([]);
  expect(purchaseSourcePeriod(file, rows.map(row => row.invoiceDate))).toBe("2026-11");
});

it("does not duplicate a numbered invoice when a later source corrects its PO reference",()=>{
 const row={"Invoice Number":"12","Company Name":"Supplier","Invoice Date":46239,"Amount":100,"Purchase Order":"PO-old"};
 const sheet={sheetName:"Invoice",titleHint:"",rows:[row]};
 expect(parseInvoiceSheet(sheet,"owner")[0].importKey).toBe(parseInvoiceSheet({...sheet,rows:[{...row,"Purchase Order":"PO-corrected"}]},"owner")[0].importKey);
});

it.each([
  ["June Purchase Order And Invoice2026.xlsx", 206, 995315849],
  ["July Purchase Order And Invoice2026.xlsx", 190, 1034307497],
  ["August Purchase Order And Invoice2026.xlsx", 222, 1104998962],
  ["September Purchase order and Invoice2026.xlsx", 234, 1142678907],
  ["October Purchase order and Invoice 2026.xlsx", 226, 1064653285],
  ["November Purchase Order and Invoice2026(new).xlsx", 203, 892774222.40],
])("matches the payable ledger with the gross open invoice rows in %s", (file, count, total) => {
  const buffer = readFileSync(`data-files/new data files/${file}`);
  const sheet = readPharmacyWorkbook(buffer).find(item => detectPharmaSheetKind(item) === "invoice")!;
  const rows = purchasePayableOpenRows(sheet, "owner");
  expect(rows).toHaveLength(count);
  expect(rows.reduce((sum, row) => sum + (row.amount ?? 0), 0)).toBeCloseTo(total, 2);
  expect(purchaseLedgerPayableTotal(buffer)).toBeCloseTo(total, 2);
});
