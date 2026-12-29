"use client";

import Link from "next/link";
import { useState } from "react";
import { endOfMonth, format, isValid, parseISO } from "date-fns";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  Landmark,
  Wallet,
} from "lucide-react";
import { FinanceKpiCard } from "@/components/commerce-cards";
import { CommerceLineChart, ExpenseBreakdownChart } from "@/components/commerce-charts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  UNSPECIFIED_CUSTOMER_TOKEN,
  type CashBankFlowCategory,
  type FlowAccountBalanceRow,
} from "@/lib/pharmacy-cash-bank-flow";
import type {
  CashBankDateCoverage,
  CashBankStatementResponse,
} from "@/lib/pharmacy-cash-bank-statement";

export interface CashBankDrillDown {
  label: string;
  flowCategory?: CashBankFlowCategory;
  account?: string;
  companies?: string[];
  customer?: string;
}

const fmtMmk = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 });
const fmtSignedMmk = (v: number) => `${v > 0 ? "+" : ""}${fmtMmk(v)}`;

function formatMonthLabel(period: string): string {
  const d = parseISO(`${period}-01`);
  return isValid(d) ? format(d, "MMM yyyy") : period;
}

function formatScopeLabel(scope: CashBankStatementResponse["scope"]): string {
  if (scope.range === "all") return "All Imported";
  if (scope.range === "month" && scope.period) {
    const d = parseISO(`${scope.period}-01`);
    if (isValid(d)) return format(d, "MMM yyyy");
  }
  if (scope.range === "day" && scope.from) {
    const d = parseISO(scope.from);
    if (isValid(d)) return format(d, "d MMM yyyy");
  }
  if (scope.range === "custom" && scope.from && scope.to) {
    const start = parseISO(scope.from);
    const end = parseISO(scope.to);
    if (isValid(start) && isValid(end)) {
      if (scope.from === scope.to) return format(start, "d MMM yyyy");
      const sameYear = start.getFullYear() === end.getFullYear();
      const sameMonth = sameYear && start.getMonth() === end.getMonth();
      if (sameMonth) return `${format(start, "d")} – ${format(end, "d MMM yyyy")}`;
      if (sameYear) return `${format(start, "d MMM")} – ${format(end, "d MMM yyyy")}`;
      return `${format(start, "d MMM yyyy")} – ${format(end, "d MMM yyyy")}`;
    }
  }
  return scope.label.replace(/_to_/g, " – ");
}

function hasCoverage(cov?: CashBankDateCoverage): cov is { from: string; to: string } {
  return Boolean(cov?.from && cov?.to);
}

function formatDateCoverage(cov?: CashBankDateCoverage): string | null {
  if (!hasCoverage(cov)) return null;
  const start = parseISO(cov.from);
  const end = parseISO(cov.to);
  if (!isValid(start) || !isValid(end)) return `${cov.from} – ${cov.to}`;
  if (cov.from === cov.to) return format(start, "d MMM yyyy");
  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();
  if (sameMonth) return `${format(start, "d")} – ${format(end, "d MMM yyyy")}`;
  if (sameYear) return `${format(start, "d MMM")} – ${format(end, "d MMM yyyy")}`;
  return `${format(start, "d MMM yyyy")} – ${format(end, "d MMM yyyy")}`;
}

function formatShortCoverage(cov?: CashBankDateCoverage): string | null {
  if (!hasCoverage(cov)) return null;
  const start = parseISO(cov.from);
  const end = parseISO(cov.to);
  if (!isValid(start) || !isValid(end)) return `${cov.from}–${cov.to}`;
  if (cov.from === cov.to) return format(start, "d MMM");
  const sameYear = start.getFullYear() === end.getFullYear();
  const sameMonth = sameYear && start.getMonth() === end.getMonth();
  if (sameMonth) return `${format(start, "d")}–${format(end, "d MMM")}`;
  if (sameYear) return `${format(start, "d MMM")}–${format(end, "d MMM")}`;
  return `${format(start, "d MMM yyyy")}–${format(end, "d MMM yyyy")}`;
}

function coverageDiffers(a?: CashBankDateCoverage, b?: CashBankDateCoverage): boolean {
  if (!hasCoverage(a) || !hasCoverage(b)) return false;
  return a.from !== b.from || a.to !== b.to;
}

function isPartialMonthCoverage(
  scope: CashBankStatementResponse["scope"],
  cov?: CashBankDateCoverage,
): boolean {
  if (scope.range !== "month" || !scope.period || !hasCoverage(cov)) return false;
  const monthStart = parseISO(`${scope.period}-01`);
  if (!isValid(monthStart)) return false;
  const monthEndStr = format(endOfMonth(monthStart), "yyyy-MM-dd");
  return cov.to < monthEndStr;
}

const SECTION_LABELS: Record<string, string> = {
  bank: "Bank",
  cash: "Cash / Safe",
  capital: "Capital",
  edm: "EDM",
  other: "Other",
};

export function CashBankStatementView({
  data,
  isLoading,
  error,
  onRetry,
  onDrillDown,
  onOpenReconciliation,
}: {
  data?: CashBankStatementResponse;
  isLoading: boolean;
  error: Error | null;
  onRetry: () => void;
  onDrillDown: (drill: CashBankDrillDown) => void;
  onOpenReconciliation: () => void;
}) {
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [customerMode, setCustomerMode] = useState<"company" | "customer">("company");
  const [showAllCustomers, setShowAllCustomers] = useState(false);

  const toggle = (key: string) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-32 w-full rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTriangle className="h-4 w-4" />
        <AlertTitle>Could not load Cash &amp; Bank Flow statement</AlertTitle>
        <AlertDescription className="mt-2 flex items-center gap-3">
          <span>{error.message}</span>
          <Button variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (!data || data.counts.entries === 0) {
    const sortedPeriods = data ? [...data.periods].sort() : [];
    const availableRange =
      sortedPeriods.length === 1
        ? formatMonthLabel(sortedPeriods[0])
        : sortedPeriods.length > 1
          ? `${formatMonthLabel(sortedPeriods[0])} – ${formatMonthLabel(sortedPeriods[sortedPeriods.length - 1])}`
          : null;
    return (
      <Card>
        <CardContent className="space-y-3 py-12 text-center text-sm text-muted-foreground">
          <p>No Cash &amp; Bank transactions match the selected period and filters.</p>
          {availableRange && (
            <p className="text-xs">
              Imported months available:{" "}
              <strong className="font-medium text-foreground">{availableRange}</strong>
            </p>
          )}
          {data && data.periods.length === 0 && (
            <Link href="/pharmacy/import?import-tab=cash-bank">
              <Button size="sm">Upload your first Cash &amp; Bank workbook</Button>
            </Link>
          )}
        </CardContent>
      </Card>
    );
  }

  const { statement, scope, tally, coverage } = data;
  const displayScopeLabel = formatScopeLabel(scope);
  const fullCoverageLabel = formatDateCoverage(coverage);
  const shortCbCoverage = formatShortCoverage(coverage);
  const isPartialMonth = isPartialMonthCoverage(scope, coverage);
  const arDiffersFromCb = coverageDiffers(tally.arCollections.coverage, coverage);
  const shortArCoverage = formatShortCoverage(tally.arCollections.coverage);
  const apDiffersFromCb = coverageDiffers(tally.apPayments.coverage, coverage);
  const shortApCoverage = formatShortCoverage(tally.apPayments.coverage);
  const tfCheck = statement.internalTransferCheck;
  const showTransferAlert =
    !statement.hasAccountFilter && !statement.hasCompanyFilter && !tfCheck.isTally;
  const showMultiPeriodNote =
    statement.isMultiPeriod && !statement.hasCompanyFilter && Math.abs(statement.rolloverRebase) > 0.01;

  const outflowTotalForChart =
    statement.outflow.supplierPayments.total +
    statement.outflow.internalTransfer.total +
    statement.outflow.expenses.total +
    statement.outflow.ownersPayments.total +
    Math.max(0, statement.unclassified.outTotal);

  const outflowChartItems: [string, number, number, string][] = [
    ["Suppliers", statement.outflow.supplierPayments.total, "var(--chart-1)"],
    ["Internal Transfer", statement.outflow.internalTransfer.total, "var(--chart-2)"],
    ["Expenses", statement.outflow.expenses.total, "var(--chart-3)"],
    ["Owners' Txns", statement.outflow.ownersPayments.total, "var(--chart-4)"],
    ...(statement.unclassified.outTotal > 0
      ? [["Needs Review", statement.unclassified.outTotal, "var(--chart-5)"]]
      : []),
  ]
    .filter(([, value]) => (value as number) > 0)
    .map(([label, value, color]) => {
      const v = value as number;
      const pct = outflowTotalForChart > 0 ? Math.round((v / outflowTotalForChart) * 100) : 0;
      return [label as string, pct, v, color as string];
    });

  const customerList = showAllCustomers
    ? statement.inflow.customerReceipts.byCustomer
    : statement.inflow.customerReceipts.byCustomer.slice(0, 25);

  const unclassifiedInItems = statement.unclassified.items
    .filter((i) => i.inAmount !== 0)
    .map((i) => ({ label: i.label, rawLabels: i.rawLabels, amount: i.inAmount, count: i.count }));
  const unclassifiedOutItems = statement.unclassified.items
    .filter((i) => i.outAmount !== 0)
    .map((i) => ({ label: i.label, rawLabels: i.rawLabels, amount: i.outAmount, count: i.count }));

  const closingStatus = statement.hasCompanyFilter
    ? `${statement.inflowTxCount + statement.outflowTxCount} txns`
    : statement.isMultiPeriod
      ? "Multi-month"
      : statement.isBalanced
        ? "Tally 0.00"
        : "Check diff";

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {statement.hasCompanyFilter ? (
          <FinanceKpiCard
            label="Filtered Net Cash Flow"
            value={Math.round(statement.netCashFlow).toLocaleString()}
            unit="MMK"
            icon={Wallet}
            accentClass="border-l-sky-500"
            detail={`Company: ${scope.company}`}
            status={statement.netCashFlow >= 0 ? "Net In" : "Net Out"}
          />
        ) : (
          <FinanceKpiCard
            label="Opening Balance"
            value={
              statement.openingBalance !== null
                ? Math.round(statement.openingBalance).toLocaleString()
                : "—"
            }
            unit={statement.openingBalance !== null ? "MMK" : undefined}
            icon={Wallet}
            accentClass="border-l-sky-500"
            detail={`${statement.accounts.length} Cash & Bank accounts`}
            status={displayScopeLabel}
          />
        )}
        <FinanceKpiCard
          label={statement.hasCompanyFilter ? "Filtered Cash InFlow" : "Total Cash InFlow"}
          value={Math.round(statement.totalInflow).toLocaleString()}
          unit="MMK"
          icon={ArrowDownLeft}
          accentClass="border-l-emerald-500"
          detail={statement.hasCompanyFilter ? `Company: ${scope.company}` : "4 Main Categories"}
          status={`${statement.inflowTxCount.toLocaleString()} txns`}
        />
        <FinanceKpiCard
          label={statement.hasCompanyFilter ? "Filtered Cash OutFlow" : "Total Cash OutFlow"}
          value={Math.round(statement.totalOutflow).toLocaleString()}
          unit="MMK"
          icon={ArrowUpRight}
          accentClass="border-l-red-500"
          detail={statement.hasCompanyFilter ? `Company: ${scope.company}` : "4 Main Categories"}
          status={`${statement.outflowTxCount.toLocaleString()} txns`}
        />
        {statement.hasCompanyFilter ? (
          <FinanceKpiCard
            label="Filtered Transactions"
            value={data.counts.entries.toLocaleString()}
            icon={Landmark}
            accentClass="border-l-violet-500"
            detail={`Scope: ${displayScopeLabel}`}
            status="Company View"
          />
        ) : (
          <FinanceKpiCard
            label="Closing Balance"
            value={
              statement.closingBalance !== null
                ? Math.round(statement.closingBalance).toLocaleString()
                : "—"
            }
            unit={statement.closingBalance !== null ? "MMK" : undefined}
            icon={Landmark}
            accentClass="border-l-violet-500"
            detail={`Net Flow: ${fmtSignedMmk(statement.netCashFlow)} MMK`}
            status={closingStatus}
          />
        )}
      </div>

      {/* Conditional Alerts */}
      {statement.unclassified.count > 0 && (
        <Alert className="border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/35">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          <AlertTitle className="text-amber-900 dark:text-amber-200">
            Needs Review — {statement.unclassified.items.length} Unclassified Label(s)
          </AlertTitle>
          <AlertDescription className="mt-1.5 space-y-2 text-amber-900/90 dark:text-amber-200/90">
            <p className="text-xs">
              These Excel labels are not in the confirmed company, owner, transfer, or expense lists. They are
              kept out of Customer Receipts and Supplier Payments until reviewed.
            </p>
            <div className="divide-y divide-amber-200/80 rounded-md border border-amber-300/70 bg-card/80 dark:divide-amber-900/60 dark:border-amber-800/70">
              {statement.unclassified.items.map((item) => (
                <div
                  key={item.label}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs tabular-nums"
                >
                  <span className="font-medium text-foreground">
                    {item.label}{" "}
                    <span className="font-normal text-muted-foreground">({item.count} txns)</span>
                  </span>
                  <div className="flex flex-wrap items-center gap-3">
                    {item.inAmount !== 0 && (
                      <span className="text-emerald-700 dark:text-emerald-400">
                        In: {fmtMmk(item.inAmount)} MMK
                      </span>
                    )}
                    {item.outAmount !== 0 && (
                      <span className="text-red-700 dark:text-red-400">
                        Out: {fmtMmk(item.outAmount)} MMK
                      </span>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-6 border-amber-400 bg-card px-2 text-xs text-foreground"
                      onClick={() =>
                        onDrillDown({
                          label: `Needs Review — ${item.label}`,
                          flowCategory: "unclassified",
                          companies: item.rawLabels,
                        })
                      }
                    >
                      Inspect <ArrowRight className="ml-1 h-3 w-3" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </AlertDescription>
        </Alert>
      )}

      {statement.hasCompanyFilter && (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Company Filter Active — {scope.company}</AlertTitle>
          <AlertDescription className="text-xs">
            Cash InFlow and OutFlow below are filtered to <strong className="text-foreground">{scope.company}</strong>{" "}
            only. True account Opening &amp; Closing balances are shown separately at full-account scope so
            company filtering never distorts bank/cash balances.
          </AlertDescription>
        </Alert>
      )}
      {showTransferAlert && (
        <Alert className="border-amber-300 bg-amber-50/60 dark:border-amber-800 dark:bg-amber-950/30">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          <AlertTitle className="text-amber-900 dark:text-amber-200">
            Pending Internal Transfer Reconciliation
          </AlertTitle>
          <AlertDescription className="mt-1 space-y-2 text-amber-900/90 dark:text-amber-200/90">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
              <span>Transfer In: {fmtMmk(tfCheck.inTotal)} MMK</span>
              <span>Transfer Out: {fmtMmk(tfCheck.outTotal)} MMK</span>
              <span className="font-semibold">
                Difference (In − Out): {fmtSignedMmk(tfCheck.diff)} MMK
              </span>
            </div>
            {tfCheck.coaRemarks.length > 0 && (
              <p className="text-xs">COA note: {tfCheck.coaRemarks.join(" · ")}</p>
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-7 border-amber-400 bg-card text-xs text-foreground"
              onClick={() =>
                onDrillDown({
                  label: "All Internal Transfers",
                  flowCategory: "internal_transfer",
                })
              }
            >
              View Internal Transfers
              <ArrowRight className="ml-1 h-3.5 w-3.5" />
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {showMultiPeriodNote && (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Multi-Month Rollover Rebase ({statement.periodsInRange.length} months)</AlertTitle>
          <AlertDescription className="text-xs">
            Each monthly workbook resets opening balances per COA sheet. Across{" "}
            {statement.periodsInRange[0]} → {statement.periodsInRange.at(-1)}, cumulative rollover rebase is{" "}
            <span className="font-semibold tabular-nums">
              {fmtSignedMmk(statement.rolloverRebase)} MMK
            </span>
            . Select a single month in Reporting dates for exact 0.00 Opening + In − Out = Closing reconciliation.
          </AlertDescription>
        </Alert>
      )}

      {/* Statement Table Card */}
      <Card className="min-w-0">
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-lg">
              {statement.hasCompanyFilter
                ? `Filtered Cash Flow — ${scope.company} (${displayScopeLabel})`
                : `For Cash Flow — ${displayScopeLabel}`}
            </CardTitle>
            <CardDescription className="space-y-1">
              <span className="block">
                Click any row to expand breakdowns or drill down to the underlying transactions.
              </span>
              {fullCoverageLabel && (
                <span className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="tabular-nums text-muted-foreground">
                    Data coverage: <strong className="font-medium text-foreground">{fullCoverageLabel}</strong>
                  </span>
                  {isPartialMonth && (
                    <Badge
                      variant="outline"
                      className="border-amber-500/40 bg-amber-50 px-1.5 py-0 text-[10px] font-medium text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    >
                      Partial month
                    </Badge>
                  )}
                </span>
              )}
            </CardDescription>
          </div>
          {!statement.hasCompanyFilter && statement.reconciliationDiff !== null && (
            <Badge
              variant={statement.isBalanced ? "outline" : "secondary"}
              className={
                statement.isBalanced
                  ? "w-fit border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                  : "w-fit"
              }
            >
              {statement.isBalanced ? (
                <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
              ) : (
                <AlertTriangle className="mr-1 h-3.5 w-3.5" />
              )}
              {statement.isMultiPeriod
                ? `Rebase: ${fmtSignedMmk(statement.rolloverRebase)} MMK`
                : `Check: ${fmtMmk(statement.reconciliationDiff)} MMK`}
            </Badge>
          )}
        </CardHeader>

        <CardContent className="space-y-2">
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {/* Opening Balance */}
            {!statement.hasCompanyFilter && statement.openingBalance !== null && (
              <div>
                <button
                  type="button"
                  onClick={() => toggle("opening")}
                  className="flex w-full items-center justify-between gap-3 bg-muted/40 px-4 py-3 text-left transition-colors hover:bg-muted/70"
                >
                  <span className="flex min-w-0 items-center gap-2 font-semibold text-foreground">
                    {openSections.opening ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate">Total Cash &amp; Cash Equivalent Opening Balance</span>
                    <Badge variant="outline" className="hidden text-[10px] sm:inline-flex">
                      {statement.accounts.length} accounts
                    </Badge>
                  </span>
                  <span className="shrink-0 font-bold tabular-nums text-foreground">
                    {fmtMmk(statement.openingBalance)} <span className="text-xs font-normal text-muted-foreground">MMK</span>
                  </span>
                </button>
                {openSections.opening && (
                  <AccountBalancePanel
                    accounts={statement.accounts}
                    focus="opening"
                    total={statement.openingBalance}
                    onDrillDown={onDrillDown}
                    onOpenReconciliation={onOpenReconciliation}
                  />
                )}
              </div>
            )}

            {/* Cash InFlow Header */}
            <div className="bg-emerald-50/40 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:bg-emerald-950/20 dark:text-emerald-300">
              Cash InFlow (4 Main Categories)
            </div>

            {/* 1. Received From Customers */}
            <StatementSection
              title="Received From Customers (By Companies & By Customers)"
              amount={statement.inflow.customerReceipts.total}
              count={statement.inflow.customerReceipts.count}
              expanded={Boolean(openSections.custIn)}
              onToggle={() => toggle("custIn")}
              tone="in"
              extraBadge={
                tally.arCollections.available ? (
                  <Link
                    href="/pharmacy/ar"
                    title={
                      shortArCoverage && shortCbCoverage
                        ? `AR Collections: ${shortArCoverage} | Cash & Bank: ${shortCbCoverage}`
                        : shortArCoverage
                          ? `AR Collections: ${shortArCoverage}`
                          : undefined
                    }
                    className={`inline-flex flex-wrap items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                      Math.abs(tally.arCollections.diff) < 1
                        ? "border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : "border-amber-500/40 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    }`}
                  >
                    {arDiffersFromCb && shortArCoverage && shortCbCoverage
                      ? `AR (${shortArCoverage}): ${fmtMmk(tally.arCollections.total)} · Diff: ${fmtSignedMmk(tally.arCollections.diff)} · C&B: ${shortCbCoverage}`
                      : `AR: ${fmtMmk(tally.arCollections.total)} · Diff: ${fmtSignedMmk(tally.arCollections.diff)}`}
                  </Link>
                ) : null
              }
            >
              <div className="space-y-3 bg-muted/20 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant={customerMode === "company" ? "default" : "outline"}
                      className="h-7 text-xs"
                      onClick={() => setCustomerMode("company")}
                    >
                      By Company ({statement.inflow.customerReceipts.byCompany.length})
                    </Button>
                    <Button
                      size="sm"
                      variant={customerMode === "customer" ? "default" : "outline"}
                      className="h-7 text-xs"
                      onClick={() => setCustomerMode("customer")}
                    >
                      By Customer ({statement.inflow.customerReceipts.byCustomer.length})
                    </Button>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() =>
                      onDrillDown({
                        label: "All Customer Receipts",
                        flowCategory: "customer_receipts",
                      })
                    }
                  >
                    View all txns <ArrowRight className="ml-1 h-3 w-3" />
                  </Button>
                </div>

                {customerMode === "company" ? (
                  <div className="overflow-x-auto rounded-md border border-border bg-card">
                    <Table className="tabular-nums">
                      <TableHeader>
                        <TableRow className="text-[10px] uppercase tracking-wider">
                          <TableHead>Company</TableHead>
                          <TableHead className="text-right">Txns</TableHead>
                          <TableHead className="text-right">Amount (MMK)</TableHead>
                          <TableHead className="w-20" />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {statement.inflow.customerReceipts.byCompany.map((row) => (
                          <TableRow key={row.label} className="hover:bg-muted/30">
                            <TableCell className="font-medium">{row.label}</TableCell>
                            <TableCell className="text-right text-muted-foreground">{row.count}</TableCell>
                            <TableCell className="text-right font-medium text-emerald-700 dark:text-emerald-400">
                              {fmtMmk(row.amount)}
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-xs"
                                onClick={() =>
                                  onDrillDown({
                                    label: `Customer Receipts — ${row.label}`,
                                    flowCategory: "customer_receipts",
                                    companies: row.rawLabels,
                                  })
                                }
                              >
                                Txns <ArrowRight className="ml-1 h-3 w-3" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="overflow-x-auto rounded-md border border-border bg-card">
                      <Table className="tabular-nums">
                        <TableHeader>
                          <TableRow className="text-[10px] uppercase tracking-wider">
                            <TableHead>Customer</TableHead>
                            <TableHead>Companies</TableHead>
                            <TableHead className="text-right">Txns</TableHead>
                            <TableHead className="text-right">Amount (MMK)</TableHead>
                            <TableHead className="w-20" />
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {customerList.map((row) => (
                            <TableRow key={row.customer} className="hover:bg-muted/30">
                              <TableCell className="max-w-60 truncate font-medium" title={row.customer}>
                                {row.customer}
                              </TableCell>
                              <TableCell className="max-w-44 truncate text-xs text-muted-foreground" title={row.companies.join(", ")}>
                                {row.companies.join(", ")}
                              </TableCell>
                              <TableCell className="text-right text-muted-foreground">{row.count}</TableCell>
                              <TableCell className="text-right font-medium text-emerald-700 dark:text-emerald-400">
                                {fmtMmk(row.amount)}
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 px-2 text-xs"
                                  onClick={() =>
                                    onDrillDown({
                                      label: `Receipts — ${row.customer}`,
                                      flowCategory: "customer_receipts",
                                      customer: row.isUnspecified ? UNSPECIFIED_CUSTOMER_TOKEN : row.customer,
                                    })
                                  }
                                >
                                  Txns <ArrowRight className="ml-1 h-3 w-3" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    {statement.inflow.customerReceipts.byCustomer.length > 25 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        onClick={() => setShowAllCustomers((v) => !v)}
                      >
                        {showAllCustomers
                          ? "Show top 25 customers"
                          : `Show all ${statement.inflow.customerReceipts.byCustomer.length} customers`}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </StatementSection>

            {/* 2. Received for Internal Transfer */}
            <StatementSection
              title="Received for Internal Transfer"
              amount={statement.inflow.internalTransfer.total}
              count={statement.inflow.internalTransfer.count}
              expanded={Boolean(openSections.tfIn)}
              onToggle={() => toggle("tfIn")}
              tone="in"
            >
              <AccountFlowPanel
                items={statement.inflow.internalTransfer.byAccount}
                flowCategory="internal_transfer_in"
                directionLabel="Transfer In"
                tone="in"
                onDrillDown={onDrillDown}
              />
            </StatementSection>

            {/* 3. Received for Others */}
            <StatementSection
              title="Received for Others (Other Income / Who / Adjustments)"
              amount={statement.inflow.otherReceipts.total}
              count={statement.inflow.otherReceipts.count}
              expanded={Boolean(openSections.otherIn)}
              onToggle={() => toggle("otherIn")}
              tone="in"
            >
              <SubcategoryPanel
                items={statement.inflow.otherReceipts.bySubcategory}
                flowCategory="other_receipts"
                prefixLabel="Other Receipts"
                tone="in"
                onDrillDown={onDrillDown}
              />
            </StatementSection>

            {/* 4. Received for Owners' Transactions */}
            <StatementSection
              title="Received for Owners' Transactions"
              amount={statement.inflow.ownersReceipts.total}
              count={statement.inflow.ownersReceipts.count}
              expanded={Boolean(openSections.ownersIn)}
              onToggle={() => toggle("ownersIn")}
              tone="in"
            >
              <SubcategoryPanel
                items={statement.inflow.ownersReceipts.bySubcategory}
                flowCategory="owners_in"
                prefixLabel="Owners' InFlow"
                tone="in"
                onDrillDown={onDrillDown}
              />
            </StatementSection>

            {/* Needs Review (Unclassified InFlow) */}
            {unclassifiedInItems.length > 0 && (
              <StatementSection
                title="Needs Review (Unclassified InFlow)"
                amount={statement.unclassified.inTotal}
                count={unclassifiedInItems.reduce((s, i) => s + i.count, 0)}
                expanded={Boolean(openSections.unclassIn)}
                onToggle={() => toggle("unclassIn")}
                tone="in"
                extraBadge={
                  <Badge
                    variant="outline"
                    className="border-amber-500/40 bg-amber-50 text-[10px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  >
                    Needs review
                  </Badge>
                }
              >
                <SubcategoryPanel
                  items={unclassifiedInItems}
                  flowCategory="unclassified_in"
                  prefixLabel="Needs Review InFlow"
                  tone="in"
                  onDrillDown={onDrillDown}
                />
              </StatementSection>
            )}

            {/* Total Cash InFlow */}
            <div className="flex items-center justify-between gap-3 bg-emerald-50/70 px-4 py-3 font-bold text-foreground dark:bg-emerald-950/30">
              <span>{statement.hasCompanyFilter ? "Total Filtered Cash InFlow" : "Total Cash InFlow"}</span>
              <span className="tabular-nums text-emerald-700 dark:text-emerald-400">
                {fmtMmk(statement.totalInflow)} <span className="text-xs font-normal text-muted-foreground">MMK</span>
              </span>
            </div>

            {/* Cash OutFlow Header */}
            <div className="bg-red-50/40 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-red-800 dark:bg-red-950/20 dark:text-red-300">
              Cash OutFlow (4 Main Categories)
            </div>

            {/* 1. Payment To Suppliers */}
            <StatementSection
              title="Payment To Suppliers (Excl. Bank Charge)"
              amount={statement.outflow.supplierPayments.total}
              count={statement.outflow.supplierPayments.count}
              expanded={Boolean(openSections.suppOut)}
              onToggle={() => toggle("suppOut")}
              tone="out"
              extraBadge={
                tally.apPayments.available ? (
                  <Link
                    href="/pharmacy/payables"
                    title={
                      shortApCoverage && shortCbCoverage
                        ? `AP Paid: ${shortApCoverage} | Cash & Bank: ${shortCbCoverage}`
                        : shortApCoverage
                          ? `AP Paid: ${shortApCoverage}`
                          : undefined
                    }
                    className={`inline-flex flex-wrap items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                      Math.abs(tally.apPayments.diff) < 1
                        ? "border-emerald-500/40 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : "border-amber-500/40 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    }`}
                  >
                    {apDiffersFromCb && shortApCoverage && shortCbCoverage
                      ? `AP Paid (${shortApCoverage}): ${fmtMmk(tally.apPayments.total)} · Diff: ${fmtSignedMmk(tally.apPayments.diff)} · C&B: ${shortCbCoverage}`
                      : `AP Paid: ${fmtMmk(tally.apPayments.total)} · Diff: ${fmtSignedMmk(tally.apPayments.diff)}`}
                  </Link>
                ) : null
              }
            >
              <SubcategoryPanel
                items={statement.outflow.supplierPayments.byCompany}
                flowCategory="supplier_payments"
                prefixLabel="Supplier Payments"
                tone="out"
                onDrillDown={onDrillDown}
              />
            </StatementSection>

            {/* 2. Payment for Internal Transfer */}
            <StatementSection
              title="Payment for Internal Transfer"
              amount={statement.outflow.internalTransfer.total}
              count={statement.outflow.internalTransfer.count}
              expanded={Boolean(openSections.tfOut)}
              onToggle={() => toggle("tfOut")}
              tone="out"
              extraBadge={
                !statement.hasAccountFilter && !statement.hasCompanyFilter ? (
                  <Badge
                    variant="outline"
                    className={
                      tfCheck.isTally
                        ? "border-emerald-500/40 bg-emerald-50 text-[10px] text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                        : "border-amber-500/40 bg-amber-50 text-[10px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    }
                  >
                    {tfCheck.isTally ? "Tally OK" : `Diff ${fmtSignedMmk(tfCheck.diff)}`}
                  </Badge>
                ) : null
              }
            >
              <AccountFlowPanel
                items={statement.outflow.internalTransfer.byAccount}
                flowCategory="internal_transfer_out"
                directionLabel="Transfer Out"
                tone="out"
                onDrillDown={onDrillDown}
              />
            </StatementSection>

            {/* 3. Payment for Expenses */}
            <StatementSection
              title="Payment for Expenses by Sub-categories (Incl. Bank Charges & Prepaid Net)"
              amount={statement.outflow.expenses.total}
              count={statement.outflow.expenses.count}
              expanded={Boolean(openSections.expenses)}
              onToggle={() => toggle("expenses")}
              tone="out"
            >
              <div className="space-y-3 bg-muted/20 p-3 sm:p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    <span>Operating: {fmtMmk(statement.outflow.expenses.operatingTotal)} MMK</span>
                    <span>Bank Charges: {fmtMmk(statement.outflow.expenses.bankCharges.total)} MMK</span>
                    <span>Prepaid (Net): {fmtMmk(statement.outflow.expenses.prepaidTotal)} MMK</span>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() =>
                      onDrillDown({ label: "All Expenses", flowCategory: "expenses" })
                    }
                  >
                    View all expenses <ArrowRight className="ml-1 h-3 w-3" />
                  </Button>
                </div>

                <div className="overflow-x-auto rounded-md border border-border bg-card">
                  <Table className="tabular-nums">
                    <TableHeader>
                      <TableRow className="text-[10px] uppercase tracking-wider">
                        <TableHead>Sub-category</TableHead>
                        <TableHead>Type</TableHead>
                        <TableHead className="text-right">Txns</TableHead>
                        <TableHead className="text-right">Net Amount (MMK)</TableHead>
                        <TableHead className="w-24" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {statement.outflow.expenses.items.map((item) => {
                        const isBc = item.kind === "bank_charge";
                        const bcOpen = Boolean(openSections.bankChargeCompanies);
                        return (
                          <TableRow key={item.label} className="hover:bg-muted/30">
                            <TableCell className="font-medium">
                              <div>{item.label}</div>
                              {item.kind === "prepaid" && item.creditRecovery !== 0 && (
                                <div className="text-[11px] font-normal text-muted-foreground">
                                  Gross {fmtMmk(item.grossDebit)} − Recovery {fmtMmk(item.creditRecovery)}
                                </div>
                              )}
                              {isBc && bcOpen && item.byCompany && item.byCompany.length > 0 && (
                                <div className="mt-2 space-y-1 border-t border-border pt-2 text-xs font-normal">
                                  {item.byCompany.map((c) => (
                                    <div key={c.label} className="flex items-center justify-between gap-2">
                                      <button
                                        type="button"
                                        className="text-left text-primary hover:underline"
                                        onClick={() =>
                                          onDrillDown({
                                            label: `Bank Charges — ${c.label}`,
                                            flowCategory: "bank_charges",
                                            companies: c.rawLabels,
                                          })
                                        }
                                      >
                                        {c.label} ({c.count})
                                      </button>
                                      <span>{fmtMmk(c.amount)}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-[10px]">
                                {item.kind === "bank_charge"
                                  ? "Bank Charge"
                                  : item.kind === "prepaid"
                                    ? "Prepaid"
                                    : "Operating"}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right text-muted-foreground">{item.count}</TableCell>
                            <TableCell className="text-right font-medium text-red-700 dark:text-red-400">
                              {fmtMmk(item.amount)}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1">
                                {isBc && item.byCompany && item.byCompany.length > 0 && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 px-1.5 text-xs"
                                    onClick={() => toggle("bankChargeCompanies")}
                                  >
                                    {bcOpen ? "Hide" : "Split"}
                                  </Button>
                                )}
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 px-2 text-xs"
                                  onClick={() =>
                                    isBc
                                      ? onDrillDown({
                                          label: "Bank Charges (All Rows)",
                                          flowCategory: "bank_charges",
                                        })
                                      : onDrillDown({
                                          label: `Expense — ${item.label}`,
                                          flowCategory: "expenses",
                                          companies: item.rawLabels,
                                        })
                                  }
                                >
                                  Txns <ArrowRight className="ml-1 h-3 w-3" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              </div>
            </StatementSection>

            {/* 4. Payment for Owners' Transactions */}
            <StatementSection
              title="Payment for Owners' Transactions"
              amount={statement.outflow.ownersPayments.total}
              count={statement.outflow.ownersPayments.count}
              expanded={Boolean(openSections.ownersOut)}
              onToggle={() => toggle("ownersOut")}
              tone="out"
            >
              <SubcategoryPanel
                items={statement.outflow.ownersPayments.bySubcategory}
                flowCategory="owners_out"
                prefixLabel="Owners' OutFlow"
                tone="out"
                onDrillDown={onDrillDown}
              />
            </StatementSection>

            {/* Needs Review (Unclassified OutFlow) */}
            {unclassifiedOutItems.length > 0 && (
              <StatementSection
                title="Needs Review (Unclassified OutFlow)"
                amount={statement.unclassified.outTotal}
                count={unclassifiedOutItems.reduce((s, i) => s + i.count, 0)}
                expanded={Boolean(openSections.unclassOut)}
                onToggle={() => toggle("unclassOut")}
                tone="out"
                extraBadge={
                  <Badge
                    variant="outline"
                    className="border-amber-500/40 bg-amber-50 text-[10px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  >
                    Needs review
                  </Badge>
                }
              >
                <SubcategoryPanel
                  items={unclassifiedOutItems}
                  flowCategory="unclassified_out"
                  prefixLabel="Needs Review OutFlow"
                  tone="out"
                  onDrillDown={onDrillDown}
                />
              </StatementSection>
            )}

            {/* Total Cash OutFlow */}
            <div className="flex items-center justify-between gap-3 bg-red-50/70 px-4 py-3 font-bold text-foreground dark:bg-red-950/30">
              <span>{statement.hasCompanyFilter ? "Total Filtered Cash OutFlow" : "Total Cash OutFlow"}</span>
              <span className="tabular-nums text-red-700 dark:text-red-400">
                {fmtMmk(statement.totalOutflow)} <span className="text-xs font-normal text-muted-foreground">MMK</span>
              </span>
            </div>

            {/* Net Cash Flow */}
            <div className="flex items-center justify-between gap-3 bg-muted/30 px-4 py-2.5 text-sm font-semibold text-foreground">
              <span>
                {statement.hasCompanyFilter
                  ? "Filtered Net Cash Flow (InFlow − OutFlow)"
                  : "Net Cash Flow (InFlow − OutFlow)"}
              </span>
              <span className="tabular-nums">
                {fmtSignedMmk(statement.netCashFlow)}{" "}
                <span className="text-xs font-normal text-muted-foreground">MMK</span>
              </span>
            </div>

            {/* Filtered Flow by Account (only when companyFilter active) */}
            {statement.hasCompanyFilter && statement.companyAccountFlows.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => toggle("companyAcctFlows")}
                  className="flex w-full items-center justify-between gap-3 bg-muted/20 px-4 py-2.5 text-left text-sm font-medium text-foreground transition-colors hover:bg-muted/40"
                >
                  <span className="flex items-center gap-2">
                    {openSections.companyAcctFlows ? (
                      <ChevronDown className="h-4 w-4 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    )}
                    Filtered Flow by Account ({statement.companyAccountFlows.length} accounts)
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    Click to inspect account split
                  </span>
                </button>
                {openSections.companyAcctFlows && (
                  <div className="border-t border-border bg-muted/20 p-3 sm:p-4">
                    <div className="overflow-x-auto rounded-md border border-border bg-card">
                      <Table className="tabular-nums">
                        <TableHeader>
                          <TableRow className="text-[10px] uppercase tracking-wider">
                            <TableHead>Account</TableHead>
                            <TableHead className="text-right">Txns</TableHead>
                            <TableHead className="text-right">In (MMK)</TableHead>
                            <TableHead className="text-right">Out (MMK)</TableHead>
                            <TableHead className="text-right">Bank Chg</TableHead>
                            <TableHead className="text-right">Net Flow</TableHead>
                            <TableHead className="w-20" />
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {statement.companyAccountFlows.map((cf) => (
                            <TableRow key={cf.account} className="hover:bg-muted/30">
                              <TableCell className="whitespace-nowrap font-medium">{cf.account}</TableCell>
                              <TableCell className="text-right text-muted-foreground">{cf.count}</TableCell>
                              <TableCell className="text-right text-emerald-700 dark:text-emerald-400">
                                {fmtMmk(cf.inflow)}
                              </TableCell>
                              <TableCell className="text-right text-red-700 dark:text-red-400">
                                {fmtMmk(cf.outflow)}
                              </TableCell>
                              <TableCell className="text-right text-muted-foreground">
                                {fmtMmk(cf.bankCharge)}
                              </TableCell>
                              <TableCell className="text-right font-semibold">{fmtSignedMmk(cf.net)}</TableCell>
                              <TableCell className="text-right">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 px-2 text-xs"
                                  onClick={() =>
                                    onDrillDown({
                                      label: `${scope.company} — ${cf.account}`,
                                      account: cf.account,
                                    })
                                  }
                                >
                                  Txns <ArrowRight className="ml-1 h-3 w-3" />
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Closing Balance */}
            {!statement.hasCompanyFilter && statement.closingBalance !== null && (
              <div>
                <button
                  type="button"
                  onClick={() => toggle("closing")}
                  className="flex w-full items-center justify-between gap-3 bg-muted/50 px-4 py-3 text-left transition-colors hover:bg-muted/80"
                >
                  <span className="flex min-w-0 items-center gap-2 font-bold text-foreground">
                    {openSections.closing ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate">Total Cash &amp; Cash Equivalent Closing Balance</span>
                    <Badge variant="outline" className="hidden text-[10px] sm:inline-flex">
                      {statement.accounts.length} accounts
                    </Badge>
                  </span>
                  <span className="shrink-0 font-bold tabular-nums text-foreground">
                    {fmtMmk(statement.closingBalance)} <span className="text-xs font-normal text-muted-foreground">MMK</span>
                  </span>
                </button>
                {openSections.closing && (
                  <AccountBalancePanel
                    accounts={statement.accounts}
                    focus="closing"
                    total={statement.closingBalance}
                    onDrillDown={onDrillDown}
                    onOpenReconciliation={onOpenReconciliation}
                  />
                )}
              </div>
            )}
          </div>

          {statement.pettyCashVolume > 0 && (
            <p className="pt-1 text-xs text-muted-foreground tabular-nums">
              Note: Petty cash internal replenishment ({fmtMmk(statement.pettyCashVolume)} MMK in and out, net 0)
              is excluded from cash flow totals; the petty cash account balance is included above.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Separate Full-Account Balances Card when Company Filter is Active */}
      {statement.hasCompanyFilter && statement.accountBalanceScope === "full_account" && statement.openingBalance !== null && statement.closingBalance !== null && (
        <Card className="min-w-0">
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base">
                Account Opening &amp; Closing Balances (Full Account Scope — Unfiltered by Company)
              </CardTitle>
              <CardDescription>
                Opening: <strong className="tabular-nums text-foreground">{fmtMmk(statement.openingBalance)} MMK</strong>{" "}
                · Closing: <strong className="tabular-nums text-foreground">{fmtMmk(statement.closingBalance)} MMK</strong>{" "}
                ({statement.accounts.length} accounts across {displayScopeLabel})
              </CardDescription>
            </div>
            <Badge variant="outline" className="w-fit text-[10px]">
              All Companies
            </Badge>
          </CardHeader>
          <CardContent>
            <AccountBalancePanel
              accounts={statement.accounts}
              focus="closing"
              total={statement.closingBalance}
              onDrillDown={onDrillDown}
              onOpenReconciliation={onOpenReconciliation}
            />
          </CardContent>
        </Card>
      )}

      {/* Max 2 Charts (per pharmacy-ui-notes.md) */}
      <div className="grid grid-cols-1 gap-4">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="text-base">Cash InFlow Trend</CardTitle>
            <CardDescription>
              {statement.isMultiPeriod ? "Monthly" : "Daily"} inflow trajectory (MMK)
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CommerceLineChart
              data={statement.trend.map((t) => ({ label: t.label, value: Math.max(0, t.inflow) }))}
            />
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader>
            <CardTitle className="text-base">Cash OutFlow Composition</CardTitle>
            <CardDescription>Share across the 4 main outflow categories</CardDescription>
          </CardHeader>
          <CardContent>
            <ExpenseBreakdownChart items={outflowChartItems} />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function StatementSection({
  title,
  amount,
  count,
  expanded,
  onToggle,
  tone,
  extraBadge,
  children,
}: {
  title: string;
  amount: number;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  tone: "in" | "out";
  extraBadge?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex w-full flex-col gap-1.5 px-4 py-3 transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            className="flex min-w-0 items-center gap-2 text-left text-sm font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {expanded ? (
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            )}
            <span className="truncate">{title}</span>
            <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
              ({count.toLocaleString()})
            </span>
          </button>
          {extraBadge}
        </div>
        <button
          type="button"
          onClick={onToggle}
          tabIndex={-1}
          className={`shrink-0 pl-6 text-left text-sm font-semibold tabular-nums sm:pl-0 sm:text-right ${
            tone === "in"
              ? "text-emerald-700 dark:text-emerald-400"
              : "text-red-700 dark:text-red-400"
          }`}
        >
          {fmtMmk(amount)} <span className="text-xs font-normal text-muted-foreground">MMK</span>
        </button>
      </div>
      {expanded && <div className="border-t border-border">{children}</div>}
    </div>
  );
}

function AccountBalancePanel({
  accounts,
  focus,
  total,
  onDrillDown,
  onOpenReconciliation,
}: {
  accounts: FlowAccountBalanceRow[];
  focus: "opening" | "closing";
  total: number;
  onDrillDown: (drill: CashBankDrillDown) => void;
  onOpenReconciliation: () => void;
}) {
  return (
    <div className="space-y-2 border-t border-border bg-muted/20 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {focus === "opening" ? "Opening" : "Closing"} balances across all {accounts.length} Cash &amp; Bank
          accounts (Total: <strong className="tabular-nums text-foreground">{fmtMmk(total)} MMK</strong>)
        </span>
        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={onOpenReconciliation}>
          Open COA Reconciliation <ArrowRight className="ml-1 h-3 w-3" />
        </Button>
      </div>
      <div className="overflow-x-auto rounded-md border border-border bg-card">
        <Table className="tabular-nums">
          <TableHeader>
            <TableRow className="text-[10px] uppercase tracking-wider">
              <TableHead>Account</TableHead>
              <TableHead>Type</TableHead>
              <TableHead className="text-right">Opening</TableHead>
              <TableHead className="text-right">In</TableHead>
              <TableHead className="text-right">Out</TableHead>
              <TableHead className="text-right">Bank Chg</TableHead>
              <TableHead className="text-right">Closing</TableHead>
              {focus === "closing" && (
                <>
                  <TableHead className="text-right">COA Actual</TableHead>
                  <TableHead className="text-right">COA Diff</TableHead>
                </>
              )}
              <TableHead className="w-20" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {accounts.map((a) => (
              <TableRow key={a.account} className="hover:bg-muted/30">
                <TableCell className="whitespace-nowrap font-medium">{a.account}</TableCell>
                <TableCell>
                  <Badge variant="outline" className="text-[10px]">
                    {SECTION_LABELS[a.section] ?? a.section}
                  </Badge>
                </TableCell>
                <TableCell className={`text-right ${focus === "opening" ? "font-semibold" : ""}`}>
                  {fmtMmk(a.opening)}
                </TableCell>
                <TableCell className="text-right text-emerald-700 dark:text-emerald-400">
                  {fmtMmk(a.periodIn)}
                </TableCell>
                <TableCell className="text-right">{fmtMmk(a.periodOut)}</TableCell>
                <TableCell className="text-right text-muted-foreground">{fmtMmk(a.bankCharge)}</TableCell>
                <TableCell className={`text-right ${focus === "closing" ? "font-semibold" : ""}`}>
                  {fmtMmk(a.closing)}
                </TableCell>
                {focus === "closing" && (
                  <>
                    <TableCell className="text-right">
                      {a.actualBankBalance !== null ? fmtMmk(a.actualBankBalance) : "—"}
                    </TableCell>
                    <TableCell
                      className={`text-right ${
                        a.coaDiff !== null && Math.abs(a.coaDiff) > 1
                          ? "font-semibold text-amber-700 dark:text-amber-400"
                          : "text-muted-foreground"
                      }`}
                    >
                      {a.coaDiff !== null ? fmtMmk(a.coaDiff) : "—"}
                    </TableCell>
                  </>
                )}
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs"
                    onClick={() =>
                      onDrillDown({
                        label: `Account — ${a.account}`,
                        account: a.account,
                      })
                    }
                  >
                    Txns <ArrowRight className="ml-1 h-3 w-3" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function AccountFlowPanel({
  items,
  flowCategory,
  directionLabel,
  tone,
  onDrillDown,
}: {
  items: Array<{ account: string; amount: number; count: number }>;
  flowCategory: CashBankFlowCategory;
  directionLabel: string;
  tone: "in" | "out";
  onDrillDown: (drill: CashBankDrillDown) => void;
}) {
  return (
    <div className="space-y-2 bg-muted/20 p-3 sm:p-4">
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => onDrillDown({ label: `All ${directionLabel}`, flowCategory })}
        >
          View all txns <ArrowRight className="ml-1 h-3 w-3" />
        </Button>
      </div>
      <div className="overflow-x-auto rounded-md border border-border bg-card">
        <Table className="tabular-nums">
          <TableHeader>
            <TableRow className="text-[10px] uppercase tracking-wider">
              <TableHead>Cash / Bank Account</TableHead>
              <TableHead className="text-right">Txns</TableHead>
              <TableHead className="text-right">Amount (MMK)</TableHead>
              <TableHead className="w-20" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.account} className="hover:bg-muted/30">
                <TableCell className="font-medium">{item.account}</TableCell>
                <TableCell className="text-right text-muted-foreground">{item.count}</TableCell>
                <TableCell
                  className={`text-right font-medium ${
                    tone === "in"
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-red-700 dark:text-red-400"
                  }`}
                >
                  {fmtMmk(item.amount)}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-xs"
                    onClick={() =>
                      onDrillDown({
                        label: `${directionLabel} — ${item.account}`,
                        flowCategory,
                        account: item.account,
                      })
                    }
                  >
                    Txns <ArrowRight className="ml-1 h-3 w-3" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function SubcategoryPanel({
  items,
  flowCategory,
  prefixLabel,
  tone,
  onDrillDown,
}: {
  items: Array<{ label: string; rawLabels: string[]; amount: number; count: number }>;
  flowCategory: CashBankFlowCategory;
  prefixLabel: string;
  tone: "in" | "out";
  onDrillDown: (drill: CashBankDrillDown) => void;
}) {
  return (
    <div className="space-y-2 bg-muted/20 p-3 sm:p-4">
      <div className="flex justify-end">
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => onDrillDown({ label: `All ${prefixLabel}`, flowCategory })}
        >
          View all txns <ArrowRight className="ml-1 h-3 w-3" />
        </Button>
      </div>
      {items.length === 0 ? (
        <p className="py-4 text-center text-xs text-muted-foreground">No entries in this category.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border bg-card">
          <Table className="tabular-nums">
            <TableHeader>
              <TableRow className="text-[10px] uppercase tracking-wider">
                <TableHead>Category / Company</TableHead>
                <TableHead className="text-right">Txns</TableHead>
                <TableHead className="text-right">Amount (MMK)</TableHead>
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <TableRow key={item.label} className="hover:bg-muted/30">
                  <TableCell className="font-medium">{item.label}</TableCell>
                  <TableCell className="text-right text-muted-foreground">{item.count}</TableCell>
                  <TableCell
                    className={`text-right font-medium ${
                      tone === "in"
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-red-700 dark:text-red-400"
                    }`}
                  >
                    {fmtMmk(item.amount)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-2 text-xs"
                      onClick={() =>
                        onDrillDown({
                          label: `${prefixLabel} — ${item.label}`,
                          flowCategory,
                          companies: item.rawLabels,
                        })
                      }
                    >
                      Txns <ArrowRight className="ml-1 h-3 w-3" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
