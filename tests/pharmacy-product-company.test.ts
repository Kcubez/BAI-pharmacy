import { expect, it } from "vitest";
import { companyEvidenceFromSheets, createCompanyMatcher, isStockArtifact } from "@/lib/pharmacy-product-company";
const evidence = (code: string | null, name: string, company: string) => ({code, name, company, source: "fixture"});
it("matches a missing price-list code by name while retaining strengths", () => {
  const match = createCompanyMatcher([evidence(null,"ZODOSTAT 4","Zifam")]);
  expect(match({itemCode:"363",itemName:"Zodostat 4"}).company).toBe("zifam");
  expect(match({itemCode:"364",itemName:"ZODOSTAT 2"}).company).toBeNull();
});
it("does not assign a company when code and name evidence conflict", () => {
  const match = createCompanyMatcher([evidence("A","Test 5","Zifam"),evidence(null,"Test 5","Mega")]);
  expect(match({itemCode:"A",itemName:"Test 5"}).status).toBe("conflict");
});
it("canonicalizes company aliases and retains FOC as a separate product", () => {
  const match = createCompanyMatcher([evidence(null,"Test 5","Surgeway"),evidence("A","Test 5","Medi Zone")]);
  expect(match({itemCode:"A",itemName:"Test 5"}).company).toBe("medizone");
  expect(match({itemCode:"B",itemName:"Test 5 FOC"}).company).toBeNull();
});
it("extracts company evidence from iStock category and confirmed sales channels", () => {
  const rows = companyEvidenceFromSheets([{sheetName:"I Stock",rows:[{Code:"A",Description:"Test",Category:"HETERO"}]},{sheetName:"Mega",rows:[{"Item Code":"B","Item Name":"Other"}]}],"source.xlsx");
  expect(rows.map(r=>r.company)).toEqual(["nnmm","mega"]);
});
it("rejects repeated headers and totals without dropping a real CODE SKU", () => {
  expect(isStockArtifact("CODE","Description")).toBe(true);
  expect(isStockArtifact("TOTAL","TOTAL")).toBe(true);
  expect(isStockArtifact("CODE","Actual medicine")).toBe(false);
});

it("uses client confirmation even when Ostonil has conflicting workbook companies", () => {
  const match = createCompanyMatcher([evidence("RC036", "Ostonil Plus", "Lucky Day")]);
  expect(match({itemCode:"RC036", itemName:"Ostonil Plus"})).toMatchObject({company:"rcp",status:"confirmed"});
  expect(match({itemCode:"OSTONILPLUS", itemName:"Ostonil Plus"}).company).toBe("rcp");
});
it.each([
  ["KLB-K00015-1S", "KALMECO 500MCG (10X10S) CAP-FOC"],
  ["LUP-R050852", "RCINEX KID NS (3X28 )TABLET"],
  ["UNP-P051212-G", "PM-MUG (UNIENZYME)"],
])("uses the confirmed Mega company for %s", (itemCode,itemName) => {
  expect(createCompanyMatcher([])({itemCode,itemName}).company).toBe("mega");
});
