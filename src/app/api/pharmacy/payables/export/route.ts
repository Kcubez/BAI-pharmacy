import { apSnapshotRelation, readApSnapshot } from "@/lib/pharmacy-ap-snapshot";
import { filterPayableSuppliers, payableQueueSearch } from "@/lib/pharmacy-payables-search";
import { auth } from "@/lib/auth";
import { OPEN_AP_STATUSES } from "@/lib/constants";
import { validDateOnly } from "@/lib/date-only";
import { parsePeriodParams, resolvePeriodRange } from "@/lib/period-range";
import { companyLabel, pharmacyCompanySchema } from "@/lib/pharmacy-company";
import { companyWhere } from "@/lib/pharmacy-company-sql";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";

type SupplierRow = {
  supplier: string;
  outstanding: number;
  overdue: number;
  dueSoon: number;
  discountAtRisk: number;
  invoices: bigint;
};

type PayableExportRow = {
  supplierName: string | null;
  companyName: string | null;
  invoiceNumber: string;
  poNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  creditTermDays: number | null;
  amount: number;
  overdueDays: number;
  dueSoon: boolean;
  discountAtRisk: number;
  status: string;
  paidDate: string | null;
  sourceFileName: string | null;
  sourceSheet: string | null;
};

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const companyResult = pharmacyCompanySchema.safeParse(req.nextUrl.searchParams.get("company") ?? "");
  if (!companyResult.success) return NextResponse.json({ message: "Invalid company" }, { status: 400 });
  const company = companyResult.data;
  const resolved = parsePeriodParams(req.nextUrl.searchParams);
  const { start, end } = resolvePeriodRange(resolved);
  const search = req.nextUrl.searchParams.get("q")?.trim() ?? "";
  const today = new Date().toISOString().slice(0, 10);
  const asOf = req.nextUrl.searchParams.get("asOf") ?? today;
  if (!validDateOnly(asOf) || asOf < "1900-01-01" || asOf > today) {
    return NextResponse.json({ message: "Invalid As of Date" }, { status: 400 });
  }
  const historical = asOf < today;

  const snapshot = await readApSnapshot(session.user.id, asOf, resolved.period === "overall");
  const relation = snapshot ? apSnapshotRelation(snapshot.rows) : Prisma.sql`purchase_invoice`;
  const dueDate = Prisma.sql`COALESCE(due_date::date, CASE WHEN invoice_date IS NOT NULL AND credit_term_days >= 0 THEN invoice_date::date + credit_term_days END)`;
  const periodFilter = resolved.period === "overall"
    ? Prisma.empty
    : Prisma.sql` AND invoice_date >= ${start} AND invoice_date < ${end}`;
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
  const baseFilter = snapshot
    ? Prisma.sql`TRUE ${companyWhere(Prisma.sql`company_name`, company)}`
    : historical
    ? Prisma.sql`${scope} AND invoice_date::date <= ${asOf}::date AND ${openAtCutoff}`
    : Prisma.sql`${scope} AND ${currentOpen}`;
  const searchFilter = payableQueueSearch(search);
  const amount = snapshot ? Prisma.sql`amount` : Prisma.sql`COALESCE(net_amount, amount, 0)`;
  const overdue = snapshot ? Prisma.sql`(status = 'overdue')` : Prisma.sql`(${dueDate} < ${asOf}::date)`;
  const dueSoon = Prisma.sql`(${dueDate} >= ${asOf}::date AND ${dueDate} <= ${asOf}::date + 7)`;
  const discountAtRisk = Prisma.sql`CASE WHEN ${overdue}
    THEN COALESCE(in_time_disc_amt, CASE WHEN in_time_disc_rate IS NOT NULL THEN ${amount} * in_time_disc_rate ELSE 0 END)
    ELSE 0 END`;
  const daysOverdue = Prisma.sql`CASE WHEN ${overdue} THEN GREATEST(0, ${asOf}::date - ${dueDate}) ELSE 0 END`;

  const [supplierBalances, invoices] = await Promise.all([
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
    prisma.$queryRaw<PayableExportRow[]>(Prisma.sql`
      SELECT supplier_name AS "supplierName", company_name AS "companyName",
        invoice_number AS "invoiceNumber", po_number AS "poNumber",
        to_char(invoice_date, 'YYYY-MM-DD') AS "invoiceDate",
        to_char(${dueDate}, 'YYYY-MM-DD') AS "dueDate",
        credit_term_days AS "creditTermDays",
        ${amount}::double precision AS amount,
        ${daysOverdue}::integer AS "overdueDays",
        ${dueSoon} AS "dueSoon",
        ${discountAtRisk}::double precision AS "discountAtRisk",
        status,
        to_char(paid_date, 'YYYY-MM-DD') AS "paidDate",
        source_file_name AS "sourceFileName",
        source_sheet AS "sourceSheet"
      FROM ${relation} WHERE ${baseFilter} ${searchFilter}
      ORDER BY ${dueDate} ASC NULLS LAST, ${amount} DESC, id ASC
      LIMIT 50001`),
  ]);

  if (invoices.length > 50000) {
    return NextResponse.json({ message: "More than 50,000 invoices. Narrow the company or invoice-period filter before exporting." }, { status: 413 });
  }

  const suppliers = filterPayableSuppliers(supplierBalances, search);
  const totalOutstanding = suppliers.reduce((sum, r) => sum + Number(r.outstanding ?? 0), 0);
  const totalOverdue = suppliers.reduce((sum, r) => sum + Number(r.overdue ?? 0), 0);
  const totalDueSoon = suppliers.reduce((sum, r) => sum + Number(r.dueSoon ?? 0), 0);
  const totalDiscountAtRisk = suppliers.reduce((sum, r) => sum + Number(r.discountAtRisk ?? 0), 0);

  const summaryRows = [
    { Field: "As of Date", Value: asOf },
    { Field: "Mode", Value: snapshot ? `Monthly AP snapshot · ${snapshot.sourceFile} · ${snapshot.sheetName} · gross Amount` : historical ? "Historical cutoff (imported invoice & settlement dates)" : "Current open payables" },
    { Field: "Company", Value: companyLabel(company) },
    { Field: "Invoice-date filter", Value: resolved.period === "overall" ? "Overall (includes carry-over)" : `${start.toISOString().slice(0, 10)} through ${end.toISOString().slice(0, 10)} (exclusive end)` },
    { Field: "Search", Value: search || "None" },
    { Field: "Total AP Outstanding (MMK)", Value: totalOutstanding },
    { Field: "Total Overdue (MMK)", Value: totalOverdue },
    { Field: "Total Due Soon (7 days) (MMK)", Value: totalDueSoon },
    { Field: "Total Discount at Risk (MMK)", Value: totalDiscountAtRisk },
    { Field: "Suppliers", Value: suppliers.length },
    { Field: "Open Invoices", Value: suppliers.reduce((sum, row) => sum + Number(row.invoices), 0) },
    { Field: "Payment Queue matches", Value: invoices.length },
  ];

  const supplierRows = suppliers.map((r) => ({
    Supplier: r.supplier,
    "Outstanding (MMK)": Number(r.outstanding ?? 0),
    "Overdue (MMK)": Number(r.overdue ?? 0),
    "Due Soon (MMK)": Number(r.dueSoon ?? 0),
    "Discount at Risk (MMK)": Number(r.discountAtRisk ?? 0),
    Invoices: Number(r.invoices ?? 0),
  }));

  const queueRows = invoices.map((r) => ({
    "As of Date": asOf,
    Company: companyLabel(r.companyName ?? r.supplierName ?? "unknown"),
    Supplier: r.supplierName ?? "",
    "Invoice No": r.invoiceNumber,
    "PO No": r.poNumber ?? "",
    "Invoice Date": r.invoiceDate ?? "",
    "Credit Term (days)": r.creditTermDays ?? "",
    "Due Date": r.dueDate ?? "",
    "Outstanding (MMK)": Number(r.amount ?? 0),
    "Overdue Days": Number(r.overdueDays ?? 0),
    "Due Soon": r.dueSoon ? "Yes" : "No",
    "Discount at Risk (MMK)": Number(r.discountAtRisk ?? 0),
    Status: r.status,
    "Paid Date": r.paidDate ?? "",
    "Source File": r.sourceFileName ?? "",
    "Source Sheet": r.sourceSheet ?? "",
  }));

  const workbook = XLSX.utils.book_new();
  const append = (name: string, values: object[], header?: string[]) => {
    const sheet = XLSX.utils.json_to_sheet(values, { header });
    if (sheet["!ref"]) sheet["!autofilter"] = { ref: sheet["!ref"] };
    sheet["!cols"] = (header ?? Object.keys(values[0] ?? {})).map(() => ({ wch: 24 }));
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  };
  append("Report Summary", summaryRows);
  append("Supplier Summary", supplierRows, ["Supplier", "Outstanding (MMK)", "Overdue (MMK)", "Due Soon (MMK)", "Discount at Risk (MMK)", "Invoices"]);
  append("Payment Queue", queueRows, ["As of Date", "Company", "Supplier", "Invoice No", "PO No", "Invoice Date", "Credit Term (days)", "Due Date", "Outstanding (MMK)", "Overdue Days", "Due Soon", "Discount at Risk (MMK)", "Status", "Paid Date", "Source File", "Source Sheet"]);

  const bytes = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
  return new NextResponse(bytes, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="supplier-payables-${asOf}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
}
