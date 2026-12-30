"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

export const pharmacyKeys = {
  all: ["pharmacy"] as const,
  overview: (period: string, company = "") => [...pharmacyKeys.all, "overview-company-v4", period, company] as const,
  sales: (period: string, company = "") => [...pharmacyKeys.all, "sales-company-v2", period, company] as const,
  ar: (period: string, page = 1, limit = 10) => [...pharmacyKeys.all, "ar-verified-v2", period, page, limit] as const,
  inventory: (period: string, page = 1, limit = 10) => [...pharmacyKeys.all, "inventory-planning-v1", period, page, limit] as const,
  payables: (period: string, page = 1, limit = 10) => [...pharmacyKeys.all, "payables", period, page, limit] as const,
  team: (period: string) => [...pharmacyKeys.all, "team", period] as const,
  resetPreview: () => [...pharmacyKeys.all, "reset-preview"] as const,
};

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal });
  if (!res.ok) throw new Error((await res.json().catch(() => ({})) as { message?: string }).message ?? "Request failed");
  return (await res.json()) as T;
}

// Minimal shared shapes (APIs return more; pages pick what they need).
export interface PharmaKpi {
  current: number;
  target: number | null;
  expected: number | null;
  status: string;
  tone: "emerald" | "red" | "sky" | "amber" | "slate";
  progress: number;
}

export interface PharmaAlert {
  title: string;
  detail: string;
  tone: "red" | "amber" | "emerald";
  action?: { label: string; href: string };
}

export interface CompanyHealth {
  hasActivity?: boolean;
  company: string;
  sales: number;
  prevSales: number;
  momPct: number | null;
  arOverdue: number;
}

export interface PharmacyOverview {
  sourceContext?: {reportAt:string};
  company?: string;
  targetScope?: "unavailable" | "workspace";
  hasData: boolean;
  period: string;
  anchor: { period: "month" | "year"; year: number; month: number; label: string };
  ratio: number;
  targets: {
    sales: number | null;
    collection: number | null;
    expense: number | null;
    arLimit: number | null;
    apLimit: number | null;
  };
  sales: { total: number; lines: number; target: number | null; kpi: PharmaKpi; momPct?: number | null };
  comparison?: { label: string; currentStart: string; currentEnd: string; previousStart: string; previousEnd: string };
  collection: { total: number; invoices: number; target: number | null; kpi: PharmaKpi };
  purchases: { total: number; invoices: number; target: number | null; kpi: PharmaKpi };
  ar: { available: boolean; asOf: string; dataPeriod?: string | null; snapshot?: { period: string; sourceFile: string; sheetName: string } | null; outstanding: number; overdue: number; openCount: number; limit: number | null; kpi: PharmaKpi };
  ap: { available: boolean; asOf: string; snapshot?: { period: string; sourceFile: string; sheetName: string } | null; outstanding: number; overdue: number; openCount: number; limit: number | null; kpi: PharmaKpi };
  stock: { period?: string | null; asOf?: string; value: number; skus: number; stockout?: number; expiring90?: number; expiring180?: number };
  cash: { net: number; label: string };
  alerts?: PharmaAlert[];
  companyHealth?: CompanyHealth[];
  collectionByBank?: Array<{ bank: string; amount: number; count: number }>;
  cashflow?: Array<{ month: string; collection: number; purchases: number }>;
  salesTrend?: Array<{ month: string; amount: number }>;
}

export interface KeyAmount { key: string; amount: number; lines?: number; qty?: number }

export interface PharmacySales {
  totals: { amount: number; returnAmount: number; returnCount: number; netAmount: number; qty: number; lines: number };
  byCompany: Array<KeyAmount & { returnAmount: number; netAmount: number; qty: number }>;
  byProduct: Array<{ key: string; name: string; amount: number; qty: number; foc: number; ret: number }>;
  byCustomer: Array<KeyAmount & { sourceNames?: string[] }>;
  byChannel: KeyAmount[];
  trend: Array<{ month: string; amount: number }>;
}

export interface PharmacyArRow {
  returnDate?: string | null;
  saleType?: string | null;
  sourceFileName?: string | null;
  sourceSheet?: string | null;
  id: string;
  companyName: string | null;
  customerName: string | null;
  region: string | null;
  invoiceNo: string;
  creditTerms: number | null;
  paymentStatus: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  amount: number;
  overdueDays: number | null;
  priority: number;
  bucket: string;
}

export interface PharmacyArReviewRow {
 id:string;companyName:string|null;customerName:string|null;invoiceNo:string;
 invoiceDate:string|null;paidDate:string|null;amount:number|null;netAmount:number|null;returnAmount:number|null;
 sourceFileName:string|null;sourceSheet:string|null;reasons:string[];
}
export interface PharmacyAr {
  snapshot?: {period:string;sourceFile:string;sheetName:string} | null;
  verified?: {total:{amount:number;count:number};current:{amount:number;count:number};overdue:{amount:number;count:number};unaged:{amount:number;count:number};buckets:Array<{bucket:string;count:number;amount:number}>};
  review?: PharmacyArReviewRow[];
  reviewPage?:number;
  totalReview?:number;
  asOf?: string;
  available?: boolean;
  historical?: boolean;
  unavailableCount?: number;
  reason?: string | null;
  overdue?: {amount:number|null;count:number|null};
  unaged?: {amount:number|null;count:number|null};
  buckets: Array<{ bucket: string; count: number; amount: number }>;
  current: { count: number|null; amount: number|null };
  total: { count: number|null; amount: number|null };
  page: number;
  limit: number;
  totalPriority: number;
  priority: PharmacyArRow[];
}

export interface PharmacyInventoryRow {
  itemCode: string;
  itemName: string | null;
  qty: number;
  unitPrice: number | null;
  amount: number | null;
  avgDailySales: number;
  planningDailySales?: number;
  coverDays: number | null;
  lastSale: string | null;
  flag: "stockout" | "low" | "overstock" | "slow" | "ok";
  suggestedQty?: number;
  minQty?: number | null;
  maxQty?: number | null;
  principal?: string | null;
  sourceFileName?: string | null;
  slowMoving?: boolean;
}

export interface ExpiryRow {
  id?: string;
  sourceFileName?: string | null;
  itemCode: string;
  itemName: string | null;
  expDate: string | null;
  balance: number | null;
  daysToExpiry: number | null;
  bucket: string;
  source?: "lot" | "storein";
  batchNo?: string | null;
  supplierName?: string | null;
}

export interface PharmacyInventory {
  asOf?: string;
  total: number;
  totals: { stockPeriod?: string | null; skus: number; value: number; stockout: number; belowMin?: number; overstock: number; slow: number; reorder: number; expired?: number; expiring90?: number; expiring180?: number };
  page: number;
  limit: number;
  filteredTotals?: { stockout: number; belowMin: number; overstock: number; slow: number; reorder: number };
  stockout: PharmacyInventoryRow[];
  fastMoving?: PharmacyInventoryRow[];
  belowMin?: PharmacyInventoryRow[];
  overstock: PharmacyInventoryRow[];
  slowMoving: PharmacyInventoryRow[];
  reorder: PharmacyInventoryRow[];
  expired?: ExpiryRow[];
  expiring?: ExpiryRow[];
}

export interface TeamMember {
  salesperson: string;
  collected: number;
  paidCount: number;
  outstanding: number;
  overdue: number;
  openCount: number;
  collectionRate: number;
}

export interface PharmacyTeam {
  period: string;
  bySalesperson: TeamMember[];
  byArea: Array<{ area: string; amount: number; lines: number }>;
}

export interface PharmacyPayableRow {
  paidDate?: string | null;
  id: string;
  supplierName: string | null;
  invoiceNumber: string;
  poNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  sourceFileName?: string | null;
  sourceSheet?: string | null;
  dueDateEstimated?: boolean;
  creditTermDays?: number | null;
  amount: number;
  overdue?: boolean;
  dueSoon?: boolean;
  discountAtRisk: number;
  priority: number;
}

export interface PharmacyPayables {
  snapshot?: { period: string; sourceFile: string; sheetName: string } | null;
  asOf: string;
  historical: boolean;
  reviewCount: number;
  totals: { outstanding: number; overdue: number; discountAtRisk: number; openCount: number };
  bySupplier: Array<{ supplier: string; outstanding: number; overdue: number; dueSoon: number; discountAtRisk: number; invoices: number }>;
  page: number;
  limit: number;
  totalPriority: number;
  priority: PharmacyPayableRow[];
}

export interface PharmaRecommendation {
  title: string;
  detail: string;
  link: string;
  priority: "high" | "medium" | "low";
}

export function usePharmacyRecommendations(periodKey?: string, enabled = true, company = "") {
  const query = `?${periodKey ? periodQuery(periodKey) : ""}&company=${encodeURIComponent(company)}`;
  return useQuery({
    queryKey: [...pharmacyKeys.all, "recommendations-company-v2", periodKey ?? "current", company] as const,
    meta: { background: true },
    queryFn: ({ signal }) =>
      getJson<{ recommendations: PharmaRecommendation[]; source: string; month?: string }>(
        `/api/pharmacy/recommendations${query}`,
        signal,
      ),
    staleTime: 60_000,
    enabled,
  });
}

export interface PharmaTargetsPayload {
  period: "month" | "year";
  year: number;
  month: number;
  targetSalesAmount: number | null;
  targetCollectionAmount: number | null;
  targetExpenseAmount: number | null;
  targetArLimit: number | null;
  targetApLimit: number | null;
}

export function useSavePharmacyTargets() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: PharmaTargetsPayload) => {
      const res = await fetch("/api/settings/target", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(body.message ?? "Failed to save targets");
      return body;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: pharmacyKeys.all });
      toast.success("Targets saved");
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Failed to save targets");
    },
  });
}

export function periodQuery(period: string): string {
  // period like "overall" | "2026-08" (month) | "2026" (year) |
  // "2026-08-15" (day) | "custom:2026-06-01:2026-08-31"
  if (period === "overall") return "period=overall";
  const m = period.match(/^(\d{4})-(\d{2})$/);
  if (m) return `period=month&year=${m[1]}&month=${Number(m[2])}`;
  const d = period.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (d) return `period=day&year=${d[1]}&month=${Number(d[2])}&day=${Number(d[3])}`;
  const c = period.match(/^custom:(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2})$/);
  if (c) return `period=custom&from=${c[1]}&to=${c[2]}`;
  const y = period.match(/^(\d{4})$/);
  if (y) return `period=year&year=${y[1]}`;
  return "period=overall";
}

export function usePharmacyTeam(period: string, enabled = true, company = "") {
  return useQuery({
    queryKey: [...pharmacyKeys.team(period), company],
    queryFn: ({ signal }) => getJson<PharmacyTeam>(`/api/pharmacy/team?${periodQuery(period)}&company=${encodeURIComponent(company)}`, signal),
    staleTime: 30_000,
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey.at(-1) === company ? previous : undefined,
    enabled,
  });
}

export function usePharmacyOverview(period: string, enabled = true, company = "") {
  return useQuery({
    queryKey: pharmacyKeys.overview(period, company),
    queryFn: ({ signal }) => getJson<PharmacyOverview>(`/api/pharmacy/overview?${periodQuery(period)}&company=${encodeURIComponent(company)}`, signal),
    staleTime: 30_000,
    enabled,
  });
}

export function usePharmacySales(period: string, enabled = true, company = "") {
  return useQuery({
    queryKey: pharmacyKeys.sales(period, company),
    queryFn: ({ signal }) => getJson<PharmacySales>(`/api/pharmacy/sales-analysis?${periodQuery(period)}&company=${encodeURIComponent(company)}`, signal),
    staleTime: 30_000,
    enabled,
  });
}

export function usePharmacyAr(period: string, page = 1, limit = 10, search = "", enabled = true, company = "", asOf = "", sort = "priority", reviewPage = 1) {
  return useQuery({
    queryKey: [...pharmacyKeys.ar(period, page, limit), search, company, asOf, sort, reviewPage] as const,
    queryFn: ({ signal }) => getJson<PharmacyAr>(`/api/pharmacy/ar-aging?${periodQuery(period)}&page=${page}&limit=${limit}&q=${encodeURIComponent(search)}&company=${encodeURIComponent(company)}${asOf ? `&asOf=${encodeURIComponent(asOf)}` : ""}&sort=${sort}&reviewPage=${reviewPage}`, signal),
    staleTime: 30_000,
    enabled,
  });
}

export function usePharmacyInventory(period: string, page = 1, limit = 10, search = "", tab = "reorder", sort = "cover", enabled = true, company = "", expiryBucket = "all") {
  return useQuery({
    queryKey: [...pharmacyKeys.inventory(period, page, limit), "expiry-suggestions-v2", search, tab, sort, expiryBucket, company] as const,
    queryFn: ({ signal }) => getJson<PharmacyInventory>(`/api/pharmacy/inventory?${periodQuery(period)}&page=${page}&limit=${limit}&q=${encodeURIComponent(search)}&tab=${tab}&sort=${sort}&expiryBucket=${encodeURIComponent(expiryBucket)}&company=${encodeURIComponent(company)}`, signal),
    staleTime: 60_000,
    enabled,
  });
}

export function usePharmacyPayables(period: string, page = 1, limit = 10, search = "", enabled = true, company = "", asOf = "") {
  return useQuery({
    queryKey: [...pharmacyKeys.payables(period, page, limit), "as-of", search, company, asOf] as const,
    queryFn: ({ signal }) => getJson<PharmacyPayables>(`/api/pharmacy/payables?${periodQuery(period)}&page=${page}&limit=${limit}&q=${encodeURIComponent(search)}&company=${encodeURIComponent(company)}${asOf ? `&asOf=${encodeURIComponent(asOf)}` : ""}`, signal),
    staleTime: 30_000,
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey.at(-2) === company && previousQuery?.queryKey.at(-1) === asOf ? previous : undefined,
    enabled,
  });
}

export function usePharmacyImport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (form: FormData) => {
      const res = await fetch("/api/pharmacy/import", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) throw new Error(body.message ?? "Import failed");
      return body as {
        fileName: string; batchId?: string; created: number; updated: number; snapshotPeriods?: string[]; payableSnapshotPeriod?: string;
        sheets: Array<{ kind: string; sheetName: string; total: number; created: number; updated: number; skipped: number; errors: Array<{ row: number; reason: string }> }>;
      };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: pharmacyKeys.all });
      toast.success(data.snapshotPeriods?.length
        ? `Historical AR snapshots saved for ${data.snapshotPeriods.join(", ")}`
        : `${data.fileName}: +${data.created} new, ${data.updated} updated`);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Import failed");
    },
  });
}

export type PharmaDeleteScope = "purchase" | "sales" | "receivable" | "stock" | "levels" | "cash_bank" | "all";

export interface PharmaDeleteResult {
  success: boolean;
  scope: string;
  counts: Record<string, number>;
  total: number;
}

export function usePharmacyResetPreview() {
  return useQuery({
    queryKey: pharmacyKeys.resetPreview(),
    queryFn: ({ signal }) => getJson<{ counts: Record<string, number>; total: number }>("/api/pharmacy/delete-all", signal),
    staleTime: 0,
  });
}

export function usePharmacyDeleteAll() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (scope: PharmaDeleteScope) => {
      const res = await fetch(`/api/pharmacy/delete-all?scope=${scope}`, {
        method: "DELETE",
        ...(scope === "all" ? { headers: { "x-pharmacy-confirmation": "RESET" } } : {}),
      });
      const body = (await res.json().catch(() => ({}))) as PharmaDeleteResult & { message?: string };
      if (!res.ok) throw new Error(body.message ?? "Delete failed");
      return body;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: pharmacyKeys.all });
      queryClient.invalidateQueries({ queryKey: ["trash"] });
      toast.success(`Moved ${data.total} records to Trash`);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Delete failed");
    },
  });
}

export function usePharmacyRestore() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (scope: PharmaDeleteScope) => {
      const res = await fetch("/api/pharmacy/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scope }),
      });
      const body = (await res.json().catch(() => ({}))) as PharmaDeleteResult & { message?: string };
      if (!res.ok) throw new Error(body.message ?? "Restore failed");
      return body;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: pharmacyKeys.all });
      toast.success(`Restored ${data.total} rows (${data.scope})`);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Restore failed");
    },
  });
}

export function useExportPharmacyAr() {
  return useMutation({
    mutationFn: async (input: {period:string;company:string;asOf:string;search:string;sort:string}) => {
      const params = `${periodQuery(input.period)}&company=${encodeURIComponent(input.company)}&asOf=${input.asOf}&q=${encodeURIComponent(input.search)}&sort=${input.sort}`;
      const response = await fetch(`/api/pharmacy/ar-aging/export?${params}`, {cache:"no-store"});
      if(!response.ok) throw new Error((await response.json()).message ?? "Export failed");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");link.href=url;link.download=`ar-collection-priority-${input.asOf}.xlsx`;
      document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Export failed"),
  });
}

export function useExportPharmacyPayables() {
  return useMutation({
    mutationFn: async (input: {period:string;company:string;asOf:string;search:string}) => {
      const params = `${periodQuery(input.period)}&company=${encodeURIComponent(input.company)}&asOf=${input.asOf}&q=${encodeURIComponent(input.search)}`;
      const response = await fetch(`/api/pharmacy/payables/export?${params}`, {cache:"no-store"});
      if(!response.ok) throw new Error((await response.json()).message ?? "Export failed");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");link.href=url;link.download=`supplier-payables-${input.asOf}.xlsx`;
      document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Export failed"),
  });
}

export function usePharmacyOrderReferences(itemCode:string,company:string) {
 return useQuery({
  queryKey:[...pharmacyKeys.all,"order-references",company,itemCode],
  queryFn:({signal})=>getJson<{rows:Array<{poNumber:string;poDate:string|null;ordered:number|null;delivered:number|null;sourceStatus?:string|null;deliverDate?:string|null;arrivalDate?:string|null;sourceFile:string|null;sourceSheet:string|null}>;hasMore:boolean;note:string}>(`/api/pharmacy/order-planning?itemCode=${encodeURIComponent(itemCode)}&company=${encodeURIComponent(company)}`,signal),
  enabled:!!itemCode,staleTime:30000,
 });
}

export function usePharmacySettlements(period:string,company:string,page:number,limit:number,enabled:boolean) {
 return useQuery({queryKey:[...pharmacyKeys.all,"supplier-settlements",period,company,page,limit],enabled,
  queryFn:({signal})=>getJson<{rows:PharmacyPayableRow[];page:number;limit:number;total:number}>(`/api/pharmacy/payables?${periodQuery(period)}&company=${encodeURIComponent(company)}&view=settled&page=${page}&limit=${limit}`,signal)});
}

export interface PharmacyImportBatch {
  id: string; fileName: string; source: string; uploadedByName: string | null;
  overwrite: boolean; status: string; startedAt: string; completedAt: string | null;
  createdCount: number; updatedCount: number; removedCount: number; restoredCount: number;
  errorMessage: string | null;
  summaries?: Array<{salesComparison?:{before:number;after:number;difference:number};sheetName:string;kind:string;total:number;created:number;updated:number;skipped:number;errors:Array<{row:number;reason:string}>}> | null;
}
export interface PharmacyImportChange {
  id: string; entity: string; recordLabel: string; kind: string; sourceSheet: string | null;
  before: Record<string,unknown> | null; after: Record<string,unknown> | null; changedFields: string[];
}
export function usePharmacyImportHistory(page=1, search="", limit=10) {
  return useQuery({
    queryKey:[...pharmacyKeys.all,"import-history",page,search,limit],
    queryFn:({signal})=>getJson<{batches:PharmacyImportBatch[];total:number;page:number;limit:number}>(`/api/pharmacy/import/history?page=${page}&limit=${limit}&q=${encodeURIComponent(search)}`,signal),
    staleTime:10_000,
    refetchInterval:query=>query.state.data?.batches.some(batch=>batch.status==="processing") ? 3000 : false,
  });
}
export function usePharmacyImportChanges(batchId:string,page=1,kind="all",limit=10) {
  return useQuery({
    queryKey:[...pharmacyKeys.all,"import-changes",batchId,page,kind,limit],
    queryFn:({signal})=>getJson<{batch:PharmacyImportBatch;changes:PharmacyImportChange[];total:number;page:number;limit:number}>(`/api/pharmacy/import/history?batchId=${encodeURIComponent(batchId)}&page=${page}&limit=${limit}&kind=${encodeURIComponent(kind)}`,signal),
    enabled:Boolean(batchId),staleTime:10_000,
    refetchInterval:query=>query.state.data?.batch.status==="processing" ? 3000 : false,
  });
}

export function usePharmacyKpiSources(metric:import("@/lib/pharmacy-kpi-source-types").KpiSourceMetric,period:string,company:string,reportAt:string|undefined,page=1,limit=25) {
  return useQuery({
    queryKey:[...pharmacyKeys.all,"kpi-sources",metric,period,company,reportAt,page,limit],
    queryFn:({signal})=>getJson<import("@/lib/pharmacy-kpi-source-types").KpiSourceReport>(`/api/pharmacy/kpi-sources?${periodQuery(period)}&metric=${metric}&company=${encodeURIComponent(company)}${reportAt?`&reportAt=${encodeURIComponent(reportAt)}`:""}&page=${page}&limit=${limit}`,signal),
    staleTime:0,
  });
}

const megaKey = [...pharmacyKeys.all, "mega-mapping"] as const;
const megaUrl = "/api/pharmacy/mega-mapping";
type MegaPreview = { count: number; matched: number; saved: boolean; blank: number; invalid: string[]; conflicts: string[] };

export function useMegaMapping() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, mode }: { file: File; mode: "preview" | "confirm" }) => {
      const body = new FormData();
      body.set("file", file);
      body.set("mode", mode);
      const response = await fetch(megaUrl, { method: "POST", body });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).message ?? "Mapping import failed.");
      return response.json() as Promise<MegaPreview>;
    },
    onSuccess: (result, variables) => {
      if (result.saved) {
        void client.invalidateQueries({ queryKey: pharmacyKeys.all });
        toast.success(`${variables.file.name}: ${result.count.toLocaleString()} Mega customer mappings saved`);
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Mapping import failed.");
    },
  });
}

export function useMegaCustomers(period: string, search: string, page: number) {
  return useQuery({
    queryKey: [...megaKey, period, search, page],
    queryFn: ({ signal }) => getJson<{ total: number; rows: ReturnType<typeof import("@/lib/mega-mapping").megaCustomers> }>(
      `${megaUrl}?${periodQuery(period)}&q=${encodeURIComponent(search)}&page=${page}`, signal),
  });
}

type SalesUploadResult =
  | { rows: import("@/lib/consolidated-sales").SalesPreview[]; token: string }
  | { batchId: string; created: number };

export function useConsolidatedSales() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ file, token, ids = [], upgrades = [] }: { file: File; token?: string; ids?: string[]; upgrades?: string[] }) => {
      const body = new FormData();
      body.set("file", file);
      body.set("mode", token ? "confirm" : "preview");
      if (token) body.set("token", token);
      for (const id of ids) body.append("id", id);
      for (const id of upgrades) body.append("upgrade", id);
      const response = await fetch("/api/pharmacy/consolidated-sales", { method: "POST", body });
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw Object.assign(new Error(problem?.message ?? "Sales import failed."), { status: response.status });
      }
      return response.json() as Promise<SalesUploadResult>;
    },
    onSuccess: (result, variables) => {
      if ("batchId" in result) {
        void client.invalidateQueries({ queryKey: pharmacyKeys.all });
        toast.success(`${variables.file.name}: +${result.created.toLocaleString()} sales lines added`);
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Sales import failed.");
    },
  });
}

export type CashBankImportResponse =
  | ({ saved: false } & import("@/lib/pharmacy-cash-bank").CashBankPreview)
  | {
      saved: true;
      batchId: string;
      created: number;
      updated: number;
      skipped: number;
      summaries: Array<{ sheetName: string; created: number; updated: number; skipped: number }>;
    };

export type { CashBankStatementResponse } from "@/lib/pharmacy-cash-bank-statement";

export type CashBankDataParams = {
  tab: "statement" | "transactions" | "reconciliation" | "issues";
  range: "all" | "month" | "day" | "week" | "custom";
  period?: string;
  from?: string;
  to?: string;
  account?: string;
  company?: string;
  flowCategory?: import("@/lib/pharmacy-cash-bank-flow").CashBankFlowCategory;
  companies?: string;
  customer?: string;
  q?: string;
  page?: number;
  limit?: number;
};

export type CashBankEntryRow = {
  id: string;
  period: string;
  entryDate: string | null;
  companyRaw: string | null;
  voucherNo: string | null;
  pharmacyName: string | null;
  customerName: string | null;
  accountRaw: string | null;
  remark: string | null;
  opening: number | null;
  credit: number | null;
  debit: number | null;
  bankCharge: number | null;
  debitTotal: number | null;
  runningBalance: number | null;
  sourceFileName: string | null;
  sourceSheet: string | null;
  sourceRowNumber: number | null;
};

export type CashBankReconciliationRow = {
  id: string;
  period: string;
  section: string;
  accountRaw: string;
  openingBalance: number | null;
  debitTotal: number | null;
  creditTotal: number | null;
  recordedBalance: number | null;
  actualBankBalance: number | null;
  diff: number | null;
  reconcileDate: string | null;
  remark: string | null;
  sourceFileName: string | null;
  sourceSheet: string | null;
  sourceRowNumber: number | null;
};

export type CashBankIssueRow = {
  id: string;
  period: string;
  issueKind: string;
  severity: "warning" | "error";
  message: string;
  sourceFileName: string | null;
  sourceSheet: string | null;
  sourceRowNumber: number | null;
  rawData: Record<string, unknown> | null;
};

export type CashBankApiResponse = {
  tab: "statement" | "transactions" | "reconciliation" | "issues";
  page: number;
  limit: number;
  total: number;
  periods: string[];
  filters: { accounts: string[]; companies: string[] };
  counts: { entries: number; reconciliations: number; issues: number };
  rows: Array<CashBankEntryRow | CashBankReconciliationRow | CashBankIssueRow>;
};

export function useCashBankImport() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({
      file,
      mode,
      token,
      replaceMonth = false,
    }: {
      file: File;
      mode: "preview" | "confirm";
      token?: string;
      replaceMonth?: boolean;
    }) => {
      const body = new FormData();
      body.set("file", file);
      body.set("mode", mode);
      if (token) body.set("token", token);
      if (replaceMonth) body.set("replaceMonth", "true");
      const response = await fetch("/api/pharmacy/cash-bank/import", { method: "POST", body });
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw Object.assign(new Error(problem?.message ?? "Cash & Bank import failed."), {
          status: response.status,
        });
      }
      return response.json() as Promise<CashBankImportResponse>;
    },
    onSuccess: (result) => {
      if (result.saved) {
        void client.invalidateQueries({ queryKey: pharmacyKeys.all });
        toast.success(`Cash & Bank import saved (${result.created.toLocaleString()} new rows)`);
      }
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });
}

export function buildCashBankSearchQuery(params: CashBankDataParams): string {
  const qs = new URLSearchParams();
  qs.set("tab", params.tab);
  qs.set("range", params.range);
  if (params.period) qs.set("period", params.period);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  if (params.account) qs.set("account", params.account);
  if (params.company) qs.set("company", params.company);
  if (params.flowCategory) qs.set("flowCategory", params.flowCategory);
  if (params.companies) qs.set("companies", params.companies);
  if (params.customer) qs.set("customer", params.customer);
  if (params.q) qs.set("q", params.q);
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  return qs.toString();
}

export function useCashBankData(params: CashBankDataParams, enabled = true) {
  const query = buildCashBankSearchQuery(params);
  return useQuery({
    queryKey: [...pharmacyKeys.all, "cash-bank", query],
    queryFn: ({ signal }) => getJson<CashBankApiResponse>(`/api/pharmacy/cash-bank?${query}`, signal),
    placeholderData: (previous) => previous,
    enabled,
  });
}

export function useCashBankStatement(
  params: Omit<CashBankDataParams, "tab" | "page" | "limit" | "q" | "flowCategory" | "companies" | "customer">,
  enabled = true,
) {
  const query = buildCashBankSearchQuery({ ...params, tab: "statement" });
  return useQuery({
    queryKey: [...pharmacyKeys.all, "cash-bank-statement", query],
    queryFn: ({ signal }) =>
      getJson<import("@/lib/pharmacy-cash-bank-statement").CashBankStatementResponse>(
        `/api/pharmacy/cash-bank/statement?${query}`,
        signal,
      ),
    staleTime: 30_000,
    placeholderData: (previous) => previous,
    enabled,
  });
}
