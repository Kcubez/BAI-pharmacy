// @vitest-environment node
import { expect, it } from "vitest";
import { loadEnvConfig } from "@next/env";
import { Pool } from "pg";
import { pharmacySalesAnalysis, pharmacyOverviewTotals, pharmacyCompanies, pharmacyCompanySales, pharmacyOpenArSummary, pharmacyOpenApSummary, pharmacyMonthlySales, pharmacyMonthlyCollections, pharmacyMonthlyPurchases } from "@/generated/prisma/sql";

// READ ONLY: CTEs shadow application tables with in-memory JSON fixture rows.
// No inserts, temporary tables or deletes occur on the configured database.
it.skipIf(process.env.CHECK_COMPANY_SQL !== "1")("scopes actual PostgreSQL aggregates across all domains, Zifam divisions and owners", async () => {
  loadEnvConfig(process.cwd());
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const owner = { user_id: "fixture", deleted_at: null };
  const products = [{ ...owner, id: "pz", item_code: "Z", principal: "ZIFAM-ALARIS" }, { ...owner, id: "po", item_code: "O", principal: "Other" }];
  const sale = { ...owner, sale_date: "2026-08-10", item_code: "Z", product_id: "pz", customer_name: "Same Customer", channel: "ISTOCK", foc_qty: 0, return_qty: 0 };
  const fixtures = {
    pharma_product: products,
    sales_line: [
      { ...sale, id: "s1", principal: "ZIFAM-ALARIS", amount: 100, sale_qty: 10 },
      { ...sale, id: "s2", principal: "NOVA", amount: 50, sale_qty: 5 },
      { ...sale, id: "s3", principal: "Other", item_code: "O", product_id: "po", customer_name: "Other Customer", amount: 200, sale_qty: 20 },
      { ...sale, id: "s4", principal: null, amount: 25, sale_qty: 2 },
      { ...sale, id: "s5", principal: null, product_id: null, item_code: "NO-MAP", amount: 30, sale_qty: 3 },
      { ...sale, id: "deleted", principal: "Zifam", amount: 900, deleted_at: "2026-08-11" },
      { ...sale, id: "foreign", principal: "Zifam", amount: 1000, user_id: "another-owner" },
      { ...sale, id: "m1", channel: "MEGA", principal: null, product_id: null, item_code: "MEGA-ONLY", amount: 40, sale_qty: 4 },
      { ...sale, id: "z1", channel: "MAEI", principal: null, product_id: null, item_code: "ZIFAM-ONLY", amount: 60, sale_qty: 6 },
      { ...sale, id: "h1", principal: "Dr.Reddy's", amount: 80, sale_qty: 8 },
      { ...sale, id: "n1", principal: "HETERO", amount: 90, sale_qty: 9 },
      { ...sale, id: "k1", principal: "Emcure", amount: 110, sale_qty: 11 },
      { ...sale, id: "d1", principal: "Surgeway", amount: 120, sale_qty: 12 },
      { ...sale, id: "previous", principal: "Zifam", amount: 75, sale_date: "2026-07-10" },
    ],
    receivable: [
      { ...owner, company_name: "ZIFAM-GRACE", invoice_date: "2026-08-01", due_date: "2026-08-15", net_amount: 100, paid_date: "2026-08-15", payment_status: "paid", bank: "Bank A" },
      { ...owner, company_name: "NOVA", invoice_date: "2026-08-01", due_date: "2026-08-20", net_amount: 150, payment_status: "pending" },
      { ...owner, company_name: "Dr Reddy", invoice_date: "2026-08-01", due_date: "2026-08-20", net_amount: 45, payment_status: "pending" },
      { ...owner, company_name: "Himalaya", invoice_date: "2026-08-01", due_date: "2026-08-20", net_amount: 55, payment_status: "pending" },
      { ...owner, company_name: "Other", invoice_date: "2026-08-01", due_date: "2026-08-20", net_amount: 250, payment_status: "pending" },
    ],
    purchase_invoice: [
      { ...owner, company_name: null, supplier_name: "Zifam", invoice_date: "2026-08-10", due_date: "2026-08-20", net_amount: 70, status: "unpaid" },
      { ...owner, company_name: "Dr Reddy", invoice_date: "2026-08-01", due_date: "2026-08-20", net_amount: 45, payment_status: "pending" },
      { ...owner, company_name: "Himalaya", invoice_date: "2026-08-10", due_date: "2026-08-20", net_amount: 300, status: "unpaid" },
    ],
    stock_snapshot: [
      { ...owner, product_id: "pz", item_code: "Z", amount: 100, qty: 10, year: 2026, month: 8 },
      { ...owner, product_id: "po", item_code: "O", amount: 200, qty: 20, year: 2026, month: 8 },
      { ...owner, product_id: null, item_code: "NO-MAP", amount: 300, qty: 30, year: 2026, month: 8 },
      { ...owner, product_id: "pz", item_code: "Z", amount: 999, qty: 99, year: 2026, month: 7 },
    ],
    expiry_lot: [{ ...owner, product_id: "pz", item_code: "Z", exp_date: "2026-09-15" }, { ...owner, product_id: "po", item_code: "O", exp_date: "2026-09-15" }],
    mega_customer_mapping: [],
  };
  const run = async (query: { sql: string; values: readonly unknown[] }) => {
    const values = [...query.values];
    const ctes = Object.entries(fixtures).map(([table, data]) => {
      values.push(JSON.stringify(data));
      return `${table} AS (SELECT * FROM jsonb_populate_recordset(NULL::public.${table}, $${values.length}::jsonb))`;
    });
    const sql = `WITH ${ctes.join(",")}, result AS (${query.sql}) SELECT * FROM result`;
    return (await pool.query(sql, values)).rows;
  };
  const start = new Date("2026-08-01"), end = new Date("2026-09-01"), asOf = new Date("2026-08-31T23:59:59Z"), expiry = new Date("2026-12-01");
  try {
    for (const [company, amount] of [["", 905], ["zifam", 235], ["mega", 40], ["hero", 80], ["nnmm", 90], ["kcl", 110], ["medizone", 120], ["other", 200], ["unknown", 30], ["absent", 0], ["x' OR 1=1 --", 0]] as const) {
      const sales = await run(pharmacySalesAnalysis("fixture", start, end, 1, company, "{}"));
      expect(sales.find(r => r.kind === "total").amount).toBe(amount);
      const totals = (await run(pharmacyOverviewTotals("fixture", start, end, asOf, expiry, company)))[0];
      expect(totals.sales).toBe(amount);
      if (company === "zifam") {
        expect(totals).toMatchObject({ collected: 100, purchased: 70, stockValue: 100, stockSkus: 1, expiring90: 1 });
        expect(totals.collectionByBank).toEqual([{ bank: "Bank A", amount: 100, invoices: 1 }]);
      }
      if (company === "unknown") expect(totals.stockValue).toBe(300);
    }
    const options = await run(pharmacyCompanies("fixture"));
    expect(options.map(r => r.company)).toEqual(["hero", "kcl", "medizone", "mega", "nnmm", "other", "unknown", "zifam"]);
    const companyTotals = await run(pharmacyCompanySales("fixture", start, end, "zifam"));
    expect(companyTotals).toEqual([{ company: "zifam", total: 235 }]);
    const ar = await run(pharmacyOpenArSummary(end, "fixture", ["pending", "overdue"], false, "zifam"));
    expect(ar[0]).toMatchObject({ company: "zifam", outstanding: 150, overdue: 150 });
    const ap = await run(pharmacyOpenApSummary(end, "fixture", ["unpaid", "partial", "overdue"], start, end, false, "zifam"));
    expect(ap[0]).toMatchObject({ outstanding: 70, overdue: 70 });
    const heroAR = await run(pharmacyOpenArSummary(end, "fixture", ["pending", "overdue"], false, "hero"));
    expect(heroAR[0]).toMatchObject({ company: "hero", outstanding: 45 });
    const nnmmAR = await run(pharmacyOpenArSummary(end, "fixture", ["pending", "overdue"], false, "nnmm"));
    expect(nnmmAR[0]).toMatchObject({ company: "nnmm", outstanding: 55 });
    expect((await run(pharmacyMonthlySales("fixture", start, end, "zifam")))[0].total).toBe(235);
    expect((await run(pharmacyMonthlyCollections("fixture", start, end, "zifam")))[0].total).toBe(100);
    expect((await run(pharmacyMonthlyPurchases("fixture", start, end, "zifam")))[0].total).toBe(70);
  } finally { await pool.end(); }
}, 60000);
