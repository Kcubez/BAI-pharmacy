/** Existing inventory thresholds only; suggestions never place an order or transfer stock. */
export function inventoryAdvice(row: {
  qty: number; avgDailySales: number; planningDailySales?: number; coverDays: number | null;
  minQty?: number | null; slowMoving?: boolean; flag: string;
}, tab: string) {
  const daily = row.planningDailySales ?? row.avgDailySales;
  if (tab === "slowMoving" || row.slowMoving || row.flag === "slow" || (row.qty > 0 && daily <= 0)) {
    return { title: "Review marketing / transfer", detail: daily <= 0
      ? "No recorded sales in this period. Check demand before replenishing."
      : "Last recorded sale is over 60 days before the reporting date. Review demand at other branches." };
  }
  if (row.flag === "overstock") return { title: "Review marketing / transfer", detail: "Stock cover exceeds 90 days. Check demand and expiry before moving stock." };
  if (row.qty <= 0) return { title: daily > 0 ? "Review restock" : "Confirm demand", detail: daily > 0
    ? "No stock in the snapshot; recorded sales indicate demand. Check incoming orders before ordering."
    : "No stock and no recorded demand in this period. Confirm demand before ordering." };
  if ((row.minQty != null && row.qty < row.minQty) || (daily > 0 && row.coverDays != null && row.coverDays < 14)) {
    return { title: "Review restock", detail: row.minQty != null && row.qty < row.minQty
      ? "Stock is below the recorded minimum. Check incoming orders in Plan order."
      : "Less than 14 days of stock cover. Check incoming orders in Plan order." };
  }
  if (tab === "fastMoving") {
    return row.coverDays != null && row.coverDays < 30
      ? { title: "Prioritize replenishment", detail: "High-velocity item with under 30 days of stock cover. Review incoming orders." }
      : { title: "Keep in stock", detail: "High-velocity item with healthy stock cover in the selected period." };
  }
  return { title: "Monitor stock", detail: "No replenishment or excess-stock signal under the current rules." };
}

export function expiryAdvice(days: number | null) {
  if (days == null) return "Confirm expiry date before deciding.";
  if (days < 0) return "Separate expired stock; review disposal or supplier return. Do not sell.";
  if (days <= 90) return "Prioritise earliest expiry; review marketing, transfer or supplier return.";
  return "Plan stock rotation; review demand before replenishing.";
}
