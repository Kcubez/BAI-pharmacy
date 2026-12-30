import { existsSync, readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import { expect, it } from "vitest";
import { megaCustomers, parseMegaMapping } from "@/lib/mega-mapping";

it("isolates invoices by date and name, ignoring blanks, amounts and conflicting names", () => {
  const w = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet([
    ["Order Date", "Customer Name", "Invoice No", "Original Name"],
    [46147, "A", 123, "B"], [46148, "A", 123, "C"],
    [46147, "A", 456, "X"], [46147, "A", 456, "Y"],
    [46147, "A", 789, 1234], [46147, "A", 555, ""],
  ]), "May");
  const result = parseMegaMapping(w);
  expect(result.conflicts).toHaveLength(1);
  expect(result.invalid).toEqual(["May row 6"]);
  expect(result.blank).toBe(1);
  const sale = { refNo: "123", saleDate: new Date("2026-05-05"), customerName: "a" };
  expect(megaCustomers([sale, { ...sale, customerName: "B" }, { ...sale, customerName: "Other" },
    { ...sale, refNo: "456" }, { ...sale, saleDate: new Date("2026-05-06") }], result.mappings)
    .map(r => r.originalName)).toEqual(["B", "B", null, null, "C"]);
});

const credit = "data-files/07-mega-customer-mapping/AKM Dec26 Mega Credit.xlsx";
const details = "data-files/99-do-not-upload/Sale By Details 2026(I Stock,Mega,Zifam).xlsx";
it.skipIf(!existsSync(credit) || !existsSync(details))("checks the real Mega workbook against sales detail", () => {
  const result = parseMegaMapping(XLSX.read(readFileSync(credit)));
  const sheet = XLSX.read(readFileSync(details), { sheets: "Mega" }).Sheets.Mega;
  const rows = XLSX.utils.sheet_to_json<[number,string,number]>(sheet, { header: 1 }).slice(1)
    .filter(r => typeof r[0] === "number").map(r => ({
      saleDate: new Date((r[0]-25569)*86400000), customerName: r[1], refNo: String(r[2]),
    }));
  const matched = new Set(megaCustomers(rows, result.mappings).filter(r => r.originalName).map(r => r.date + "|" + r.refNo));
  expect([result.mappings.length,result.conflicts.length,result.invalid,matched.size]).toEqual([650, 2, ["Sep row 524"], 551]);

});
