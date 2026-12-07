import { expect, it } from "vitest";
import { inventoryAdvice, expiryAdvice } from "@/lib/pharmacy-inventory-advice";
const row = {qty:10,avgDailySales:2,coverDays:5,flag:"ok",minQty:null};
it("suggests restock for recorded demand and low cover",()=>{
  expect(inventoryAdvice(row,"reorder").title).toBe("Review restock");
  expect(inventoryAdvice({...row,qty:0,flag:"stockout"},"stockout").title).toBe("Review restock");
});
it("does not recommend purchases for stockouts without recorded demand",()=>{
  expect(inventoryAdvice({...row,qty:0,avgDailySales:0,flag:"stockout"},"stockout").title).toBe("Confirm demand");
});
it("prioritises demand review when a minimum conflicts with no sales",()=>{
  expect(inventoryAdvice({...row,minQty:20,avgDailySales:0,flag:"low"},"reorder").title).toBe("Review marketing / transfer");
});
it("surfaces slow movement independently of the overstock flag",()=>{
  expect(inventoryAdvice({...row,flag:"overstock",slowMoving:true},"slowMoving").detail).toContain("60 days");
  expect(inventoryAdvice({...row,flag:"overstock"},"overstock").detail).toContain("90 days");
});
it("uses precise velocity when the display rounds to zero",()=>{
  expect(inventoryAdvice({...row,avgDailySales:0,planningDailySales:0.004},"reorder").title).toBe("Review restock");
});
it("never recommends selling expired stock and distinguishes expiry windows",()=>{
  expect(expiryAdvice(-1)).toContain("Do not sell");
  expect(expiryAdvice(0)).toContain("earliest expiry");
  expect(expiryAdvice(90)).toContain("earliest expiry");
  expect(expiryAdvice(91)).toContain("stock rotation");
  expect(expiryAdvice(null)).toContain("Confirm expiry date");
});
