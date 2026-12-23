import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { buildCashBankFilters, parseCashBankSearchParams } from "@/lib/pharmacy-cash-bank-query";
import { prisma } from "@/lib/prisma";

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const parsed = parseCashBankSearchParams(req.nextUrl.searchParams);
  if (!parsed.success) {
    return NextResponse.json(
      { message: parsed.error.issues[0]?.message ?? "Invalid Cash & Bank query" },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const userId = session.user.id;
  const { entryWhere, reconWhere, issueWhere } = buildCashBankFilters(userId, input);
  const skip = (input.page - 1) * input.limit;

  try {
    const [
      periodRows,
      accountRows,
      companyRows,
      entryCount,
      reconCount,
      issueCount,
    ] = await Promise.all([
      prisma.cashBankEntry.findMany({
        where: { userId, deletedAt: null },
        distinct: ["period"],
        select: { period: true },
        orderBy: { period: "desc" },
      }),
      prisma.cashBankEntry.findMany({
        where: { userId, deletedAt: null, accountRaw: { not: null } },
        distinct: ["accountRaw"],
        select: { accountRaw: true },
        orderBy: { accountRaw: "asc" },
      }),
      prisma.cashBankEntry.findMany({
        where: { userId, deletedAt: null, companyRaw: { not: null } },
        distinct: ["companyRaw"],
        select: { companyRaw: true },
        orderBy: { companyRaw: "asc" },
      }),
      prisma.cashBankEntry.count({ where: entryWhere }),
      prisma.cashBankReconciliation.count({ where: reconWhere }),
      prisma.cashBankImportIssue.count({ where: issueWhere }),
    ]);

    let rows: unknown[] = [];
    let total = 0;

    if (input.tab === "transactions") {
      total = entryCount;
      const data = await prisma.cashBankEntry.findMany({
        where: entryWhere,
        orderBy: [{ entryDate: "asc" }, { sourceRowNumber: "asc" }],
        skip,
        take: input.limit,
      });
      rows = data.map((r) => ({
        id: r.id,
        period: r.period,
        entryDate: r.entryDate?.toISOString().slice(0, 10) ?? null,
        companyRaw: r.companyRaw,
        voucherNo: r.voucherNo,
        pharmacyName: r.pharmacyName,
        customerName: r.customerName,
        accountRaw: r.accountRaw,
        remark: r.remark,
        opening: r.opening,
        credit: r.credit,
        debit: r.debit,
        bankCharge: r.bankCharge,
        debitTotal: r.debitTotal,
        runningBalance: r.runningBalance,
        sourceFileName: r.sourceFileName,
        sourceSheet: r.sourceSheet,
        sourceRowNumber: r.sourceRowNumber,
      }));
    } else if (input.tab === "reconciliation") {
      total = reconCount;
      const data = await prisma.cashBankReconciliation.findMany({
        where: reconWhere,
        orderBy: [{ period: "desc" }, { section: "asc" }, { sourceRowNumber: "asc" }],
        skip,
        take: input.limit,
      });
      rows = data.map((r) => ({
        id: r.id,
        period: r.period,
        section: r.section,
        accountRaw: r.accountRaw,
        openingBalance: r.openingBalance,
        debitTotal: r.debitTotal,
        creditTotal: r.creditTotal,
        recordedBalance: r.recordedBalance,
        actualBankBalance: r.actualBankBalance,
        diff: r.diff,
        reconcileDate: r.reconcileDate?.toISOString().slice(0, 10) ?? null,
        remark: r.remark,
        sourceFileName: r.sourceFileName,
        sourceSheet: r.sourceSheet,
        sourceRowNumber: r.sourceRowNumber,
      }));
    } else {
      total = issueCount;
      const data = await prisma.cashBankImportIssue.findMany({
        where: issueWhere,
        orderBy: [{ period: "desc" }, { sourceRowNumber: "asc" }],
        skip,
        take: input.limit,
      });
      rows = data.map((r) => ({
        id: r.id,
        period: r.period,
        issueKind: r.issueKind,
        severity: r.severity,
        message: r.message,
        sourceFileName: r.sourceFileName,
        sourceSheet: r.sourceSheet,
        sourceRowNumber: r.sourceRowNumber,
        rawData: r.rawData,
      }));
    }

    return NextResponse.json({
      tab: input.tab,
      page: input.page,
      limit: input.limit,
      total,
      periods: periodRows.map((p) => p.period),
      filters: {
        accounts: accountRows.map((a) => a.accountRaw).filter((v): v is string => Boolean(v)),
        companies: companyRows.map((c) => c.companyRaw).filter((v): v is string => Boolean(v)),
      },
      counts: {
        entries: entryCount,
        reconciliations: reconCount,
        issues: issueCount,
      },
      rows,
    });
  } catch {
    return NextResponse.json({ message: "Unable to load Cash & Bank data." }, { status: 500 });
  }
}
