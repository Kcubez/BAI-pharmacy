// @vitest-environment node
import {readFileSync} from "node:fs";
import {expect,it,vi} from "vitest";
vi.mock("@/lib/pharmacy-import-audit",()=>({pharmacyImportDb:()=>{throw Error("Parser tests must not write data");}}));
import {reviewStockRows,parseStoreInSheet,parseMinMaxSheet,parseReceivableSheet,parseInvoiceSheet,parsePOSheet,readPharmacyWorkbook} from "@/lib/pharmacy-import";
import {conflictingPoMetadata} from "@/lib/pharmacy-po-metadata";
it("does not choose status/date metadata from conflicting repeated PO identities",()=>{
 const pending={importKey:"P1:A",sourceStatus:"PENDING",deliverDate:null,arrivalDate:null};
 const received={...pending,sourceStatus:"Received",arrivalDate:new Date("2026-08-20")};
 expect([...conflictingPoMetadata([pending,{...pending},received])]).toEqual(["P1:A"]);
 expect(conflictingPoMetadata([pending,{...pending}]).size).toBe(0);
});
it("retains supplied return dates and labels without guessing the missing date on 8952",()=>{
 const sheet=readPharmacyWorkbook(readFileSync("data-files/03-receivable/jun july aug receivable.xlsx")).find(s=>s.sheetName==="August")!;
 const rows=parseReceivableSheet(sheet,"fixture");
 expect(rows.filter(r=>r.returnAmount&&r.returnDate)).toHaveLength(8);
 expect(rows.filter(r=>r.saleType==="Consignment")).toHaveLength(46);
 expect(rows.find(r=>r.invoiceNo==="8952")).toMatchObject({returnAmount:46500,returnDate:null,saleType:"Consignment"});
 expect(rows.filter(r=>r.saleType==null).length).toBeGreaterThan(2000);
});
it("retains purchase settlement dates and historical PO status/date evidence",()=>{
 const sheets=readPharmacyWorkbook(readFileSync("data-files/01-purchase/August Purchase Order And Invoice2026.xlsx"));
 const invoices=parseInvoiceSheet(sheets.find(s=>s.sheetName==="Invoice")!,"fixture");
 expect(invoices.filter(r=>r.status==="paid"&&r.paidDate)).toHaveLength(204);
 const orders=parsePOSheet(sheets.find(s=>s.sheetName==="Auguest PO")!,"fixture");
 const pending=orders.filter(r=>/pending|not delivered/i.test(r.sourceStatus??""));
 expect(pending).toHaveLength(102);expect(pending.every(r=>r.qtyDelivered==null&&r.arrivalDate==null)).toBe(true);
 // One zero-code and two coded repeats collapse to their original lines.
 expect(orders.filter(r=>r.arrivalDate)).toHaveLength(640);
});

it("uses the normalized name for zero-code PO rows and retains distinct lines", () => {
  const order = { "PO Number": "PO-1", "Item Code": 0, "Item Name": "Drug A", "Quantity Ordered": 10 };
  const rows = parsePOSheet({
    sheetName: "June PO",
    titleHint: "",
    rows: [
      order,
      { ...order, "Item Code": "0", "Item Name": "drug   a" },
      { ...order, "Quantity Ordered": 20 },
      { ...order, "Item Name": "Drug B" },
      { ...order, "Item Code": 637, "Item Name": "Drug C" },
    ],
  }, "fixture");
  expect(rows.map(row => row.qtyOrdered)).toEqual([10, 20, 10, 10]);
  expect(rows[1].importKey).toBe(rows[0].importKey + ":line:2");
  expect(rows[2].importKey).not.toBe(rows[0].importKey);
  expect(rows[3].importKey).toBe("ph:po:fixture:PO-1:637");
});

it("keeps distinct coded PO lines with their own delivery status and collapses exact repeats", () => {
  const row = { "PO Number": "P1", "Item Code": "A", "Quantity Ordered": 10, Status: "Pending" };
  const delivered = { ...row, "Quantity Delivered": 6, Status: "Received" };
  const lines = parsePOSheet({ sheetName: "PO", titleHint: "", rows: [row, row, delivered, delivered] }, "u");
  expect(lines.map(line => [line.importKey, line.qtyDelivered, line.sourceStatus])).toEqual([
    ["ph:po:u:P1:A", null, "Pending"], ["ph:po:u:P1:A:line:2", 6, "Received"],
  ]);
});

it("excludes every conflicting stock entry while retaining one copy of matching levels", () => {
  const row = { Code: "A", Description: "Drug A", Min: 1, Max: 10 };
  const other = { ...row, Code: "B" };
  const input = parseMinMaxSheet({ sheetName: "Stock", titleHint: "",
    rows: [row, { ...row, Max: 12 }, row, other, { ...other, Balance: 3 }] }, "u");
  expect(reviewStockRows(input)).toMatchObject({ conflicts: ["A"], skipped: 4, rows: [{ itemCode: "B", maxQty: 10 }] });
});

it("excludes lots with conflicting quantities for the same batch and expiry", () => {
  const row = { "Item Name": "A", "Batch No": "B", "Exp Date": 47000, Qty: 6 };
  const input = parseStoreInSheet({ sheetName: "Lots", titleHint: "", rows: [row, { ...row, Qty: 3 }] }, "u");
  expect(reviewStockRows(input)).toMatchObject({ rows: [], skipped: 2, conflicts: [expect.stringContaining("A · B")] });
});
