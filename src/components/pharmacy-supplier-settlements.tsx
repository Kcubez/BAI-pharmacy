"use client";
import {useState} from "react";
import {usePharmacySettlements} from "@/hooks/use-pharmacy";
import {Button} from "@/components/ui/button";
import {Table,TableHeader,TableHead,TableRow,TableBody,TableCell} from "@/components/ui/table";
import {TablePager} from "@/components/table-pager";
export function PharmacySupplierSettlements({period,company}:{period:string;company:string}) {
 const [open,setOpen]=useState(false),[page,setPage]=useState(1),[limit,setLimit]=useState(10);
 const query=usePharmacySettlements(period,company,page,limit,open),data=query.data;
 return <section className="min-w-0 rounded-xl border border-border bg-card p-5">
  <Button variant="outline" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?"Hide":"View"} supplier settlement dates</Button>
  {open&&<div className="mt-4 min-w-0 space-y-3"><h2 className="font-semibold">Imported paid invoices</h2>
   <p className="text-xs leading-5 text-muted-foreground">Invoice-date and company filters apply. Paid dates are supplied settlement dates; imported net values are not a ledger of individual payments. Missing paid dates remain unknown. These rows are separate from open-payables totals.</p>
   {query.isPending&&<p role="status">Loading settlements…</p>}
   {query.isError&&<Button variant="outline" onClick={()=>query.refetch()}>Retry settlements</Button>}
   {data&&<><div className="max-w-full overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Supplier / Invoice</TableHead><TableHead>Invoice date</TableHead><TableHead>Paid date</TableHead><TableHead className="text-right">Imported net (MMK)</TableHead><TableHead>Source Excel / Sheet</TableHead></TableRow></TableHeader><TableBody>
    {data.rows.map(row=><TableRow key={row.id}><TableCell className="align-top">{row.supplierName??"Unknown"}<span className="block text-xs">{row.invoiceNumber}</span></TableCell><TableCell className="align-top">{row.invoiceDate?.slice(0,10)??"Unknown"}</TableCell><TableCell className="align-top">{row.paidDate?.slice(0,10)??"Not supplied"}</TableCell><TableCell className="align-top text-right tabular-nums">{row.amount.toLocaleString("en-US",{maximumFractionDigits:2})}</TableCell><TableCell className="min-w-40 max-w-64 align-top whitespace-normal break-words text-xs">{row.sourceFileName??"Source not recorded"}<span className="block">{row.sourceSheet??"Sheet not recorded"}</span></TableCell></TableRow>)}
    {!data.rows.length&&<TableRow><TableCell colSpan={5}>No imported paid invoices in this selection.</TableCell></TableRow>}
   </TableBody></Table></div><TablePager page={data.page} limit={data.limit} total={data.total} onPage={setPage} onLimit={value=>{setLimit(value);setPage(1);}} isLoading={query.isFetching}/></>}
  </div>}
 </section>;
}
