import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { companyWhere } from "@/lib/pharmacy-company-sql";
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
  const resolved=parsePeriodParams(params);
  if(resolved.period==="custom" && (!resolved.from || !resolved.to || !validDateOnly(resolved.from) || !validDateOnly(resolved.to) || resolved.from>resolved.to)) throw new Error("Invalid invoice-date range");
  const range=resolvePeriodRange(resolved);
  const today=now.toISOString().slice(0,10);
  const asOf=params.get("asOf")??today;
  const sort=params.get("sort")??"priority";
  if(!company.success || !paging.success || !validDateOnly(asOf) || asOf<"1900-01-01" || asOf>today || !["priority","overdue","amount"].includes(sort)) throw new Error("Invalid company, as-of date, sort or paging");
  return {company:company.data,...paging.data,asOf,historical:asOf<today,sort:sort as ArSort,
    search:params.get("q")?.trim()??"",period:resolved.period,
    from:range.start.toISOString().slice(0,10),to:range.end.toISOString().slice(0,10)};
}
export type ArParams=ReturnType<typeof parseArParams>;
export interface ArPriorityRow {
  id:string;companyName:string|null;customerName:string|null;region:string|null;invoiceNo:string;
  invoiceDate:string|null;dueDate:string|null;creditTerms:number|null;amount:number;overdueDays:number|null;
  paymentStatus:string|null;priority:number;bucket:string;
}
export function arEligibilitySql(userId:string,input:Pick<ArParams,"company"|"asOf"|"historical"|"from"|"to"|"period">) {
 const {company,asOf,historical,from,to,period}=input;
 const invoicePeriod=period==="overall"?Prisma.empty:Prisma.sql`AND (invoice_date IS NULL OR (invoice_date::date>=${from}::date AND invoice_date::date<${to}::date))`;
 return Prisma.sql`WITH eligible AS (
   SELECT *,COALESCE(due_date::date,invoice_date::date+credit_terms) AS effective_due,
     (invoice_date IS NULL OR payment_status='partial' OR (${historical} AND payment_status='paid' AND paid_date IS NULL)
       OR (${historical} AND COALESCE(return_amount,0)<>0) OR COALESCE(net_amount,amount) IS NULL) AS unavailable
   FROM receivable WHERE user_id=${userId} AND deleted_at IS NULL
     AND (invoice_date::date<=${asOf}::date OR invoice_date IS NULL)
     AND (payment_status IN ('pending','overdue','partial') OR (payment_status='paid' AND (paid_date::date>${asOf}::date OR (${historical} AND paid_date IS NULL))))
     AND (paid_date IS NULL OR paid_date::date>${asOf}::date OR payment_status='partial')
     ${invoicePeriod} ${companyWhere(Prisma.sql`company_name`,company)}
 )`;
}
/** Dates are DATE parameters so host timezone cannot shift a reporting boundary. */
export function arQueries(userId:string,input:ArParams,exportAll=false) {
 const {asOf,search,page,limit,sort}=input;
 const ctes=Prisma.sql`${arEligibilitySql(userId,input)}, aged AS (
   SELECT *,COALESCE(net_amount,amount,0)::double precision AS outstanding,
     CASE WHEN effective_due IS NOT NULL THEN GREATEST(0,${asOf}::date-effective_due) END AS days_overdue
   FROM eligible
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
    outstanding AS amount,days_overdue AS "overdueDays",payment_status AS "paymentStatus",bucket,
    (COALESCE(days_overdue,0)*ln(GREATEST(outstanding,0)+10))::double precision AS priority
    FROM balances WHERE ${filtered} ORDER BY ${order} LIMIT ${exportAll?50001:limit} OFFSET ${exportAll?0:(page-1)*limit}`,
  count:Prisma.sql`${ctes} SELECT count(*)::bigint AS count FROM balances WHERE ${filtered}`,
 };
}
export async function readArReport(userId:string,input:ArParams,exportAll=false) {
 const queries=arQueries(userId,input,exportAll);
 const [summary,priority,count]=await Promise.all([
  prisma.$queryRaw<Array<{bucket:string;count:bigint;amount:number}>>(queries.summary),
  prisma.$queryRaw<ArPriorityRow[]>(queries.priority),
  prisma.$queryRaw<Array<{count:bigint}>>(queries.count),
 ]);
 const get=(bucket:string)=>{const r=summary.find(r=>r.bucket===bucket);return {count:Number(r?.count??0),amount:Number(r?.amount??0)};};
 const unavailableCount=get("unavailable").count,available=unavailableCount===0;
 const buckets=AR_AGING_BUCKETS.map(bucket=>({bucket,...get(bucket)}));
 const overdue=buckets.reduce((s,b)=>({amount:s.amount+b.amount,count:s.count+b.count}),{amount:0,count:0});
 const total=summary.filter(r=>r.bucket!=="unavailable").reduce((s,r)=>({amount:s.amount+Number(r.amount),count:s.count+Number(r.count)}),{amount:0,count:0});
 const hidden={amount:null,count:null};
 return {asOf:input.asOf,historical:input.historical,available,unavailableCount,
  reason:available?null:"A reliable balance needs invoice dates, dated settlements, return adjustments and partial-payment details. The imported files do not contain enough history for this selection.",
  total:available?total:hidden,current:available?get("current"):hidden,overdue:available?overdue:hidden,
  unaged:available?get("unknown"):hidden,buckets:available?buckets:[],
  page:input.page,limit:input.limit,totalPriority:available?Number(count[0]?.count??0):0,priority:available?priority:[]};
}
