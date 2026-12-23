import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { auth } from "@/lib/auth";
import { buildCashBankFilters, parseCashBankSearchParams } from "@/lib/pharmacy-cash-bank-query";
import { prisma } from "@/lib/prisma";

const EXPORT_ROW_CAP = 50_000;

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const parsed = parseCashBankSearchParams(req.nextUrl.searchParams);
  if (!parsed.success) {
    return NextResponse.json(
      { message: parsed.error.issues[0]?.message ?? "Invalid Cash & Bank export query" },
      { status: 400 },
    );
  }

  const { entryWhere, reconWhere, issueWhere, scopeLabel } = buildCashBankFilters(
    session.user.id,
    parsed.data,
  );

  try {
    const [entries, reconciliations, issues] = await Promise.all([
      prisma.cashBankEntry.findMany({
        where: entryWhere,
        orderBy: [{ entryDate: "asc" }, { sourceRowNumber: "asc" }],
        take: EXPORT_ROW_CAP,
      }),
      prisma.cashBankReconciliation.findMany({
        where: reconWhere,
        orderBy: [{ period: "desc" }, { section: "asc" }, { sourceRowNumber: "asc" }],
        take: EXPORT_ROW_CAP,
      }),
      prisma.cashBankImportIssue.findMany({
        where: issueWhere,
        orderBy: [{ period: "desc" }, { sourceRowNumber: "asc" }],
        take: EXPORT_ROW_CAP,
      }),
    ]);

    const wb = XLSX.utils.book_new();

    const txRows = entries.map((r) => ({
      Period: r.period,
      Date: r.entryDate?.toISOString().slice(0, 10) ?? "",
      Account: r.accountRaw ?? "",
      "Company (Raw)": r.companyRaw ?? "",
      "Voucher #": r.voucherNo ?? "",
      Pharmacy: r.pharmacyName ?? "",
      Customer: r.customerName ?? "",
      Remark: r.remark ?? "",
      Opening: r.opening ?? "",
      "Credit (In)": r.credit ?? "",
      "Debit (Out)": r.debit ?? "",
      "Bank Charge": r.bankCharge ?? "",
      "Debit Total": r.debitTotal ?? "",
      Balance: r.runningBalance ?? "",
      "Source File": r.sourceFileName ?? "",
      Sheet: r.sourceSheet ?? "",
      "Excel Row": r.sourceRowNumber ?? "",
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(txRows.length ? txRows : [{ Message: "No matching transactions" }]),
      "Transactions",
    );

    const reconRows = reconciliations.map((r) => ({
      Period: r.period,
      Section: r.section,
      Account: r.accountRaw,
      Opening: r.openingBalance ?? "",
      Debit: r.debitTotal ?? "",
      Credit: r.creditTotal ?? "",
      "Recorded Balance": r.recordedBalance ?? "",
      "Actual Bank Balance": r.actualBankBalance ?? "",
      Diff: r.diff ?? "",
      "Reconcile Date": r.reconcileDate?.toISOString().slice(0, 10) ?? "",
      Remark: r.remark ?? "",
      "Source File": r.sourceFileName ?? "",
      Sheet: r.sourceSheet ?? "",
      "Excel Row": r.sourceRowNumber ?? "",
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        reconRows.length ? reconRows : [{ Message: "No matching reconciliation rows" }],
      ),
      "COA Reconciliation",
    );

    const issueRows = issues.map((r) => ({
      Period: r.period,
      Severity: r.severity,
      Type: r.issueKind,
      Sheet: r.sourceSheet ?? "",
      "Excel Row": r.sourceRowNumber ?? "",
      Message: r.message,
      "Raw Data": r.rawData ? JSON.stringify(r.rawData) : "",
      "Source File": r.sourceFileName ?? "",
    }));
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(issueRows.length ? issueRows : [{ Message: "No import issues" }]),
      "Import Issues",
    );

    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const safeScope = scopeLabel.replace(/[^a-zA-Z0-9_-]/g, "_");
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="cash-bank-flow-${safeScope}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ message: "Unable to export Cash & Bank workbook." }, { status: 500 });
  }
}
