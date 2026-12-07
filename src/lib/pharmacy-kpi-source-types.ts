export const kpiSourceMetrics = ["sales", "collection", "purchases", "ar", "ap", "stock", "comparison"] as const;
export type KpiSourceMetric = typeof kpiSourceMetrics[number];
export const KPI_SOURCE_LABELS: Record<KpiSourceMetric,string> = {
  sales:"Sales",collection:"Collection",purchases:"Purchases",ar:"AR Outstanding",
  ap:"AP Outstanding",stock:"Stock Value",comparison:"Collection − Purchases",
};
export interface KpiSourceRow {
  component:string;fileName:string|null;sheetName:string|null;records:number;
  amount:number|null;unavailableRecords:number;
}
export interface KpiSourceResult {
  totalSources:number;totalRecords:number;amount:number|null;unavailableRecords:number;
  stockPeriod:string|null;rows:KpiSourceRow[];
}
export interface KpiSourceReport extends KpiSourceResult {
  metric:KpiSourceMetric;company:string;reportAt:string;asOf:string;description:string;
  period:string;from:string;to:string;page:number;limit:number;
}
