import { arSnapshotPeriod } from "@/lib/pharmacy-ar-snapshot";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { companyKeySql, companyWhere } from "@/lib/pharmacy-company-sql";
import { pharmacyCompanySchema } from "@/lib/pharmacy-company";
import { parsePeriodParams, resolvePeriodRange } from "@/lib/period-range";
import { pharmacyPageSchema } from "@/lib/validations";

import { AR_BUCKETS } from "@/lib/constants";
export const AR_AGING_BUCKETS = AR_BUCKETS;
export type ArSort = "priority" | "overdue" | "amount";
export { validDateOnly } from "@/lib/date-only";
import { validDateOnly } from "@/lib/date-only";
export function parseArParams(params: URLSearchParams, now=new Date()) {
  const company=pharmacyCompanySchema.safeParse(params.get("company")??"");
  const paging=pharmacyPageSchema.safeParse({page:params.get("page")??undefined,limit:params.get("limit")??undefined});
  const reviewPaging=pharmacyPageSchema.safeParse({page:params.get("reviewPage")??undefined,limit:paging.success?paging.data.limit:10});
  const resolved=parsePeriodParams(params);
  if(resolved.period==="custom" && (!resolved.from || !resolved.to || !validDateOnly(resolved.from) || !validDateOnly(resolved.to) || resolved.from>resolved.to)) throw new Error("Invalid invoice-date range");
  const range=resolvePeriodRange(resolved);
  const today=now.toISOString().slice(0,10);
  const asOf=params.get("asOf")??today;
  const sort=params.get("sort")??"priority";
  if(!company.success || !paging.success || !reviewPaging.success || !validDateOnly(asOf) || asOf<"1900-01-01" || asOf>today || !["priority","overdue","amount"].includes(sort)) throw new Error("Invalid company, as-of date, sort or paging");
  return {company:company.data,...paging.data,reviewPage:reviewPaging.data.page,asOf,historical:asOf<today,sort:sort as ArSort,
    search:params.get("q")?.trim()??"",period:resolved.period,
    from:range.start.toISOString().slice(0,10),to:range.end.toISOString().slice(0,10)};
}
export type ArParams=ReturnType<typeof parseArParams>;
export interface ArPriorityRow {
  id:string;companyName:string|null;customerName:string|null;region:string|null;invoiceNo:string;
  invoiceDate:string|null;dueDate:string|null;creditTerms:number|null;amount:number;overdueDays:number|null;
  paymentStatus:string|null;priority:number;bucket:string;
  sourceFileName?:string|null;sourceSheet?:string|null;
  returnDate?:string|null;saleType?:string|null;
}
export interface ArReviewRow {
 id:string;companyName:string|null;customerName:string|null;invoiceNo:string;
 invoiceDate:string|null;paidDate:string|null;amount:number|null;netAmount:number|null;returnAmount:number|null;
 sourceFileName:string|null;sourceSheet:string|null;reasons:string[];
}
function uncertaintyReasons(historical:boolean) {
 return Prisma.sql`array_remove(ARRAY[
   CASE WHEN invoice_date IS NULL THEN 'missing_invoice_date' END,
   CASE WHEN payment_status='partial' THEN 'partial_payment_history' END,
   CASE WHEN ${historical} AND payment_status='paid' AND paid_date IS NULL THEN 'missing_paid_date' END,
   CASE WHEN ${historical} AND COALESCE(return_amount,0)<>0 AND return_date IS NULL THEN 'missing_return_date' END,
   CASE WHEN ${historical} AND COALESCE(return_amount,0)<>0 AND (return_date::date<invoice_date::date OR return_date::date>paid_date::date) THEN 'invalid_return_timing' END,
   CASE WHEN COALESCE(net_amount,amount) IS NULL THEN 'missing_amount' END
 ]::text[],NULL)`;
}
/** Net already includes the return. Add it back only before the dated adjustment. */
export function arOutstandingSql(asOf:string,historical:boolean) {
 return Prisma.sql`(CASE WHEN net_amount IS NOT NULL THEN net_amount
   + CASE WHEN ${historical} AND return_date::date>${asOf}::date THEN COALESCE(return_amount,0) ELSE 0 END
   ELSE COALESCE(amount,0) - CASE WHEN return_date::date<=${asOf}::date THEN COALESCE(return_amount,0) ELSE 0 END END)::double precision`;
}
export function arEligibilitySql(userId:string,input:Pick<ArParams,"company"|"asOf"|"historical"|"from"|"to"|"period">) {
 const {company,asOf,historical,from,to,period}=input;
 const invoicePeriod=period==="overall"?Prisma.empty:Prisma.sql`AND (invoice_date IS NULL OR (invoice_date::date>=${from}::date AND invoice_date::date<${to}::date))`;
 return Prisma.sql`WITH eligible AS (
   SELECT *,COALESCE(due_date::date,invoice_date::date+credit_terms) AS effective_due,
     ${arOutstandingSql(asOf,historical)} AS effective_outstanding,
     (cardinality(${uncertaintyReasons(historical)})>0) AS unavailable
   FROM receivable WHERE user_id=${userId} AND deleted_at IS NULL
     AND (invoice_date::date<=${asOf}::date OR invoice_date IS NULL)
     AND (payment_status IN ('pending','overdue','partial') OR (payment_status='return' AND ${historical} AND (return_date IS NULL OR return_date::date>${asOf}::date)) OR (payment_status='paid' AND (paid_date::date>${asOf}::date OR (${historical} AND paid_date IS NULL))))
     AND (paid_date IS NULL OR paid_date::date>${asOf}::date OR payment_status='partial')
     ${invoicePeriod} ${companyWhere(Prisma.sql`company_name`,company)}
 )`;
}
export interface ArSnapshotRecord {
  period: string;
  sourceFile: string;
  sheetName: string;
  rows: unknown[];
}
export interface ArOpenSummaryRow {
  company: string | null;
  outstanding: number;
  overdue: number;
  invoices: number | bigint;
  unavailable: number | bigint;
}
export interface ArSnapshotSummaryResult {
  snapshot: { period: string; sourceFile: string; sheetName: string };
  rows: ArOpenSummaryRow[];
}
export async function readArSnapshot(userId: string, asOf: string): Promise<ArSnapshotRecord | null> {
  const period = arSnapshotPeriod(asOf);
  if (!period) return null;
  const [snapshot] = await prisma.$queryRaw<Array<{ sourceFile: string; sheetName: string; rows: unknown[] }>>(Prisma.sql`
    SELECT source_file AS "sourceFile", sheet_name AS "sheetName",
      COALESCE(CASE WHEN jsonb_typeof(rows) = 'array' THEN rows ELSE rows->'balances' END, '[]'::jsonb) AS rows
    FROM receivable_snapshot
    WHERE user_id=${userId} AND period=${period} AND deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM receivable WHERE user_id=${userId} AND deleted_at IS NULL)
  `);
  return snapshot ? { period, ...snapshot } : null;
}
export function arSnapshotEligibleSql(asOf: string, company: string, snapshotRows: unknown[]) {
  return Prisma.sql`WITH eligible AS (
    SELECT *, COALESCE(due_date::date, invoice_date::date + credit_terms) AS effective_due,
      COALESCE(net_amount, amount)::double precision AS effective_outstanding,
      (COALESCE(net_amount, amount) IS NULL) AS unavailable
    FROM jsonb_populate_recordset(NULL::public.receivable, ${JSON.stringify(snapshotRows)}::jsonb)
    WHERE invoice_date::date <= ${asOf}::date
      AND payment_status IN ('pending', 'overdue')
      ${companyWhere(Prisma.sql`company_name`, company)}
  )`;
}
export function arSnapshotSummaryQuery(userId: string, period: string, asOf: string, company: string) {
  return Prisma.sql`WITH snapshot AS (
    SELECT source_file, sheet_name,
      COALESCE(CASE WHEN jsonb_typeof(rows) = 'array' THEN rows ELSE rows->'balances' END, '[]'::jsonb) AS rows
    FROM receivable_snapshot
    WHERE user_id = ${userId} AND period = ${period} AND deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM receivable WHERE user_id = ${userId} AND deleted_at IS NULL)
    LIMIT 1
  ), eligible AS (
    SELECT r.*,
      COALESCE(r.due_date::date, r.invoice_date::date + r.credit_terms) AS effective_due,
      COALESCE(r.net_amount, r.amount)::double precision AS effective_outstanding,
      (COALESCE(r.net_amount, r.amount) IS NULL) AS unavailable
    FROM snapshot s
    CROSS JOIN LATERAL jsonb_populate_recordset(NULL::public.receivable, s.rows) AS r
    WHERE r.invoice_date::date <= ${asOf}::date
      AND r.payment_status IN ('pending', 'overdue')
      ${companyWhere(Prisma.sql`r.company_name`, company)}
  ), grouped AS (
    SELECT ${companyKeySql(Prisma.sql`company_name`)} AS company,
      COALESCE(sum(effective_outstanding) FILTER (WHERE NOT unavailable), 0)::double precision AS outstanding,
      COALESCE(sum(effective_outstanding) FILTER (WHERE NOT unavailable AND effective_due < ${asOf}::date), 0)::double precision AS overdue,
      count(*) FILTER (WHERE NOT unavailable)::bigint AS invoices,
      count(*) FILTER (WHERE unavailable)::bigint AS unavailable
    FROM eligible WHERE unavailable OR effective_outstanding <> 0 GROUP BY 1
  )
  SELECT
    (SELECT count(*)::int FROM snapshot) AS "snapshotFound",
    (SELECT source_file FROM snapshot) AS "sourceFile",
    (SELECT sheet_name FROM snapshot) AS "sheetName",
    COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'company', company,
      'outstanding', outstanding,
      'overdue', overdue,
      'invoices', invoices,
      'unavailable', unavailable
    )) FROM grouped), '[]'::jsonb) AS rows`;
}
export async function readArSnapshotSummary(userId: string, asOf: string, company: string): Promise<ArSnapshotSummaryResult | null> {
  const period = arSnapshotPeriod(asOf);
  if (!period) return null;
  const [result] = await prisma.$queryRaw<Array<{ snapshotFound: number; sourceFile: string | null; sheetName: string | null; rows: ArOpenSummaryRow[] }>>(
    arSnapshotSummaryQuery(userId, period, asOf, company),
  );
  if (!result || !result.snapshotFound) return null;
  return {
    snapshot: { period, sourceFile: result.sourceFile ?? "", sheetName: result.sheetName ?? "" },
    rows: Array.isArray(result.rows) ? result.rows : [],
  };
}
/** Dates are DATE parameters so host timezone cannot shift a reporting boundary. */
export function arQueries(userId:string,input:ArParams,exportAll=false,snapshotRows?: unknown[]) {
 const {asOf,search,page,limit,sort}=input;
 const eligible = snapshotRows
   ? arSnapshotEligibleSql(asOf, input.company, snapshotRows)
   : arEligibilitySql(userId,input);
 const ctes=Prisma.sql`${eligible}, aged AS (
   SELECT *,effective_outstanding AS outstanding,
     CASE WHEN effective_due IS NOT NULL THEN GREATEST(0,${asOf}::date-effective_due) END AS days_overdue
   FROM eligible WHERE unavailable OR effective_outstanding<>0
 ), balances AS (
   SELECT *,CASE WHEN unavailable THEN 'unavailable' WHEN effective_due IS NULL THEN 'unknown'
     WHEN days_overdue=0 THEN 'current' WHEN days_overdue<=30 THEN '1-30'
     WHEN days_overdue<=60 THEN '31-60' WHEN days_overdue<=90 THEN '61-90' ELSE '90+' END AS bucket
   FROM aged
 )`;
 const escaped=search.replace(/[\\%_]/g,"\\$&");
 const searchFilter=search?Prisma.sql`AND concat_ws(' ',customer_name,company_name,invoice_no,region) ILIKE ${`%${escaped}%`}`:Prisma.empty;
 const order=sort==="amount"?Prisma.sql`outstanding DESC,days_overdue DESC NULLS LAST,id`
   :sort==="overdue"?Prisma.sql`days_overdue DESC NULLS LAST,outstanding DESC,id`
   :Prisma.sql`(days_overdue>0) DESC NULLS LAST,days_overdue DESC NULLS LAST,outstanding DESC,id`;
 const filtered=Prisma.sql`NOT unavailable ${searchFilter}`;
 return {
  summary:Prisma.sql`${ctes} SELECT bucket,count(*)::bigint AS count,COALESCE(sum(outstanding),0)::double precision AS amount FROM balances GROUP BY bucket`,
  priority:Prisma.sql`${ctes} SELECT id,company_name AS "companyName",customer_name AS "customerName",region,invoice_no AS "invoiceNo",
    to_char(invoice_date,'YYYY-MM-DD') AS "invoiceDate",to_char(effective_due,'YYYY-MM-DD') AS "dueDate",credit_terms AS "creditTerms",
    source_file_name AS "sourceFileName",source_sheet AS "sourceSheet",
    to_char(return_date,'YYYY-MM-DD') AS "returnDate",sale_type AS "saleType",
    outstanding AS amount,days_overdue AS "overdueDays",payment_status AS "paymentStatus",bucket,
    (COALESCE(days_overdue,0)*ln(GREATEST(outstanding,0)+10))::double precision AS priority
    FROM balances WHERE ${filtered} ORDER BY ${order} LIMIT ${exportAll?50001:limit} OFFSET ${exportAll?0:(page-1)*limit}`,
  review:Prisma.sql`${ctes} SELECT id,company_name AS "companyName",customer_name AS "customerName",invoice_no AS "invoiceNo",
    to_char(invoice_date,'YYYY-MM-DD') AS "invoiceDate",to_char(paid_date,'YYYY-MM-DD') AS "paidDate",
    amount,net_amount AS "netAmount",return_amount AS "returnAmount",source_file_name AS "sourceFileName",source_sheet AS "sourceSheet",
    ${snapshotRows ? Prisma.sql`ARRAY['missing_amount']::text[]` : uncertaintyReasons(input.historical)} AS reasons
    FROM balances WHERE unavailable ${searchFilter} ORDER BY invoice_date ASC NULLS FIRST,id
    LIMIT ${exportAll?50001:limit} OFFSET ${exportAll?0:(input.reviewPage-1)*limit}`,
  reviewCount:Prisma.sql`${ctes} SELECT count(*)::bigint AS count FROM balances WHERE unavailable ${searchFilter}`,
  count:Prisma.sql`${ctes} SELECT count(*)::bigint AS count FROM balances WHERE ${filtered}`,
 };
}
export async function readArReport(userId:string,input:ArParams,exportAll=false) {
 const snapshot = input.period === "overall" ? await readArSnapshot(userId, input.asOf) : null;
 const queries=arQueries(userId,input,exportAll,snapshot?.rows);
 const [summary,priority,count,review,reviewCount]=await Promise.all([
  prisma.$queryRaw<Array<{bucket:string;count:bigint;amount:number}>>(queries.summary),
  prisma.$queryRaw<ArPriorityRow[]>(queries.priority),
  prisma.$queryRaw<Array<{count:bigint}>>(queries.count),
  prisma.$queryRaw<ArReviewRow[]>(queries.review),
  prisma.$queryRaw<Array<{count:bigint}>>(queries.reviewCount),
 ]);
 const get=(bucket:string)=>{const r=summary.find(r=>r.bucket===bucket);return {count:Number(r?.count??0),amount:Number(r?.amount??0)};};
 const unavailableCount=get("unavailable").count,available=unavailableCount===0;
 const buckets=AR_AGING_BUCKETS.map(bucket=>({bucket,...get(bucket)}));
 const overdue=buckets.reduce((s,b)=>({amount:s.amount+b.amount,count:s.count+b.count}),{amount:0,count:0});
 const total=summary.filter(r=>r.bucket!=="unavailable").reduce((s,r)=>({amount:s.amount+Number(r.amount),count:s.count+Number(r.count)}),{amount:0,count:0});
 const hidden={amount:null,count:null};
 return {asOf:input.asOf,historical:input.historical,available,unavailableCount,
  snapshot: snapshot ? { period: snapshot.period, sourceFile: snapshot.sourceFile, sheetName: snapshot.sheetName } : null,
  reason:available?null:"A reliable balance needs invoice dates, dated settlements, return adjustments and partial-payment details. The imported files do not contain enough history for this selection.",
  total:available?total:hidden,current:available?get("current"):hidden,overdue:available?overdue:hidden,
  unaged:available?get("unknown"):hidden,buckets:available?buckets:[],
  verified:{total,current:get("current"),overdue,unaged:get("unknown"),buckets},
  review,reviewPage:input.reviewPage,totalReview:Number(reviewCount[0]?.count??0),
  page:input.page,limit:input.limit,totalPriority:Number(count[0]?.count??0),priority};
}
