"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Landmark } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCashBankImport, type CashBankImportResponse } from "@/hooks/use-pharmacy";

const ISSUE_LABELS: Record<string, string> = {
  undated_ledger_row: "Undated ledger row",
  post_total_row: "Below Total footer",
  skipped_sheet: "Skipped sheet",
  debit_mismatch: "Debit mismatch",
  invalid_row: "Invalid row",
};

export function CashBankImport({ onHistory }: { onHistory: () => void }) {
  const [file, setFile] = useState<File>();
  const [replaceMonth, setReplaceMonth] = useState(false);
  const [preview, setPreview] = useState<Extract<CashBankImportResponse, { saved: false }> | null>(null);
  const [savedResult, setSavedResult] = useState<Extract<CashBankImportResponse, { saved: true }> | null>(null);
  const mutation = useCashBankImport();

  const existingTotal =
    (preview?.existingEntries ?? 0) +
    (preview?.existingReconciliations ?? 0) +
    (preview?.existingIssues ?? 0);

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg">
          <Landmark className="h-5 w-5 text-primary" />
          Cash &amp; Bank Import (Phase 1)
        </CardTitle>
        <CardDescription>
          Upload a monthly Cash &amp; Bank workbook (.xlsx, up to 10 MB). Each workbook imports raw{" "}
          <strong>Cash Book &amp; Bank Ledger</strong> entries from the month sheet and{" "}
          <strong>COA reconciliation summaries</strong> (kept separate from transaction-level bank statements).
          Rows below <code>Total</code>, undated rows, and duplicate ledger-like sheets are flagged in Import Issues.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="space-y-2">
          <Input
            type="file"
            accept=".xlsx"
            aria-label="Cash & Bank workbook"
            disabled={mutation.isPending}
            onChange={(e) => {
              mutation.reset();
              setPreview(null);
              setSavedResult(null);
              setReplaceMonth(false);
              setFile(e.target.files?.[0]);
            }}
          />
          <p className="text-xs text-muted-foreground">
            Raw source values, sheet names, exact Excel row numbers, negative amounts, and actual COA
            reconciliation dates are preserved. Unconfirmed accounting calculations are deferred to Phase 2.
          </p>
        </div>

        {mutation.error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>Import error</AlertTitle>
            <AlertDescription>{mutation.error.message}</AlertDescription>
          </Alert>
        )}

        {savedResult && (
          <Alert role="status">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <AlertTitle>Cash &amp; Bank import saved</AlertTitle>
            <AlertDescription className="space-y-3">
              <p className="tabular-nums">
                {savedResult.created.toLocaleString()} new · {savedResult.updated.toLocaleString()} updated/restored ·{" "}
                {savedResult.skipped.toLocaleString()} skipped duplicates.
              </p>
              <div className="flex flex-wrap gap-2">
                <Link href="/pharmacy/cash-bank" className={buttonVariants({ size: "sm" })}>
                  Open Cash &amp; Bank Flow
                </Link>
                <Button variant="outline" size="sm" onClick={onHistory}>
                  View import history
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}

        {!savedResult && preview && (
          <div role="status" className="space-y-4 rounded-xl border border-border bg-muted/20 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <FileSpreadsheet className="h-4 w-4 text-primary" />
                <span>{preview.fileName}</span>
                <Badge variant="outline">{preview.period}</Badge>
              </div>
              <span className="text-xs text-muted-foreground tabular-nums">
                Ledger: {preview.ledgerSheet}
                {preview.coaSheet ? ` · COA: ${preview.coaSheet}` : " · No COA sheet"}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Ledger Entries
                </p>
                <p className="mt-1 text-xl font-extrabold tabular-nums">
                  {preview.entryCount.toLocaleString()}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {preview.dateRange.from ?? "—"} → {preview.dateRange.to ?? "—"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                  {preview.newEntries.toLocaleString()} new · {preview.duplicateEntries.toLocaleString()} existing
                </p>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  COA Reconciliation Rows
                </p>
                <p className="mt-1 text-xl font-extrabold tabular-nums">
                  {preview.reconciliationCount.toLocaleString()}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  Reconcile date: {preview.reconcileDateRange.from ?? "—"}
                  {preview.reconcileDateRange.to && preview.reconcileDateRange.to !== preview.reconcileDateRange.from
                    ? ` → ${preview.reconcileDateRange.to}`
                    : ""}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Summary only (not bank statement lines)
                </p>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Validation / Import Issues
                </p>
                <p className="mt-1 text-xl font-extrabold tabular-nums">
                  {preview.issueCount.toLocaleString()}
                </p>
                <p className="text-xs text-muted-foreground">
                  Flagged separately without silent drops
                </p>
              </div>
            </div>

            {existingTotal > 0 && (
              <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                <p className="font-medium text-foreground tabular-nums">
                  {preview.period} already has {preview.existingEntries.toLocaleString()} ledger rows,{" "}
                  {preview.existingReconciliations.toLocaleString()} COA rows, and{" "}
                  {preview.existingIssues.toLocaleString()} issues in your account.
                </p>
                <label className="flex cursor-pointer items-center gap-2 font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={replaceMonth}
                    disabled={mutation.isPending}
                    onChange={(e) => setReplaceMonth(e.target.checked)}
                  />
                  Replace existing {preview.period} Cash &amp; Bank data (previous rows move to Trash)
                </label>
              </div>
            )}

            {preview.skippedSheets.length > 0 && (
              <details className="rounded-lg border border-border bg-card p-3 text-xs">
                <summary className="cursor-pointer font-medium">
                  Skipped sheets ({preview.skippedSheets.length})
                </summary>
                <ul className="mt-2 space-y-1 text-muted-foreground">
                  {preview.skippedSheets.map((s) => (
                    <li key={s.sheetName}>
                      <span className="font-medium text-foreground">{s.sheetName}:</span> {s.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {preview.issuesPreview.length > 0 && (
              <details className="rounded-lg border border-border bg-card p-3 text-xs">
                <summary className="cursor-pointer font-medium">
                  Preview flagged issues ({preview.issueCount} total, showing first {preview.issuesPreview.length})
                </summary>
                <div className="mt-2 overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="text-[10px] uppercase tracking-wider">
                        <TableHead>Type</TableHead>
                        <TableHead>Sheet</TableHead>
                        <TableHead>Row</TableHead>
                        <TableHead>Message</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.issuesPreview.map((issue, idx) => (
                        <TableRow key={`${issue.sourceSheet}-${issue.sourceRowNumber}-${idx}`}>
                          <TableCell className="align-top">
                            <Badge variant="outline">
                              {ISSUE_LABELS[issue.issueKind] ?? issue.issueKind}
                            </Badge>
                          </TableCell>
                          <TableCell className="align-top">{issue.sourceSheet}</TableCell>
                          <TableCell className="align-top tabular-nums">{issue.sourceRowNumber}</TableCell>
                          <TableCell className="min-w-64 max-w-md align-top whitespace-normal break-words">{issue.message}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </details>
            )}
          </div>
        )}

        {!savedResult && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant={preview ? "outline" : "default"}
              disabled={!file || mutation.isPending}
              onClick={() => {
                if (!file) return;
                setReplaceMonth(false);
                mutation.mutate(
                  { file, mode: "preview" },
                  {
                    onSuccess: (data) => {
                      if (!data.saved) setPreview(data);
                    },
                  },
                );
              }}
            >
              {mutation.isPending && !preview ? "Previewing…" : "Preview Cash & Bank"}
            </Button>
            {preview && (
              <Button
                disabled={!file || mutation.isPending}
                onClick={() => {
                  if (!file) return;
                  mutation.mutate(
                    { file, mode: "confirm", token: preview.token, replaceMonth },
                    {
                      onSuccess: (data) => {
                        if (data.saved) {
                          setSavedResult(data);
                          setPreview(null);
                        }
                      },
                      onError: (err) => {
                        if ("status" in err && err.status === 409) {
                          setPreview(null);
                        }
                      },
                    },
                  );
                }}
              >
                {mutation.isPending ? "Importing…" : "Confirm Cash & Bank import"}
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
