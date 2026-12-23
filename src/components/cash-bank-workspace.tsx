"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, Download, Info, Search, Upload } from "lucide-react";
import { useDebounce } from "@/hooks/use-debounce";
import {
  buildCashBankSearchQuery,
  useCashBankData,
  type CashBankEntryRow,
  type CashBankIssueRow,
  type CashBankReconciliationRow,
} from "@/hooks/use-pharmacy";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePager } from "@/components/table-pager";

type Tab = "transactions" | "reconciliation" | "issues";
type RangeMode = "all" | "month" | "day" | "week" | "custom";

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
  const [tab, setTab] = useState<Tab>("transactions");
  const [range, setRange] = useState<RangeMode>("all");
  const [period, setPeriod] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [account, setAccount] = useState("all");
  const [company, setCompany] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const debouncedQ = useDebounce(search.trim(), 300);

  const params = {
    tab,
    range,
    period: range === "month" && period ? period : undefined,
    from: range === "day" || range === "week" || range === "custom" ? from || undefined : undefined,
    to: range === "custom" ? to || undefined : undefined,
    account: account !== "all" ? account : undefined,
    company: company !== "all" ? company : undefined,
    q: debouncedQ || undefined,
    page,
    limit,
  };

  const { data, isPending, isFetching, error, refetch } = useCashBankData(params);
  const exportHref = `/api/pharmacy/cash-bank/export?${buildCashBankSearchQuery({ ...params, page: undefined, limit: undefined })}`;

  const resetPage = () => setPage(1);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-foreground">Cash &amp; Bank Flow</h1>
          <p className="text-sm text-muted-foreground">
            Raw imported Cash Book &amp; Bank Ledger records, COA reconciliation summaries, and import issues.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={exportHref} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Download className="h-4 w-4" />
            Export Excel
          </a>
          <Link href="/pharmacy/import?import-tab=cash-bank" className={buttonVariants({ size: "sm" })}>
            <Upload className="h-4 w-4" />
            Import Cash &amp; Bank
          </Link>
        </div>
      </div>

      <Alert>
        <Info className="h-4 w-4" />
        <AlertTitle>Phase 1 — Raw Data &amp; Reconciliation Review</AlertTitle>
        <AlertDescription>
          This view displays unmodified Excel values, exact source row numbers, and COA bank reconciliation
          summaries (kept separate from transaction-level Bank Statements). Final KPI calculations (Opening/Closing
          Balance, Net Cash Flow, Internal Transfers, and Category/Company groupings) will be enabled after
          accountant confirmation.
        </AlertDescription>
      </Alert>

      <Card>
        <CardContent className="space-y-4 pt-6">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Date Filter
              </label>
              <Select
                value={range}
                onValueChange={(v) => {
                  const next = (v ?? "all") as RangeMode;
                  setRange(next);
                  if (next === "month" && !period && data?.periods[0]) {
                    setPeriod(data.periods[0]);
                  }
                  resetPage();
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="All Imported" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Imported</SelectItem>
                  <SelectItem value="month">Monthly</SelectItem>
                  <SelectItem value="day">Daily</SelectItem>
                  <SelectItem value="week">Weekly (7 days)</SelectItem>
                  <SelectItem value="custom">Custom Date Range</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {range === "month" && (
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Month
                </label>
                <Select
                  value={period || data?.periods[0] || ""}
                  onValueChange={(v) => {
                    setPeriod(v ?? "");
                    resetPage();
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Select month" />
                  </SelectTrigger>
                  <SelectContent>
                    {(data?.periods ?? []).map((p) => (
                      <SelectItem key={p} value={p}>
                        {p}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {(range === "day" || range === "week" || range === "custom") && (
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {range === "day" ? "Date" : "From Date"}
                </label>
                <Input
                  type="date"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    resetPage();
                  }}
                />
              </div>
            )}

            {range === "custom" && (
              <div className="space-y-1">
                <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  To Date
                </label>
                <Input
                  type="date"
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value);
                    resetPage();
                  }}
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Account (Raw)
              </label>
              <Select
                value={account}
                onValueChange={(v) => {
                  setAccount(v ?? "all");
                  resetPage();
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="All accounts" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All accounts</SelectItem>
                  {(data?.filters.accounts ?? []).map((a) => (
                    <SelectItem key={a} value={a}>
                      {a}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Company / Label (Raw)
              </label>
              <Select
                value={company}
                onValueChange={(v) => {
                  setCompany(v ?? "all");
                  resetPage();
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="All labels" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All labels</SelectItem>
                  {(data?.filters.companies ?? []).map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Search
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Voucher, remark, customer…"
                  className="pl-8"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    resetPage();
                  }}
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div aria-label="Cash and Bank sections" className="flex flex-wrap gap-2 border-b border-border pb-3">
        <Button
          variant={tab === "transactions" ? "default" : "outline"}
          size="sm"
          aria-pressed={tab === "transactions"}
          onClick={() => {
            setTab("transactions");
            resetPage();
          }}
        >
          Transactions ({(data?.counts.entries ?? 0).toLocaleString()})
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
          Bank Reconciliation ({(data?.counts.reconciliations ?? 0).toLocaleString()})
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
          Import Issues ({(data?.counts.issues ?? 0).toLocaleString()})
        </Button>
      </div>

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
          {isPending ? (
            <Skeleton className="h-64 w-full" />
          ) : error ? (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Could not load Cash &amp; Bank data</AlertTitle>
              <AlertDescription>
                <Button variant="outline" size="sm" onClick={() => refetch()}>
                  Retry
                </Button>
              </AlertDescription>
            </Alert>
          ) : data && data.rows.length === 0 ? (
            <div className="space-y-3 py-10 text-center text-sm text-muted-foreground">
              <p>
                No {tab === "transactions" ? "transactions" : tab === "reconciliation" ? "reconciliation rows" : "import issues"} match the current filters.
              </p>
              {data.periods.length === 0 && (
                <Link href="/pharmacy/import?import-tab=cash-bank" className={buttonVariants({ size: "sm" })}>
                  Upload your first Cash &amp; Bank workbook
                </Link>
              )}
            </div>
          ) : (
            data && (
              <>
                <div className="overflow-x-auto">
                  {tab === "transactions" && (
                    <TransactionsTable rows={data.rows as CashBankEntryRow[]} />
                  )}
                  {tab === "reconciliation" && (
                    <ReconciliationTable rows={data.rows as CashBankReconciliationRow[]} />
                  )}
                  {tab === "issues" && <IssuesTable rows={data.rows as CashBankIssueRow[]} />}
                </div>
                <TablePager
                  page={data.page}
                  limit={data.limit}
                  total={data.total}
                  isLoading={isFetching}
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
            <TableCell className="max-w-48 truncate" title={[r.pharmacyName, r.customerName].filter(Boolean).join(" / ")}>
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
            <TableCell className="max-w-40 truncate text-xs text-muted-foreground" title={r.sourceFileName ?? ""}>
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
                r.diff != null && Math.abs(r.diff) > 1 ? "font-semibold text-amber-700 dark:text-amber-400" : ""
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
            <TableCell className="whitespace-nowrap tabular-nums">{r.period}</TableCell>
            <TableCell>
              <Badge variant={r.severity === "error" ? "destructive" : "secondary"}>
                {r.severity}
              </Badge>
            </TableCell>
            <TableCell className="whitespace-nowrap">
              <Badge variant="outline">{ISSUE_LABELS[r.issueKind] ?? r.issueKind}</Badge>
            </TableCell>
            <TableCell className="whitespace-nowrap">{r.sourceSheet ?? "—"}</TableCell>
            <TableCell className="tabular-nums">{r.sourceRowNumber ?? "—"}</TableCell>
            <TableCell className="max-w-md break-words">{r.message}</TableCell>
            <TableCell className="max-w-xs break-all text-xs text-muted-foreground tabular-nums">
              {r.rawData ? JSON.stringify(r.rawData) : "—"}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
