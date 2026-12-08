"use client";

import {companyLabel} from "@/lib/pharmacy-company";
import {arReviewReason} from "@/lib/pharmacy-ar-review";
import type {PharmacyArReviewRow} from "@/hooks/use-pharmacy";
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from "@/components/ui/table";
import {TablePager} from "@/components/table-pager";

export function PharmacyArReview({rows,total,scopeCount,page,limit,loading,onPage,onLimit}:{rows:PharmacyArReviewRow[];total:number;scopeCount:number;page:number;limit:number;loading:boolean;onPage:(page:number)=>void;onLimit:(limit:number)=>void}) {
 return <section className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-6" aria-label="AR invoices needing review">
  <h3 className="font-semibold">Needs review</h3>
  <p className="mt-1 text-sm text-muted-foreground">{scopeCount} invoice(s) excluded from the verified subtotal and aging. Imported amounts below are references, not confirmed balances for the selected date.</p>
  <div className="mt-4 overflow-x-auto"><Table><TableHeader><TableRow>
   <TableHead>Customer / Company</TableHead><TableHead>Invoice / Date</TableHead><TableHead>Imported amounts (MMK)</TableHead><TableHead>Reason / Source</TableHead>
  </TableRow></TableHeader><TableBody>
   {rows.map(row=><TableRow key={row.id}>
    <TableCell className="min-w-40 align-top"><p className="font-medium">{row.customerName ?? "Not supplied"}</p><p className="text-xs text-muted-foreground">{companyLabel(row.companyName ?? "unknown")}</p></TableCell>
    <TableCell className="min-w-32 align-top"><p>{row.invoiceNo}</p><p className="text-xs text-muted-foreground">{row.invoiceDate ?? "Invoice date not supplied"}</p>{row.paidDate&&<p className="text-xs text-muted-foreground">Paid: {row.paidDate}</p>}</TableCell>
    <TableCell className="min-w-40 align-top tabular-nums"><p>Original: {money(row.amount)}</p><p>Return: {money(row.returnAmount)}</p><p>Net: {money(row.netAmount)}</p></TableCell>
    <TableCell className="min-w-64 align-top"><ul className="list-disc space-y-1 pl-4">{row.reasons.map(reason=><li key={reason}>{arReviewReason(reason)}</li>)}</ul><p className="mt-2 text-xs text-muted-foreground">{row.sourceFileName ?? "Source file not supplied"} · {row.sourceSheet ?? "Sheet not supplied"}</p></TableCell>
   </TableRow>)}
   {!rows.length&&<TableRow><TableCell colSpan={4} className="py-6 text-center text-muted-foreground">No review invoices match the current search.</TableCell></TableRow>}
  </TableBody></Table></div>
  <TablePager page={page} limit={limit} total={total} isLoading={loading} onPage={onPage} onLimit={onLimit} />
 </section>;
}
function money(value:number|null) {return value==null?"Not supplied":value.toLocaleString("en-US",{maximumFractionDigits:2});}
