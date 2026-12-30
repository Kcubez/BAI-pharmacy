"use client";

import { useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { KPI_SOURCE_LABELS, type KpiSourceMetric } from "@/lib/pharmacy-kpi-source-types";
import { companyLabel } from "@/lib/pharmacy-company";
import { usePharmacyKpiSources } from "@/hooks/use-pharmacy";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TablePager } from "@/components/table-pager";

export function KpiSourceAction({metric,onClick}:{metric:KpiSourceMetric;onClick:()=>void}) {
  return <button type="button" aria-label={`View source for ${KPI_SOURCE_LABELS[metric]}`} onClick={onClick}
    className="inline-flex min-h-8 items-center gap-1.5 rounded text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
    <FileSpreadsheet className="size-3.5" aria-hidden="true"/>View source
  </button>;
}
const amount=(value:number|null)=>value==null?"Unavailable":value.toLocaleString("en-US",{maximumFractionDigits:2});
export function PharmacyKpiSources({metric,period,company,reportAt,expectedAmount,onClose}:{
  metric:KpiSourceMetric;period:string;company:string;reportAt?:string;expectedAmount?:number|null;onClose:()=>void;
}) {
  const [page,setPage]=useState(1),[limit,setLimit]=useState(25);
  const query=usePharmacyKpiSources(metric,period,company,reportAt,page,limit);
  const data=query.data;
  const changed=data && expectedAmount!==undefined && (expectedAmount==null ? data.amount!=null : data.amount==null || Math.abs(data.amount-expectedAmount)>0.01);
  return <Dialog open onOpenChange={open=>{if(!open)onClose();}}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
      <DialogHeader><DialogTitle>{KPI_SOURCE_LABELS[metric]} sources</DialogTitle><DialogDescription>{company?companyLabel(company):"All companies"} · {data?.period==="overall"?"Overall":data?`${data.from} – ${data.to}`:"Selected reporting period"}</DialogDescription></DialogHeader>
      {query.isPending && <p role="status" className="py-6 text-sm text-muted-foreground">Loading data sources…</p>}
      {query.isError && <div role="alert" className="space-y-2"><p className="text-sm">Data sources could not be loaded.</p><Button variant="outline" onClick={()=>query.refetch()}>Retry</Button></div>}
      {data && <div className="min-w-0 space-y-4">
        <p className="text-sm leading-6 text-muted-foreground">{data.description}</p>
        {data.stockPeriod && <p className="text-xs text-muted-foreground">Stock snapshot: {data.stockPeriod}</p>}
        <div className="flex flex-wrap justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm tabular-nums">
          <span>{data.totalRecords.toLocaleString()} contributing records</span><span className="font-semibold">Source total: {amount(data.amount)}{data.amount!=null?" MMK":""}</span>
        </div>
        {data.unavailableRecords>0 && <p role="status" className="text-sm text-muted-foreground">{data.unavailableRecords} invoice(s) lack enough history to establish this balance. Filenames and counts are shown; amounts are withheld, as on the KPI card.</p>}
        {changed && <p role="status" className="rounded-lg border border-border p-3 text-sm">Source data differs from the displayed total. It may have changed since this page loaded. Refresh the report before comparing totals.</p>}
        <div className="min-w-0 max-w-full overflow-x-auto"><Table><TableHeader><TableRow>
          {metric==="comparison" && <TableHead>Component</TableHead>}<TableHead>Excel file</TableHead><TableHead>Sheet</TableHead><TableHead className="text-right">Records</TableHead><TableHead className="text-right">{metric==="comparison"?"Contribution":"Amount"} (MMK)</TableHead>
        </TableRow></TableHeader><TableBody>
          {data.rows.map((row,index)=><TableRow key={`${row.component}:${row.fileName}:${row.sheetName}:${index}`}>
            {metric==="comparison" && <TableCell className="align-top whitespace-nowrap">{row.component==="collection"?"Collection":"Purchases (subtracted)"}</TableCell>}
            <TableCell className="min-w-40 max-w-72 align-top whitespace-normal break-words font-medium">{row.fileName??"Source not recorded"}</TableCell>
            <TableCell className="min-w-28 max-w-48 align-top whitespace-normal break-words text-muted-foreground">{row.sheetName??"Sheet not recorded"}</TableCell>
            <TableCell className="align-top text-right tabular-nums">{row.records.toLocaleString()}</TableCell>
            <TableCell className="align-top whitespace-nowrap text-right tabular-nums">{amount(row.amount)}</TableCell>
          </TableRow>)}
          {!data.rows.length && <TableRow><TableCell colSpan={metric==="comparison"?5:4} className="py-6 text-center text-muted-foreground">{data.totalSources ? "No sources on this page." : "No contributing records for this selection."}</TableCell></TableRow>}
        </TableBody></Table></div>
        <TablePager page={data.page} limit={data.limit} total={data.totalSources} isLoading={query.isFetching} onPage={setPage} onLimit={value=>{setLimit(value);setPage(1);}}/>
        <p className="text-xs leading-5 text-muted-foreground">Filenames and sheet names are shown as stored. Folder paths are not recorded. This list reads current records, not saved Excel copies. Source amounts show up to two decimals; cards use rounded whole MMK.</p>
      </div>}
    </DialogContent>
  </Dialog>;
}

/** Page-level provenance keeps existing KPI card layouts intact. */
export function PharmacyWorkspaceSources({metric,period,company,note,expectedAmount}:{
  metric:KpiSourceMetric;period:string;company:string;note:string;expectedAmount?:number|null;
}) {
  const [open,setOpen]=useState(false);
  return <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
    <KpiSourceAction metric={metric} onClick={()=>setOpen(true)}/>
    <span className="min-w-0 break-words">{note}</span>
    {open && <PharmacyKpiSources metric={metric} period={period} company={company} expectedAmount={expectedAmount} onClose={()=>setOpen(false)}/>}
  </div>;
}
