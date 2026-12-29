import type { Prisma } from "@/generated/prisma/client";
import { isMasterCompany } from "@/lib/pharmacy-company";

// ─── Cash & Bank Phase 2 pure classification & statement engine ─────────────
// Mirrors the client-confirmed `Sample for MOT` ("For Cash Flow - Aug 2026")
// Excel formulas to exact 0.00 kyat precision across all monthly workbooks.

export const CASH_BANK_FLOW_CATEGORIES = [
  "customer_receipts",
  "internal_transfer_in",
  "other_receipts",
  "owners_in",
  "supplier_payments",
  "internal_transfer_out",
  "expenses",
  "bank_charges",
  "owners_out",
  "internal_transfer",
  "unclassified_in",
  "unclassified_out",
  "unclassified",
] as const;

export type CashBankFlowCategory = (typeof CASH_BANK_FLOW_CATEGORIES)[number];

export interface CashBankFlowEntryInput {
  period: string;
  entryDate: Date | string | null;
  companyRaw: string | null;
  customerName?: string | null;
  pharmacyName?: string | null;
  accountRaw: string | null;
  opening: number | null;
  credit: number | null;
  debit: number | null;
  bankCharge: number | null;
  debitTotal?: number | null;
}

export interface CashBankFlowReconInput {
  period: string;
  section: string;
  accountRaw: string;
  openingBalance: number | null;
  recordedBalance: number | null;
  actualBankBalance: number | null;
  diff: number | null;
  reconcileDate: Date | string | null;
  remark: string | null;
}

export type FlowClassification =
  | "opening_balance"
  | "petty_cash"
  | "internal_transfer"
  | "other_inflow"
  | "owners"
  | "prepaid_expense"
  | "expense"
  | "operating_company"
  | "unclassified";

const OWNERS_CANONICAL: Record<string, string> = {
  edm: "EDM",
  em: "EM",
  shop: "Shop",
  "shop expense": "Shop expense",
  "bring next month": "Bring next month",
  capital: "Capital",
  "u eng": "U Eng",
  kyzw: "KYZW",
  "kaw kaw opening": "kaw kaw opening",
  "hyz opening": "Hyz opening",
  "ma yee": "Ma Yee",
  "ma bay": "Ma Bay",
  yamone: "Yamone",
  "ma bay opening": "ma bay opening",
  "kaw kaw": "Kaw Kaw",
};

const OTHER_INFLOW_CANONICAL: Record<string, string> = {
  "other income": "Other Income",
  who: "Who",
  "discount received": "Discount Received",
};

const EXPENSE_CANONICAL: Record<string, string> = {
  "delivery expenses": "Delivery Expenses",
  donation: "Donation",
  "eectricity charges": "Electricity charges",
  "electricity charges": "Electricity charges",
  "fuel cost": "Fuel cost",
  "gift & intertainment": "Gift & Entertainment",
  "gift & entertainment": "Gift & Entertainment",
  "government fees": "Government fees",
  "license fee": "License fee",
  "meal allowance": "Meal Allowance",
  "office expense": "Office expense",
  "phone & wifi bill": "Phone & Wifi Bill",
  "printing & stationary": "Printing & Stationery",
  "printing & stationery": "Printing & Stationery",
  "repair & maintenance-vehicle": "Repair & Maintenance-Vehicle",
  "salary & wages": "Salary & Wages",
  "software expenses": "Software Expenses",
  "transportation in": "Transportation In",
  "expenses recovery": "Expenses Recovery",
};

const OPERATING_COMPANY_CANONICAL: Record<string, string> = {
  abc: "ABC",
  alvor: "Alvor",
  ashro: "Ashro",
  biosys: "Biosys",
  "dr.reddy": "Dr.Reddy",
  "dr reddy": "Dr.Reddy",
  "dr. reddy": "Dr.Reddy",
  emcure: "Emcure",
  "giant wave": "Giant Wave",
  glanmark: "Glanmark",
  glenmark: "Glanmark",
  hetero: "Hetero",
  himalaya: "Himalaya",
  "htat thiha paing": "Htat Thiha Paing",
  icon: "Icon",
  ipca: "IPCA",
  "knowledge house": "Knowledge House",
  "lucky day": "Lucky Day",
  maharloka: "Maharloka",
  medizone: "Medizone",
  mega: "Mega",
  nnmm: "NNMM",
  rcp: "RCP",
  roasis: "Roasis",
  surgeway: "Surgeway",
  usv: "USV",
  wockhardt: "Wockhardt",
  zifam: "Zifam",
  zizawa: "Zizawa",
};

const CASH_ACCOUNT_NAMES = new Set(["safe cash", "cash", "petty cash", "excess amt", "htoo"]);

export const UNSPECIFIED_CUSTOMER_TOKEN = "__unspecified__";

export function normalizeFlowLabel(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function classifyCompanyLabel(
  companyRaw: string | null | undefined,
  row?: { opening?: number | null; credit?: number | null; debit?: number | null },
): { kind: FlowClassification; canonicalLabel: string; isKnown: boolean } {
  const trimmed = (companyRaw ?? "").trim();
  const norm = normalizeFlowLabel(companyRaw);

  if (norm === "opening balance") {
    return { kind: "opening_balance", canonicalLabel: "Opening Balance", isKnown: true };
  }
  if (norm === "") {
    const op = row?.opening ?? 0;
    const cr = row?.credit ?? 0;
    const dr = row?.debit ?? 0;
    if (op !== 0 && cr === 0 && dr === 0) {
      return { kind: "opening_balance", canonicalLabel: "Opening Balance", isKnown: true };
    }
    return { kind: "unclassified", canonicalLabel: "Unlabeled", isKnown: false };
  }
  if (norm === "petty cash") {
    return { kind: "petty_cash", canonicalLabel: "petty cash", isKnown: true };
  }
  if (norm === "transfer fund") {
    return { kind: "internal_transfer", canonicalLabel: "Transfer fund", isKnown: true };
  }
  if (norm in OTHER_INFLOW_CANONICAL) {
    return { kind: "other_inflow", canonicalLabel: OTHER_INFLOW_CANONICAL[norm], isKnown: true };
  }
  if (norm in OWNERS_CANONICAL) {
    return { kind: "owners", canonicalLabel: OWNERS_CANONICAL[norm], isKnown: true };
  }
  if (norm.startsWith("prepaid ")) {
    return {
      kind: "prepaid_expense",
      canonicalLabel: trimmed.replace(/\s+/g, " "),
      isKnown: true,
    };
  }
  if (norm in EXPENSE_CANONICAL) {
    return { kind: "expense", canonicalLabel: EXPENSE_CANONICAL[norm], isKnown: true };
  }
  if (norm in OPERATING_COMPANY_CANONICAL) {
    return {
      kind: "operating_company",
      canonicalLabel: OPERATING_COMPANY_CANONICAL[norm],
      isKnown: true,
    };
  }
  if (isMasterCompany(trimmed)) {
    return {
      kind: "operating_company",
      canonicalLabel: trimmed.replace(/\s+/g, " "),
      isKnown: true,
    };
  }
  return {
    kind: "unclassified",
    canonicalLabel: trimmed.replace(/\s+/g, " "),
    isKnown: false,
  };
}

export function isOperatingCompanyLabel(companyRaw: string | null | undefined): boolean {
  const norm = normalizeFlowLabel(companyRaw);
  if (!norm) return false;
  return classifyCompanyLabel(companyRaw).kind === "operating_company";
}

function round2(value: number): number {
  const r = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function toIsoDate(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  if (typeof d === "string") return d.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

function inferAccountSection(accountRaw: string, reconSection?: string): string {
  if (reconSection) return reconSection;
  const norm = normalizeFlowLabel(accountRaw);
  if (CASH_ACCOUNT_NAMES.has(norm)) return "cash";
  return "bank";
}

export interface FlowLabelBreakdown {
  label: string;
  rawLabels: string[];
  amount: number;
  count: number;
}

export interface FlowCustomerBreakdown {
  customer: string;
  isUnspecified: boolean;
  amount: number;
  count: number;
  companies: string[];
}

export interface FlowAccountBreakdown {
  account: string;
  amount: number;
  count: number;
}

export interface FlowExpenseItem {
  label: string;
  rawLabels: string[];
  kind: "operating" | "prepaid" | "bank_charge";
  grossDebit: number;
  creditRecovery: number;
  amount: number;
  count: number;
  byCompany?: FlowLabelBreakdown[];
}

export interface FlowAccountBalanceRow {
  account: string;
  section: string;
  opening: number;
  periodIn: number;
  periodOut: number;
  bankCharge: number;
  closing: number;
  actualBankBalance: number | null;
  coaRecordedBalance: number | null;
  coaDiff: number | null;
  reconcileDate: string | null;
  remark: string | null;
}

export interface FlowTrendPoint {
  label: string;
  inflow: number;
  outflow: number;
  net: number;
}

export interface FlowUnclassifiedItem {
  label: string;
  rawLabels: string[];
  inAmount: number;
  outAmount: number;
  count: number;
}

export interface FlowCompanyAccountRow {
  account: string;
  inflow: number;
  outflow: number;
  bankCharge: number;
  net: number;
  count: number;
}

export interface CashBankFlowStatement {
  openingBalance: number | null;
  closingBalance: number | null;
  totalInflow: number;
  totalOutflow: number;
  netCashFlow: number;
  reconciliationDiff: number | null;
  isBalanced: boolean | null;
  accountBalanceScope: "filtered" | "full_account" | "unavailable";
  isMultiPeriod: boolean;
  rolloverRebase: number;
  periodsInRange: string[];
  hasAccountFilter: boolean;
  hasCompanyFilter: boolean;
  inflowTxCount: number;
  outflowTxCount: number;
  pettyCashVolume: number;
  unclassifiedLabels: string[];
  unclassified: {
    inTotal: number;
    outTotal: number;
    count: number;
    items: FlowUnclassifiedItem[];
  };
  companyAccountFlows: FlowCompanyAccountRow[];
  accounts: FlowAccountBalanceRow[];
  internalTransferCheck: {
    inTotal: number;
    outTotal: number;
    diff: number;
    isTally: boolean;
    coaRemarks: string[];
  };
  inflow: {
    customerReceipts: {
      total: number;
      count: number;
      byCompany: FlowLabelBreakdown[];
      byCustomer: FlowCustomerBreakdown[];
    };
    internalTransfer: {
      total: number;
      count: number;
      byAccount: FlowAccountBreakdown[];
    };
    otherReceipts: {
      total: number;
      count: number;
      bySubcategory: FlowLabelBreakdown[];
    };
    ownersReceipts: {
      total: number;
      count: number;
      bySubcategory: FlowLabelBreakdown[];
    };
  };
  outflow: {
    supplierPayments: {
      total: number;
      count: number;
      byCompany: FlowLabelBreakdown[];
    };
    internalTransfer: {
      total: number;
      count: number;
      byAccount: FlowAccountBreakdown[];
    };
    expenses: {
      total: number;
      count: number;
      operatingTotal: number;
      prepaidTotal: number;
      bankCharges: {
        total: number;
        count: number;
        byCompany: FlowLabelBreakdown[];
      };
      items: FlowExpenseItem[];
    };
    ownersPayments: {
      total: number;
      count: number;
      bySubcategory: FlowLabelBreakdown[];
    };
  };
  trend: FlowTrendPoint[];
}

interface LabelAcc {
  label: string;
  rawLabels: Set<string>;
  amount: number;
  count: number;
}

interface ExpenseAcc {
  label: string;
  rawLabels: Set<string>;
  kind: "operating" | "prepaid";
  grossDebit: number;
  creditRecovery: number;
  count: number;
}

interface CustomerAcc {
  customer: string;
  isUnspecified: boolean;
  amount: number;
  count: number;
  companies: Set<string>;
}

interface AccountFlowAcc {
  account: string;
  amount: number;
  count: number;
}

function pushLabel(map: Map<string, LabelAcc>, key: string, label: string, raw: string | null, delta: number) {
  let acc = map.get(key);
  if (!acc) {
    acc = { label, rawLabels: new Set(), amount: 0, count: 0 };
    map.set(key, acc);
  }
  if (raw !== null && raw !== "") acc.rawLabels.add(raw);
  acc.amount += delta;
  acc.count += 1;
}

function finalizeLabels(map: Map<string, LabelAcc>): FlowLabelBreakdown[] {
  return [...map.values()]
    .map((acc) => ({
      label: acc.label,
      rawLabels: [...acc.rawLabels].sort((a, b) => a.localeCompare(b)),
      amount: round2(acc.amount),
      count: acc.count,
    }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.label.localeCompare(b.label));
}

function finalizeAccountFlows(map: Map<string, AccountFlowAcc>): FlowAccountBreakdown[] {
  return [...map.values()]
    .map((acc) => ({ account: acc.account, amount: round2(acc.amount), count: acc.count }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.account.localeCompare(b.account));
}

export function computeCashBankFlowStatement(params: {
  entries: CashBankFlowEntryInput[];
  priorEntries?: CashBankFlowEntryInput[];
  latestPeriodAllEntriesUpToEnd?: CashBankFlowEntryInput[];
  accountScopeEntries?: CashBankFlowEntryInput[];
  accountScopePriorEntries?: CashBankFlowEntryInput[];
  accountScopeLatestPeriodEntries?: CashBankFlowEntryInput[];
  reconciliations?: CashBankFlowReconInput[];
  options?: {
    accountFilter?: string;
    companyFilter?: string;
    isMultiPeriod?: boolean;
    periodsInRange?: string[];
  };
}): CashBankFlowStatement {
  const { entries, priorEntries = [], reconciliations = [] } = params;
  const hasAccountFilter = Boolean(params.options?.accountFilter);
  const hasCompanyFilter = Boolean(params.options?.companyFilter);

  const periodSet = new Set<string>(params.options?.periodsInRange ?? []);
  for (const e of entries) {
    if (e.period) periodSet.add(e.period);
  }
  if (params.accountScopeEntries) {
    for (const e of params.accountScopeEntries) {
      if (e.period) periodSet.add(e.period);
    }
  }
  const periodsInRange = [...periodSet].sort();
  const isMultiPeriod = params.options?.isMultiPeriod ?? periodsInRange.length > 1;
  const earliestPeriod = periodsInRange[0] ?? null;
  const latestPeriod = periodsInRange.length > 0 ? periodsInRange[periodsInRange.length - 1] : null;
  const latestPeriodEntries = isMultiPeriod
    ? (params.latestPeriodAllEntriesUpToEnd ?? entries.filter((e) => e.period === latestPeriod))
    : entries;

  const accountBalanceScope: "filtered" | "full_account" | "unavailable" = !hasCompanyFilter
    ? "filtered"
    : params.accountScopeEntries
      ? "full_account"
      : "unavailable";

  // Latest reconciliation row per account across periodsInRange
  const reconByAccount = new Map<string, CashBankFlowReconInput>();
  const transferRemarks: string[] = [];
  const sortedRecons = [...reconciliations].sort((a, b) => a.period.localeCompare(b.period));
  for (const rec of sortedRecons) {
    const normAcc = normalizeFlowLabel(rec.accountRaw);
    if (normAcc === "transfer fund") {
      if (rec.remark && rec.remark.trim()) transferRemarks.push(`${rec.period}: ${rec.remark.trim()}`);
      continue;
    }
    if (rec.section === "bank" || rec.section === "cash") {
      reconByAccount.set(normAcc, rec);
    }
  }

  // Per-account opening, period movements, closing (uses full-account scope when companyFilter active)
  const balanceEntries =
    accountBalanceScope === "full_account"
      ? params.accountScopeEntries!
      : accountBalanceScope === "unavailable"
        ? []
        : entries;
  const balancePrior =
    accountBalanceScope === "full_account"
      ? (params.accountScopePriorEntries ?? [])
      : accountBalanceScope === "unavailable"
        ? []
        : priorEntries;
  const balanceLatest =
    accountBalanceScope === "full_account"
      ? isMultiPeriod
        ? (params.accountScopeLatestPeriodEntries ??
          params.accountScopeEntries!.filter((e) => e.period === latestPeriod))
        : params.accountScopeEntries!
      : accountBalanceScope === "unavailable"
        ? []
        : latestPeriodEntries;

  const acctMap = new Map<
    string,
    { account: string; opening: number; periodIn: number; periodOut: number; bankCharge: number; closing: number }
  >();
  const ensureAcct = (raw: string | null | undefined) => {
    const display = (raw ?? "").trim() || "Unspecified";
    const key = normalizeFlowLabel(display) || "unspecified";
    let acc = acctMap.get(key);
    if (!acc) {
      acc = { account: display, opening: 0, periodIn: 0, periodOut: 0, bankCharge: 0, closing: 0 };
      acctMap.set(key, acc);
    }
    return acc;
  };

  for (const r of balancePrior) {
    const a = ensureAcct(r.accountRaw);
    const op = r.opening ?? 0;
    const cr = r.credit ?? 0;
    const dr = r.debit ?? 0;
    const bc = r.bankCharge ?? 0;
    a.opening += op + cr - dr - bc;
  }

  if (isMultiPeriod) {
    for (const r of balanceEntries) {
      const a = ensureAcct(r.accountRaw);
      if (r.period === earliestPeriod) {
        a.opening += r.opening ?? 0;
      }
      a.periodIn += r.credit ?? 0;
      a.periodOut += r.debit ?? 0;
      a.bankCharge += r.bankCharge ?? 0;
    }
    for (const r of balanceLatest) {
      const a = ensureAcct(r.accountRaw);
      a.closing += (r.opening ?? 0) + (r.credit ?? 0) - (r.debit ?? 0) - (r.bankCharge ?? 0);
    }
  } else {
    for (const r of balanceEntries) {
      const a = ensureAcct(r.accountRaw);
      a.opening += r.opening ?? 0;
      a.periodIn += r.credit ?? 0;
      a.periodOut += r.debit ?? 0;
      a.bankCharge += r.bankCharge ?? 0;
    }
    for (const a of acctMap.values()) {
      a.closing = a.opening + a.periodIn - a.periodOut - a.bankCharge;
    }
  }

  const accounts: FlowAccountBalanceRow[] = [...acctMap.entries()]
    .map(([key, a]) => {
      const rec = reconByAccount.get(key);
      return {
        account: a.account,
        section: inferAccountSection(a.account, rec?.section),
        opening: round2(a.opening),
        periodIn: round2(a.periodIn),
        periodOut: round2(a.periodOut),
        bankCharge: round2(a.bankCharge),
        closing: round2(a.closing),
        actualBankBalance: rec?.actualBankBalance ?? null,
        coaRecordedBalance: rec?.recordedBalance ?? null,
        coaDiff: rec?.diff ?? null,
        reconcileDate: toIsoDate(rec?.reconcileDate),
        remark: rec?.remark ?? null,
      };
    })
    .sort((a, b) => {
      if (a.section !== b.section) return a.section.localeCompare(b.section);
      return a.account.localeCompare(b.account);
    });

  // Statement category accumulators
  const custByCompany = new Map<string, LabelAcc>();
  const custByCustomer = new Map<string, CustomerAcc>();
  let custInTotal = 0;
  let custInCount = 0;

  const tfInByAccount = new Map<string, AccountFlowAcc>();
  let tfInTotal = 0;
  let tfInCount = 0;

  const otherInBySub = new Map<string, LabelAcc>();
  let otherInTotal = 0;
  let otherInCount = 0;

  const ownersInBySub = new Map<string, LabelAcc>();
  let ownersInTotal = 0;
  let ownersInCount = 0;

  const suppByCompany = new Map<string, LabelAcc>();
  let suppOutTotal = 0;
  let suppOutCount = 0;

  const tfOutByAccount = new Map<string, AccountFlowAcc>();
  let tfOutTotal = 0;
  let tfOutCount = 0;

  const expenseMap = new Map<string, ExpenseAcc>();
  const bankChargeByCompany = new Map<string, LabelAcc>();
  let bankChargeTotal = 0;
  let bankChargeCount = 0;

  const ownersOutBySub = new Map<string, LabelAcc>();
  let ownersOutTotal = 0;
  let ownersOutCount = 0;

  let pettyCashVolume = 0;
  let inflowTxCount = 0;
  let outflowTxCount = 0;
  const unclassifiedSet = new Set<string>();
  const unclassifiedMap = new Map<
    string,
    { label: string; rawLabels: Set<string>; inAmount: number; outAmount: number; count: number }
  >();
  let unclassifiedInTotal = 0;
  let unclassifiedOutTotal = 0;
  let unclassifiedCount = 0;

  const companyAcctFlowMap = new Map<
    string,
    { account: string; inflow: number; outflow: number; bankCharge: number; count: number }
  >();

  // Trend granularity: monthly for multi-period or > 45 distinct dates
  const distinctDates = new Set<string>();
  for (const r of entries) {
    const iso = toIsoDate(r.entryDate);
    if (iso) distinctDates.add(iso);
  }
  const trendByMonth = isMultiPeriod || distinctDates.size > 45;
  const trendMap = new Map<string, { inflow: number; outflow: number }>();
  const addTrend = (r: CashBankFlowEntryInput, inflowDelta: number, outflowDelta: number) => {
    const iso = toIsoDate(r.entryDate);
    const key = trendByMonth ? r.period : (iso ?? r.period);
    if (!key) return;
    let t = trendMap.get(key);
    if (!t) {
      t = { inflow: 0, outflow: 0 };
      trendMap.set(key, t);
    }
    t.inflow += inflowDelta;
    t.outflow += outflowDelta;
  };

  for (const r of entries) {
    const cr = r.credit ?? 0;
    const dr = r.debit ?? 0;
    const bc = r.bankCharge ?? 0;
    const acctDisplay = (r.accountRaw ?? "").trim() || "Unspecified";
    const { kind, canonicalLabel, isKnown } = classifyCompanyLabel(r.companyRaw, r);

    if (hasCompanyFilter) {
      const aKey = normalizeFlowLabel(acctDisplay) || "unspecified";
      let cf = companyAcctFlowMap.get(aKey);
      if (!cf) {
        cf = { account: acctDisplay, inflow: 0, outflow: 0, bankCharge: 0, count: 0 };
        companyAcctFlowMap.set(aKey, cf);
      }
      cf.inflow += cr;
      cf.outflow += dr;
      cf.bankCharge += bc;
      cf.count += 1;
    }

    if (!isKnown) {
      const rawTrimmed = (r.companyRaw ?? "").trim();
      unclassifiedSet.add(rawTrimmed || "Unlabeled");
    }

    // Bank Charges across ALL ledger rows (zero double counting because outflows sum debit only)
    if (bc !== 0) {
      const compKey = normalizeFlowLabel(canonicalLabel) || "unlabeled";
      pushLabel(bankChargeByCompany, compKey, canonicalLabel, r.companyRaw, bc);
      bankChargeTotal += bc;
      bankChargeCount += 1;
      outflowTxCount += 1;
      addTrend(r, 0, bc);
    }

    if (kind === "petty_cash") {
      pettyCashVolume += cr;
      continue;
    }

    if (kind === "unclassified") {
      if (cr !== 0 || dr !== 0) {
        const uKey = normalizeFlowLabel(canonicalLabel) || "unlabeled";
        let u = unclassifiedMap.get(uKey);
        if (!u) {
          u = { label: canonicalLabel, rawLabels: new Set(), inAmount: 0, outAmount: 0, count: 0 };
          unclassifiedMap.set(uKey, u);
        }
        const rawTrimmed = (r.companyRaw ?? "").trim();
        if (rawTrimmed) u.rawLabels.add(r.companyRaw!);
        else u.rawLabels.add("Unlabeled");
        u.inAmount += cr;
        u.outAmount += dr;
        u.count += 1;
        unclassifiedInTotal += cr;
        unclassifiedOutTotal += dr;
        unclassifiedCount += 1;
        if (cr !== 0) inflowTxCount += 1;
        if (dr !== 0) outflowTxCount += 1;
        addTrend(r, cr, dr);
      }
      continue;
    }

    if (kind === "opening_balance") {
      if (cr !== 0) {
        pushLabel(
          otherInBySub,
          "opening_balance_credit_adj",
          "Opening Balance (Credit Adjustment)",
          r.companyRaw,
          cr,
        );
        otherInTotal += cr;
        otherInCount += 1;
        inflowTxCount += 1;
        addTrend(r, cr, 0);
      }
      if (dr !== 0) {
        pushLabel(
          ownersOutBySub,
          "opening_balance_debit_adj",
          "Opening Balance (Adjustment)",
          r.companyRaw,
          dr,
        );
        ownersOutTotal += dr;
        ownersOutCount += 1;
        outflowTxCount += 1;
        addTrend(r, 0, dr);
      }
      continue;
    }

    if (kind === "internal_transfer") {
      if (cr !== 0) {
        const key = normalizeFlowLabel(acctDisplay);
        let acc = tfInByAccount.get(key);
        if (!acc) {
          acc = { account: acctDisplay, amount: 0, count: 0 };
          tfInByAccount.set(key, acc);
        }
        acc.amount += cr;
        acc.count += 1;
        tfInTotal += cr;
        tfInCount += 1;
        inflowTxCount += 1;
        addTrend(r, cr, 0);
      }
      if (dr !== 0) {
        const key = normalizeFlowLabel(acctDisplay);
        let acc = tfOutByAccount.get(key);
        if (!acc) {
          acc = { account: acctDisplay, amount: 0, count: 0 };
          tfOutByAccount.set(key, acc);
        }
        acc.amount += dr;
        acc.count += 1;
        tfOutTotal += dr;
        tfOutCount += 1;
        outflowTxCount += 1;
        addTrend(r, 0, dr);
      }
      continue;
    }

    if (kind === "other_inflow") {
      if (cr !== 0) {
        const key = normalizeFlowLabel(canonicalLabel) || "unlabeled";
        pushLabel(otherInBySub, key, canonicalLabel, r.companyRaw, cr);
        otherInTotal += cr;
        otherInCount += 1;
        inflowTxCount += 1;
        addTrend(r, cr, 0);
      }
      if (dr !== 0) {
        const key = normalizeFlowLabel(canonicalLabel) || "unlabeled";
        let ex = expenseMap.get(key);
        if (!ex) {
          ex = { label: canonicalLabel, rawLabels: new Set(), kind: "operating", grossDebit: 0, creditRecovery: 0, count: 0 };
          expenseMap.set(key, ex);
        }
        if (r.companyRaw) ex.rawLabels.add(r.companyRaw);
        ex.grossDebit += dr;
        ex.count += 1;
        outflowTxCount += 1;
        addTrend(r, 0, dr);
      }
      continue;
    }

    if (kind === "owners") {
      const key = normalizeFlowLabel(canonicalLabel);
      if (cr !== 0) {
        pushLabel(ownersInBySub, key, canonicalLabel, r.companyRaw, cr);
        ownersInTotal += cr;
        ownersInCount += 1;
        inflowTxCount += 1;
        addTrend(r, cr, 0);
      }
      if (dr !== 0) {
        pushLabel(ownersOutBySub, key, canonicalLabel, r.companyRaw, dr);
        ownersOutTotal += dr;
        ownersOutCount += 1;
        outflowTxCount += 1;
        addTrend(r, 0, dr);
      }
      continue;
    }

    if (kind === "prepaid_expense" || kind === "expense") {
      if (dr !== 0 || cr !== 0) {
        const key = normalizeFlowLabel(canonicalLabel);
        let ex = expenseMap.get(key);
        if (!ex) {
          ex = {
            label: canonicalLabel,
            rawLabels: new Set(),
            kind: kind === "prepaid_expense" ? "prepaid" : "operating",
            grossDebit: 0,
            creditRecovery: 0,
            count: 0,
          };
          expenseMap.set(key, ex);
        }
        if (r.companyRaw) ex.rawLabels.add(r.companyRaw);
        ex.grossDebit += dr;
        ex.creditRecovery += cr;
        ex.count += 1;
        outflowTxCount += 1;
        addTrend(r, 0, dr - cr);
      }
      continue;
    }

    // operating_company
    if (cr !== 0) {
      const compKey = normalizeFlowLabel(canonicalLabel);
      pushLabel(custByCompany, compKey, canonicalLabel, r.companyRaw, cr);
      const rawCustomer = (r.customerName ?? "").trim() || (r.pharmacyName ?? "").trim();
      const isUnspecified = !rawCustomer;
      const customerDisplay = rawCustomer || "Unspecified Customer";
      const custKey = isUnspecified ? UNSPECIFIED_CUSTOMER_TOKEN : normalizeFlowLabel(customerDisplay);
      let cAcc = custByCustomer.get(custKey);
      if (!cAcc) {
        cAcc = { customer: customerDisplay, isUnspecified, amount: 0, count: 0, companies: new Set() };
        custByCustomer.set(custKey, cAcc);
      }
      cAcc.amount += cr;
      cAcc.count += 1;
      cAcc.companies.add(canonicalLabel);
      custInTotal += cr;
      custInCount += 1;
      inflowTxCount += 1;
      addTrend(r, cr, 0);
    }
    if (dr !== 0) {
      const compKey = normalizeFlowLabel(canonicalLabel);
      pushLabel(suppByCompany, compKey, canonicalLabel, r.companyRaw, dr);
      suppOutTotal += dr;
      suppOutCount += 1;
      outflowTxCount += 1;
      addTrend(r, 0, dr);
    }
  }

  // Finalize expenses list: operating, bank charges, prepaid
  const expenseItems: FlowExpenseItem[] = [];
  let operatingTotal = 0;
  let prepaidTotal = 0;
  let expenseRowCount = bankChargeCount;

  for (const ex of expenseMap.values()) {
    const net = ex.grossDebit - ex.creditRecovery;
    if (ex.kind === "prepaid") prepaidTotal += net;
    else operatingTotal += net;
    expenseRowCount += ex.count;
    expenseItems.push({
      label: ex.label,
      rawLabels: [...ex.rawLabels].sort((a, b) => a.localeCompare(b)),
      kind: ex.kind,
      grossDebit: round2(ex.grossDebit),
      creditRecovery: round2(ex.creditRecovery),
      amount: round2(net),
      count: ex.count,
    });
  }

  if (bankChargeTotal !== 0 || bankChargeCount > 0) {
    expenseItems.push({
      label: "Bank Charges",
      rawLabels: [],
      kind: "bank_charge",
      grossDebit: round2(bankChargeTotal),
      creditRecovery: 0,
      amount: round2(bankChargeTotal),
      count: bankChargeCount,
      byCompany: finalizeLabels(bankChargeByCompany),
    });
  }

  expenseItems.sort((a, b) => {
    const order = { operating: 0, bank_charge: 1, prepaid: 2 };
    if (order[a.kind] !== order[b.kind]) return order[a.kind] - order[b.kind];
    return Math.abs(b.amount) - Math.abs(a.amount) || a.label.localeCompare(b.label);
  });

  const expensesTotal = operatingTotal + prepaidTotal + bankChargeTotal;

  const openingBalance =
    accountBalanceScope === "unavailable"
      ? null
      : round2(accounts.reduce((s, a) => s + a.opening, 0));
  const closingBalance =
    accountBalanceScope === "unavailable"
      ? null
      : round2(accounts.reduce((s, a) => s + a.closing, 0));
  const totalInflow = round2(
    custInTotal + tfInTotal + otherInTotal + ownersInTotal + unclassifiedInTotal,
  );
  const totalOutflow = round2(
    suppOutTotal + tfOutTotal + expensesTotal + ownersOutTotal + unclassifiedOutTotal,
  );
  const netCashFlow = round2(totalInflow - totalOutflow);
  const reconciliationDiff =
    hasCompanyFilter || openingBalance === null || closingBalance === null
      ? null
      : round2(openingBalance + totalInflow - totalOutflow - closingBalance);
  const isBalanced =
    reconciliationDiff === null ? null : Math.abs(reconciliationDiff) < 0.01;
  const rolloverRebase =
    isMultiPeriod && accountBalanceScope !== "unavailable" && openingBalance !== null && closingBalance !== null
      ? round2(
          closingBalance -
            (openingBalance +
              (accountBalanceScope === "full_account"
                ? balanceEntries.reduce((s, r) => s + (r.credit ?? 0) - (r.debit ?? 0) - (r.bankCharge ?? 0), 0)
                : totalInflow - totalOutflow)),
        )
      : 0;
  const tfDiff = round2(tfInTotal - tfOutTotal);

  const unclassifiedItems: FlowUnclassifiedItem[] = [...unclassifiedMap.values()]
    .map((u) => ({
      label: u.label,
      rawLabels: [...u.rawLabels].sort((a, b) => a.localeCompare(b)),
      inAmount: round2(u.inAmount),
      outAmount: round2(u.outAmount),
      count: u.count,
    }))
    .sort(
      (a, b) =>
        Math.abs(b.inAmount) + Math.abs(b.outAmount) - (Math.abs(a.inAmount) + Math.abs(a.outAmount)) ||
        a.label.localeCompare(b.label),
    );

  const companyAccountFlows: FlowCompanyAccountRow[] = [...companyAcctFlowMap.values()]
    .map((cf) => ({
      account: cf.account,
      inflow: round2(cf.inflow),
      outflow: round2(cf.outflow),
      bankCharge: round2(cf.bankCharge),
      net: round2(cf.inflow - cf.outflow - cf.bankCharge),
      count: cf.count,
    }))
    .sort(
      (a, b) =>
        Math.abs(b.inflow) + Math.abs(b.outflow) - (Math.abs(a.inflow) + Math.abs(a.outflow)) ||
        a.account.localeCompare(b.account),
    );

  const byCustomer: FlowCustomerBreakdown[] = [...custByCustomer.values()]
    .map((c) => ({
      customer: c.customer,
      isUnspecified: c.isUnspecified,
      amount: round2(c.amount),
      count: c.count,
      companies: [...c.companies].sort((a, b) => a.localeCompare(b)),
    }))
    .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || a.customer.localeCompare(b.customer));

  const trend: FlowTrendPoint[] = [...trendMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([label, v]) => ({
      label,
      inflow: round2(v.inflow),
      outflow: round2(v.outflow),
      net: round2(v.inflow - v.outflow),
    }));

  return {
    openingBalance,
    closingBalance,
    totalInflow,
    totalOutflow,
    netCashFlow,
    reconciliationDiff,
    isBalanced,
    accountBalanceScope,
    isMultiPeriod,
    rolloverRebase,
    periodsInRange,
    hasAccountFilter,
    hasCompanyFilter,
    inflowTxCount,
    outflowTxCount,
    pettyCashVolume: round2(pettyCashVolume),
    unclassifiedLabels: [...unclassifiedSet].sort((a, b) => a.localeCompare(b)),
    unclassified: {
      inTotal: round2(unclassifiedInTotal),
      outTotal: round2(unclassifiedOutTotal),
      count: unclassifiedCount,
      items: unclassifiedItems,
    },
    companyAccountFlows,
    accounts,
    internalTransferCheck: {
      inTotal: round2(tfInTotal),
      outTotal: round2(tfOutTotal),
      diff: tfDiff,
      isTally: Math.abs(tfDiff) < 0.01,
      coaRemarks: transferRemarks,
    },
    inflow: {
      customerReceipts: {
        total: round2(custInTotal),
        count: custInCount,
        byCompany: finalizeLabels(custByCompany),
        byCustomer,
      },
      internalTransfer: {
        total: round2(tfInTotal),
        count: tfInCount,
        byAccount: finalizeAccountFlows(tfInByAccount),
      },
      otherReceipts: {
        total: round2(otherInTotal),
        count: otherInCount,
        bySubcategory: finalizeLabels(otherInBySub),
      },
      ownersReceipts: {
        total: round2(ownersInTotal),
        count: ownersInCount,
        bySubcategory: finalizeLabels(ownersInBySub),
      },
    },
    outflow: {
      supplierPayments: {
        total: round2(suppOutTotal),
        count: suppOutCount,
        byCompany: finalizeLabels(suppByCompany),
      },
      internalTransfer: {
        total: round2(tfOutTotal),
        count: tfOutCount,
        byAccount: finalizeAccountFlows(tfOutByAccount),
      },
      expenses: {
        total: round2(expensesTotal),
        count: expenseRowCount,
        operatingTotal: round2(operatingTotal),
        prepaidTotal: round2(prepaidTotal),
        bankCharges: {
          total: round2(bankChargeTotal),
          count: bankChargeCount,
          byCompany: finalizeLabels(bankChargeByCompany),
        },
        items: expenseItems,
      },
      ownersPayments: {
        total: round2(ownersOutTotal),
        count: ownersOutCount,
        bySubcategory: finalizeLabels(ownersOutBySub),
      },
    },
    trend,
  };
}

// ─── Prisma filter builder for statement-to-transactions drill-down ─────────

const NON_ZERO_CREDIT: Prisma.CashBankEntryWhereInput = {
  OR: [{ credit: { gt: 0 } }, { credit: { lt: 0 } }],
};
const NON_ZERO_DEBIT: Prisma.CashBankEntryWhereInput = {
  OR: [{ debit: { gt: 0 } }, { debit: { lt: 0 } }],
};
const NON_ZERO_BANK_CHARGE: Prisma.CashBankEntryWhereInput = {
  OR: [{ bankCharge: { gt: 0 } }, { bankCharge: { lt: 0 } }],
};
const NON_ZERO_CREDIT_OR_DEBIT: Prisma.CashBankEntryWhereInput = {
  OR: [{ credit: { gt: 0 } }, { credit: { lt: 0 } }, { debit: { gt: 0 } }, { debit: { lt: 0 } }],
};

function equalsAnyInsensitive(labels: string[]): Prisma.CashBankEntryWhereInput {
  return {
    OR: labels.map((l) => ({ companyRaw: { equals: l, mode: "insensitive" as const } })),
  };
}

export function buildFlowCategoryWhere(
  flowCategory?: CashBankFlowCategory,
  companies?: string[],
  customer?: string,
): Prisma.CashBankEntryWhereInput | null {
  const andConditions: Prisma.CashBankEntryWhereInput[] = [];
  const companyList = (companies ?? []).map((c) => c.trim()).filter(Boolean);

  if (companyList.length > 0) {
    const hasUnlabeled = companyList.some((c) => normalizeFlowLabel(c) === "unlabeled");
    const nonBlank = companyList.filter((c) => normalizeFlowLabel(c) !== "unlabeled");
    if (hasUnlabeled && nonBlank.length > 0) {
      andConditions.push({
        OR: [{ companyRaw: { in: nonBlank } }, { companyRaw: null }, { companyRaw: "" }],
      });
    } else if (hasUnlabeled) {
      andConditions.push({ OR: [{ companyRaw: null }, { companyRaw: "" }] });
    } else {
      andConditions.push({ companyRaw: { in: nonBlank } });
    }
  }

  if (customer) {
    if (customer === UNSPECIFIED_CUSTOMER_TOKEN) {
      andConditions.push({
        AND: [
          { OR: [{ customerName: null }, { customerName: "" }] },
          { OR: [{ pharmacyName: null }, { pharmacyName: "" }] },
        ],
      });
    } else {
      andConditions.push({
        OR: [
          { customerName: { equals: customer, mode: "insensitive" } },
          { pharmacyName: { equals: customer, mode: "insensitive" } },
        ],
      });
    }
  }

  if (flowCategory) {
    const ownerKeys = Object.keys(OWNERS_CANONICAL);
    const otherKeys = Object.keys(OTHER_INFLOW_CANONICAL);
    const expenseKeys = Object.keys(EXPENSE_CANONICAL);
    const operatingKeys = Object.keys(OPERATING_COMPANY_CANONICAL);

    const allKnownNot: Prisma.CashBankEntryWhereInput[] = [
      { companyRaw: { equals: "opening balance", mode: "insensitive" } },
      { companyRaw: { equals: "petty cash", mode: "insensitive" } },
      { companyRaw: { equals: "transfer fund", mode: "insensitive" } },
      { companyRaw: { startsWith: "prepaid ", mode: "insensitive" } },
      ...ownerKeys.map((k) => ({ companyRaw: { equals: k, mode: "insensitive" as const } })),
      ...otherKeys.map((k) => ({ companyRaw: { equals: k, mode: "insensitive" as const } })),
      ...expenseKeys.map((k) => ({ companyRaw: { equals: k, mode: "insensitive" as const } })),
      ...operatingKeys.map((k) => ({ companyRaw: { equals: k, mode: "insensitive" as const } })),
    ];

    switch (flowCategory) {
      case "customer_receipts":
        if (companyList.length === 0) andConditions.push(equalsAnyInsensitive(operatingKeys));
        andConditions.push(NON_ZERO_CREDIT);
        break;
      case "supplier_payments":
        if (companyList.length === 0) andConditions.push(equalsAnyInsensitive(operatingKeys));
        andConditions.push(NON_ZERO_DEBIT);
        break;
      case "internal_transfer_in":
        andConditions.push({ companyRaw: { equals: "Transfer fund", mode: "insensitive" } }, NON_ZERO_CREDIT);
        break;
      case "internal_transfer_out":
        andConditions.push({ companyRaw: { equals: "Transfer fund", mode: "insensitive" } }, NON_ZERO_DEBIT);
        break;
      case "internal_transfer":
        andConditions.push({ companyRaw: { equals: "Transfer fund", mode: "insensitive" } });
        break;
      case "other_receipts":
        if (companyList.length === 0) {
          andConditions.push({
            OR: [
              equalsAnyInsensitive(otherKeys),
              { companyRaw: { equals: "opening balance", mode: "insensitive" } },
            ],
          });
        }
        andConditions.push(NON_ZERO_CREDIT);
        break;
      case "owners_in":
        if (companyList.length === 0) andConditions.push(equalsAnyInsensitive(ownerKeys));
        andConditions.push(NON_ZERO_CREDIT);
        break;
      case "owners_out":
        if (companyList.length === 0) {
          andConditions.push({
            OR: [
              equalsAnyInsensitive(ownerKeys),
              { companyRaw: { equals: "opening balance", mode: "insensitive" } },
            ],
          });
        }
        andConditions.push(NON_ZERO_DEBIT);
        break;
      case "expenses":
        if (companyList.length === 0) {
          andConditions.push({
            OR: [
              equalsAnyInsensitive(expenseKeys),
              { companyRaw: { startsWith: "prepaid ", mode: "insensitive" } },
            ],
          });
        }
        andConditions.push(NON_ZERO_CREDIT_OR_DEBIT);
        break;
      case "bank_charges":
        andConditions.push(NON_ZERO_BANK_CHARGE);
        break;
      case "unclassified_in":
        if (companyList.length === 0) andConditions.push({ NOT: { OR: allKnownNot } });
        andConditions.push(NON_ZERO_CREDIT);
        break;
      case "unclassified_out":
        if (companyList.length === 0) andConditions.push({ NOT: { OR: allKnownNot } });
        andConditions.push(NON_ZERO_DEBIT);
        break;
      case "unclassified":
        if (companyList.length === 0) andConditions.push({ NOT: { OR: allKnownNot } });
        andConditions.push(NON_ZERO_CREDIT_OR_DEBIT);
        break;
    }
  }

  if (andConditions.length === 0) return null;
  if (andConditions.length === 1) return andConditions[0];
  return { AND: andConditions };
}
