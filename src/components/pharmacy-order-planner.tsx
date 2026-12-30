"use client";
import {useState} from "react";
import {calculateOrderPlan} from "@/lib/pharmacy-order-planning";
import {usePharmacyOrderReferences,type PharmacyInventoryRow} from "@/hooks/use-pharmacy";
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from "@/components/ui/dialog";
import {Input} from "@/components/ui/input";
import {Button} from "@/components/ui/button";
import {Table,TableBody,TableCell,TableHead,TableHeader,TableRow} from "@/components/ui/table";

const number=(n:number)=>n.toLocaleString("en-US",{maximumFractionDigits:2});
const days=(n:number|null)=>n==null?"Not measurable":`${number(n)} days`;
const numeric=(s:string)=>s.trim()!==""&&Number.isFinite(Number(s))?Number(s):null;
export function PharmacyOrderPlanner({product,company,period,stockPeriod,onClose}:{product:PharmacyInventoryRow;company:string;period:string;stockPeriod?:string|null;onClose:()=>void}){
 const [incoming,setIncoming]=useState("");const [proposed,setProposed]=useState("");const [target,setTarget]=useState("");const [lead,setLead]=useState("");
 const refs=usePharmacyOrderReferences(product.itemCode,company);
 const daily=product.planningDailySales??product.avgDailySales;
 let result:ReturnType<typeof calculateOrderPlan>|null=null,error:string|null=null;
 const incomingQty=numeric(incoming),newQty=numeric(proposed);
 if(incomingQty!=null&&newQty!=null){try{
  if(target.trim()&&numeric(target)==null)throw new Error("Enter a valid target cover");
  if(lead.trim()&&numeric(lead)==null)throw new Error("Enter a valid lead time");
  result=calculateOrderPlan({stock:product.qty,dailySales:daily,incoming:incomingQty,proposed:newQty,targetDays:numeric(target),leadDays:numeric(lead)});
 }catch(e){error=(e as Error).message;}}
 return <Dialog open onOpenChange={open=>{if(!open)onClose();}}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
  <DialogHeader><DialogTitle>Plan order · {product.itemName??product.itemCode}</DialogTitle><DialogDescription>{product.itemCode} · Scenario only. No purchase order is placed or saved.</DialogDescription></DialogHeader>
  <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-4 sm:grid-cols-2">
   <div><p className="text-xs text-muted-foreground">Stock on hand · {stockPeriod??"snapshot date unavailable"}</p><p className="mt-1 font-semibold tabular-nums">{number(product.qty)} units</p></div>
   <div><p className="text-xs text-muted-foreground">Average daily sales · {period === "overall" ? "last 90 days" : period}</p><p className="mt-1 font-semibold tabular-nums">{number(daily)} units/day</p></div>
  </div>
  <p className="text-xs leading-5 text-muted-foreground">Stock uses the displayed snapshot, not a live balance. Confirm incoming quantities for the same planning date and use the same units. Cover is a supply equivalent; arrival timing and expiry are not included.</p>
  <div className="grid gap-4 sm:grid-cols-2">
   <label className="grid gap-2 text-sm">Confirmed incoming quantity<Input aria-label="Confirmed incoming quantity" type="number" min="0" step="any" placeholder="Enter 0 if none" value={incoming} onChange={e=>setIncoming(e.target.value)} /></label>
   <label className="grid gap-2 text-sm">Proposed new order quantity<Input aria-label="Proposed new order quantity" type="number" min="0" step="any" placeholder="Enter quantity" value={proposed} onChange={e=>setProposed(e.target.value)} /></label>
   <label className="grid gap-2 text-sm">Target cover (days, optional)<Input aria-label="Target cover days" type="number" min="1" placeholder="Client-approved target" value={target} onChange={e=>setTarget(e.target.value)} /></label>
   <label className="grid gap-2 text-sm">Delivery lead time (days, optional)<Input aria-label="Delivery lead time days" type="number" min="0" placeholder="Confirmed lead time" value={lead} onChange={e=>setLead(e.target.value)} /></label>
  </div>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {!result&&!error&&<p className="text-sm text-muted-foreground">Enter incoming and proposed quantities to calculate cover. Unknown incoming quantity is not treated as zero.</p>}
  {result&&<div aria-label="Order planning result" className="space-y-3 rounded-lg border border-border p-4">
   <div className="flex flex-wrap justify-between gap-2"><span className="text-sm text-muted-foreground">Combined supply</span><strong className="tabular-nums">{number(result.total)} units</strong></div>
   <dl className="grid gap-3 border-t border-border pt-3 sm:grid-cols-3">
    <div><dt className="text-xs text-muted-foreground">Current stock cover</dt><dd className="mt-1 font-semibold tabular-nums">{days(result.currentCover)}</dd></div>
    <div><dt className="text-xs text-muted-foreground">With incoming orders</dt><dd className="mt-1 font-semibold tabular-nums">{days(result.incomingCover)}</dd></div>
    <div><dt className="text-xs text-muted-foreground">With proposed order</dt><dd className="mt-1 font-semibold tabular-nums">{days(result.plannedCover)}</dd></div>
   </dl>
   {result.additionalForTarget!=null&&<p className="text-sm">New quantity needed for your {target}-day target: <strong>{number(result.additionalForTarget)} units</strong> (after existing stock and confirmed incoming orders).</p>}
   {result.currentStockLeadGap!=null&&<p className={`text-sm ${result.currentStockLeadGap>0?"text-amber-700 dark:text-amber-400":"text-muted-foreground"}`}>{result.currentStockLeadGap>0?`Current stock alone falls ${number(result.currentStockLeadGap)} days short of the entered lead time. Review arrival dates before ordering.`:"Current stock alone covers the entered lead time."} Pending-order arrivals are not assumed.</p>}
   {daily===0&&<p className="text-sm text-muted-foreground">No sales in the selected velocity period. Cover and target-based quantity cannot be estimated.</p>}
  </div>}
  <details className="rounded-lg border border-border p-4"><summary className="cursor-pointer text-sm font-medium">Imported PO references (review required)</summary>
   <p className="mt-3 text-xs leading-5 text-muted-foreground">{refs.data?.note??"Historical order quantities are reference only; confirm whether orders are still pending."}</p>
   {refs.isPending&&<p className="mt-3 text-sm text-muted-foreground">Loading references…</p>}
   {refs.isError&&<Button variant="outline" size="sm" onClick={()=>refs.refetch()}>Retry references</Button>}
   {refs.data&&<div className="mt-3 overflow-x-auto"><Table><TableHeader><TableRow><TableHead>PO / date</TableHead><TableHead>Ordered</TableHead><TableHead>Delivered</TableHead><TableHead>Supplied status / dates</TableHead><TableHead>Source</TableHead></TableRow></TableHeader><TableBody>{refs.data.rows.map((r,i)=><TableRow key={`${r.poNumber}-${i}`}><TableCell className="align-top">{r.poNumber}<p className="text-xs text-muted-foreground">{r.poDate??"Date unknown"}</p></TableCell><TableCell className="align-top">{r.ordered??"Unknown"}</TableCell><TableCell className="align-top">{r.delivered??"Unknown"}</TableCell><TableCell className="min-w-44 align-top text-xs">{r.sourceStatus??"Status not supplied"}<p>Delivery: {r.deliverDate??"Unknown"}</p><p>Arrival: {r.arrivalDate??"Unknown"}</p>{r.deliverDate&&r.poDate&&r.deliverDate<r.poDate&&<p className="text-destructive">Delivery precedes PO date; review.</p>}</TableCell><TableCell className="min-w-40 max-w-48 align-top whitespace-normal break-words text-xs">{r.sourceFile??"Source unknown"}<p>{r.sourceSheet}</p></TableCell></TableRow>)}</TableBody></Table>{!refs.data.rows.length&&<p className="text-sm text-muted-foreground">No PO references matched this item code. This does not establish that no orders are pending.</p>}{refs.data.hasMore&&<p className="text-xs text-muted-foreground">Showing the latest 50 matching PO lines.</p>}</div>}
  </details>
 </DialogContent></Dialog>;
}
