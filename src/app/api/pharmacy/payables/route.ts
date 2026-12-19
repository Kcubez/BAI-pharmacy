import { apSnapshotCompanyScope, apSnapshotOverdue, apSnapshotRelation, readApSnapshot } from "@/lib/pharmacy-ap-snapshot";
import { filterPayableSuppliers, payableQueueSearch } from "@/lib/pharmacy-payables-search";
import { pharmacyCompanySchema } from "@/lib/pharmacy-company";
import { companyWhere } from "@/lib/pharmacy-company-sql";
import { validDateOnly } from "@/lib/date-only";
import { auth } from "@/lib/auth";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { OPEN_AP_STATUSES } from "@/lib/constants";
import { pharmacyPageSchema } from "@/lib/validations";
import { cached } from "@/lib/upstash";
import { parsePeriodParams, resolvePeriodRange } from "@/lib/period-range";
import { NextRequest, NextResponse } from "next/server";

type SupplierRow = { supplier: string; outstanding: number; overdue: number; dueSoon: number; discountAtRisk: number; invoices: bigint };
type PriorityRow = {
  id: string; supplierName: string | null; invoiceNumber: string; poNumber: string | null;
  invoiceDate: Date | null; dueDate: Date | null; creditTermDays: number | null; amount: number;
  sourceFileName: string | null; sourceSheet: string | null; dueDateEstimated: boolean;
  status: string; overdue: boolean; dueSoon: boolean; discountAtRisk: number; priority: number;
  paidDate: Date | null;
};

// GET /api/pharmacy/payables — DB grouped supplier totals + DB paginated queue.
export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const companyResult = pharmacyCompanySchema.safeParse(req.nextUrl.searchParams.get("company") ?? "");
  if (!companyResult.success) return NextResponse.json({ message: "Invalid company" }, { status: 400 });
  const company = companyResult.data;
  const resolved = parsePeriodParams(req.nextUrl.searchParams);
  const { start, end } = resolvePeriodRange(resolved);
  const paging = pharmacyPageSchema.safeParse({
    page: req.nextUrl.searchParams.get("page") ?? undefined,
    limit: req.nextUrl.searchParams.get("limit") ?? undefined,
  });
  if (!paging.success) return NextResponse.json({ message: paging.error.issues[0]?.message ?? "Invalid paging" }, { status: 400 });

  const { page, limit } = paging.data;
  const search = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  const view=req.nextUrl.searchParams.get("view")??"open";
  if(!["open","settled"].includes(view))return NextResponse.json({message:"Invalid payables view"},{status:400});
  if(view==="settled") {
    const escapedSearch = search.replace(/[\\%_]/g, "\\$&");
    const where=Prisma.sql`user_id=${session.user.id} AND deleted_at IS NULL AND status='paid'
      ${resolved.period==="overall"?Prisma.empty:Prisma.sql`AND invoice_date>=${start} AND invoice_date<${end}`}
      ${companyWhere(Prisma.sql`COALESCE(NULLIF(trim(company_name),''),supplier_name)`,company)}
      ${search?Prisma.sql`AND concat_ws(' ',supplier_name,invoice_number,po_number) ILIKE ${`%${escapedSearch}%`} ESCAPE '\\'`:Prisma.empty}`;
    const [rows,count]=await Promise.all([
      prisma.$queryRaw<Array<{id:string;supplierName:string|null;invoiceNumber:string;invoiceDate:Date|null;paidDate:Date|null;amount:number;sourceFileName:string|null;sourceSheet:string|null}>>(Prisma.sql`
        SELECT id,supplier_name AS "supplierName",invoice_number AS "invoiceNumber",invoice_date AS "invoiceDate",paid_date AS "paidDate",
          COALESCE(net_amount,amount,0)::double precision AS amount,source_file_name AS "sourceFileName",source_sheet AS "sourceSheet"
        FROM purchase_invoice WHERE ${where} ORDER BY paid_date DESC NULLS LAST,id LIMIT ${limit} OFFSET ${(page-1)*limit}`),
      prisma.$queryRaw<Array<{count:bigint}>>(Prisma.sql`SELECT count(*)::bigint AS count FROM purchase_invoice WHERE ${where}`),
    ]);
    return NextResponse.json({rows,page,limit,total:Number(count[0]?.count??0)}, {headers:{"Cache-Control":"private, no-store"}});
  }
  const today = new Date().toISOString().slice(0, 10);
  const asOf = req.nextUrl.searchParams.get("asOf") ?? today;
  if (!validDateOnly(asOf) || asOf < "1900-01-01" || asOf > today) {
    return NextResponse.json({ message: "Invalid As of Date" }, { status: 400 });
  }
  const historical = asOf < today;
  const cacheKey = `payables-company-v6:${asOf}:${req.nextUrl.searchParams.toString()}`;
  const { data, hit } = await cached("pharmacy", session.user.id, cacheKey, 60, async () => {
    const snapshot = await readApSnapshot(session.user.id, asOf, resolved.period === "overall");
    const relation = snapshot ? apSnapshotRelation(snapshot.rows) : Prisma.sql`purchase_invoice`;
    const dueDate = Prisma.sql`COALESCE(due_date::date, CASE WHEN invoice_date IS NOT NULL AND credit_term_days >= 0 THEN invoice_date::date + credit_term_days END)`;
    const periodFilter = resolved.period === "overall"
      ? Prisma.empty
      : Prisma.sql` AND invoice_date >= ${start} AND invoice_date < ${end}`;
    const dateScope = Prisma.sql`(invoice_date IS NULL OR invoice_date::date <= ${asOf}::date)`;
    const currentOpen = Prisma.sql`status IN (${Prisma.join(OPEN_AP_STATUSES)})`;
    const scope = Prisma.sql`
      user_id = ${session.user.id}
      AND deleted_at IS NULL
      ${periodFilter}
      ${companyWhere(Prisma.sql`COALESCE(NULLIF(trim(company_name),''),supplier_name)`, company)}`;
    const openAtCutoff = Prisma.sql`(
      (status IN ('unpaid', 'overdue') AND (paid_date IS NULL OR paid_date::date > ${asOf}::date))
      OR (status = 'paid' AND paid_date::date > ${asOf}::date)
    )`;
    const needsReview = Prisma.sql`(
      (invoice_date IS NULL AND (${currentOpen} OR (status = 'paid' AND (paid_date IS NULL OR paid_date::date > ${asOf}::date))))
      OR status = 'partial'
      OR (status = 'paid' AND paid_date IS NULL)
    )`;
    const baseFilter = snapshot
      ? apSnapshotCompanyScope(company)
      : historical
      ? Prisma.sql`${scope} AND invoice_date::date <= ${asOf}::date AND ${openAtCutoff}`
      : Prisma.sql`${scope} AND ${currentOpen}`;
    const searchFilter = payableQueueSearch(search);
    const amount = snapshot ? Prisma.sql`amount` : Prisma.sql`COALESCE(net_amount, amount, 0)`;
    const overdue = snapshot ? apSnapshotOverdue : Prisma.sql`(${dueDate} < ${asOf}::date)`;
    const dueSoon = Prisma.sql`(${dueDate} >= ${asOf}::date AND ${dueDate} <= ${asOf}::date + 7)`;
    const discountAtRisk = Prisma.sql`CASE WHEN ${overdue}
      THEN COALESCE(in_time_disc_amt, CASE WHEN in_time_disc_rate IS NOT NULL THEN ${amount} * in_time_disc_rate ELSE 0 END)
      ELSE 0 END`;
    const daysOverdue = Prisma.sql`CASE WHEN ${overdue} THEN GREATEST(0, ${asOf}::date - ${dueDate}) ELSE 0 END`;

    const supplierKey = `payables-suppliers-company-v4:${asOf}:${company}:${resolved.period}:${start.toISOString()}:${end.toISOString()}`;
    const supplierRequest = cached("pharmacy", session.user.id, supplierKey, 60, () =>
      prisma.$queryRaw<SupplierRow[]>(Prisma.sql`
        SELECT COALESCE(NULLIF(TRIM(supplier_name), ''), 'Unknown') AS supplier,
          COALESCE(SUM(${amount}), 0)::double precision AS outstanding,
          COALESCE(SUM(CASE WHEN ${overdue} THEN ${amount} ELSE 0 END), 0)::double precision AS overdue,
          COALESCE(SUM(CASE WHEN ${dueSoon} THEN ${amount} ELSE 0 END), 0)::double precision AS "dueSoon",
          COALESCE(SUM(${discountAtRisk}), 0)::double precision AS "discountAtRisk",
          COUNT(*)::bigint AS invoices
        FROM ${relation} WHERE ${baseFilter}
        GROUP BY COALESCE(NULLIF(TRIM(supplier_name), ''), 'Unknown')
        ORDER BY outstanding DESC`),
    );
    const [supplierResult, priority, priorityCount, reviewCount] = await Promise.all([
      supplierRequest,
      prisma.$queryRaw<PriorityRow[]>(Prisma.sql`
        SELECT id, supplier_name AS "supplierName", invoice_number AS "invoiceNumber", po_number AS "poNumber",
          invoice_date AS "invoiceDate", ${dueDate} AS "dueDate", credit_term_days AS "creditTermDays",
          (due_date IS NULL AND invoice_date IS NOT NULL AND credit_term_days >= 0) AS "dueDateEstimated",
          source_file_name AS "sourceFileName", source_sheet AS "sourceSheet",
          paid_date AS "paidDate",
          ${amount}::double precision AS amount, status, ${overdue} AS overdue, ${dueSoon} AS "dueSoon",
          ${discountAtRisk}::double precision AS "discountAtRisk",
          (${daysOverdue} * LN(GREATEST(${amount}, 0) + 10) + ${discountAtRisk} / 100000)::double precision AS priority
        FROM ${relation} WHERE ${baseFilter} ${searchFilter}
        ORDER BY ${dueDate} ASC NULLS LAST, ${amount} DESC, id ASC
        OFFSET ${(page - 1) * limit} LIMIT ${limit}`),
      prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
        SELECT COUNT(*)::bigint AS count FROM ${relation} WHERE ${baseFilter} ${searchFilter}`),
      historical && !snapshot
        ? prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
            SELECT COUNT(*)::bigint AS count FROM purchase_invoice WHERE ${scope} AND ${dateScope} AND ${needsReview}`)
        : [],
    ]);

    const bySupplier = filterPayableSuppliers(supplierResult.data, search);
    return {
      asOf, historical, snapshot: snapshot ? { period: snapshot.period, sourceFile: snapshot.sourceFile, sheetName: snapshot.sheetName } : null, reviewCount: Number(reviewCount[0]?.count ?? 0),
      totals: {
        outstanding: bySupplier.reduce((sum, row) => sum + Number(row.outstanding ?? 0), 0),
        overdue: bySupplier.reduce((sum, row) => sum + Number(row.overdue ?? 0), 0),
        discountAtRisk: bySupplier.reduce((sum, row) => sum + Number(row.discountAtRisk ?? 0), 0),
        openCount: bySupplier.reduce((sum, row) => sum + Number(row.invoices), 0),
      },
      bySupplier: bySupplier.map((row) => ({ ...row, invoices: Number(row.invoices) })),
      page, limit, totalPriority: Number(priorityCount[0]?.count ?? 0), priority,
    };
  });
  return NextResponse.json(data, { headers: { "X-Cache": hit ? "HIT" : "MISS" } });
}
