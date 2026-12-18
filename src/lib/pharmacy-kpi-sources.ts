import { apSnapshotCompanyScope, apSnapshotRelation, type ApSnapshot } from "@/lib/pharmacy-ap-snapshot";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { pharmacyCompanySchema } from "@/lib/pharmacy-company";
import { companyWhere, salesCompanySql } from "@/lib/pharmacy-company-sql";
import { arEligibilitySql, arSnapshotEligibleSql, validDateOnly, type ArSnapshotRecord } from "@/lib/pharmacy-ar";
import { parsePeriodParams, resolvePeriodRange } from "@/lib/period-range";
import { OPEN_AP_STATUSES } from "@/lib/constants";

import { kpiSourceMetrics } from "@/lib/pharmacy-kpi-source-types";
const schema=z.object({
  metric:z.enum(kpiSourceMetrics), company:pharmacyCompanySchema.default(""),
  page:z.coerce.number().int().min(1).max(100000).default(1),
  limit:z.coerce.number().int().min(1).max(100).default(25),
  reportAt:z.iso.datetime().optional(),
});
export function parseKpiSourceParams(params:URLSearchParams,now=new Date()) {
  const parsed=schema.parse(Object.fromEntries(params));
  const reportAt=parsed.reportAt ? new Date(parsed.reportAt) : now;
  if(reportAt.getTime()>now.getTime()+1000 || reportAt.getUTCFullYear()<1900) throw new Error("Invalid reporting time");
  const resolved=parsePeriodParams(params);
  if(resolved.period==="custom" && (!resolved.from || !resolved.to || !validDateOnly(resolved.from) || !validDateOnly(resolved.to) || resolved.from>resolved.to)) throw new Error("Invalid reporting range");
  const {start,end}=resolvePeriodRange(resolved);
  const historical=end.getTime()<=reportAt.getTime();
  const cutoff=historical ? end : reportAt;
  const asOf=new Date(cutoff.getTime()-(historical?1:0)).toISOString().slice(0,10);
  return {...parsed,reportAt,historical,asOf,start,end,period:resolved.period};
}
export type KpiSourceParams=ReturnType<typeof parseKpiSourceParams>;
/** Same record eligibility and amount expressions as CEO Overview. Bound inputs only. */
export function kpiSourcesQuery(userId:string,input:KpiSourceParams,snapshot?:ArSnapshotRecord|null, apSnapshot?:ApSnapshot|null) {
  const {metric,company,start,end,asOf,historical,page,limit,period}=input;
  const sales=Prisma.sql`SELECT 'sales'::text AS component,source_file_name,source_sheet,
    COALESCE(amount,0)::double precision AS amount,false AS unavailable,NULL::text AS stock_period
    FROM sales_line s WHERE user_id=${userId} AND deleted_at IS NULL
      AND sale_date>=${start} AND sale_date<${end} ${companyWhere(salesCompanySql(),company,true)}`;
  const collection=Prisma.sql`SELECT 'collection'::text AS component,source_file_name,source_sheet,
    COALESCE(net_amount,amount,0)::double precision AS amount,false AS unavailable,NULL::text AS stock_period
    FROM receivable WHERE user_id=${userId} AND deleted_at IS NULL
      AND paid_date>=${start} AND paid_date<${end} ${companyWhere(Prisma.sql`company_name`,company)}`;
  const purchases=Prisma.sql`SELECT 'purchases'::text AS component,source_file_name,source_sheet,
    COALESCE(net_amount,amount,0)::double precision AS amount,false AS unavailable,NULL::text AS stock_period
    FROM purchase_invoice WHERE user_id=${userId} AND deleted_at IS NULL
      AND invoice_date>=${start} AND invoice_date<${end}
      ${companyWhere(Prisma.sql`COALESCE(NULLIF(trim(company_name),''),supplier_name)`,company)}`;
  const ap=apSnapshot
    ? Prisma.sql`SELECT 'ap'::text AS component, source_file_name, source_sheet,
      amount::double precision AS amount, false AS unavailable, NULL::text AS stock_period
      FROM ${apSnapshotRelation(apSnapshot.rows)} WHERE ${apSnapshotCompanyScope(company)}`
    : Prisma.sql`SELECT 'ap'::text AS component,source_file_name,source_sheet,
    COALESCE(net_amount,amount,0)::double precision AS amount,false AS unavailable,NULL::text AS stock_period
    FROM purchase_invoice WHERE user_id=${userId} AND deleted_at IS NULL
      AND status IN (${Prisma.join(OPEN_AP_STATUSES)})
      ${period==="overall"?Prisma.empty:Prisma.sql`AND invoice_date>=${start} AND invoice_date<${end}`}
      ${companyWhere(Prisma.sql`COALESCE(NULLIF(trim(company_name),''),supplier_name)`,company)}`;
  const stock=Prisma.sql`SELECT 'stock'::text AS component,s.source_file_name,NULL::text AS source_sheet,
    COALESCE(s.amount,0)::double precision AS amount,false AS unavailable,to_char(make_date(s.year,s.month,1),'YYYY-MM') AS stock_period
    FROM stock_snapshot s WHERE s.user_id=${userId} AND s.deleted_at IS NULL
      AND (s.year,s.month)=(SELECT year,month FROM stock_snapshot WHERE user_id=${userId} AND deleted_at IS NULL
        AND (make_date(year,month,1)+interval '1 month - 1 day')<=${asOf}::date ORDER BY year DESC,month DESC LIMIT 1)
      ${companyWhere(Prisma.sql`(SELECT p.principal FROM pharma_product p WHERE p.user_id=s.user_id AND p.deleted_at IS NULL
        AND (p.id=s.product_id OR (s.product_id IS NULL AND p.item_code=s.item_code)) ORDER BY p.id LIMIT 1)`,company)}`;
  const ar=snapshot
    ? Prisma.sql`SELECT 'ar'::text AS component,
        COALESCE(NULLIF(trim(source_file_name),''), ${snapshot.sourceFile}) AS source_file_name,
        COALESCE(NULLIF(trim(source_sheet),''), ${snapshot.sheetName}) AS source_sheet,
        effective_outstanding AS amount,unavailable,NULL::text AS stock_period FROM eligible WHERE unavailable OR effective_outstanding<>0`
    : Prisma.sql`SELECT 'ar'::text AS component,source_file_name,source_sheet,
        effective_outstanding AS amount,unavailable,NULL::text AS stock_period FROM eligible WHERE unavailable OR effective_outstanding<>0`;
  const eligibility=metric==="ar"
    ? snapshot
      ? Prisma.sql`${arSnapshotEligibleSql(asOf,company,snapshot.rows)},`
      : Prisma.sql`${arEligibilitySql(userId,{company,asOf,historical,period:"overall",from:"1900-01-01",to:"9999-12-31"})},`
    : Prisma.sql`WITH`;
  const contributions=metric==="sales"?sales:metric==="collection"?collection:metric==="purchases"?purchases:metric==="ap"?ap:metric==="stock"?stock:metric==="ar"?ar:Prisma.sql`${collection} UNION ALL ${purchases}`;
  const signed=metric==="comparison" ? Prisma.sql`CASE WHEN component='purchases' THEN -amount ELSE amount END` : Prisma.sql`amount`;
  return Prisma.sql`${eligibility} contributions AS MATERIALIZED (${contributions}), stats AS (
    SELECT count(*)::integer AS records, count(*) FILTER(WHERE unavailable)::integer AS unavailable,
      CASE WHEN bool_or(unavailable) THEN NULL ELSE COALESCE(sum(${signed}),0)::double precision END AS amount,
      min(stock_period) AS stock_period FROM contributions
  ), grouped AS (
    SELECT component,NULLIF(trim(source_file_name),'') AS file_name,NULLIF(trim(source_sheet),'') AS sheet_name,
      count(*)::integer AS records,sum(${signed})::double precision AS amount,count(*) FILTER(WHERE unavailable)::integer AS unavailable
    FROM contributions GROUP BY component,NULLIF(trim(source_file_name),''),NULLIF(trim(source_sheet),'')
  ), page_rows AS (
    SELECT component,file_name AS "fileName",sheet_name AS "sheetName",records,
      CASE WHEN (SELECT unavailable FROM stats)>0 THEN NULL ELSE amount END AS amount,unavailable AS "unavailableRecords"
    FROM grouped ORDER BY component,file_name NULLS LAST,sheet_name NULLS LAST LIMIT ${limit} OFFSET ${(page-1)*limit}
  ) SELECT (SELECT count(*)::integer FROM grouped) AS "totalSources",records AS "totalRecords",amount,
      unavailable AS "unavailableRecords",stock_period AS "stockPeriod",
      COALESCE((SELECT jsonb_agg(to_jsonb(page_rows)) FROM page_rows),'[]'::jsonb) AS rows FROM stats`;
}

export function sourceScopeDescription(input:KpiSourceParams,snapshot?:Pick<ArSnapshotRecord,"period"|"sourceFile"|"sheetName">|null) {
  if(input.metric==="ar") {
    if(snapshot) return `Monthly AR snapshot (${snapshot.period} · ${snapshot.sourceFile} · ${snapshot.sheetName}) as of ${input.asOf}. Includes unpaid and overdue invoices through ${input.asOf}.`;
    return `Open receivables as of ${input.asOf}. This KPI includes older invoice dates; the selected period does not restrict invoice dates.`;
  }
  if(input.metric==="ap" && snapshot) return `Monthly AP snapshot (${snapshot.period} · ${snapshot.sourceFile} · ${snapshot.sheetName}) as of ${input.asOf}. Uses gross Amount for unpaid and overdue invoices.`;
  if(input.metric==="ap") return `Currently open supplier invoices${input.period==="overall"?" across all invoice dates":" in the selected invoice-date period"}. These are current imported balances, not a historical payment ledger.`;
  if(input.metric==="stock") return `Latest available month-end snapshot on or before ${input.asOf}. The latest snapshot is selected across all companies before applying the company filter.`;
  if(input.metric==="comparison") return "Collections by paid date minus purchases by invoice date in the selected period. This is an invoice comparison, not cash balance.";
  if(input.metric==="collection") return "Receivables with a paid date in the selected period, using the imported net amount (or amount when net is missing).";
  return input.metric==="sales" ? "Sales lines dated within the selected period." : "Purchase invoices dated within the selected period, including all payment statuses.";
}
