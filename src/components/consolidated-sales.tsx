"use client";

import type { SalesPreview } from "@/lib/consolidated-sales";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useConsolidatedSales } from "@/hooks/use-pharmacy";

const mmk = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

export function ConsolidatedSales({ onHistory }: { onHistory: () => void }) {
  const [file, setFile] = useState<File>();
  const [months, setMonths] = useState<string[]>([]);
  const mutation = useConsolidatedSales();
  const result = mutation.data;
  const [preview, setPreview] = useState<{ rows: SalesPreview[]; token: string } | null>(null);
  const [approvals, setApprovals] = useState<string[]>([]);
  const conflict = mutation.error && "status" in mutation.error && mutation.error.status === 409;
  const importing = mutation.isPending && !!preview;
  const rows = preview?.rows ?? [];
  const selected = rows.filter(r => (r.eligible || approvals.includes(r.id)) && months.includes(r.month));
  const available = Array.from(new Set(rows.map(r => r.month))).sort().reverse();
  return <Card className="min-w-0"><CardContent className="space-y-4 text-sm">
    <h2 className="text-lg font-semibold">Multi-month Sales by Details</h2>
    <p>Upload one workbook with I Stock, Mega or Zifam sales (.xlsx, up to 4 MB). Preview uses the sale date on each line.</p>
    <Input aria-label="Sales by Details workbook" type="file" accept=".xlsx" disabled={mutation.isPending}
      onChange={e => { setFile(e.target.files?.[0]); setMonths([]); setApprovals([]); setPreview(null); mutation.reset(); }} />
    {mutation.error && !preview && <p role="alert" className="text-destructive">
      {mutation.error.message} {conflict && "Select Preview sales to review the latest data."}
    </p>}
    {result && "batchId" in result ? <div role="status" className="space-y-2">
      <p>{result.created.toLocaleString()} sales lines added. Existing sales were preserved.</p>
      <Button variant="outline" onClick={onHistory}>View import history</Button>
    </div> : <Button variant={preview ? "outline" : "default"} disabled={!file || mutation.isPending}
      onClick={() => { setMonths([]); setApprovals([]); setPreview(null);
        if (file) mutation.mutate({ file }, { onSuccess: data => { if ("rows" in data) setPreview(data); } }); }}>
      {mutation.isPending && !importing ? "Previewing…" : "Preview sales"}
    </Button>}
    {preview && <>
      <p>Choose up to three months. New and Update channels are included automatically for selected months. Monthly upgrades require separate approval and only add later sales. Use the monthly importer for corrections.</p>
      <p className="text-muted-foreground">Check the first and last sales dates for partial months. Blank amounts count as zero. Differences compare workbook totals with current sales, including skipped channels.</p>
      {available.map(month => {
        const group = rows.filter(r => r.month === month);
        const eligible = group.filter(r => r.eligible || r.upgrade);
        const checked = months.includes(month);
        return <section key={month} className="min-w-0 rounded-lg border">
          <label className="flex items-center gap-3 bg-muted/40 p-3 font-semibold">
            <input type="checkbox" aria-label={month} checked={checked}
              disabled={importing || !eligible.length || (!checked && months.length >= 3)}
              onChange={() => {
                setMonths(checked ? months.filter(m => m !== month) : [...months, month]);
                if (checked) setApprovals(approvals.filter(id => !group.some(r => r.id === id)));
              }} />
            {month} · {eligible.length} of {group.length} channels eligible
          </label>
          <Table className="tabular-nums">
            <TableHeader><TableRow>{["Sheet", "Sales dates", "Lines (DB → file)", "Before (MMK)", "File (MMK)", "Difference", "Status"].map(h =>
              <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{group.map(r => <TableRow key={r.id}>
              <TableCell>{r.sheet}</TableCell><TableCell>{r.from} – {r.to}</TableCell>
              <TableCell>{r.previous} → {r.count}</TableCell>
              <TableCell>{mmk(r.before)}</TableCell><TableCell>{mmk(r.after)}</TableCell>
              <TableCell>{mmk(r.difference)}</TableCell>
              <TableCell>
                {r.upgrade ? <Badge variant="secondary">{r.status}</Badge> :
                  <span className={r.eligible ? "font-semibold text-primary" : "text-muted-foreground"}>{r.status}</span>}
                {!!(r.missing || r.changed) && <p>{r.missing} missing · {r.changed} changed</p>}
                {!!(r.noInvoice || r.noAmount) && <p>{r.noInvoice} without invoice · {r.noAmount} blank amounts</p>}
              </TableCell>
            </TableRow>)}</TableBody>
          </Table>
          {checked && group.filter(r => r.upgrade).map(r => (
            <div key={r.id} className="space-y-2 border-t p-3">
              <details>
                <summary className="cursor-pointer">Review {r.newLines.length} new {r.sheet} lines after {r.lastSale} · {mmk(r.difference)} MMK</summary>
                <div className="max-h-64 overflow-auto">
                  <Table>
                    <TableHeader><TableRow>{["Date", "Invoice", "Item", "Qty", "MMK"].map(h =>
                      <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
                    <TableBody>{r.newLines.map((line, index) => <TableRow key={index}>
                      <TableCell>{line.date}</TableCell><TableCell>{line.invoice ?? "—"}</TableCell>
                      <TableCell>{line.item}</TableCell><TableCell>{line.qty ?? "—"}</TableCell>
                      <TableCell>{line.amount === null ? "—" : mmk(line.amount)}</TableCell>
                    </TableRow>)}</TableBody>
                  </Table>
                </div>
              </details>
              <label className="flex items-center gap-2 font-medium">
                <input type="checkbox" disabled={importing} checked={approvals.includes(r.id)}
                  onChange={e => setApprovals(e.target.checked ? [...approvals, r.id] : approvals.filter(id => id !== r.id))} />
                Approve {r.sheet} monthly upgrade for {month}
              </label>
            </div>
          ))}
        </section>;
      })}
      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t bg-card py-3">
        {mutation.error && <p role="alert" className="w-full text-destructive">
          {mutation.error.message} Your selections are preserved.
        </p>}
        <p>{months.join(", ") || "No months selected"} · Add {selected.reduce((n,r) => n+r.count-r.previous,0)} lines · {mmk(selected.reduce((n,r) => n+r.difference,0))} MMK</p>
        <Button disabled={!selected.length || mutation.isPending} onClick={() => {
          if (file) mutation.mutate({ file, token: preview.token, ids: selected.map(r => r.id), upgrades: approvals },
            {
              onSuccess: () => setPreview(null),
              onError: error => {
                if ("status" in error && error.status === 409) {
                  setPreview(null);
                  setMonths([]);
                  setApprovals([]);
                }
              },
            });
        }}>{importing ? "Importing…" : mutation.error ? "Retry import" : "Confirm selected sales"}</Button>
      </div>
    </>}
  </CardContent></Card>;
}
