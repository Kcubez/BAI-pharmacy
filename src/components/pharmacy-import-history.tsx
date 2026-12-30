"use client";

import { useState } from "react";
import { useQueryState, parseAsString, parseAsInteger, parseAsStringEnum } from "nuqs";
import { useDebounce } from "@/hooks/use-debounce";
import { usePharmacyImportHistory, usePharmacyImportChanges } from "@/hooks/use-pharmacy";
import { IMPORT_ENTITIES, importFieldLabel, importValue } from "@/lib/pharmacy-import-history";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableHead, TableHeader, TableBody, TableRow, TableCell } from "@/components/ui/table";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { TablePager } from "@/components/table-pager";
import { ChevronLeft, RotateCcw } from "lucide-react";

function date(value:string) { return new Date(value).toLocaleString("en-GB",{timeZone:"Asia/Bangkok"}); }
function status(value:string) { return value === "completed" ? "Completed" : value === "completed_with_errors" ? "Completed with errors" : value === "failed" ? "Failed — rolled back" : "Processing"; }

export function PharmacyImportHistory() {
  const [batch,setBatch]=useQueryState("import-batch",parseAsString.withDefault(""));
  const [page,setPage]=useQueryState("history-page",parseAsInteger.withDefault(1));
  const [search,setSearch]=useState("");
  const [limit,setLimit]=useState(10);
  const history=usePharmacyImportHistory(page,useDebounce(search),limit);
  return <div className="space-y-4">
    <p className="text-sm leading-6 text-muted-foreground">Change tracking starts with uploads made after this feature was enabled. Earlier uploads have no saved before/after history. Ordinary overwrite keeps omitted rows. Explicit AR/sales replacement or purchase reconciliation may archive omitted rows within its confirmed scope; these appear as Removed.</p>
    {batch ? <ImportChanges key={batch} batchId={batch} onBack={()=>setBatch("")} /> : <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3"><CardTitle>Upload history</CardTitle><div className="flex gap-2"><Input aria-label="Search upload filename" placeholder="Search filename…" value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} className="max-w-64"/><Button variant="outline" aria-label="Refresh import history" onClick={()=>history.refetch()}><RotateCcw className="size-4"/></Button></div></div>
        <CardDescription>Times shown in Asia/Bangkok. Change counts include product and supplier master enrichment.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {history.isPending && <p role="status">Loading import history…</p>}
        {history.isError && <div role="alert"><p>Import history could not be loaded.</p><Button variant="outline" onClick={()=>history.refetch()}>Retry</Button></div>}
        {history.data && <><div className="overflow-x-auto"><Table>
          <TableHeader><TableRow><TableHead>Source file</TableHead><TableHead>Uploaded by / Time</TableHead><TableHead>Mode</TableHead><TableHead>Import status</TableHead><TableHead>Approval</TableHead><TableHead>Changes</TableHead><TableHead><span className="sr-only">View</span></TableHead></TableRow></TableHeader>
          <TableBody>{history.data.batches.map(row=><TableRow key={row.id}>
            <TableCell className="max-w-64"><span className="block truncate font-medium" title={row.fileName}>{row.fileName}</span><span className="text-xs text-muted-foreground">{row.source === "telegram" ? "Telegram" : "Dashboard"}</span></TableCell>
            <TableCell className="whitespace-nowrap"><span className="block">{row.uploadedByName ?? "Not recorded"}</span><span className="text-xs text-muted-foreground">{date(row.startedAt)}</span></TableCell>
            <TableCell>{row.overwrite ? "Overwrite" : "Add / skip existing"}</TableCell>
            <TableCell><Badge variant={row.status==="failed" ? "destructive" : "outline"}>{status(row.status)}</Badge></TableCell>
            <TableCell className="text-muted-foreground">Not recorded</TableCell>
            <TableCell className="whitespace-nowrap text-xs tabular-nums">{row.createdCount} new · {row.updatedCount} changed<br/>{row.restoredCount} restored · {row.removedCount} removed</TableCell>
            <TableCell><Button size="sm" variant="outline" onClick={()=>setBatch(row.id)}>View changes</Button></TableCell>
          </TableRow>)}
          {!history.data.total && <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">No tracked uploads yet. Future uploads will appear here.</TableCell></TableRow>}
          </TableBody>
        </Table></div><TablePager page={history.data.page} limit={history.data.limit} total={history.data.total} isLoading={history.isFetching} onPage={setPage} onLimit={value=>{setLimit(value);setPage(1);}} /></>}
        <p className="text-xs text-muted-foreground">Import completion is not supervisor approval. No pharmacy approval decision has been recorded by this workflow.</p>
      </CardContent>
    </Card>}
  </div>;
}

function ImportChanges({batchId,onBack}:{batchId:string;onBack:()=>void}) {
  const [page,setPage]=useState(1);
  const [kind,setKind]=useQueryState("change-kind",parseAsStringEnum(["all","created","updated","removed","restored"]).withDefault("all"));
  const [limit,setLimit]=useState(10);
  const detail=usePharmacyImportChanges(batchId,page,kind,limit);
  const d=detail.data;
  return <div className="space-y-4">
    <Button variant="ghost" onClick={onBack}><ChevronLeft className="size-4"/>Back to uploads</Button>
    {detail.isPending && <p role="status">Loading changes…</p>}
    {detail.isError && <div role="alert"><p>Changes could not be loaded.</p><Button variant="outline" onClick={()=>detail.refetch()}>Retry</Button></div>}
    {d && <Card><CardHeader><CardTitle className="break-words">{d.batch.fileName}</CardTitle><CardDescription>{status(d.batch.status)} · {d.batch.uploadedByName ?? "Uploader not recorded"} · {date(d.batch.startedAt)} (Asia/Bangkok)</CardDescription></CardHeader><CardContent className="space-y-4">
      {d.batch.errorMessage && <p role="alert" className="text-sm text-destructive">{d.batch.errorMessage}</p>}
      <div aria-label="Change type" className="flex flex-wrap gap-2">{(["all","created","updated","restored","removed"] as const).map(value=><Button key={value} size="sm" variant={kind===value ? "default":"outline"} aria-pressed={kind===value} onClick={()=>{setKind(value);setPage(1);}}>{value==="all"?"All changes":value==="created"?"New":value==="updated"?"Changed":value==="restored"?"Restored":"Removed"}</Button>)}</div>
      <p className="text-xs text-muted-foreground">Only committed value changes are shown. Rewriting the same values does not count as a change. Blank values are shown as —.</p>
      <p className="text-xs text-muted-foreground">Renaming a source file or sheet alone does not count as a value change. Removed means archived from the active report, not necessarily deleted from the source Excel.</p>
      {d.changes.map(change=><section key={change.id} className="rounded-lg border border-border p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2"><h3 className="font-semibold">{IMPORT_ENTITIES[change.entity] ?? change.entity}: {change.recordLabel}</h3><Badge variant="outline">{change.kind}</Badge><span className="text-xs text-muted-foreground">Sheet: {change.sourceSheet ?? "Not recorded"}</span></div>
        <dl className="mb-3 grid min-w-0 gap-3 text-xs sm:grid-cols-2">
          {(["before","after"] as const).map(side=><div key={side} className="min-w-0"><dt className="font-medium">{side==="before"?"Previous source":"Resulting source"}</dt><dd className="mt-1 break-words text-muted-foreground">{change[side] ? `${change[side]?.source_file_name ?? "File not recorded"} · ${change[side]?.source_sheet ?? "Sheet not recorded"}` : side==="before"?"No previous record":"No resulting record"}</dd></div>)}
        </dl>
        <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Field</TableHead><TableHead>Before</TableHead><TableHead>After</TableHead></TableRow></TableHeader><TableBody>
          {change.changedFields.map(field=><TableRow key={field}><TableCell className="align-top whitespace-nowrap font-medium">{importFieldLabel(field)}</TableCell><TableCell className="min-w-32 max-w-80 align-top whitespace-normal break-words tabular-nums">{importValue(change.before?.[field])}</TableCell><TableCell className="min-w-32 max-w-80 align-top whitespace-normal break-words tabular-nums">{importValue(change.after?.[field])}</TableCell></TableRow>)}
        </TableBody></Table></div>
      </section>)}
      {!d.total && <p className="py-6 text-center text-sm text-muted-foreground">{d.batch.status==="processing" ? "Changes will appear after the import finishes." : "No committed changes match this filter."}</p>}
      <TablePager page={d.page} limit={d.limit} total={d.total} isLoading={detail.isFetching} onPage={setPage} onLimit={value=>{setLimit(value);setPage(1);}}/>
      {d.batch.summaries && <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">Sheet processing results</summary><div className="mt-3 space-y-2 text-xs">{d.batch.summaries.map(sheet=><div key={`${sheet.kind}:${sheet.sheetName}`}><p className="font-medium">{sheet.sheetName}: {sheet.created} created, {sheet.updated} processed updates, {sheet.skipped} skipped</p>{sheet.salesComparison && <p className="tabular-nums">Before {sheet.salesComparison.before.toLocaleString()} · After {sheet.salesComparison.after.toLocaleString()} · Difference {sheet.salesComparison.difference.toLocaleString()} MMK</p>}{sheet.errors.map((error,index)=><p key={index} className="text-destructive">Row {error.row}: {error.reason}</p>)}</div>)}</div></details>}
    </CardContent></Card>}
  </div>;
}
