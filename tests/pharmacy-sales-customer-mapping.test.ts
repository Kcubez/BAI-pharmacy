// @vitest-environment node
import { loadEnvConfig } from "@next/env";
import { Pool } from "pg";
import * as XLSX from "xlsx";
import { expect, it } from "vitest";
import { pharmacySalesAnalysis } from "@/generated/prisma/sql";
import { megaCustomers, parseMegaMapping } from "@/lib/mega-mapping";
import aliases from "@/lib/pharmacy-sales-customer-aliases.json";
import { salesCustomerAliases } from "@/lib/pharmacy-sales-customer-mapping";

const REVIEWED_OWNER_ID = "f65gNBze08FouWrKvgjXMMuE4Zb4I5r8";
const aliasMap = aliases as Record<string, string>;

function extractBranchNumber(name: string): string | null {
  const match = name.trim().match(/(?:\((\d+)\)|\b(\d+))(?:\s+pharmacy)?$/i);
  return match?.[1] ?? match?.[2] ?? null;
}

it("maps confirmed numbered I Stock and MEGA spelling variants to their exact branch names", () => {
  const expected: Record<string, string> = {
    "Mg Tin U 1": "U Mg Tin 1",
    "Mg Tin U 3": "U Mg Tin 3",
    "Soe Naing U 1": "Ko Soe Naing 1",
    "Soe Naing U 2": "Ko Soe Naing 2",
    "MAUNG TIN U (1) PHARMACY": "U Mg Tin 1",
    "MAUNG TIN  U (3)": "U Mg Tin 3",
    "MAUNG TIN U (3)": "U Mg Tin 3",
    "SOE NAING U PHARMACY (2)": "Ko Soe Naing 2",
  };
  for (const [raw, canonical] of Object.entries(expected)) {
    expect(aliasMap[raw]).toBe(canonical);
  }
});

it("never strips or changes trailing branch numbers in customer aliases", () => {
  for (const [raw, canonical] of Object.entries(aliasMap)) {
    const rawNum = extractBranchNumber(raw);
    if (rawNum !== null) {
      expect(extractBranchNumber(canonical), `${raw} -> ${canonical}`).toBe(rawNum);
    }
  }
  expect(aliasMap["Mg Tin U 1"]).not.toBe(aliasMap["Mg Tin U 3"]);
  expect(aliasMap["Soe Naing U 1"]).not.toBe(aliasMap["Soe Naing U 2"]);
  expect(aliasMap["Bo Bo 3"]).toBe("BO BO 3");
});

it("keeps unnumbered customer names unmapped globally while preserving the single invoice override for the reviewed owner", () => {
  for (const unnumbered of ["Soe Naing", "Ko Soe Naing", "Maung Tin", "SOE NAING U PHARMACY"]) {
    expect(Object.prototype.hasOwnProperty.call(aliasMap, unnumbered)).toBe(false);
  }
  const reviewed = JSON.parse(salesCustomerAliases(REVIEWED_OWNER_ID)) as Record<string, string>;
  expect(reviewed["MAEI|2026-08-19|26-27/MYK-001588|Ko Soe Naing"]).toBe("Ko Soe Naing 1");
  expect(salesCustomerAliases("other-owner")).toBe("{}");
});

it("preserves branch numbers verbatim in Mega Original Name mappings and flags conflicting numbers on the same invoice", () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Order Date", "Customer Name", "Order No", "Original Name"],
      [46188, "Voucher A", 101, "U Mg Tin 1"],
      [46189, "Voucher B", 102, "U Mg Tin 3"],
      [46190, "Voucher C", 103, "Ko Soe Naing 1"],
      [46191, "Voucher D", 104, "Ko Soe Naing 2"],
      [46192, "Dr.Aye Chan", 105, "MAUNG TIN U (1) PHARMACY"],
      [46193, "INN NGE,U PHARMACY", 106, "BO BO (2)"],
      [46194, "Voucher X", 107, "U Mg Tin 1"],
      [46194, "Voucher X", 107, "U Mg Tin 3"],
    ]),
    "June",
  );
  const parsed = parseMegaMapping(wb);
  expect(parsed.conflicts).toEqual(["2026-06-21|107"]);
  expect(parsed.mappings.map((m) => m.originalName)).toEqual([
    "U Mg Tin 1",
    "U Mg Tin 3",
    "Ko Soe Naing 1",
    "Ko Soe Naing 2",
    "MAUNG TIN U (1) PHARMACY",
    "BO BO (2)",
  ]);

  const matched = megaCustomers(
    [
      { saleDate: new Date("2026-06-15"), refNo: "101", customerName: "Voucher A" },
      { saleDate: new Date("2026-06-16"), refNo: "102", customerName: "Voucher B" },
      { saleDate: new Date("2026-06-17"), refNo: "103", customerName: "Voucher C" },
      { saleDate: new Date("2026-06-18"), refNo: "104", customerName: "Voucher D" },
      { saleDate: new Date("2026-06-19"), refNo: "105", customerName: "Dr.Aye Chan" },
      { saleDate: new Date("2026-06-20"), refNo: "106", customerName: "INN NGE,U PHARMACY" },
      { saleDate: new Date("2026-06-21"), refNo: "107", customerName: "Voucher X" },
    ],
    parsed.mappings,
  );
  expect(matched.map((r) => r.originalName)).toEqual([
    "U Mg Tin 1",
    "U Mg Tin 3",
    "Ko Soe Naing 1",
    "Ko Soe Naing 2",
    "MAUNG TIN U (1) PHARMACY",
    "BO BO (2)",
    null,
  ]);
});

it.skipIf(process.env.CHECK_COMPANY_SQL !== "1")(
  "groups numbered aliases and Mega original_name in Top Customers without merging distinct branch numbers or unnumbered names",
  async () => {
    loadEnvConfig(process.cwd());
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    const owner = { user_id: "fixture", deleted_at: null };
    const baseSale = { ...owner, sale_date: "2026-08-10", item_code: "P1", item_name: "Item", product_id: null, foc_qty: 0, return_qty: 0, sale_qty: 1 };
    const fixtures = {
      pharma_product: [],
      sales_line: [
        // I Stock — Mg Tin 1 vs 3
        { ...baseSale, id: "i1", channel: "ISTOCK", ref_no: "I1", customer_name: "Mg Tin U 1", amount: 10 },
        { ...baseSale, id: "i2", channel: "ISTOCK", ref_no: "I2", customer_name: "Mg Tin 1", amount: 20 },
        { ...baseSale, id: "i3", channel: "ISTOCK", ref_no: "I3", customer_name: "Mg Tin U 3", amount: 30 },
        { ...baseSale, id: "i4", channel: "ISTOCK", ref_no: "I4", customer_name: "Mg Tin 3", amount: 40 },
        // I Stock — Soe Naing 1 vs 2
        { ...baseSale, id: "i5", channel: "ISTOCK", ref_no: "I5", customer_name: "Soe Naing U 1", amount: 50 },
        { ...baseSale, id: "i6", channel: "ISTOCK", ref_no: "I6", customer_name: "Soe Naing 1", amount: 60 },
        { ...baseSale, id: "i7", channel: "ISTOCK", ref_no: "I7", customer_name: "Soe Naing U 2", amount: 70 },
        { ...baseSale, id: "i8", channel: "ISTOCK", ref_no: "I8", customer_name: "Soe Naing 2", amount: 80 },
        // I Stock — unnumbered must remain separate
        { ...baseSale, id: "u1", channel: "ISTOCK", ref_no: "U1", customer_name: "Maung Tin", amount: 5 },
        { ...baseSale, id: "u2", channel: "ISTOCK", ref_no: "U2", customer_name: "Soe Naing", amount: 7 },
        // MEGA — direct numbered spellings
        { ...baseSale, id: "m1", channel: "MEGA", ref_no: "2001", customer_name: "MAUNG TIN U (1) PHARMACY", amount: 100 },
        { ...baseSale, id: "m2", channel: "MEGA", ref_no: "2002", customer_name: "MAUNG TIN  U (3)", amount: 200 },
        { ...baseSale, id: "m3", channel: "MEGA", ref_no: "2003", customer_name: "SOE NAING U PHARMACY (2)", amount: 300 },
        // MEGA — unnumbered must remain separate
        { ...baseSale, id: "m4", channel: "MEGA", ref_no: "2004", customer_name: "SOE NAING U PHARMACY", amount: 11 },
        // MEGA — mapped via mega_customer_mapping
        { ...baseSale, id: "m5", channel: "MEGA", ref_no: "2005", customer_name: "Dr.Aye Chan", amount: 1000 },
        { ...baseSale, id: "m6", channel: "MEGA", ref_no: "2006", customer_name: "SHWE LA PHARMACY", amount: 400 },
        // MEGA — mismatched customer_name must NOT be mis-attributed
        { ...baseSale, id: "m7", channel: "MEGA", ref_no: "2007", customer_name: "Other Shop", amount: 500 },
        // MEGA — separate branch numbers from mega_customer_mapping
        { ...baseSale, id: "m8", channel: "MEGA", ref_no: "2008", customer_name: "Voucher 1", amount: 15 },
        { ...baseSale, id: "m9", channel: "MEGA", ref_no: "2009", customer_name: "Voucher 3", amount: 25 },
      ],
      mega_customer_mapping: [
        { user_id: "fixture", invoice_key: "2026-08-10|2005", voucher_name: "Dr.Aye Chan", original_name: "MAUNG TIN U (1) PHARMACY" },
        { user_id: "fixture", invoice_key: "2026-08-10|2006", voucher_name: "SHWE LA PHARMACY", original_name: "Ma Phyo Hsu Hlaing" },
        { user_id: "fixture", invoice_key: "2026-08-10|2007", voucher_name: "Someone Else", original_name: "Wrong Target" },
        { user_id: "fixture", invoice_key: "2026-08-10|2008", voucher_name: "Voucher 1", original_name: "U Mg Tin 1" },
        { user_id: "fixture", invoice_key: "2026-08-10|2009", voucher_name: "Voucher 3", original_name: "U Mg Tin 3" },
      ],
    };

    try {
      const query = pharmacySalesAnalysis(
        "fixture",
        new Date("2026-08-01"),
        new Date("2026-09-01"),
        50,
        "",
        salesCustomerAliases(REVIEWED_OWNER_ID),
      );
      const values = [...query.values];
      const ctes = Object.entries(fixtures).map(([table, data]) => {
        values.push(JSON.stringify(data));
        return `${table} AS (SELECT * FROM jsonb_populate_recordset(NULL::public.${table}, $${values.length}::jsonb))`;
      });
      const sql = `WITH ${ctes.join(",")}, result AS (${query.sql}) SELECT * FROM result`;
      const rows = (await pool.query(sql, values)).rows;

      const byCustomer = new Map(
        rows
          .filter((r) => r.kind === "customer")
          .map((r) => [
            r.key as string,
            {
              amount: Number(r.amount),
              lines: Number(r.lines),
              sourceNames: JSON.parse((r.name as string) ?? "[]") as string[],
            },
          ]),
      );

      // Total preserved with zero duplication
      const expectedTotal = fixtures.sales_line.reduce((s, r) => s + r.amount, 0);
      expect(Number(rows.find((r) => r.kind === "total")?.amount)).toBe(expectedTotal);

      // Numbered groups rolled up cleanly and kept separate across numbers
      expect(byCustomer.get("U Mg Tin 1")).toMatchObject({ amount: 1145, lines: 5 });
      expect(byCustomer.get("U Mg Tin 1")?.sourceNames).toEqual(
        expect.arrayContaining(["Mg Tin U 1", "Mg Tin 1", "MAUNG TIN U (1) PHARMACY", "Dr.Aye Chan", "Voucher 1"]),
      );
      expect(byCustomer.get("U Mg Tin 3")).toMatchObject({ amount: 295, lines: 4 });
      expect(byCustomer.get("U Mg Tin 3")?.sourceNames).toEqual(
        expect.arrayContaining(["Mg Tin U 3", "Mg Tin 3", "MAUNG TIN  U (3)", "Voucher 3"]),
      );
      expect(byCustomer.get("Ko Soe Naing 1")).toMatchObject({ amount: 110, lines: 2 });
      expect(byCustomer.get("Ko Soe Naing 2")).toMatchObject({ amount: 450, lines: 3 });

      // Mega Original Name override (no alias)
      expect(byCustomer.get("Ma Phyo Hsu Hlaing")).toMatchObject({
        amount: 400,
        lines: 1,
        sourceNames: ["SHWE LA PHARMACY"],
      });

      // Mismatched invoice stays on raw customer_name
      expect(byCustomer.get("Other Shop")).toMatchObject({ amount: 500, lines: 1 });
      expect(byCustomer.has("Wrong Target")).toBe(false);

      // Unnumbered customers stay separate
      expect(byCustomer.get("Maung Tin")).toMatchObject({ amount: 5, lines: 1 });
      expect(byCustomer.get("Soe Naing")).toMatchObject({ amount: 7, lines: 1 });
      expect(byCustomer.get("SOE NAING U PHARMACY")).toMatchObject({ amount: 11, lines: 1 });
    } finally {
      await pool.end();
    }
  },
  60000,
);
