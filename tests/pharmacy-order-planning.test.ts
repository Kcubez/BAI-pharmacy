import {expect,it} from "vitest";
import {calculateOrderPlan} from "@/lib/pharmacy-order-planning";
it("calculates current, incoming and planned cover without double-counting pending orders",()=>{
 const r=calculateOrderPlan({stock:100,dailySales:10,incoming:50,proposed:150,targetDays:30,leadDays:14});
 expect(r).toEqual({total:300,currentCover:10,incomingCover:15,plannedCover:30,additionalForTarget:150,currentStockLeadGap:4});
});
it("does not invent cover or demand when no sales are recorded",()=>{
 const r=calculateOrderPlan({stock:100,dailySales:0,incoming:0,proposed:0,targetDays:30});
 expect(r.plannedCover).toBeNull();expect(r.additionalForTarget).toBeNull();
});
it("retains fractional sales velocity instead of rounding rare sales to zero",()=>{
 expect(calculateOrderPlan({stock:1,dailySales:1/365,incoming:0,proposed:0}).currentCover).toBeCloseTo(365);
});
it("suggests no additional order when existing and incoming stock meet the entered target",()=>{
 expect(calculateOrderPlan({stock:100,dailySales:10,incoming:200,proposed:0,targetDays:14}).additionalForTarget).toBe(0);
});
it.each([-1,NaN,Infinity])("rejects invalid quantities %s",value=>{
 expect(()=>calculateOrderPlan({stock:10,dailySales:2,incoming:value,proposed:1})).toThrow();
});
it("rejects invalid targets and arithmetic overflow",()=>{
 expect(()=>calculateOrderPlan({stock:1,dailySales:1,incoming:0,proposed:0,targetDays:0})).toThrow();
 expect(()=>calculateOrderPlan({stock:1,dailySales:1,incoming:0,proposed:0,leadDays:-1})).toThrow();
 expect(()=>calculateOrderPlan({stock:1,dailySales:1e300,incoming:0,proposed:0,targetDays:1e300})).toThrow();
});
