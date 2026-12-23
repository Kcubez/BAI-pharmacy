// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { expect, it } from "vitest";
import { parseCashBankWorkbook } from "@/lib/pharmacy-cash-bank";

const DIR = "data-files/new data files";
const WORKBOOKS = [
  { file: "June Cash And Bank2026 (1).xlsx", period: "2026-06", entries: 2395, postTotalRows: [], hasNegatives: true },
  { file: "July Bank And Cash2026.xlsx", period: "2026-07", entries: 2693, postTotalRows: [], hasNegatives: false },
  { file: "August Cash And Bank2026.xlsx", period: "2026-08", entries: 2613, postTotalRows: [2618, 2619], hasNegatives: false },
  { file: "September Cash And Bank2026(offline).xlsx", period: "2026-09", entries: 2627, postTotalRows: [2631, 2632], hasNegatives: false },
  { file: "October cash and bank2026.xlsx", period: "2026-10", entries: 2540, postTotalRows: [2544, 2545, 2546, 2548, 2549], hasNegatives: false },
  { file: "November cash and bank2026(new).xlsx", period: "2026-11", entries: 2399, postTotalRows: [], hasNegatives: true },
  { file: "December Cash and Bank2026.xlsx", period: "2026-12", entries: 950, postTotalRows: [], hasNegatives: true },
] as const;

const allExist = WORKBOOKS.every((w) => existsSync(path.join(DIR, w.file)));

it.skipIf(!allExist)(
  "parses all seven Cash & Bank workbooks with exact row counts, COA dates, post-Total issues, and skipped June Sheet1",
  () => {
    let totalEntries = 0;

    for (const spec of WORKBOOKS) {
      const buf = readFileSync(path.join(DIR, spec.file));
      const parsed = parseCashBankWorkbook(buf, "owner-1", spec.file);

      expect(parsed.period, spec.file).toBe(spec.period);
      expect(parsed.entries.length, spec.file).toBe(spec.entries);
      totalEntries += parsed.entries.length;

      // Debit + Bank Charge === Debit Total across every dated ledger row
      const mismatches = parsed.issues.filter((i) => i.issueKind === "debit_mismatch");
      expect(mismatches, `${spec.file} debit mismatches`).toHaveLength(0);

      // Post-Total scratchpad rows captured explicitly with exact Excel row numbers
      const postTotal = parsed.issues
        .filter((i) => i.issueKind === "post_total_row")
        .map((i) => i.sourceRowNumber)
        .sort((a, b) => a - b);
      expect(postTotal, `${spec.file} post-Total rows`).toEqual([...spec.postTotalRows]);

      // Exact 1-based Excel row numbering on opening balance row 2 + rawData preservation
      expect(parsed.entries[0]?.sourceRowNumber, spec.file).toBe(2);
      expect(Object.keys(parsed.entries[0]?.rawData ?? {}).length, spec.file).toBeGreaterThan(0);
      expect(Object.keys(parsed.reconciliations[0]?.rawData ?? {}).length, spec.file).toBeGreaterThan(0);
      if (spec.period === "2026-10") {
        // October COA Safe Cash has duplicate "အစွန်း+Safe cash" headers (col 5 and col 9).
        const safeCash = parsed.reconciliations.find(
          (r) => r.section === "cash" && r.accountRaw.toLowerCase() === "safe cash",
        );
        expect(safeCash?.rawData).toHaveProperty("အစွန်း+Safe cash");
        expect(safeCash?.rawData).toHaveProperty("အစွန်း+Safe cash (col_9)");
      }
      if (spec.period === "2026-07") {
        // July ledger contains extra unmapped columns beyond col 13; ensure rawData preserves them.
        const hasExtraCols = parsed.entries.some((e) =>
          Object.keys(e.rawData).some((k) => k.startsWith("col_")),
        );
        expect(hasExtraCols, "July extra columns preserved in rawData").toBe(true);
      }

      // Unique & deterministic import keys
      const keys = parsed.entries.map((e) => e.importKey);
      expect(new Set(keys).size, `${spec.file} unique keys`).toBe(keys.length);
      const parsedAgain = parseCashBankWorkbook(buf, "owner-1", spec.file);
      expect(parsedAgain.entries.map((e) => e.importKey)).toEqual(keys);

      // Negative values preserved where present
      const hasNeg = parsed.entries.some(
        (e) => (e.opening ?? 0) < 0 || (e.credit ?? 0) < 0 || (e.debit ?? 0) < 0 || (e.bankCharge ?? 0) < 0,
      );
      expect(hasNeg, `${spec.file} negative preservation`).toBe(spec.hasNegatives);

      // Both COA layouts parse bank & cash accounts without expense summary rows leaking in
      expect(parsed.coaSheet, spec.file).toBe("COA");
      expect(parsed.reconciliations.filter((r) => r.section === "bank").length, spec.file).toBeGreaterThanOrEqual(9);
      expect(parsed.reconciliations.filter((r) => r.section === "cash").length, spec.file).toBeGreaterThanOrEqual(3);
      expect(
        parsed.reconciliations.some((r) => /^(transfer fund|office expense|salary & wages)$/i.test(r.accountRaw)),
        `${spec.file} excludes non-account rollups from COA reconciliation`,
      ).toBe(false);

      // June Sheet1 excluded from automatic import and surfaced as skipped_sheet issue
      if (spec.period === "2026-06") {
        const skippedIssue = parsed.issues.find(
          (i) => i.issueKind === "skipped_sheet" && i.sourceSheet === "Sheet1",
        );
        expect(skippedIssue).toBeDefined();
        expect(skippedIssue?.message).toContain("117");
      }

      // December preserves actual COA reconcile date (2026-12-11) separately from ledger max date (2026-12-12)
      if (spec.period === "2026-12") {
        expect(parsed.dateRange.to).toBe("2026-12-12");
        expect(parsed.reconcileDateRange.from).toBe("2026-12-11");
        expect(parsed.reconcileDateRange.to).toBe("2026-12-11");
      }
    }

    expect(totalEntries).toBe(16217);
  },
);

it("flags undated ledger rows above Total, preserves negatives, and gives identical rows unique importKeys", () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ["Date", "Company", "Number", "Pharmacy", "Customer", "Bank", "Remark", "Opening", "Credit", "Debit", "Bank Charge", "Debit Total", "Balance", "ExtraNote", "ExtraNote"],
      [46204, "Mega", "INV-1", null, "Shop A", "AYA", "dup", null, 1000, null, null, 0, null, "raw-cell-1", "raw-cell-2"],
      [46204, "Mega", "INV-1", null, "Shop A", "AYA", "dup", null, 1000, null, null, 0, null, "raw-cell-1", "raw-cell-2"],
      [46204, "Adjustment", null, null, null, "Cash", "negative", -500, null, 100, 10, 110, null, null, null],
      [null, "Mystery", null, null, null, "AYA", "missing date", null, 25000, null, null, 0, null, null, null],
      [46204, "BadTotal", null, null, null, "AYA", "mismatch", null, null, 100, 10, 999, null, null, null],
      ["Total", null, null, null, null, null, null, -500, 27000, 200, 20, 1109, null, null, null],
      [null, null, null, null, null, null, "scratchpad", null, 55555, null, null, null, null, null, null],
    ]),
    "July",
  );
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
  const parsed = parseCashBankWorkbook(buf, "u1", "test.xlsx");

  expect(parsed.period).toBe("2026-07");
  expect(parsed.entries).toHaveLength(4);
  expect(parsed.entries[0].importKey).not.toBe(parsed.entries[1].importKey);
  expect(parsed.entries[0].rawData).toMatchObject({
    Company: "Mega",
    Number: "INV-1",
    ExtraNote: "raw-cell-1",
    "ExtraNote (col_15)": "raw-cell-2",
  });
  expect(parsed.entries[2].opening).toBe(-500);

  expect(parsed.issues.map((i) => [i.issueKind, i.sourceRowNumber])).toEqual([
    ["undated_ledger_row", 5],
    ["debit_mismatch", 6],
    ["post_total_row", 8],
  ]);
});
