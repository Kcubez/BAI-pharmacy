import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { auth } from "@/lib/auth";
import {
  computeCashBankFlowStatement,
  type CashBankFlowStatement,
} from "@/lib/pharmacy-cash-bank-flow";
import {
  buildCashBankFilters,
  parseCashBankSearchParams,
  resolveCashBankDateBounds,
} from "@/lib/pharmacy-cash-bank-query";
import { prisma } from "@/lib/prisma";

const EXPORT_ROW_CAP = 50_000;

function buildStatementSheetRows(
  statement: CashBankFlowStatement,
  scopeLabel: string,
  companyFilter?: string,
  coverage?: { from: string | null; to: string | null },
) {
  const rows: Array<{
    Section: string;
    "Category / Sub-category": string;
    "Amount (MMK)": number | string;
    Notes: string;
  }> = [];

  const periodsNote = statement.periodsInRange.join(", ");
  const headerNote =
    coverage?.from && coverage?.to
      ? `${periodsNote ? `${periodsNote} ` : ""}(Data: ${coverage.from} to ${coverage.to})`
      : periodsNote;

  rows.push({
    Section: "Header",
    "Category / Sub-category": companyFilter
      ? `For Cash Flow — ${scopeLabel} (Company filter: ${companyFilter})`
      : `For Cash Flow — ${scopeLabel}`,
    "Amount (MMK)": "",
    Notes: headerNote,
  });

  if (!statement.hasCompanyFilter) {
    rows.push({
      Section: "Opening",
      "Category / Sub-category": "Total Cash & Cash Equivalent Opening Balance",
      "Amount (MMK)": statement.openingBalance ?? "N/A",
      Notes: `${statement.accounts.length} accounts`,
    });
    for (const a of statement.accounts) {
      rows.push({
        Section: "Opening Account",
        "Category / Sub-category": `  ${a.account}`,
        "Amount (MMK)": a.opening,
        Notes: a.section,
      });
    }
  }

  rows.push({
    Section: "Cash InFlow",
    "Category / Sub-category": "Received From Customers (By Companies)",
    "Amount (MMK)": statement.inflow.customerReceipts.total,
    Notes: `${statement.inflow.customerReceipts.count} txns`,
  });
  for (const c of statement.inflow.customerReceipts.byCompany) {
    rows.push({
      Section: "InFlow — Customer",
      "Category / Sub-category": `  ${c.label}`,
      "Amount (MMK)": c.amount,
      Notes: `${c.count} txns`,
    });
  }

  rows.push({
    Section: "Cash InFlow",
    "Category / Sub-category": "Received for Internal Transfer",
    "Amount (MMK)": statement.inflow.internalTransfer.total,
    Notes: `${statement.inflow.internalTransfer.count} txns`,
  });
  for (const a of statement.inflow.internalTransfer.byAccount) {
    rows.push({
      Section: "InFlow — Transfer",
      "Category / Sub-category": `  ${a.account}`,
      "Amount (MMK)": a.amount,
      Notes: `${a.count} txns`,
    });
  }

  rows.push({
    Section: "Cash InFlow",
    "Category / Sub-category": "Received for Others",
    "Amount (MMK)": statement.inflow.otherReceipts.total,
    Notes: `${statement.inflow.otherReceipts.count} txns`,
  });
  for (const s of statement.inflow.otherReceipts.bySubcategory) {
    rows.push({
      Section: "InFlow — Others",
      "Category / Sub-category": `  ${s.label}`,
      "Amount (MMK)": s.amount,
      Notes: `${s.count} txns`,
    });
  }

  rows.push({
    Section: "Cash InFlow",
    "Category / Sub-category": "Received for Owners' Transactions",
    "Amount (MMK)": statement.inflow.ownersReceipts.total,
    Notes: `${statement.inflow.ownersReceipts.count} txns`,
  });
  for (const s of statement.inflow.ownersReceipts.bySubcategory) {
    rows.push({
      Section: "InFlow — Owners",
      "Category / Sub-category": `  ${s.label}`,
      "Amount (MMK)": s.amount,
      Notes: `${s.count} txns`,
    });
  }

  if (statement.unclassified.inTotal !== 0) {
    rows.push({
      Section: "Cash InFlow",
      "Category / Sub-category": "Needs Review (Unclassified InFlow)",
      "Amount (MMK)": statement.unclassified.inTotal,
      Notes: `${statement.unclassified.items.filter((i) => i.inAmount !== 0).length} label(s)`,
    });
    for (const u of statement.unclassified.items.filter((i) => i.inAmount !== 0)) {
      rows.push({
        Section: "InFlow — Needs Review",
        "Category / Sub-category": `  ${u.label}`,
        "Amount (MMK)": u.inAmount,
        Notes: `${u.count} txns`,
      });
    }
  }

  rows.push({
    Section: "Total",
    "Category / Sub-category": statement.hasCompanyFilter
      ? "Total Filtered Cash InFlow"
      : "Total Cash InFlow",
    "Amount (MMK)": statement.totalInflow,
    Notes: "",
  });

  rows.push({
    Section: "Cash OutFlow",
    "Category / Sub-category": "Payment To Suppliers (Excl. Bank Charge)",
    "Amount (MMK)": statement.outflow.supplierPayments.total,
    Notes: `${statement.outflow.supplierPayments.count} txns`,
  });
  for (const c of statement.outflow.supplierPayments.byCompany) {
    rows.push({
      Section: "OutFlow — Supplier",
      "Category / Sub-category": `  ${c.label}`,
      "Amount (MMK)": c.amount,
      Notes: `${c.count} txns`,
    });
  }

  rows.push({
    Section: "Cash OutFlow",
    "Category / Sub-category": "Payment for Internal Transfer",
    "Amount (MMK)": statement.outflow.internalTransfer.total,
    Notes: statement.internalTransferCheck.isTally
      ? "Tally OK"
      : `Pending diff: ${statement.internalTransferCheck.diff}`,
  });
  for (const a of statement.outflow.internalTransfer.byAccount) {
    rows.push({
      Section: "OutFlow — Transfer",
      "Category / Sub-category": `  ${a.account}`,
      "Amount (MMK)": a.amount,
      Notes: `${a.count} txns`,
    });
  }

  rows.push({
    Section: "Cash OutFlow",
    "Category / Sub-category": "Payment for Expenses by Sub-categories",
    "Amount (MMK)": statement.outflow.expenses.total,
    Notes: `${statement.outflow.expenses.count} txns`,
  });
  for (const e of statement.outflow.expenses.items) {
    const note =
      e.kind === "prepaid" && e.creditRecovery !== 0
        ? `Gross ${e.grossDebit} - Recovery ${e.creditRecovery}`
        : `${e.count} txns`;
    rows.push({
      Section: `OutFlow — Expense (${e.kind})`,
      "Category / Sub-category": `  ${e.label}`,
      "Amount (MMK)": e.amount,
      Notes: note,
    });
  }

  rows.push({
    Section: "Cash OutFlow",
    "Category / Sub-category": "Payment for Owners' Transactions",
    "Amount (MMK)": statement.outflow.ownersPayments.total,
    Notes: `${statement.outflow.ownersPayments.count} txns`,
  });
  for (const s of statement.outflow.ownersPayments.bySubcategory) {
    rows.push({
      Section: "OutFlow — Owners",
      "Category / Sub-category": `  ${s.label}`,
      "Amount (MMK)": s.amount,
      Notes: `${s.count} txns`,
    });
  }

  if (statement.unclassified.outTotal !== 0) {
    rows.push({
      Section: "Cash OutFlow",
      "Category / Sub-category": "Needs Review (Unclassified OutFlow)",
      "Amount (MMK)": statement.unclassified.outTotal,
      Notes: `${statement.unclassified.items.filter((i) => i.outAmount !== 0).length} label(s)`,
    });
    for (const u of statement.unclassified.items.filter((i) => i.outAmount !== 0)) {
      rows.push({
        Section: "OutFlow — Needs Review",
        "Category / Sub-category": `  ${u.label}`,
        "Amount (MMK)": u.outAmount,
        Notes: `${u.count} txns`,
      });
    }
  }

  rows.push({
    Section: "Total",
    "Category / Sub-category": statement.hasCompanyFilter
      ? "Total Filtered Cash OutFlow"
      : "Total Cash OutFlow",
    "Amount (MMK)": statement.totalOutflow,
    Notes: "",
  });

  rows.push({
    Section: "Summary",
    "Category / Sub-category": statement.hasCompanyFilter
      ? "Filtered Net Cash Flow (InFlow - OutFlow)"
      : "Net Cash Flow (InFlow - OutFlow)",
    "Amount (MMK)": statement.netCashFlow,
    Notes: "",
  });

  if (statement.hasCompanyFilter) {
    rows.push({
      Section: "Account Balances",
      "Category / Sub-category":
        "Opening Balance (Full Account Scope — Not Filtered by Company)",
      "Amount (MMK)": statement.openingBalance ?? "N/A",
      Notes: statement.accountBalanceScope,
    });
    rows.push({
      Section: "Account Balances",
      "Category / Sub-category":
        "Closing Balance (Full Account Scope — Not Filtered by Company)",
      "Amount (MMK)": statement.closingBalance ?? "N/A",
      Notes: statement.accountBalanceScope,
    });
    for (const a of statement.accounts) {
      rows.push({
        Section: "Account Balance (Full)",
        "Category / Sub-category": `  ${a.account}`,
        "Amount (MMK)": a.closing,
        Notes: `Opening: ${a.opening} | ${a.section}`,
      });
    }
    rows.push({
      Section: "Check",
      "Category / Sub-category": "Reconciliation Check (Opening + In - Out - Closing)",
      "Amount (MMK)": "N/A",
      Notes: "Reconciliation check applies to full-account view; company filter active",
    });
  } else {
    rows.push({
      Section: "Closing",
      "Category / Sub-category": "Total Cash & Cash Equivalent Closing Balance",
      "Amount (MMK)": statement.closingBalance ?? "N/A",
      Notes: `${statement.accounts.length} accounts`,
    });
    for (const a of statement.accounts) {
      rows.push({
        Section: "Closing Account",
        "Category / Sub-category": `  ${a.account}`,
        "Amount (MMK)": a.closing,
        Notes:
          a.actualBankBalance !== null
            ? `Actual Bank: ${a.actualBankBalance} (Diff: ${a.coaDiff ?? 0})`
            : a.section,
      });
    }

    rows.push({
      Section: "Check",
      "Category / Sub-category": "Reconciliation Check (Opening + In - Out - Closing)",
      "Amount (MMK)": statement.reconciliationDiff ?? "N/A",
      Notes: statement.isMultiPeriod
        ? `Multi-month rollover rebase: ${statement.rolloverRebase}`
        : statement.isBalanced
          ? "Balanced (0.00)"
          : "Variance detected",
    });
  }

  return rows;
}

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const parsed = parseCashBankSearchParams(req.nextUrl.searchParams);
  if (!parsed.success) {
    return NextResponse.json(
      { message: parsed.error.issues[0]?.message ?? "Invalid Cash & Bank export query" },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const userId = session.user.id;
  const { entryWhere, reconWhere, issueWhere, scopeLabel } = buildCashBankFilters(userId, input);
  const bounds = resolveCashBankDateBounds(input);

  try {
    const [entries, reconciliations, issues] = await Promise.all([
      prisma.cashBankEntry.findMany({
        where: entryWhere,
        orderBy: [{ entryDate: "asc" }, { sourceRowNumber: "asc" }],
        take: EXPORT_ROW_CAP,
      }),
      prisma.cashBankReconciliation.findMany({
        where: reconWhere,
        orderBy: [{ period: "desc" }, { section: "asc" }, { sourceRowNumber: "asc" }],
        take: EXPORT_ROW_CAP,
      }),
      prisma.cashBankImportIssue.findMany({
        where: issueWhere,
        orderBy: [{ period: "desc" }, { sourceRowNumber: "asc" }],
        take: EXPORT_ROW_CAP,
      }),
    ]);

    const periodsInRange = [...new Set(entries.map((e) => e.period).filter(Boolean))].sort();
    const isMultiPeriod = periodsInRange.length > 1;
    const earliestPeriod = periodsInRange[0] ?? null;
    const latestPeriod = periodsInRange.length > 0 ? periodsInRange[periodsInRange.length - 1] : null;

    let priorEntries: typeof entries = [];
    let latestEntries: typeof entries = [];
    let accountScopeEntries: typeof entries | undefined;
    let accountScopePriorEntries: typeof entries | undefined;
    let accountScopeLatestPeriodEntries: typeof entries | undefined;
    if (entries.length > 0) {
      const needPrior = Boolean(bounds.gte && earliestPeriod && bounds.gte.getUTCDate() > 1);
      const needFullScope = Boolean(input.company);
      const periodFilter = input.range === "month" && input.period ? { period: input.period } : {};
      const [p, l, fullScope, fullPrior, fullLatest] = await Promise.all([
        needPrior && earliestPeriod && bounds.gte
          ? prisma.cashBankEntry.findMany({
              where: {
                userId,
                deletedAt: null,
                period: earliestPeriod,
                entryDate: { lt: bounds.gte },
                ...(input.account ? { accountRaw: input.account } : {}),
                ...(input.company ? { companyRaw: input.company } : {}),
              },
              take: EXPORT_ROW_CAP,
            })
          : Promise.resolve([]),
        isMultiPeriod && latestPeriod
          ? prisma.cashBankEntry.findMany({
              where: {
                userId,
                deletedAt: null,
                period: latestPeriod,
                ...(bounds.lt ? { entryDate: { lt: bounds.lt } } : {}),
                ...(input.account ? { accountRaw: input.account } : {}),
                ...(input.company ? { companyRaw: input.company } : {}),
              },
              take: EXPORT_ROW_CAP,
            })
          : Promise.resolve([]),
        needFullScope
          ? prisma.cashBankEntry.findMany({
              where: {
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
                ...(input.account ? { accountRaw: input.account } : {}),
              },
              take: EXPORT_ROW_CAP,
            })
          : Promise.resolve(undefined),
        needFullScope && needPrior && earliestPeriod && bounds.gte
          ? prisma.cashBankEntry.findMany({
              where: {
                userId,
                deletedAt: null,
                period: earliestPeriod,
                entryDate: { lt: bounds.gte },
                ...(input.account ? { accountRaw: input.account } : {}),
              },
              take: EXPORT_ROW_CAP,
            })
          : Promise.resolve(undefined),
        needFullScope && isMultiPeriod && latestPeriod
          ? prisma.cashBankEntry.findMany({
              where: {
                userId,
                deletedAt: null,
                period: latestPeriod,
                ...(bounds.lt ? { entryDate: { lt: bounds.lt } } : {}),
                ...(input.account ? { accountRaw: input.account } : {}),
              },
              take: EXPORT_ROW_CAP,
            })
          : Promise.resolve(undefined),
      ]);
      priorEntries = p;
      latestEntries = l;
      accountScopeEntries = fullScope;
      accountScopePriorEntries = fullPrior;
      accountScopeLatestPeriodEntries = fullLatest;
    }

    const statement = computeCashBankFlowStatement({
      entries,
      priorEntries,
      latestPeriodAllEntriesUpToEnd: latestEntries,
      accountScopeEntries,
      accountScopePriorEntries,
      accountScopeLatestPeriodEntries,
      reconciliations,
      options: {
        accountFilter: input.account,
        companyFilter: input.company,
        isMultiPeriod,
        periodsInRange,
      },
    });

    const wb = XLSX.utils.book_new();

    let minDate: string | null = null;
    let maxDate: string | null = null;
    for (const e of entries) {
      if (!e.entryDate) continue;
      const dStr = e.entryDate.toISOString().slice(0, 10);
      if (!minDate || dStr < minDate) minDate = dStr;
      if (!maxDate || dStr > maxDate) maxDate = dStr;
    }

    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        buildStatementSheetRows(statement, scopeLabel, input.company, {
          from: minDate,
          to: maxDate,
        }),
      ),
      "Cash Flow Statement",
    );

    const txRows = entries.map((r) => ({
      Period: r.period,
      Date: r.entryDate?.toISOString().slice(0, 10) ?? "",
      Account: r.accountRaw ?? "",
      "Company (Raw)": r.companyRaw ?? "",
      "Voucher #": r.voucherNo ?? "",
      Pharmacy: r.pharmacyName ?? "",
      Customer: r.customerName ?? "",
      Remark: r.remark ?? "",
      Opening: r.opening ?? "",
      "Credit (In)": r.credit ?? "",
      "Debit (Out)": r.debit ?? "",
      "Bank Charge": r.bankCharge ?? "",
      "Debit Total": r.debitTotal ?? "",
      Balance: r.runningBalance ?? "",
      "Source File": r.sourceFileName ?? "",
      Sheet: r.sourceSheet ?? "",
      "Excel Row": r.sourceRowNumber ?? "",
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(txRows.length ? txRows : [{ Message: "No matching transactions" }]),
      "Transactions",
    );

    const reconRows = reconciliations.map((r) => ({
      Period: r.period,
      Section: r.section,
      Account: r.accountRaw,
      Opening: r.openingBalance ?? "",
      Debit: r.debitTotal ?? "",
      Credit: r.creditTotal ?? "",
      "Recorded Balance": r.recordedBalance ?? "",
      "Actual Bank Balance": r.actualBankBalance ?? "",
      Diff: r.diff ?? "",
      "Reconcile Date": r.reconcileDate?.toISOString().slice(0, 10) ?? "",
      Remark: r.remark ?? "",
      "Source File": r.sourceFileName ?? "",
      Sheet: r.sourceSheet ?? "",
      "Excel Row": r.sourceRowNumber ?? "",
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        reconRows.length ? reconRows : [{ Message: "No matching reconciliation rows" }],
      ),
      "COA Reconciliation",
    );

    const issueRows = issues.map((r) => ({
      Period: r.period,
      Severity: r.severity,
      Type: r.issueKind,
      Sheet: r.sourceSheet ?? "",
      "Excel Row": r.sourceRowNumber ?? "",
      Message: r.message,
      "Raw Data": r.rawData ? JSON.stringify(r.rawData) : "",
      "Source File": r.sourceFileName ?? "",
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(issueRows.length ? issueRows : [{ Message: "No import issues" }]),
      "Import Issues",
    );

    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const safeScope = scopeLabel.replace(/[^a-zA-Z0-9_-]/g, "_");
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="cash-bank-flow-${safeScope}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ message: "Unable to export Cash & Bank workbook." }, { status: 500 });
  }
}
