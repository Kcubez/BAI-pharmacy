import { createHash } from "node:crypto";
import * as XLSX from "xlsx";
import { Prisma } from "@/generated/prisma/client";
import { parseExcelDate } from "@/lib/demand-parser";
import type { ImportSummary } from "@/lib/pharmacy-import";
import { auditPharmacyImport, pharmacyImportDb } from "@/lib/pharmacy-import-audit";
import { ImportSourceError } from "@/lib/pharmacy-source-policy";
import { prisma } from "@/lib/prisma";
import { restoreData, softDeleteData } from "@/lib/soft-delete";
import { normalizeHeaderKey, normalizeName, toNumber } from "@/lib/text-normalize";

// ─── Cash & Bank Phase 1 parser & audited importer ──────────────────────────
// Stores raw Monthly Ledger entries (Cash Book + Bank Book), COA bank/cash
// reconciliation summaries (kept separate from transaction-level Bank
// Statements), and explicit Import Issues (undated rows, post-Total scratchpad
// rows, skipped ledger-like sheets, Debit+BankCharge mismatches).
// No unconfirmed accounting KPI rules or account aliasing are applied here.

const MONTH_NAME_RE =
  /^(january|february|march|april|may|june|july|august|september|october|november|december)$/i;

const MONTH_INDEX: Record<string, string> = {
  january: "01",
  february: "02",
  march: "03",
  april: "04",
  may: "05",
  june: "06",
  july: "07",
  august: "08",
  september: "09",
  october: "10",
  november: "11",
  december: "12",
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  sept: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

const CASH_ACCOUNT_NAMES = new Set(["safe cash", "cash", "petty cash", "excess amt", "htoo"]);

const NON_ACCOUNT_COA_NAMES = new Set([
  "transfer fund",
  "em",
  "edm",
  "other income",
  "shop",
  "shop expense",
  "office expense",
  "eectricity charges",
  "electricity charges",
  "fuel cost",
  "gift & intertainment",
  "gift & entertainment",
  "meal allowance",
  "phone & wifi bill",
  "printing & stationary",
  "printing & stationery",
  "repair & maintenance-vehicle",
  "salary & wages",
  "transportation in",
  "delivery expenses",
  "expenses recovery",
  "government fees",
  "software expenses",
  "donation",
  "license fee",
  "bring next month",
]);

export type CashBankSection = "bank" | "cash" | "capital" | "edm" | "other";
export type CashBankIssueKind =
  | "undated_ledger_row"
  | "post_total_row"
  | "skipped_sheet"
  | "debit_mismatch"
  | "invalid_row";

export interface ParsedCashBankEntry {
  importKey: string;
  period: string;
  entryDate: Date;
  companyRaw: string | null;
  voucherNo: string | null;
  pharmacyName: string | null;
  customerName: string | null;
  accountRaw: string | null;
  remark: string | null;
  opening: number | null;
  credit: number | null;
  debit: number | null;
  bankCharge: number | null;
  debitTotal: number | null;
  runningBalance: number | null;
  sourceFileName: string;
  sourceSheet: string;
  sourceRowNumber: number;
  rawData: Record<string, unknown>;
}

export interface ParsedCashBankReconciliation {
  importKey: string;
  period: string;
  section: CashBankSection;
  accountRaw: string;
  openingBalance: number | null;
  debitTotal: number | null;
  creditTotal: number | null;
  recordedBalance: number | null;
  actualBankBalance: number | null;
  diff: number | null;
  reconcileDate: Date | null;
  remark: string | null;
  sourceFileName: string;
  sourceSheet: string;
  sourceRowNumber: number;
  rawData: Record<string, unknown>;
}

export interface ParsedCashBankIssue {
  importKey: string;
  period: string;
  issueKind: CashBankIssueKind;
  severity: "warning" | "error";
  message: string;
  sourceFileName: string;
  sourceSheet: string;
  sourceRowNumber: number;
  rawData: Record<string, unknown>;
}

export interface SkippedSheetInfo {
  sheetName: string;
  reason: string;
  detailRows: number | null;
}

export interface ParsedCashBankWorkbook {
  period: string;
  ledgerSheet: string;
  coaSheet: string | null;
  dateRange: { from: string | null; to: string | null };
  reconcileDateRange: { from: string | null; to: string | null };
  entries: ParsedCashBankEntry[];
  reconciliations: ParsedCashBankReconciliation[];
  issues: ParsedCashBankIssue[];
  skippedSheets: SkippedSheetInfo[];
}

export interface CashBankPreview {
  fileName: string;
  period: string;
  ledgerSheet: string;
  coaSheet: string | null;
  dateRange: { from: string | null; to: string | null };
  reconcileDateRange: { from: string | null; to: string | null };
  entryCount: number;
  reconciliationCount: number;
  issueCount: number;
  existingEntries: number;
  existingReconciliations: number;
  existingIssues: number;
  newEntries: number;
  duplicateEntries: number;
  skippedSheets: SkippedSheetInfo[];
  issuesPreview: Array<{
    issueKind: CashBankIssueKind;
    severity: "warning" | "error";
    sourceSheet: string;
    sourceRowNumber: number;
    message: string;
    rawData: Record<string, unknown>;
  }>;
  token: string;
}

function cleanText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s : null;
}

function toRawNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const s = String(value).trim();
  if (!s) return null;
  // Preserve negatives, ignore pure non-numeric remark strings.
  if (!/[0-9၀-၉]/.test(s)) return null;
  return toNumber(s);
}

function isoDate(date: Date | null | undefined): string | null {
  if (!date || !Number.isFinite(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function parseCoaDateLabel(raw: unknown): Date | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") {
    if (raw > 30000 && raw < 80000) return parseExcelDate(raw);
    return null;
  }
  const s = String(raw).trim();
  if (!s) return null;

  // DD/MM/YYYY, DD-MM-YYYY, DD/MM/YY, DD-MM-YY
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const dt = new Date(Date.UTC(year, month - 1, day));
      if (dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day) {
        return dt;
      }
    }
    return null;
  }

  // DD-MMM-YY or DD-MMM-YYYY (e.g. 30-Sep-26)
  const dMmmy = s.match(/^(\d{1,2})[\s/-]+([A-Za-z]+)[\s/-]+(\d{2,4})$/);
  if (dMmmy) {
    const day = Number(dMmmy[1]);
    const mm = MONTH_INDEX[dMmmy[2].toLowerCase()];
    let year = Number(dMmmy[3]);
    if (year < 100) year += 2000;
    if (mm && day >= 1 && day <= 31) {
      const month = Number(mm);
      const dt = new Date(Date.UTC(year, month - 1, day));
      if (dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day) {
        return dt;
      }
    }
    return null;
  }

  // Fallback for ISO strings or Excel numeric strings
  return parseExcelDate(s);
}

function readCashBankWorkbook(fileBuffer: Buffer): Map<string, unknown[][]> {
  const wb = XLSX.read(fileBuffer, { type: "buffer", cellDates: false, cellNF: true });
  const dateOffset = wb.Workbook?.WBProps?.date1904 ? 1462 : 0;
  const sheets = new Map<string, unknown[][]>();

  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    // Strip date format strings before sheet_to_json so numeric serials remain
    // timezone-independent UTC values (same convention as readPharmacyWorkbook).
    for (const address of Object.keys(ws)) {
      if (address.startsWith("!")) continue;
      const cell = ws[address];
      if (!cell?.z || !XLSX.SSF.is_date(cell.z)) continue;
      if (cell.t === "n" && typeof cell.v === "number") cell.v += dateOffset;
      delete cell.z;
    }
    const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: true,
      defval: null,
    }) as unknown[][];
    sheets.set(name, grid);
  }
  return sheets;
}

function rowToRawObject(headers: string[], row: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null);
  for (let c = 0; c < Math.max(headers.length, row.length); c++) {
    const v = row[c];
    if (v === null || v === undefined || v === "") continue;
    const baseKey = headers[c] || `col_${c + 1}`;
    let key = baseKey;
    while (Object.prototype.hasOwnProperty.call(out, key)) {
      key += ` (col_${c + 1})`;
    }
    out[key] = v;
  }
  return out;
}

function hasMeaningfulValue(row: unknown[], maxCol: number): boolean {
  for (let c = 0; c < Math.min(row.length, maxCol); c++) {
    const v = row[c];
    if (v === null || v === undefined) continue;
    if (typeof v === "number" && Number.isFinite(v) && v !== 0) return true;
    if (typeof v === "string" && v.trim() !== "") return true;
  }
  return false;
}

function shortHash(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function inferPeriodFallback(ledgerSheet: string, fileName: string): string | null {
  const mName = MONTH_INDEX[ledgerSheet.trim().toLowerCase()];
  const yMatch = fileName.match(/\b(20\d{2})\b/);
  if (mName && yMatch) return `${yMatch[1]}-${mName}`;
  return null;
}

function parseLedgerRows(
  grid: unknown[][],
  sheetName: string,
  userId: string,
  fileName: string,
) {
  const rawHeaders = (grid[0] ?? []).map((h) => cleanText(h) ?? "");
  const headerKeys = rawHeaders.map(normalizeHeaderKey);
  const colIndex = (name: string) => headerKeys.indexOf(normalizeHeaderKey(name));

  const idxDate = colIndex("date");
  const idxCompany = colIndex("company");
  const idxNumber = colIndex("number");
  const idxPharmacy = colIndex("pharmacy");
  const idxCustomer = colIndex("customer");
  const idxBank = colIndex("bank");
  const idxRemark = colIndex("remark");
  const idxOpening = colIndex("opening");
  const idxCredit = colIndex("credit");
  const idxDebit = colIndex("debit");
  const idxBankCharge = colIndex("bank charge");
  const idxDebitTotal = colIndex("debit total");
  const idxBalance = colIndex("balance");

  if (idxDate < 0 || idxCompany < 0 || idxBank < 0 || idxCredit < 0 || idxDebit < 0) {
    throw new ImportSourceError(
      `Sheet "${sheetName}" is missing required Cash & Bank headers (Date, Company, Bank, Credit, Debit).`,
    );
  }

  // First pass: detect modal YYYY-MM across valid rows before the Total footer.
  const monthCounts = new Map<string, number>();
  let seenTotalPass1 = false;
  for (let r = 1; r < grid.length; r++) {
    const row = grid[r] ?? [];
    const rawDate = row[idxDate];
    if (typeof rawDate === "string" && /^total$/i.test(rawDate.trim())) {
      seenTotalPass1 = true;
      break;
    }
    if (seenTotalPass1) break;
    const d = parseExcelDate(rawDate);
    const iso = isoDate(d);
    if (iso) {
      const ym = iso.slice(0, 7);
      monthCounts.set(ym, (monthCounts.get(ym) ?? 0) + 1);
    }
  }
  const modalPeriod = [...monthCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const period = modalPeriod ?? inferPeriodFallback(sheetName, fileName);
  if (!period) {
    throw new ImportSourceError(
      `Could not determine the reporting month (YYYY-MM) from sheet "${sheetName}".`,
    );
  }

  const entries: ParsedCashBankEntry[] = [];
  const issues: ParsedCashBankIssue[] = [];
  const sigOcc = new Map<string, number>();
  const issueOcc = new Map<string, number>();
  let seenTotal = false;

  const pushIssue = (
    issueKind: CashBankIssueKind,
    severity: "warning" | "error",
    sourceRowNumber: number,
    message: string,
    rawData: Record<string, unknown>,
  ) => {
    const base = `ph:cb-issue:${userId}:${period}:${issueKind}:${sheetName}:${sourceRowNumber}`;
    const occ = (issueOcc.get(base) ?? 0) + 1;
    issueOcc.set(base, occ);
    issues.push({
      importKey: occ === 1 ? base : `${base}:${occ}`,
      period,
      issueKind,
      severity,
      message,
      sourceFileName: fileName,
      sourceSheet: sheetName,
      sourceRowNumber,
      rawData,
    });
  };

  for (let r = 1; r < grid.length; r++) {
    const row = grid[r] ?? [];
    const excelRow = r + 1;
    const rawDate = row[idxDate];

    if (!seenTotal && typeof rawDate === "string" && /^total$/i.test(rawDate.trim())) {
      seenTotal = true;
      continue;
    }

    if (seenTotal) {
      // Never mix post-Total scratchpad calculations into CashBankEntry.
      if (hasMeaningfulValue(row, Math.max(13, rawHeaders.length))) {
        pushIssue(
          "post_total_row",
          "warning",
          excelRow,
          `Row ${excelRow} appears below the Total footer and was excluded from ledger entries.`,
          rowToRawObject(rawHeaders, row),
        );
      }
      continue;
    }

    const companyRaw = cleanText(row[idxCompany]);
    const voucherNo = idxNumber >= 0 ? cleanText(row[idxNumber]) : null;
    const pharmacyName = idxPharmacy >= 0 ? cleanText(row[idxPharmacy]) : null;
    const customerName = idxCustomer >= 0 ? cleanText(row[idxCustomer]) : null;
    const accountRaw = cleanText(row[idxBank]);
    const remark = idxRemark >= 0 ? cleanText(row[idxRemark]) : null;
    const opening = idxOpening >= 0 ? toRawNumber(row[idxOpening]) : null;
    const credit = toRawNumber(row[idxCredit]);
    const debit = toRawNumber(row[idxDebit]);
    const bankCharge = idxBankCharge >= 0 ? toRawNumber(row[idxBankCharge]) : null;
    const debitTotal = idxDebitTotal >= 0 ? toRawNumber(row[idxDebitTotal]) : null;
    const runningBalance = idxBalance >= 0 ? toRawNumber(row[idxBalance]) : null;

    const hasText = Boolean(
      companyRaw || voucherNo || pharmacyName || customerName || accountRaw || remark,
    );
    const hasNonZeroAmount = Boolean(
      (opening ?? 0) !== 0 ||
        (credit ?? 0) !== 0 ||
        (debit ?? 0) !== 0 ||
        (bankCharge ?? 0) !== 0 ||
        (debitTotal ?? 0) !== 0,
    );

    if (!hasText && !hasNonZeroAmount) {
      // Blank separator rows (some carry a formula result of 0 in Debit Total).
      continue;
    }

    const entryDate = parseExcelDate(rawDate);
    if (!entryDate || !Number.isFinite(entryDate.getTime())) {
      pushIssue(
        "undated_ledger_row",
        "warning",
        excelRow,
        `Row ${excelRow} has a missing or invalid date and was held in Import Issues instead of being dropped.`,
        rowToRawObject(rawHeaders, row),
      );
      continue;
    }

    if (debitTotal !== null) {
      const expectedTotal = (debit ?? 0) + (bankCharge ?? 0);
      if (Math.abs(expectedTotal - debitTotal) > 0.01) {
        pushIssue(
          "debit_mismatch",
          "warning",
          excelRow,
          `Row ${excelRow}: Debit (${debit ?? 0}) + Bank Charge (${bankCharge ?? 0}) = ${expectedTotal}, but Debit Total is ${debitTotal}.`,
          rowToRawObject(rawHeaders, row),
        );
      }
    }

    const dateIso = entryDate.toISOString().slice(0, 10);
    const signature = JSON.stringify([
      period,
      dateIso,
      companyRaw,
      voucherNo,
      pharmacyName,
      customerName,
      accountRaw,
      remark,
      opening,
      credit,
      debit,
      bankCharge,
      debitTotal,
    ]);
    const hash = shortHash(signature);
    const occ = (sigOcc.get(hash) ?? 0) + 1;
    sigOcc.set(hash, occ);

    entries.push({
      importKey: `ph:cb:${userId}:${period}:${hash}:${occ}`,
      period,
      entryDate,
      companyRaw,
      voucherNo,
      pharmacyName,
      customerName,
      accountRaw,
      remark,
      opening,
      credit,
      debit,
      bankCharge,
      debitTotal,
      runningBalance,
      sourceFileName: fileName,
      sourceSheet: sheetName,
      sourceRowNumber: excelRow,
      rawData: rowToRawObject(rawHeaders, row),
    });
  }

  return { period, entries, issues };
}

function parseCoaSheet(
  grid: unknown[][],
  sheetName: string,
  userId: string,
  period: string,
  fileName: string,
): ParsedCashBankReconciliation[] {
  const results: ParsedCashBankReconciliation[] = [];
  const keyOcc = new Map<string, number>();

  let activeSection: CashBankSection | null = null;
  let activeHeaders: string[] = [];
  let dateCol = -1;
  let actualCol = -1;
  let diffCol = -1;
  let remarkCol = -1;
  let combinedActualCol = -1;
  let combinedDiffCol = -1;
  let headerReconcileDate: Date | null = null;

  const resetCols = () => {
    dateCol = -1;
    actualCol = -1;
    diffCol = -1;
    remarkCol = -1;
    combinedActualCol = -1;
    combinedDiffCol = -1;
    headerReconcileDate = null;
  };

  for (let r = 0; r < grid.length; r++) {
    const row = grid[r] ?? [];
    const excelRow = r + 1;
    const rawCol0 = row[0];
    const col0 = cleanText(rawCol0);
    const col1 = cleanText(row[1]);
    const col2 = cleanText(row[2]);
    const col3 = cleanText(row[3]);

    // Detect section header rows (both Jun–Oct and Nov–Dec COA layouts).
    const isDebitCreditHeader =
      col1 !== null &&
      col2 !== null &&
      /^(debit|out)$/i.test(col1) &&
      /^(credit|in)$/i.test(col2);

    if (isDebitCreditHeader) {
      resetCols();
      activeHeaders = row.map((cell) => cleanText(cell) ?? "");
      if (col0 && /^bank\s*list$/i.test(col0)) {
        activeSection = "bank";
        for (let c = 5; c < Math.min(row.length, 11); c++) {
          const h = cleanText(row[c]);
          if (!h) continue;
          const hk = normalizeHeaderKey(h);
          if (hk === "date") {
            dateCol = c;
          } else if (hk === "diff") {
            diffCol = c;
          } else if (hk === "remark") {
            remarkCol = c;
          } else {
            const parsedDate = parseCoaDateLabel(h);
            if (parsedDate && actualCol < 0) {
              actualCol = c;
              headerReconcileDate = parsedDate;
            }
          }
        }
      } else if (col0 && /^capital$/i.test(col0)) {
        activeSection = "capital";
        for (let c = 5; c < Math.min(row.length, 10); c++) {
          const hk = normalizeHeaderKey(row[c]);
          if (hk === "date") dateCol = c;
          else if (hk === "diff") diffCol = c;
          else if (hk === "remark") remarkCol = c;
        }
      } else if (col0 && /^edm$/i.test(col0)) {
        activeSection = "edm";
      } else if (!col0 && /^out$/i.test(col1) && /^in$/i.test(col2)) {
        // Expense summary table header in Nov/Dec: [null, "out", "in", "Balance"]
        if (col3 && /^balance$/i.test(col3)) {
          activeSection = null;
        } else {
          activeSection = "cash";
          // Aug–Oct Safe Cash combined columns (e.g. col 8 "အစွန်း+Safe cash", col 9 "diff")
          if (cleanText(row[8]) && /safe\s*cash/i.test(String(row[8]))) {
            combinedActualCol = 8;
            if (normalizeHeaderKey(row[9]) === "diff") combinedDiffCol = 9;
          }
        }
      } else {
        activeSection = null;
      }
      continue;
    }

    if (!activeSection) continue;

    // Blank row ends current non-bank section cleanly only if followed by another section
    if (!col0 && row.slice(0, 10).every((c) => c === null || c === undefined || String(c).trim() === "")) {
      continue;
    }

    // Skip subtotal / count / Bring-next-month serial date rows
    if (!col0) continue;
    if (/^total$/i.test(col0)) continue;
    if (typeof rawCol0 === "number") continue;

    const normName = normalizeName(col0);
    if (!normName) continue;

    // Exclude non-account rollup / expense categories from Cash/Bank Reconciliation.
    if (activeSection === "cash" && NON_ACCOUNT_COA_NAMES.has(normName)) {
      continue;
    }

    const debitTotal = toRawNumber(row[1]);
    const creditTotal = toRawNumber(row[2]);
    const openingBalance = toRawNumber(row[3]);
    const recordedBalance = toRawNumber(row[4]);

    let actualBankBalance: number | null = null;
    let diff: number | null = null;
    let remark: string | null = null;
    let reconcileDate: Date | null = headerReconcileDate;

    if (activeSection === "bank") {
      if (actualCol >= 0) actualBankBalance = toRawNumber(row[actualCol]);
      if (diffCol >= 0) diff = toRawNumber(row[diffCol]);
      if (remarkCol >= 0) remark = cleanText(row[remarkCol]);
      if (dateCol >= 0) {
        const rowDate = parseCoaDateLabel(row[dateCol]);
        if (rowDate) reconcileDate = rowDate;
      }
      // If a bank row has remark text that looks like a date (Dec r16 "12.12.26") leave remark intact.
    } else if (activeSection === "cash") {
      const rowDate = parseCoaDateLabel(row[5]);
      if (rowDate) reconcileDate = rowDate;
      if (combinedActualCol >= 0 && toRawNumber(row[combinedActualCol]) !== null) {
        actualBankBalance = toRawNumber(row[combinedActualCol]);
        diff = combinedDiffCol >= 0 ? toRawNumber(row[combinedDiffCol]) : null;
      } else {
        actualBankBalance = toRawNumber(row[6]);
        diff = toRawNumber(row[7]);
      }
      remark = cleanText(row[8]);
    } else {
      if (dateCol >= 0) {
        const rowDate = parseCoaDateLabel(row[dateCol]);
        if (rowDate) reconcileDate = rowDate;
      }
      if (diffCol >= 0) diff = toRawNumber(row[diffCol]);
      if (remarkCol >= 0) remark = cleanText(row[remarkCol]);
    }

    const section: CashBankSection =
      activeSection === "bank" && CASH_ACCOUNT_NAMES.has(normName) ? "cash" : activeSection;

    const baseKey = `ph:cb-coa:${userId}:${period}:${section}:${normName}`;
    const occ = (keyOcc.get(baseKey) ?? 0) + 1;
    keyOcc.set(baseKey, occ);

    results.push({
      importKey: occ === 1 ? baseKey : `${baseKey}:${occ}`,
      period,
      section,
      accountRaw: col0,
      openingBalance,
      debitTotal,
      creditTotal,
      recordedBalance,
      actualBankBalance,
      diff,
      reconcileDate,
      remark,
      sourceFileName: fileName,
      sourceSheet: sheetName,
      sourceRowNumber: excelRow,
      rawData: rowToRawObject(activeHeaders, row),
    });
  }

  return results;
}

export function parseCashBankWorkbook(
  fileBuffer: Buffer,
  userId: string,
  fileName: string,
): ParsedCashBankWorkbook {
  const sheets = readCashBankWorkbook(fileBuffer);
  if (sheets.size === 0) {
    throw new ImportSourceError("The uploaded workbook contains no readable sheets.");
  }

  let ledgerSheetName: string | null = null;
  let coaSheetName: string | null = null;

  for (const [name, grid] of sheets) {
    const trimmed = name.trim();
    const headerKeys = (grid[0] ?? []).map(normalizeHeaderKey);
    if (
      !ledgerSheetName &&
      MONTH_NAME_RE.test(trimmed) &&
      headerKeys.includes("date") &&
      headerKeys.includes("company") &&
      headerKeys.includes("bank") &&
      headerKeys.includes("credit") &&
      headerKeys.includes("debit")
    ) {
      ledgerSheetName = name;
    } else if (!coaSheetName && /^coa$/i.test(trimmed)) {
      coaSheetName = name;
    }
  }

  if (!ledgerSheetName) {
    throw new ImportSourceError(
      "No monthly Cash & Bank ledger sheet (e.g. June–December with Date, Company, Bank, Credit, Debit columns) was found.",
    );
  }

  const ledgerGrid = sheets.get(ledgerSheetName)!;
  const { period, entries, issues } = parseLedgerRows(ledgerGrid, ledgerSheetName, userId, fileName);

  const coaGrid = coaSheetName ? sheets.get(coaSheetName) ?? null : null;
  const reconciliations =
    coaSheetName && coaGrid
      ? parseCoaSheet(coaGrid, coaSheetName, userId, period, fileName)
      : [];

  // Record skipped sheets explicitly; surface ledger-like sheets (e.g. June Sheet1)
  // as Import Issues so they are never silently ignored or double-counted.
  const skippedSheets: SkippedSheetInfo[] = [];
  for (const [name, grid] of sheets) {
    if (name === ledgerSheetName || name === coaSheetName) continue;
    const rawHeaders = (grid[0] ?? []).map((h) => cleanText(h) ?? "");
    const hk = rawHeaders.map(normalizeHeaderKey);
    const isLedgerLike = hk.includes("date") && hk.includes("company") && hk.includes("debit");
    if (isLedgerLike) {
      let detailRows = 0;
      for (let r = 1; r < grid.length; r++) {
        const row = grid[r] ?? [];
        const rawDate = row[hk.indexOf("date")];
        if (typeof rawDate === "string" && /^total$/i.test(rawDate.trim())) continue;
        if (hasMeaningfulValue(row, rawHeaders.length)) detailRows++;
      }
      const reason = `Skipped pending confirmation (${detailRows} detail rows) to prevent double-counting with "${ledgerSheetName}".`;
      skippedSheets.push({ sheetName: name, reason, detailRows });
      issues.push({
        importKey: `ph:cb-issue:${userId}:${period}:skipped_sheet:${name}:1`,
        period,
        issueKind: "skipped_sheet",
        severity: "warning",
        message: `Sheet "${name}" has ledger-like columns (${detailRows} detail rows) and was excluded from automatic import pending confirmation.`,
        sourceFileName: fileName,
        sourceSheet: name,
        sourceRowNumber: 1,
        rawData: { headers: rawHeaders.filter(Boolean), detailRows },
      });
    } else {
      skippedSheets.push({
        sheetName: name,
        reason: "Reference / formula summary sheet (not imported).",
        detailRows: null,
      });
    }
  }

  const dates = entries.map((e) => e.entryDate.toISOString().slice(0, 10)).sort();
  const recDates = reconciliations
    .map((r) => isoDate(r.reconcileDate))
    .filter((d): d is string => Boolean(d))
    .sort();

  return {
    period,
    ledgerSheet: ledgerSheetName,
    coaSheet: coaSheetName,
    dateRange: {
      from: dates[0] ?? null,
      to: dates[dates.length - 1] ?? null,
    },
    reconcileDateRange: {
      from: recDates[0] ?? null,
      to: recDates[recDates.length - 1] ?? null,
    },
    entries,
    reconciliations,
    issues,
    skippedSheets,
  };
}

interface PeriodState {
  existingEntries: number;
  existingReconciliations: number;
  existingIssues: number;
  stateHash: string;
}

function previewToken(
  userId: string,
  fileBuffer: Buffer,
  period: string,
  state: PeriodState,
): string {
  return createHash("sha256")
    .update(userId)
    .update(fileBuffer)
    .update(period)
    .update(JSON.stringify({
      existingEntries: state.existingEntries,
      existingReconciliations: state.existingReconciliations,
      existingIssues: state.existingIssues,
      stateHash: state.stateHash,
    }))
    .digest("hex");
}

async function currentPeriodState(userId: string, period: string): Promise<PeriodState> {
  const db = pharmacyImportDb();
  const where = { userId, period, deletedAt: null };
  const select = { id: true, importKey: true, updatedAt: true } as const;
  const orderBy = { id: "asc" as const };
  const [entries, reconciliations, issues] = await Promise.all([
    db.cashBankEntry.findMany({ where, select, orderBy }),
    db.cashBankReconciliation.findMany({ where, select, orderBy }),
    db.cashBankImportIssue.findMany({ where, select, orderBy }),
  ]);
  const serialize = (rows: Array<{ id: string; importKey: string | null; updatedAt: Date }>) =>
    rows.map((r) => [r.id, r.importKey, r.updatedAt.toISOString()]);
  const stateHash = createHash("sha256")
    .update(JSON.stringify({
      entries: serialize(entries),
      reconciliations: serialize(reconciliations),
      issues: serialize(issues),
    }))
    .digest("hex");
  return {
    existingEntries: entries.length,
    existingReconciliations: reconciliations.length,
    existingIssues: issues.length,
    stateHash,
  };
}

export async function previewCashBankImport(
  userId: string,
  fileBuffer: Buffer,
  fileName: string,
): Promise<CashBankPreview> {
  const parsed = parseCashBankWorkbook(fileBuffer, userId, fileName);
  const state = await currentPeriodState(userId, parsed.period);

  const entryKeys = parsed.entries.map((e) => e.importKey);
  const existingKeySet = new Set<string>();
  for (let i = 0; i < entryKeys.length; i += 1000) {
    const chunk = entryKeys.slice(i, i + 1000);
    const rows = await prisma.cashBankEntry.findMany({
      where: { userId, importKey: { in: chunk }, deletedAt: null },
      select: { importKey: true },
    });
    for (const r of rows) if (r.importKey) existingKeySet.add(r.importKey);
  }
  const duplicateEntries = existingKeySet.size;
  const newEntries = Math.max(0, parsed.entries.length - duplicateEntries);

  return {
    fileName,
    period: parsed.period,
    ledgerSheet: parsed.ledgerSheet,
    coaSheet: parsed.coaSheet,
    dateRange: parsed.dateRange,
    reconcileDateRange: parsed.reconcileDateRange,
    entryCount: parsed.entries.length,
    reconciliationCount: parsed.reconciliations.length,
    issueCount: parsed.issues.length,
    existingEntries: state.existingEntries,
    existingReconciliations: state.existingReconciliations,
    existingIssues: state.existingIssues,
    newEntries,
    duplicateEntries,
    skippedSheets: parsed.skippedSheets,
    issuesPreview: parsed.issues.slice(0, 25).map((i) => ({
      issueKind: i.issueKind,
      severity: i.severity,
      sourceSheet: i.sourceSheet,
      sourceRowNumber: i.sourceRowNumber,
      message: i.message,
      rawData: i.rawData,
    })),
    token: previewToken(userId, fileBuffer, parsed.period, state),
  };
}

export async function confirmCashBankImport(
  userId: string,
  fileBuffer: Buffer,
  fileName: string,
  uploadedByName: string,
  token: string,
  replaceMonth: boolean,
) {
  const parsed = parseCashBankWorkbook(fileBuffer, userId, fileName);
  const restore = restoreData(userId);
  const deleteMeta = softDeleteData(userId, `Cash & Bank monthly replacement (${parsed.period})`);

  return auditPharmacyImport(
    userId,
    fileBuffer,
    fileName,
    { overwrite: replaceMonth, source: "dashboard", uploadedByName },
    async () => {
      const db = pharmacyImportDb();
      const state = await currentPeriodState(userId, parsed.period);
      const expectedToken = previewToken(userId, fileBuffer, parsed.period, state);
      if (token !== expectedToken) {
        throw new ImportSourceError(
          "Existing Cash & Bank data changed since preview. Please preview the file again before confirming.",
        );
      }

      if (replaceMonth) {
        const where = { userId, period: parsed.period, deletedAt: null };
        await db.cashBankEntry.updateMany({ where, data: deleteMeta });
        await db.cashBankReconciliation.updateMany({ where, data: deleteMeta });
        await db.cashBankImportIssue.updateMany({ where, data: deleteMeta });
      }

      // Helper: restore/update soft-deleted keys when re-importing, insert genuinely new keys.
      const entryResult = await upsertCashBankEntries(db, userId, parsed.entries, restore, replaceMonth);
      const reconResult = await upsertCashBankReconciliations(
        db,
        userId,
        parsed.reconciliations,
        restore,
        replaceMonth,
      );
      const issueResult = await upsertCashBankIssues(db, userId, parsed.issues, restore, replaceMonth);

      const summaries: ImportSummary[] = [
        {
          kind: "unknown",
          sheetName: `${parsed.ledgerSheet} (Cash & Bank Ledger)`,
          total: parsed.entries.length,
          created: entryResult.created,
          updated: entryResult.updated,
          skipped: entryResult.skipped,
          errors: [],
        },
        ...(parsed.coaSheet
          ? [
              {
                kind: "unknown" as const,
                sheetName: `${parsed.coaSheet} (Bank Reconciliation)`,
                total: parsed.reconciliations.length,
                created: reconResult.created,
                updated: reconResult.updated,
                skipped: reconResult.skipped,
                errors: [],
              },
            ]
          : []),
        ...(parsed.issues.length > 0
          ? [
              {
                kind: "unknown" as const,
                sheetName: "Cash & Bank Import Issues",
                total: parsed.issues.length,
                created: issueResult.created,
                updated: issueResult.updated,
                skipped: issueResult.skipped,
                errors: [],
              },
            ]
          : []),
      ];

      return summaries;
    },
  );
}

async function upsertCashBankEntries(
  db: ReturnType<typeof pharmacyImportDb>,
  userId: string,
  rows: ParsedCashBankEntry[],
  restore: Record<string, unknown>,
  replaceMonth: boolean,
) {
  let created = 0;
  let updated = 0;
  let skipped = 0;
  if (!rows.length) return { created, updated, skipped };

  const existing = new Map<string, { id: string; deletedAt: Date | null }>();
  for (let i = 0; i < rows.length; i += 1000) {
    const keys = rows.slice(i, i + 1000).map((r) => r.importKey);
    const found = await db.cashBankEntry.findMany({
      where: { userId, importKey: { in: keys } },
      select: { id: true, importKey: true, deletedAt: true },
    });
    for (const f of found) if (f.importKey) existing.set(f.importKey, { id: f.id, deletedAt: f.deletedAt });
  }

  const toCreate: ParsedCashBankEntry[] = [];
  const toRestore: ParsedCashBankEntry[] = [];
  for (const row of rows) {
    const prev = existing.get(row.importKey);
    if (!prev) {
      toCreate.push(row);
    } else if (prev.deletedAt || replaceMonth) {
      toRestore.push(row);
    } else {
      skipped++;
    }
  }

  for (let i = 0; i < toCreate.length; i += 500) {
    const chunk = toCreate.slice(i, i + 500);
    const res = await db.cashBankEntry.createMany({
      data: chunk.map((r) => ({
        ...r,
        rawData: r.rawData as Prisma.InputJsonValue,
        userId,
      })),
      skipDuplicates: true,
    });
    created += res.count;
  }

  for (let i = 0; i < toRestore.length; i += 500) {
    const chunk = toRestore.slice(i, i + 500);
    const values = Prisma.join(
      chunk.map(
        (r) =>
          Prisma.sql`(${r.importKey}::TEXT, ${r.sourceFileName}::TEXT, ${r.sourceSheet}::TEXT, ${r.sourceRowNumber}::INTEGER, ${r.runningBalance}::DOUBLE PRECISION, ${JSON.stringify(r.rawData)}::JSONB)`,
      ),
    );
    await db.$executeRaw`
      UPDATE cash_bank_entry AS e SET
        source_file_name = v.source_file_name,
        source_sheet = v.source_sheet,
        source_row_number = v.source_row_number,
        running_balance = v.running_balance,
        raw_data = v.raw_data,
        updated_at = NOW(),
        deleted_at = NULL,
        deleted_by_user_id = NULL,
        deleted_reason = NULL,
        restored_at = NOW(),
        restored_by_user_id = ${userId}
      FROM (VALUES ${values}) AS v(import_key, source_file_name, source_sheet, source_row_number, running_balance, raw_data)
      WHERE e.user_id = ${userId} AND e.import_key = v.import_key`;
    updated += chunk.length;
  }

  return { created, updated, skipped };
}

async function upsertCashBankReconciliations(
  db: ReturnType<typeof pharmacyImportDb>,
  userId: string,
  rows: ParsedCashBankReconciliation[],
  restore: Record<string, unknown>,
  replaceMonth: boolean,
) {
  let created = 0;
  let updated = 0;
  let skipped = 0;
  if (!rows.length) return { created, updated, skipped };

  const existing = new Map<string, { id: string; deletedAt: Date | null }>();
  for (let i = 0; i < rows.length; i += 1000) {
    const keys = rows.slice(i, i + 1000).map((r) => r.importKey);
    const found = await db.cashBankReconciliation.findMany({
      where: { userId, importKey: { in: keys } },
      select: { id: true, importKey: true, deletedAt: true },
    });
    for (const f of found) if (f.importKey) existing.set(f.importKey, { id: f.id, deletedAt: f.deletedAt });
  }

  const toCreate: ParsedCashBankReconciliation[] = [];
  const toUpdate: ParsedCashBankReconciliation[] = [];
  for (const row of rows) {
    const prev = existing.get(row.importKey);
    if (!prev) {
      toCreate.push(row);
    } else if (prev.deletedAt || replaceMonth) {
      toUpdate.push(row);
    } else {
      skipped++;
    }
  }

  for (let i = 0; i < toCreate.length; i += 500) {
    const chunk = toCreate.slice(i, i + 500);
    const res = await db.cashBankReconciliation.createMany({
      data: chunk.map((r) => ({
        ...r,
        rawData: r.rawData as Prisma.InputJsonValue,
        userId,
      })),
      skipDuplicates: true,
    });
    created += res.count;
  }

  for (const row of toUpdate) {
    await db.cashBankReconciliation.update({
      where: { userId_importKey: { userId, importKey: row.importKey } },
      data: {
        section: row.section,
        accountRaw: row.accountRaw,
        openingBalance: row.openingBalance,
        debitTotal: row.debitTotal,
        creditTotal: row.creditTotal,
        recordedBalance: row.recordedBalance,
        actualBankBalance: row.actualBankBalance,
        diff: row.diff,
        reconcileDate: row.reconcileDate,
        remark: row.remark,
        sourceFileName: row.sourceFileName,
        sourceSheet: row.sourceSheet,
        sourceRowNumber: row.sourceRowNumber,
        rawData: row.rawData as Prisma.InputJsonValue,
        ...restore,
      },
    });
    updated++;
  }

  return { created, updated, skipped };
}

async function upsertCashBankIssues(
  db: ReturnType<typeof pharmacyImportDb>,
  userId: string,
  rows: ParsedCashBankIssue[],
  restore: Record<string, unknown>,
  replaceMonth: boolean,
) {
  let created = 0;
  let updated = 0;
  let skipped = 0;
  if (!rows.length) return { created, updated, skipped };

  const existing = new Map<string, { id: string; deletedAt: Date | null }>();
  for (let i = 0; i < rows.length; i += 1000) {
    const keys = rows.slice(i, i + 1000).map((r) => r.importKey);
    const found = await db.cashBankImportIssue.findMany({
      where: { userId, importKey: { in: keys } },
      select: { id: true, importKey: true, deletedAt: true },
    });
    for (const f of found) if (f.importKey) existing.set(f.importKey, { id: f.id, deletedAt: f.deletedAt });
  }

  const toCreate: ParsedCashBankIssue[] = [];
  const toUpdate: ParsedCashBankIssue[] = [];
  for (const row of rows) {
    const prev = existing.get(row.importKey);
    if (!prev) {
      toCreate.push(row);
    } else if (prev.deletedAt || replaceMonth) {
      toUpdate.push(row);
    } else {
      skipped++;
    }
  }

  for (let i = 0; i < toCreate.length; i += 500) {
    const chunk = toCreate.slice(i, i + 500);
    const res = await db.cashBankImportIssue.createMany({
      data: chunk.map((r) => ({
        ...r,
        rawData: r.rawData as Prisma.InputJsonValue,
        userId,
      })),
      skipDuplicates: true,
    });
    created += res.count;
  }

  for (const row of toUpdate) {
    await db.cashBankImportIssue.update({
      where: { userId_importKey: { userId, importKey: row.importKey } },
      data: {
        issueKind: row.issueKind,
        severity: row.severity,
        message: row.message,
        sourceFileName: row.sourceFileName,
        sourceSheet: row.sourceSheet,
        sourceRowNumber: row.sourceRowNumber,
        rawData: row.rawData as Prisma.InputJsonValue,
        ...restore,
      },
    });
    updated++;
  }

  return { created, updated, skipped };
}
