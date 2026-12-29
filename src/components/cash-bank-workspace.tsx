"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, ArrowLeft, Download, Search, Trash2, X } from "lucide-react";
import {
  CashBankStatementView,
  type CashBankDrillDown,
} from "@/components/cash-bank-statement";
import { PeriodFilterBar } from "@/components/period-filter-bar";
import { useDateFilter } from "@/hooks/use-date-filter";
import { useDebounce } from "@/hooks/use-debounce";
import {
  buildCashBankSearchQuery,
  useCashBankData,
  useCashBankStatement,
  usePharmacyDeleteAll,
  type CashBankEntryRow,
  type CashBankIssueRow,
  type CashBankReconciliationRow,
} from "@/hooks/use-pharmacy";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DestructiveConfirmDialog } from "@/components/ui/destructive-confirm-dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePager } from "@/components/table-pager";

type Tab = "statement" | "transactions" | "reconciliation" | "issues";

const PHARMACY_REPORTING_DATE_KEY = "pharmacy_filter:overview";

function dateFilterToCashBankParams(filter: ReturnType<typeof useDateFilter>): {
  range: "all" | "month" | "day" | "custom";
  period?: string;
  from?: string;
  to?: string;
} {
  if (filter.period === "overall") return { range: "all" };
  if (filter.period === "day") {
    return {
      range: "day",
      from: `${filter.year}-${String(filter.month).padStart(2, "0")}-${String(filter.day).padStart(2, "0")}`,
    };
  }
  if (filter.period === "year") {
    return { range: "custom", from: `${filter.year}-01-01`, to: `${filter.year}-12-31` };
  }
  if (filter.period === "custom") {
    return { range: "custom", from: filter.customFrom, to: filter.customTo };
  }
  return { range: "month", period: `${filter.year}-${String(filter.month).padStart(2, "0")}` };
}

const fmtNum = (v: number | null | undefined) =>
  v === null || v === undefined ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: 2 });

const ISSUE_LABELS: Record<string, string> = {
  undated_ledger_row: "Undated row",
  post_total_row: "Below Total",
  skipped_sheet: "Skipped sheet",
  debit_mismatch: "Debit mismatch",
  invalid_row: "Invalid row",
};

const SECTION_LABELS: Record<string, string> = {
  bank: "Bank List",
  cash: "Cash / Safe",
  capital: "Capital",
  edm: "EDM",
  other: "Other",
};

export function CashBankWorkspace() {
  const filter = useDateFilter(PHARMACY_REPORTING_DATE_KEY, { defaultPeriod: "month" });
  const dateParams = dateFilterToCashBankParams(filter);
  const dateKey = `${dateParams.range}:${dateParams.period ?? ""}:${dateParams.from ?? ""}:${dateParams.to ?? ""}`;

  const deleteMutation = usePharmacyDeleteAll();
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("statement");
  const [account, setAccount] = useState("all");
  const [company, setCompany] = useState("all");
  const [search, setSearch] = useState("");
  const [drillDown, setDrillDown] = useState<CashBankDrillDown | null>(null);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [prevDateKey, setPrevDateKey] = useState(dateKey);
  if (prevDateKey !== dateKey) {
    setPrevDateKey(dateKey);
    setPage(1);
  }
  const debouncedQ = useDebounce(search.trim(), 300);

  const statementQuery = useCashBankStatement(
    {
      ...dateParams,
      account: account !== "all" ? account : undefined,
      company: company !== "all" ? company : undefined,
    },
    tab === "statement" && filter.isReady,
  );

  const effectiveAccount =
    tab === "transactions" && drillDown?.account
      ? drillDown.account
      : account !== "all"
        ? account
        : undefined;

  const tableParams = {
    tab,
    ...dateParams,
    account: effectiveAccount,
    company: company !== "all" ? company : undefined,
    flowCategory: tab === "transactions" ? drillDown?.flowCategory : undefined,
    companies:
      tab === "transactions" && drillDown?.companies?.length
        ? drillDown.companies.join(",")
        : undefined,
    customer: tab === "transactions" ? drillDown?.customer : undefined,
    q: tab !== "statement" ? debouncedQ || undefined : undefined,
    page,
    limit,
  };

  const tableQuery = useCashBankData(tableParams, tab !== "statement" && filter.isReady);

  const accountOptions =
    statementQuery.data?.filters.accounts ?? tableQuery.data?.filters.accounts ?? [];
  const companyOptions =
    statementQuery.data?.filters.companies ?? tableQuery.data?.filters.companies ?? [];
  const counts = statementQuery.data?.counts ?? tableQuery.data?.counts;
  const isFetchingAny =
    tab === "statement"
      ? statementQuery.isFetching && !statementQuery.isPending
      : tableQuery.isFetching && !tableQuery.isPending;

  const exportHref = `/api/pharmacy/cash-bank/export?${buildCashBankSearchQuery({
    tab: "transactions",
    ...dateParams,
    account: effectiveAccount,
    company: company !== "all" ? company : undefined,
    flowCategory: tab === "transactions" ? drillDown?.flowCategory : undefined,
    companies:
      tab === "transactions" && drillDown?.companies?.length
        ? drillDown.companies.join(",")
        : undefined,
    customer: tab === "transactions" ? drillDown?.customer : undefined,
    q: tab !== "statement" ? debouncedQ || undefined : undefined,
  })}`;

  const resetPage = () => setPage(1);

  const handleDrillDown = (drill: CashBankDrillDown) => {
    setDrillDown(drill);
    setTab("transactions");
    resetPage();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold tracking-[-0.03em] text-foreground">
            Cash &amp; Bank Flow
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Cash Flow Statement, account balances, COA reconciliation, and transaction drill-down.
          </p>
        </div>
        <div
          aria-label="Cash and Bank filters"
          className="flex min-w-0 flex-wrap items-center gap-2 xl:justify-end"
        >
          <PeriodFilterBar filter={filter} isLoading={isFetchingAny} />
          <a
            href={exportHref}
            className={buttonVariants({ variant: "outline", className: "h-10 bg-card shadow-none" })}
          >
            <Download className="h-4 w-4" />
            Export Excel
          </a>
          <Button
            variant="outline"
            className="h-10 rounded-lg bg-card px-3 text-sm font-medium text-destructive shadow-none hover:text-destructive"
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 data-icon="inline-start" />
            Delete cash &amp; bank data
          </Button>
          {deleteOpen && (
            <DestructiveConfirmDialog
              title="Delete cash & bank data?"
              description="This removes all Cash & Bank ledger entries, COA reconciliations, and import issues from reports. Records are moved to Trash and can be restored."
              confirmLabel="Delete cash & bank data"
              confirmationText="DELETE"
              isPending={deleteMutation.isPending}
              onCancel={() => setDeleteOpen(false)}
              onConfirm={() =>
                deleteMutation.mutate("cash_bank", { onSuccess: () => setDeleteOpen(false) })
              }
            />
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3 border-b border-border pb-3 lg:flex-row lg:items-center lg:justify-between">
        <div aria-label="Cash and Bank sections" className="flex flex-wrap gap-2">
          <Button
            variant={tab === "statement" ? "default" : "outline"}
            size="sm"
            aria-pressed={tab === "statement"}
            onClick={() => setTab("statement")}
          >
            Cash Flow Statement
          </Button>
          <Button
            variant={tab === "transactions" ? "default" : "outline"}
            size="sm"
            aria-pressed={tab === "transactions"}
            onClick={() => {
              setTab("transactions");
              resetPage();
            }}
          >
            Transactions ({(counts?.entries ?? 0).toLocaleString()})
          </Button>
          <Button
            variant={tab === "reconciliation" ? "default" : "outline"}
            size="sm"
            aria-pressed={tab === "reconciliation"}
            onClick={() => {
              setTab("reconciliation");
              resetPage();
            }}
          >
            Bank Reconciliation ({(counts?.reconciliations ?? 0).toLocaleString()})
          </Button>
          <Button
            variant={tab === "issues" ? "default" : "outline"}
            size="sm"
            aria-pressed={tab === "issues"}
            onClick={() => {
              setTab("issues");
              resetPage();
            }}
          >
            Import Issues ({(counts?.issues ?? 0).toLocaleString()})
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={account}
            onValueChange={(v) => {
              if (!v) return;
              setDrillDown(null);
              setAccount(v);
              resetPage();
            }}
          >
            <SelectTrigger aria-label="Account (Raw)" className="h-9 w-44 bg-card">
              <span className="truncate">{account === "all" ? "All accounts" : account}</span>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} className="max-h-80">
              <SelectItem value="all">All accounts</SelectItem>
              {accountOptions.map((a) => (
                <SelectItem key={a} value={a}>
                  {a}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={company}
            onValueChange={(v) => {
              if (!v) return;
              setDrillDown(null);
              setCompany(v);
              resetPage();
            }}
          >
            <SelectTrigger aria-label="Company / Label (Raw)" className="h-9 w-48 bg-card">
              <span className="truncate">{company === "all" ? "All labels" : company}</span>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false} className="max-h-80">
              <SelectItem value="all">All labels</SelectItem>
              {companyOptions.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {tab !== "statement" && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Voucher, remark, customer…"
                className="h-9 w-56 bg-card pl-8"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  resetPage();
                }}
              />
            </div>
          )}

          {isFetchingAny && (
            <Badge variant="outline" className="text-[10px] text-muted-foreground">
              Updating…
            </Badge>
          )}
        </div>
      </div>

      {tab === "statement" ? (
        <CashBankStatementView
          data={statementQuery.data}
          isLoading={statementQuery.isPending}
          error={statementQuery.error instanceof Error ? statementQuery.error : null}
          onRetry={() => statementQuery.refetch()}
          onDrillDown={handleDrillDown}
          onOpenReconciliation={() => {
            setTab("reconciliation");
            resetPage();
          }}
        />
      ) : (
        <div className="space-y-4">
          {tab === "transactions" && drillDown && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-sky-50/50 px-3 py-2 text-sm dark:border-sky-900 dark:bg-sky-950/30">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">Drill-down filter</Badge>
                <span className="font-medium text-foreground">{drillDown.label}</span>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 text-xs"
                  onClick={() => {
                    setDrillDown(null);
                    setTab("statement");
                  }}
                >
                  <ArrowLeft className="mr-1 h-3.5 w-3.5" />
                  Back to Statement
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={() => {
                    setDrillDown(null);
                    resetPage();
                  }}
                >
                  <X className="mr-1 h-3.5 w-3.5" />
                  Clear filter
                </Button>
              </div>
            </div>
          )}

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="text-lg">
                {tab === "transactions"
                  ? "Cash Book & Bank Ledger Transactions"
                  : tab === "reconciliation"
                    ? "COA Bank Reconciliation Summary"
                    : "Import Issues & Flagged Rows"}
              </CardTitle>
              <CardDescription>
                {tab === "transactions"
                  ? "Raw rows from the monthly ledger sheets above the Total footer. Negative values are preserved."
                  : tab === "reconciliation"
                    ? "Recorded vs actual balances and exact reconcile dates from the COA sheet (separate from transaction-level Bank Statements)."
                    : "Undated rows, post-Total scratchpad rows, debit mismatches, and skipped ledger-like sheets."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {tableQuery.isPending ? (
                <Skeleton className="h-64 w-full" />
              ) : tableQuery.error ? (
                <Alert variant="destructive">
                  <AlertTriangle className="h-4 w-4" />
                  <AlertTitle>Could not load Cash &amp; Bank data</AlertTitle>
                  <AlertDescription>
                    <Button variant="outline" size="sm" onClick={() => tableQuery.refetch()}>
                      Retry
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : tableQuery.data && tableQuery.data.rows.length === 0 ? (
                <div className="space-y-3 py-10 text-center text-sm text-muted-foreground">
                  <p>
                    No{" "}
                    {tab === "transactions"
                      ? "transactions"
                      : tab === "reconciliation"
                        ? "reconciliation rows"
                        : "import issues"}{" "}
                    match the current filters.
                  </p>
                  {tableQuery.data.periods.length === 0 && (
                    <Link
                      href="/pharmacy/import?import-tab=cash-bank"
                      className={buttonVariants({ size: "sm" })}
                    >
                      Upload your first Cash &amp; Bank workbook
                    </Link>
                  )}
                </div>
              ) : (
                tableQuery.data && (
                  <>
                    <div className="overflow-x-auto">
                      {tab === "transactions" && (
                        <TransactionsTable rows={tableQuery.data.rows as CashBankEntryRow[]} />
                      )}
                      {tab === "reconciliation" && (
                        <ReconciliationTable
                          rows={tableQuery.data.rows as CashBankReconciliationRow[]}
                        />
                      )}
                      {tab === "issues" && <IssuesTable rows={tableQuery.data.rows as CashBankIssueRow[]} />}
                    </div>
                    <TablePager
                      page={tableQuery.data.page}
                      limit={tableQuery.data.limit}
                      total={tableQuery.data.total}
                      isLoading={tableQuery.isFetching}
                      onPage={setPage}
                      onLimit={(next) => {
                        setLimit(next);
                        resetPage();
                      }}
                    />
                  </>
                )
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

function TransactionsTable({ rows }: { rows: CashBankEntryRow[] }) {
  return (
    <Table className="tabular-nums">
      <TableHeader>
        <TableRow className="text-[10px] uppercase tracking-wider">
          <TableHead>Date</TableHead>
          <TableHead>Row</TableHead>
          <TableHead>Account</TableHead>
          <TableHead>Company (Raw)</TableHead>
          <TableHead>Voucher</TableHead>
          <TableHead>Pharmacy / Customer</TableHead>
          <TableHead>Remark</TableHead>
          <TableHead className="text-right">Opening</TableHead>
          <TableHead className="text-right">Credit (In)</TableHead>
          <TableHead className="text-right">Debit (Out)</TableHead>
          <TableHead className="text-right">Bank Charge</TableHead>
          <TableHead className="text-right">Debit Total</TableHead>
          <TableHead>Source</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id} className="hover:bg-muted/30">
            <TableCell className="whitespace-nowrap">{r.entryDate ?? "—"}</TableCell>
            <TableCell className="text-muted-foreground">{r.sourceRowNumber ?? "—"}</TableCell>
            <TableCell className="whitespace-nowrap font-medium">{r.accountRaw ?? "—"}</TableCell>
            <TableCell className="whitespace-nowrap">{r.companyRaw ?? "—"}</TableCell>
            <TableCell className="whitespace-nowrap">{r.voucherNo ?? "—"}</TableCell>
            <TableCell
              className="max-w-48 truncate"
              title={[r.pharmacyName, r.customerName].filter(Boolean).join(" / ")}
            >
              {[r.pharmacyName, r.customerName].filter(Boolean).join(" / ") || "—"}
            </TableCell>
            <TableCell className="max-w-56 truncate" title={r.remark ?? ""}>
              {r.remark ?? "—"}
            </TableCell>
            <TableCell className="text-right">{fmtNum(r.opening)}</TableCell>
            <TableCell className="text-right text-emerald-700 dark:text-emerald-400">
              {fmtNum(r.credit)}
            </TableCell>
            <TableCell className="text-right">{fmtNum(r.debit)}</TableCell>
            <TableCell className="text-right">{fmtNum(r.bankCharge)}</TableCell>
            <TableCell className="text-right font-medium text-red-700 dark:text-red-400">
              {fmtNum(r.debitTotal)}
            </TableCell>
            <TableCell
              className="max-w-40 truncate text-xs text-muted-foreground"
              title={r.sourceFileName ?? ""}
            >
              {r.sourceSheet ?? "—"}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ReconciliationTable({ rows }: { rows: CashBankReconciliationRow[] }) {
  return (
    <Table className="tabular-nums">
      <TableHeader>
        <TableRow className="text-[10px] uppercase tracking-wider">
          <TableHead>Period</TableHead>
          <TableHead>Section</TableHead>
          <TableHead>Account</TableHead>
          <TableHead className="text-right">Opening</TableHead>
          <TableHead className="text-right">Debit</TableHead>
          <TableHead className="text-right">Credit</TableHead>
          <TableHead className="text-right">Recorded</TableHead>
          <TableHead className="text-right">Actual Bank</TableHead>
          <TableHead className="text-right">Diff</TableHead>
          <TableHead>Reconcile Date</TableHead>
          <TableHead>Remark</TableHead>
          <TableHead>Row</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id} className="hover:bg-muted/30">
            <TableCell className="whitespace-nowrap">{r.period}</TableCell>
            <TableCell>
              <Badge variant="outline">{SECTION_LABELS[r.section] ?? r.section}</Badge>
            </TableCell>
            <TableCell className="whitespace-nowrap font-medium">{r.accountRaw}</TableCell>
            <TableCell className="text-right">{fmtNum(r.openingBalance)}</TableCell>
            <TableCell className="text-right">{fmtNum(r.debitTotal)}</TableCell>
            <TableCell className="text-right">{fmtNum(r.creditTotal)}</TableCell>
            <TableCell className="text-right font-medium">{fmtNum(r.recordedBalance)}</TableCell>
            <TableCell className="text-right font-medium">{fmtNum(r.actualBankBalance)}</TableCell>
            <TableCell
              className={`text-right ${
                r.diff != null && Math.abs(r.diff) > 1
                  ? "font-semibold text-amber-700 dark:text-amber-400"
                  : ""
              }`}
            >
              {fmtNum(r.diff)}
            </TableCell>
            <TableCell className="whitespace-nowrap">{r.reconcileDate ?? "—"}</TableCell>
            <TableCell className="max-w-48 truncate" title={r.remark ?? ""}>
              {r.remark ?? "—"}
            </TableCell>
            <TableCell className="text-muted-foreground">{r.sourceRowNumber ?? "—"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function IssuesTable({ rows }: { rows: CashBankIssueRow[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="text-[10px] uppercase tracking-wider">
          <TableHead>Period</TableHead>
          <TableHead>Severity</TableHead>
          <TableHead>Issue Type</TableHead>
          <TableHead>Sheet</TableHead>
          <TableHead>Row</TableHead>
          <TableHead>Message</TableHead>
          <TableHead>Raw Values</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.id} className="hover:bg-muted/30">
            <TableCell className="align-top whitespace-nowrap tabular-nums">{r.period}</TableCell>
            <TableCell className="align-top">
              <Badge variant={r.severity === "error" ? "destructive" : "secondary"}>
                {r.severity}
              </Badge>
            </TableCell>
            <TableCell className="align-top whitespace-nowrap">
              <Badge variant="outline">{ISSUE_LABELS[r.issueKind] ?? r.issueKind}</Badge>
            </TableCell>
            <TableCell className="align-top whitespace-nowrap">{r.sourceSheet ?? "—"}</TableCell>
            <TableCell className="align-top tabular-nums">{r.sourceRowNumber ?? "—"}</TableCell>
            <TableCell className="min-w-64 max-w-md align-top whitespace-normal break-words">
              {r.message}
            </TableCell>
            <TableCell className="min-w-60 max-w-sm align-top whitespace-normal break-all font-mono text-xs text-muted-foreground tabular-nums">
              {r.rawData ? JSON.stringify(r.rawData) : "—"}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
