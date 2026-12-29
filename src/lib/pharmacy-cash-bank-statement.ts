import { Prisma } from "@/generated/prisma/client";
import { readOverviewCollections } from "@/lib/pharmacy-ar-collections";
import {
  computeCashBankFlowStatement,
  isOperatingCompanyLabel,
  type CashBankFlowStatement,
} from "@/lib/pharmacy-cash-bank-flow";
import {
  resolveCashBankDateBounds,
  resolveMonthlyPeriodWhere,
  type CashBankQueryInput,
} from "@/lib/pharmacy-cash-bank-query";
import { companyKey } from "@/lib/pharmacy-company";
import { companyWhere } from "@/lib/pharmacy-company-sql";
import { prisma } from "@/lib/prisma";

export interface CashBankDateCoverage {
  from: string | null;
  to: string | null;
}

export interface CashBankStatementTally {
  arCollections: {
    available: boolean;
    source: "snapshot" | "receivable" | "none";
    total: number;
    count: number;
    diff: number;
    coverage?: CashBankDateCoverage;
    note?: string;
  };
  apPayments: {
    available: boolean;
    total: number;
    count: number;
    diff: number;
    coverage?: CashBankDateCoverage;
    note?: string;
  };
}

export interface CashBankStatementResponse {
  periods: string[];
  filters: {
    accounts: string[];
    companies: string[];
  };
  counts: {
    entries: number;
    reconciliations: number;
    issues: number;
  };
  coverage?: CashBankDateCoverage;
  scope: {
    range: CashBankQueryInput["range"];
    period: string | null;
    from: string | null;
    to: string | null;
    account: string | null;
    company: string | null;
    label: string;
  };
  statement: CashBankFlowStatement;
  tally: CashBankStatementTally;
}

function monthRangeUtc(period: string): { start: Date; end: Date } {
  const [yStr, mStr] = period.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  return { start, end };
}

function round2(v: number): number {
  const r = Math.round((v + Number.EPSILON) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

export async function loadCashBankStatement(
  userId: string,
  input: CashBankQueryInput,
): Promise<CashBankStatementResponse> {
  const [periodRows, accountRows, companyRows] = await Promise.all([
    prisma.cashBankEntry.findMany({
      where: { userId, deletedAt: null },
      distinct: ["period"],
      select: { period: true },
      orderBy: { period: "desc" },
    }),
    prisma.cashBankEntry.findMany({
      where: { userId, deletedAt: null, accountRaw: { not: null } },
      distinct: ["accountRaw"],
      select: { accountRaw: true },
      orderBy: { accountRaw: "asc" },
    }),
    prisma.cashBankEntry.findMany({
      where: { userId, deletedAt: null, companyRaw: { not: null } },
      distinct: ["companyRaw"],
      select: { companyRaw: true },
      orderBy: { companyRaw: "asc" },
    }),
  ]);

  const effectivePeriod =
    input.range === "month" ? (input.period ?? periodRows[0]?.period) : input.period;
  const effectiveInput: CashBankQueryInput = { ...input, period: effectivePeriod };
  const bounds = resolveCashBankDateBounds(effectiveInput);
  const periodFilter =
    effectiveInput.range === "month" && effectiveInput.period
      ? { period: effectiveInput.period }
      : {};
  const monthlyPeriodFilter = resolveMonthlyPeriodWhere(effectiveInput, bounds);
  const accountWhere = effectiveInput.account ? { accountRaw: effectiveInput.account } : {};
  const companyWhereEntry = effectiveInput.company ? { companyRaw: effectiveInput.company } : {};

  const entryWhere: Prisma.CashBankEntryWhereInput = {
    userId,
    deletedAt: null,
    ...periodFilter,
    ...(bounds.gte || bounds.lt
      ? {
          entryDate: {
            ...(bounds.gte ? { gte: bounds.gte } : {}),
            ...(bounds.lt ? { lt: bounds.lt } : {}),
          },
        }
      : {}),
    ...accountWhere,
    ...companyWhereEntry,
  };

  const reconCountWhere: Prisma.CashBankReconciliationWhereInput = {
    userId,
    deletedAt: null,
    ...monthlyPeriodFilter,
    ...(effectiveInput.account ? { accountRaw: effectiveInput.account } : {}),
  };

  const issueCountWhere: Prisma.CashBankImportIssueWhereInput = {
    userId,
    deletedAt: null,
    ...monthlyPeriodFilter,
  };

  const [entryCount, reconCount, issueCount, inRangeEntries] = await Promise.all([
    prisma.cashBankEntry.count({ where: entryWhere }),
    prisma.cashBankReconciliation.count({ where: reconCountWhere }),
    prisma.cashBankImportIssue.count({ where: issueCountWhere }),
    prisma.cashBankEntry.findMany({
      where: entryWhere,
      select: {
        period: true,
        entryDate: true,
        companyRaw: true,
        customerName: true,
        pharmacyName: true,
        accountRaw: true,
        opening: true,
        credit: true,
        debit: true,
        bankCharge: true,
        debitTotal: true,
      },
      orderBy: [{ entryDate: "asc" }, { sourceRowNumber: "asc" }],
    }),
  ]);

  const periodsInRangeSet = new Set<string>();
  if (effectiveInput.range === "month" && effectiveInput.period) {
    periodsInRangeSet.add(effectiveInput.period);
  }
  for (const e of inRangeEntries) {
    if (e.period) periodsInRangeSet.add(e.period);
  }
  const periodsInRange = [...periodsInRangeSet].sort();
  const isMultiPeriod = periodsInRange.length > 1;
  const earliestPeriod = periodsInRange[0] ?? null;
  const latestPeriod = periodsInRange.length > 0 ? periodsInRange[periodsInRange.length - 1] : null;

  let minEntryDate: string | null = null;
  let maxEntryDate: string | null = null;
  for (const e of inRangeEntries) {
    if (!e.entryDate) continue;
    const dStr = e.entryDate.toISOString().slice(0, 10);
    if (!minEntryDate || dStr < minEntryDate) minEntryDate = dStr;
    if (!maxEntryDate || dStr > maxEntryDate) maxEntryDate = dStr;
  }
  const entryCoverage: CashBankDateCoverage = { from: minEntryDate, to: maxEntryDate };

  const needPrior = Boolean(bounds.gte && earliestPeriod);
  const needLatestClosing = Boolean(isMultiPeriod && latestPeriod);
  const needFullAccountScope = Boolean(effectiveInput.company);

  const accountScopeEntryWhere: Prisma.CashBankEntryWhereInput = {
    userId,
    deletedAt: null,
    ...periodFilter,
    ...(bounds.gte || bounds.lt
      ? {
          entryDate: {
            ...(bounds.gte ? { gte: bounds.gte } : {}),
            ...(bounds.lt ? { lt: bounds.lt } : {}),
          },
        }
      : {}),
    ...accountWhere,
  };

  const [
    priorEntries,
    latestPeriodAllEntriesUpToEnd,
    accountScopeEntries,
    accountScopePriorEntries,
    accountScopeLatestPeriodEntries,
    reconciliations,
  ] = await Promise.all([
    needPrior && earliestPeriod && bounds.gte
      ? prisma.cashBankEntry.findMany({
          where: {
            userId,
            deletedAt: null,
            period: earliestPeriod,
            entryDate: { lt: bounds.gte },
            ...accountWhere,
            ...companyWhereEntry,
          },
          select: {
            period: true,
            entryDate: true,
            companyRaw: true,
            accountRaw: true,
            opening: true,
            credit: true,
            debit: true,
            bankCharge: true,
          },
        })
      : Promise.resolve([]),
    needLatestClosing && latestPeriod
      ? prisma.cashBankEntry.findMany({
          where: {
            userId,
            deletedAt: null,
            period: latestPeriod,
            ...(bounds.lt ? { entryDate: { lt: bounds.lt } } : {}),
            ...accountWhere,
            ...companyWhereEntry,
          },
          select: {
            period: true,
            entryDate: true,
            companyRaw: true,
            accountRaw: true,
            opening: true,
            credit: true,
            debit: true,
            bankCharge: true,
          },
        })
      : Promise.resolve([]),
    needFullAccountScope
      ? prisma.cashBankEntry.findMany({
          where: accountScopeEntryWhere,
          select: {
            period: true,
            entryDate: true,
            companyRaw: true,
            accountRaw: true,
            opening: true,
            credit: true,
            debit: true,
            bankCharge: true,
          },
        })
      : Promise.resolve(undefined),
    needFullAccountScope && needPrior && earliestPeriod && bounds.gte
      ? prisma.cashBankEntry.findMany({
          where: {
            userId,
            deletedAt: null,
            period: earliestPeriod,
            entryDate: { lt: bounds.gte },
            ...accountWhere,
          },
          select: {
            period: true,
            entryDate: true,
            companyRaw: true,
            accountRaw: true,
            opening: true,
            credit: true,
            debit: true,
            bankCharge: true,
          },
        })
      : Promise.resolve(undefined),
    needFullAccountScope && needLatestClosing && latestPeriod
      ? prisma.cashBankEntry.findMany({
          where: {
            userId,
            deletedAt: null,
            period: latestPeriod,
            ...(bounds.lt ? { entryDate: { lt: bounds.lt } } : {}),
            ...accountWhere,
          },
          select: {
            period: true,
            entryDate: true,
            companyRaw: true,
            accountRaw: true,
            opening: true,
            credit: true,
            debit: true,
            bankCharge: true,
          },
        })
      : Promise.resolve(undefined),
    periodsInRange.length > 0
      ? prisma.cashBankReconciliation.findMany({
          where: {
            userId,
            deletedAt: null,
            period: { in: periodsInRange },
          },
          select: {
            period: true,
            section: true,
            accountRaw: true,
            openingBalance: true,
            recordedBalance: true,
            actualBankBalance: true,
            diff: true,
            reconcileDate: true,
            remark: true,
          },
          orderBy: [{ period: "asc" }, { sourceRowNumber: "asc" }],
        })
      : Promise.resolve([]),
  ]);

  const statement = computeCashBankFlowStatement({
    entries: inRangeEntries,
    priorEntries,
    latestPeriodAllEntriesUpToEnd,
    accountScopeEntries,
    accountScopePriorEntries,
    accountScopeLatestPeriodEntries,
    reconciliations,
    options: {
      accountFilter: effectiveInput.account,
      companyFilter: effectiveInput.company,
      isMultiPeriod,
      periodsInRange,
    },
  });

  // ── AR Collections & AP Paid tally checks ──────────────────────────────────
  const companyFilterIsOperating = !input.company || isOperatingCompanyLabel(input.company);
  const tallyCompanyKey = input.company && companyFilterIsOperating ? companyKey(input.company) : "";

  let tallyStart: Date;
  let tallyEnd: Date;
  if (effectiveInput.range === "month" && effectiveInput.period) {
    const r = monthRangeUtc(effectiveInput.period);
    tallyStart = r.start;
    tallyEnd = r.end;
  } else if (bounds.gte || bounds.lt) {
    tallyStart = bounds.gte ?? new Date("1970-01-01T00:00:00.000Z");
    tallyEnd = bounds.lt ?? new Date("2100-01-01T00:00:00.000Z");
  } else {
    tallyStart = new Date("1970-01-01T00:00:00.000Z");
    tallyEnd = new Date("2100-01-01T00:00:00.000Z");
  }

  let tally: CashBankStatementTally;
  if (!companyFilterIsOperating) {
    tally = {
      arCollections: {
        available: false,
        source: "none",
        total: 0,
        count: 0,
        diff: 0,
        note: "Tally applies to operating companies only.",
      },
      apPayments: {
        available: false,
        total: 0,
        count: 0,
        diff: 0,
        note: "Tally applies to operating companies only.",
      },
    };
  } else if (input.account) {
    tally = {
      arCollections: {
        available: false,
        source: "none",
        total: 0,
        count: 0,
        diff: 0,
        note: "Clear account filter to tally against AR Collections.",
      },
      apPayments: {
        available: false,
        total: 0,
        count: 0,
        diff: 0,
        note: "Clear account filter to tally against AP Payments.",
      },
    };
  } else {
    const [arSnap, apRows] = await Promise.all([
      readOverviewCollections(userId, tallyStart, tallyEnd, tallyStart, tallyEnd, tallyCompanyKey).catch(
        () => null,
      ),
      prisma
        .$queryRaw<
          Array<{
            total: number;
            count: bigint;
            minPaidDate: string | null;
            maxPaidDate: string | null;
          }>
        >(Prisma.sql`
          SELECT COALESCE(SUM(COALESCE(net_amount, amount, 0)), 0)::double precision AS total,
                 COUNT(*)::bigint AS count,
                 to_char(MIN(paid_date), 'YYYY-MM-DD') AS "minPaidDate",
                 to_char(MAX(paid_date), 'YYYY-MM-DD') AS "maxPaidDate"
          FROM purchase_invoice
          WHERE user_id = ${userId}
            AND deleted_at IS NULL
            AND status = 'paid'
            AND paid_date >= ${tallyStart}
            AND paid_date < ${tallyEnd}
            ${companyWhere(Prisma.sql`COALESCE(NULLIF(trim(company_name), ''), supplier_name)`, tallyCompanyKey)}
        `)
        .catch(
          () =>
            [] as Array<{
              total: number;
              count: bigint;
              minPaidDate: string | null;
              maxPaidDate: string | null;
            }>,
        ),
    ]);

    let arTotal = 0;
    let arCount = 0;
    let arSource: "snapshot" | "receivable" | "none" = "none";
    let arCoverage: CashBankDateCoverage = { from: null, to: null };

    if (arSnap) {
      arTotal = round2(arSnap.collected);
      arCount = arSnap.invoices;
      arSource = "snapshot";
      arCoverage = {
        from: arSnap.minPaidDate ?? null,
        to: arSnap.maxPaidDate ?? null,
      };
    } else {
      const arLive = await prisma
        .$queryRaw<
          Array<{
            total: number;
            count: bigint;
            minPaidDate: string | null;
            maxPaidDate: string | null;
          }>
        >(Prisma.sql`
          SELECT COALESCE(SUM(COALESCE(net_amount, amount, 0)), 0)::double precision AS total,
                 COUNT(*)::bigint AS count,
                 to_char(MIN(paid_date), 'YYYY-MM-DD') AS "minPaidDate",
                 to_char(MAX(paid_date), 'YYYY-MM-DD') AS "maxPaidDate"
          FROM receivable
          WHERE user_id = ${userId}
            AND deleted_at IS NULL
            AND paid_date >= ${tallyStart}
            AND paid_date < ${tallyEnd}
            ${companyWhere(Prisma.sql`company_name`, tallyCompanyKey)}
        `)
        .catch(
          () =>
            [] as Array<{
              total: number;
              count: bigint;
              minPaidDate: string | null;
              maxPaidDate: string | null;
            }>,
        );
      arTotal = round2(Number(arLive[0]?.total ?? 0));
      arCount = Number(arLive[0]?.count ?? 0);
      arSource = arCount > 0 ? "receivable" : "none";
      arCoverage = {
        from: arLive[0]?.minPaidDate ?? null,
        to: arLive[0]?.maxPaidDate ?? null,
      };
    }

    const apTotal = round2(Number(apRows[0]?.total ?? 0));
    const apCount = Number(apRows[0]?.count ?? 0);
    const apCoverage: CashBankDateCoverage = {
      from: apRows[0]?.minPaidDate ?? null,
      to: apRows[0]?.maxPaidDate ?? null,
    };

    tally = {
      arCollections: {
        available: arSource !== "none" || arTotal !== 0,
        source: arSource,
        total: arTotal,
        count: arCount,
        diff: round2(statement.inflow.customerReceipts.total - arTotal),
        coverage: arCoverage,
      },
      apPayments: {
        available: apCount > 0 || apTotal !== 0,
        total: apTotal,
        count: apCount,
        diff: round2(statement.outflow.supplierPayments.total - apTotal),
        coverage: apCoverage,
      },
    };
  }

  return {
    periods: periodRows.map((p) => p.period),
    filters: {
      accounts: accountRows.map((a) => a.accountRaw).filter((v): v is string => Boolean(v)),
      companies: companyRows.map((c) => c.companyRaw).filter((v): v is string => Boolean(v)),
    },
    counts: {
      entries: entryCount,
      reconciliations: reconCount,
      issues: issueCount,
    },
    coverage: entryCoverage,
    scope: {
      range: effectiveInput.range,
      period: effectiveInput.range === "month" ? (effectiveInput.period ?? periodsInRange[0] ?? null) : null,
      from: effectiveInput.from ?? null,
      to: effectiveInput.to ?? null,
      account: effectiveInput.account ?? null,
      company: effectiveInput.company ?? null,
      label: bounds.label,
    },
    statement,
    tally,
  };
}
