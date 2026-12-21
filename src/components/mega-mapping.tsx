"use client";

import { useDebounce } from "@/hooks/use-debounce";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableHead, TableRow, TableBody, TableHeader, TableCell } from "@/components/ui/table";
import { useMegaCustomers, useMegaMapping } from "@/hooks/use-pharmacy";

export function MegaMappingUpload() {
  const [file, setFile] = useState<File>();
  const mutation = useMegaMapping();
  const preview = mutation.data;
  return <Card><CardContent className="space-y-4 text-sm">
    <h2 className="text-lg font-semibold">Mega Customer Mapping</h2>
    <p>Choose a Mega Credit workbook (.xlsx, up to 4 MB) with Order Date, Customer Name, Order No or Invoice No, and Original Name.</p>
    <Input type="file" accept=".xlsx" aria-label="Mega Credit workbook" disabled={mutation.isPending}
      onChange={e => { mutation.reset(); setFile(e.target.files?.[0]); }} />
    <p className="text-muted-foreground">Matching order dates and invoice numbers replace previous mappings. Blank, invalid and conflicting rows leave existing names unchanged. Sales amounts stay unchanged.</p>
    {mutation.error && <p role="alert" className="text-destructive">{mutation.error.message}</p>}
    {preview && <div role="status" className="space-y-2 rounded-lg border p-4 tabular-nums">
      <strong>{preview.saved ? "Saved" : "Ready to save"} · {preview.count} mappings</strong>
      <p>{preview.matched} matched current Mega sales · {preview.count - preview.matched} unmatched, available for future sales</p>
      <p>Skipped {preview.blank} blank names, {preview.invalid.length} invalid rows and {preview.conflicts.length} conflicting invoice keys.</p>
      {!!(preview.invalid.length + preview.conflicts.length) && <details><summary className="cursor-pointer">Review skipped records</summary>
        <p className="break-words">{[...preview.invalid, ...preview.conflicts].join(", ")}</p></details>}
    </div>}
    {!preview?.saved && <Button disabled={!file || mutation.isPending}
      onClick={() => file && mutation.mutate({ file, mode: preview ? "confirm" : "preview" })}>
      {mutation.isPending ? "Processing…" : preview ? "Confirm mapping import" : "Preview mappings"}
    </Button>}
  </CardContent></Card>;
}

export function MegaCustomers({ period }: { period: string }) {
  const [search, setSearch] = useState("");
  const query = useDebounce(search.trim(), 300);
  return <Card className="min-w-0"><CardContent className="space-y-4">
    <h3 className="font-bold">Mega customer names</h3>
    <Input placeholder="Search original name, voucher name or invoice…" aria-label="Search Mega customers"
      value={search} onChange={e => setSearch(e.target.value)} />
    <MegaResults key={query} period={period} search={query} />
  </CardContent></Card>;
}

function MegaResults({ period, search }: { period: string; search: string }) {
  const [page, setPage] = useState(1);
  const { data, isPending, error } = useMegaCustomers(period, search, page);
  return <>
    {isPending ? <p>Loading customers…</p> : error ? <p role="alert">Could not load Mega customers.</p> :
      data && <>
        <Table>
          <TableHeader><TableRow className="text-[10px] uppercase tracking-wider">
            {["Order date", "Invoice", "Sales customer", "Voucher name", "Original name"].map(h => <TableHead key={h}>{h}</TableHead>)}
          </TableRow></TableHeader>
          <TableBody>{data.rows.map(r => <TableRow key={JSON.stringify([r.date, r.refNo, r.customerName])}>
            <TableCell>{r.date}</TableCell><TableCell>{r.refNo}</TableCell><TableCell>{r.customerName || "—"}</TableCell>
            <TableCell>{r.voucherName ?? "—"}</TableCell><TableCell>{r.originalName ?? "—"}</TableCell>
          </TableRow>)}</TableBody>
        </Table>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="mr-auto">{data.total ? `${data.total} results · Page ${page}` : "No matching Mega sales"}</span>
          <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button variant="outline" disabled={page * 10 >= data.total} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      </>}
  </>;
}
