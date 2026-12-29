// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCashBankWorkbook } from "@/lib/pharmacy-cash-bank";
import {
  buildFlowCategoryWhere,
  classifyCompanyLabel,
  computeCashBankFlowStatement,
  UNSPECIFIED_CUSTOMER_TOKEN,
} from "@/lib/pharmacy-cash-bank-flow";

const DATA_DIR = path.join(process.cwd(), "data-files", "new data files");

const WORKBOOKS = [
  { period: "2026-06", file: "June Cash And Bank2026 (1).xlsx", expectedTfDiff: 1_925_000 },
  { period: "2026-07", file: "July Bank And Cash2026.xlsx", expectedTfDiff: 8_000 },
  { period: "2026-08", file: "August Cash And Bank2026.xlsx", expectedTfDiff: 0 },
  { period: "2026-09", file: "September Cash And Bank2026(offline).xlsx", expectedTfDiff: 0 },
  { period: "2026-10", file: "October cash and bank2026.xlsx", expectedTfDiff: 9_465_315.33 },
  { period: "2026-11", file: "November cash and bank2026(new).xlsx", expectedTfDiff: -20_990_195 },
  { period: "2026-12", file: "December Cash and Bank2026.xlsx", expectedTfDiff: 10_324_881 },
] as const;

function loadParsed(file: string) {
  const buf = readFileSync(path.join(DATA_DIR, file));
  return parseCashBankWorkbook(buf, "test-user", file);
}

describe("Cash & Bank Flow Statement — Sample for MOT (August 2026)", () => {
  it("reproduces every exact line total from Sample for MOT with 0.00 diff", () => {
    const parsed = loadParsed("August Cash And Bank2026.xlsx");
    const stmt = computeCashBankFlowStatement({
      entries: parsed.entries,
      reconciliations: parsed.reconciliations,
      options: { periodsInRange: [parsed.period], isMultiPeriod: false },
    });

    // Opening Balance (G5)
    expect(stmt.openingBalance).toBeCloseTo(1_197_067_602.27, 2);

    // Cash InFlow (4 Main Categories)
    expect(stmt.inflow.customerReceipts.total).toBeCloseTo(1_338_071_137.25, 2);
    expect(stmt.inflow.internalTransfer.total).toBeCloseTo(856_631_040.9, 2);
    expect(stmt.inflow.otherReceipts.total).toBeCloseTo(936_000, 2);
    expect(stmt.inflow.ownersReceipts.total).toBeCloseTo(2_389_656_973.06, 2);
    expect(stmt.totalInflow).toBeCloseTo(4_585_295_151.21, 2);

    // Spot-check operating companies (including case-insensitive Dr.reddy + Dr.Reddy merge)
    const drReddy = stmt.inflow.customerReceipts.byCompany.find((c) => c.label === "Dr.Reddy");
    expect(drReddy?.amount).toBeCloseTo(29_845_320, 2);
    expect(drReddy?.rawLabels).toEqual(expect.arrayContaining(["Dr.reddy", "Dr.Reddy"]));

    const mega = stmt.inflow.customerReceipts.byCompany.find((c) => c.label === "Mega");
    expect(mega?.amount).toBeCloseTo(511_189_204.25, 2);

    const zifam = stmt.inflow.customerReceipts.byCompany.find((c) => c.label === "Zifam");
    expect(zifam?.amount).toBeCloseTo(325_036_886, 2);

    // Owners' breakdown checks (EM, EDM, Shop, Shop expense, Bring next month)
    const ownersIn = Object.fromEntries(
      stmt.inflow.ownersReceipts.bySubcategory.map((s) => [s.label, s.amount]),
    );
    expect(ownersIn["EDM"]).toBeCloseTo(16_812_683.06, 2);
    expect(ownersIn["Shop"]).toBeCloseTo(49_390_340, 2);
    expect(ownersIn["EM"]).toBeCloseTo(2_303_453_950, 2);
    expect(ownersIn["Bring next month"]).toBeCloseTo(20_000_000, 2);

    // Cash OutFlow (4 Main Categories)
    expect(stmt.outflow.supplierPayments.total).toBeCloseTo(1_483_173_640, 2);
    expect(stmt.outflow.internalTransfer.total).toBeCloseTo(856_631_040.9, 2);
    expect(stmt.outflow.expenses.total).toBeCloseTo(22_876_999.87, 2);
    expect(stmt.outflow.expenses.bankCharges.total).toBeCloseTo(353_413.87, 2);
    expect(stmt.outflow.ownersPayments.total).toBeCloseTo(2_086_675_201, 2);
    expect(stmt.totalOutflow).toBeCloseTo(4_449_356_881.77, 2);

    // Prepaid zifam expenses net of credit recovery (4,313,000 - 1,700,000 = 2,613,000)
    const prepaidZifam = stmt.outflow.expenses.items.find((e) => e.label === "Prepaid zifam expenses");
    expect(prepaidZifam?.grossDebit).toBeCloseTo(4_313_000, 2);
    expect(prepaidZifam?.creditRecovery).toBeCloseTo(1_700_000, 2);
    expect(prepaidZifam?.amount).toBeCloseTo(2_613_000, 2);

    // Closing Balance & exact 0.00 tally checks
    expect(stmt.closingBalance).toBeCloseTo(1_333_005_871.71, 2);
    expect(stmt.reconciliationDiff).toBeCloseTo(0, 2);
    expect(stmt.isBalanced).toBe(true);
    expect(stmt.internalTransferCheck.diff).toBeCloseTo(0, 2);
    expect(stmt.internalTransferCheck.isTally).toBe(true);
    expect(stmt.unclassifiedLabels).toEqual([]);
  });
});

describe("Cash & Bank Flow Statement — all 7 workbooks regression", () => {
  it("reconciles to 0.00 with zero unclassified labels for every month Jun–Dec 2026", () => {
    for (const wb of WORKBOOKS) {
      const parsed = loadParsed(wb.file);
      const stmt = computeCashBankFlowStatement({
        entries: parsed.entries,
        reconciliations: parsed.reconciliations,
        options: { periodsInRange: [parsed.period], isMultiPeriod: false },
      });

      expect(stmt.periodsInRange).toEqual([wb.period]);
      expect(stmt.unclassifiedLabels, `${wb.period} unclassified labels`).toEqual([]);
      expect(stmt.reconciliationDiff, `${wb.period} reconciliationDiff`).toBeCloseTo(0, 2);
      expect(stmt.isBalanced, `${wb.period} isBalanced`).toBe(true);
      expect(stmt.internalTransferCheck.diff, `${wb.period} transfer diff`).toBeCloseTo(
        wb.expectedTfDiff,
        2,
      );
    }
  });
});

describe("Cash & Bank Flow Statement — date roll-forward, multi-month & filters", () => {
  it("rolls forward opening balance accurately for mid-month day and week ranges", () => {
    const parsed = loadParsed("August Cash And Bank2026.xlsx");
    const aug1to14 = parsed.entries.filter((e) => e.entryDate.toISOString().slice(0, 10) <= "2026-08-14");
    const aug15 = parsed.entries.filter((e) => e.entryDate.toISOString().slice(0, 10) === "2026-08-15");
    const aug1to9 = parsed.entries.filter((e) => e.entryDate.toISOString().slice(0, 10) <= "2026-08-09");
    const aug10to16 = parsed.entries.filter((e) => {
      const d = e.entryDate.toISOString().slice(0, 10);
      return d >= "2026-08-10" && d <= "2026-08-16";
    });

    const stmt1to14 = computeCashBankFlowStatement({
      entries: aug1to14,
      options: { periodsInRange: ["2026-08"], isMultiPeriod: false },
    });
    const stmt15 = computeCashBankFlowStatement({
      entries: aug15,
      priorEntries: aug1to14,
      options: { periodsInRange: ["2026-08"], isMultiPeriod: false },
    });
    expect(stmt15.openingBalance).toBeCloseTo(stmt1to14.closingBalance!, 2);
    expect(stmt15.reconciliationDiff).toBeCloseTo(0, 2);

    const stmtWeek = computeCashBankFlowStatement({
      entries: aug10to16,
      priorEntries: aug1to9,
      options: { periodsInRange: ["2026-08"], isMultiPeriod: false },
    });
    expect(stmtWeek.reconciliationDiff).toBeCloseTo(0, 2);
  });

  it("handles multi-month range without double-summing opening balances", () => {
    const june = loadParsed("June Cash And Bank2026 (1).xlsx");
    const july = loadParsed("July Bank And Cash2026.xlsx");

    const juneStmt = computeCashBankFlowStatement({
      entries: june.entries,
      options: { periodsInRange: ["2026-06"], isMultiPeriod: false },
    });
    const julyStmt = computeCashBankFlowStatement({
      entries: july.entries,
      options: { periodsInRange: ["2026-07"], isMultiPeriod: false },
    });

    const combined = computeCashBankFlowStatement({
      entries: [...june.entries, ...july.entries],
      latestPeriodAllEntriesUpToEnd: july.entries,
      options: { periodsInRange: ["2026-06", "2026-07"], isMultiPeriod: true },
    });

    expect(combined.isMultiPeriod).toBe(true);
    expect(combined.openingBalance).toBeCloseTo(juneStmt.openingBalance!, 2);
    expect(combined.closingBalance).toBeCloseTo(julyStmt.closingBalance!, 2);
    expect(combined.rolloverRebase).toBeCloseTo(julyStmt.openingBalance! - juneStmt.closingBalance!, 2);
  });

  it("filters accurately to a single bank account (AYA in August)", () => {
    const parsed = loadParsed("August Cash And Bank2026.xlsx");
    const ayaEntries = parsed.entries.filter((e) => e.accountRaw === "AYA");
    const stmt = computeCashBankFlowStatement({
      entries: ayaEntries,
      options: { accountFilter: "AYA", periodsInRange: ["2026-08"], isMultiPeriod: false },
    });

    expect(stmt.hasAccountFilter).toBe(true);
    expect(stmt.openingBalance).toBeCloseTo(26_681_950.56, 2);
    expect(stmt.closingBalance).toBeCloseTo(44_549_642.33, 2);
    expect(stmt.reconciliationDiff).toBeCloseTo(0, 2);
  });

  it("classifies Shop expense as owners and builds drill-down filters cleanly", () => {
    expect(classifyCompanyLabel("Shop expense").kind).toBe("owners");
    expect(classifyCompanyLabel("Eectricity charges").canonicalLabel).toBe("Electricity charges");
    expect(classifyCompanyLabel("Prepaid NNMM  expenses").canonicalLabel).toBe("Prepaid NNMM expenses");
    expect(classifyCompanyLabel("Office Rent").kind).toBe("unclassified");
    expect(classifyCompanyLabel("Staff Bonus").kind).toBe("unclassified");

    const whereCustomer = buildFlowCategoryWhere(
      "customer_receipts",
      ["Dr.reddy", "Dr.Reddy"],
      UNSPECIFIED_CUSTOMER_TOKEN,
    );
    expect(whereCustomer).toMatchObject({ AND: expect.any(Array) });
    expect(buildFlowCategoryWhere("bank_charges")).toEqual({
      OR: [{ bankCharge: { gt: 0 } }, { bankCharge: { lt: 0 } }],
    });
    expect(buildFlowCategoryWhere("unclassified_out")).toMatchObject({ AND: expect.any(Array) });
    expect(buildFlowCategoryWhere("unclassified", ["Unlabeled"])).toMatchObject({
      AND: expect.any(Array),
    });
  });

  it("routes unknown labels to Needs Review (unclassified), never to Customer/Supplier", () => {
    const stmt = computeCashBankFlowStatement({
      entries: [
        {
          period: "2026-12",
          entryDate: "2026-12-01",
          companyRaw: "opening balance",
          accountRaw: "AYA",
          opening: 5_000_000,
          credit: null,
          debit: null,
          bankCharge: null,
        },
        {
          period: "2026-12",
          entryDate: "2026-12-02",
          companyRaw: "Mega",
          accountRaw: "AYA",
          opening: null,
          credit: 1_000_000,
          debit: null,
          bankCharge: null,
        },
        {
          period: "2026-12",
          entryDate: "2026-12-03",
          companyRaw: "Office Rent",
          accountRaw: "AYA",
          opening: null,
          credit: null,
          debit: 500_000,
          bankCharge: null,
        },
        {
          period: "2026-12",
          entryDate: "2026-12-04",
          companyRaw: "Mystery Refund",
          accountRaw: "AYA",
          opening: null,
          credit: 120_000,
          debit: null,
          bankCharge: null,
        },
      ],
      options: { periodsInRange: ["2026-12"], isMultiPeriod: false },
    });

    expect(stmt.inflow.customerReceipts.total).toBe(1_000_000);
    expect(stmt.outflow.supplierPayments.total).toBe(0);
    expect(stmt.unclassified.inTotal).toBe(120_000);
    expect(stmt.unclassified.outTotal).toBe(500_000);
    expect(stmt.unclassified.count).toBe(2);
    expect(stmt.unclassifiedLabels).toEqual(["Mystery Refund", "Office Rent"]);
    expect(stmt.openingBalance).toBe(5_000_000);
    expect(stmt.closingBalance).toBe(5_620_000);
    expect(stmt.reconciliationDiff).toBeCloseTo(0, 2);
  });

  it("keeps true full-account Opening/Closing balances separate when company filter is active", () => {
    const parsed = loadParsed("August Cash And Bank2026.xlsx");
    const megaEntries = parsed.entries.filter((e) => e.companyRaw === "Mega");

    const withFullScope = computeCashBankFlowStatement({
      entries: megaEntries,
      accountScopeEntries: parsed.entries,
      reconciliations: parsed.reconciliations,
      options: { companyFilter: "Mega", periodsInRange: ["2026-08"], isMultiPeriod: false },
    });

    expect(withFullScope.hasCompanyFilter).toBe(true);
    expect(withFullScope.accountBalanceScope).toBe("full_account");
    expect(withFullScope.inflow.customerReceipts.total).toBeCloseTo(511_189_204.25, 2);
    expect(withFullScope.openingBalance).toBeCloseTo(1_197_067_602.27, 2);
    expect(withFullScope.closingBalance).toBeCloseTo(1_333_005_871.71, 2);
    expect(withFullScope.reconciliationDiff).toBeNull();
    expect(withFullScope.isBalanced).toBeNull();
    expect(withFullScope.companyAccountFlows.length).toBeGreaterThan(0);

    const withoutFullScope = computeCashBankFlowStatement({
      entries: megaEntries,
      options: { companyFilter: "Mega", periodsInRange: ["2026-08"], isMultiPeriod: false },
    });

    expect(withoutFullScope.accountBalanceScope).toBe("unavailable");
    expect(withoutFullScope.openingBalance).toBeNull();
    expect(withoutFullScope.closingBalance).toBeNull();
    expect(withoutFullScope.reconciliationDiff).toBeNull();
  });
});
