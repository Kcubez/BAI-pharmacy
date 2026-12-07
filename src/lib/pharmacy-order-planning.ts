/** A what-if calculation only; does not place or save a purchase order. */
export function calculateOrderPlan(input: {
 stock:number;dailySales:number;incoming:number;proposed:number;targetDays?:number|null;leadDays?:number|null;
}) {
 const {stock,dailySales,incoming,proposed,targetDays,leadDays}=input;
 for(const value of [stock,dailySales,incoming,proposed]) if(!Number.isFinite(value)||value<0) throw new Error("Quantities and demand must be finite, non-negative numbers");
 if(targetDays!=null&&(!Number.isFinite(targetDays)||targetDays<=0))throw new Error("Target cover must be greater than zero");
 if(leadDays!=null&&(!Number.isFinite(leadDays)||leadDays<0))throw new Error("Lead time must be zero or greater");
 const total=stock+incoming+proposed;
 if(!Number.isFinite(total))throw new Error("Combined quantity is too large");
 const measurable=dailySales>0;
 const result = {
  total,
  currentCover:measurable?stock/dailySales:null,
  incomingCover:measurable?(stock+incoming)/dailySales:null,
  plannedCover:measurable?total/dailySales:null,
  additionalForTarget:measurable&&targetDays!=null?Math.max(0,Math.ceil(dailySales*targetDays-stock-incoming)):null,
  // Comparison excludes pending orders: their arrival dates are not established.
  currentStockLeadGap:measurable&&leadDays!=null?Math.max(0,leadDays-stock/dailySales):null,
 };
 if(Object.values(result).some(v=>v!=null&&!Number.isFinite(v)))throw new Error("Scenario exceeds the supported numeric range");
 return result;
}
