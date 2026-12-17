import { salesCustomerAliases } from "@/lib/pharmacy-sales-customer-mapping";
import { pharmacyCompanySchema, companyLabel, salesCompanyKey } from "@/lib/pharmacy-company";
import { companyKeySql, companyWhere } from "@/lib/pharmacy-company-sql";
import { auth } from "@/lib/auth";
import { Prisma } from "@/generated/prisma/client";
import { pharmacySalesAnalysis } from "@/generated/prisma/sql";
import { prisma } from "@/lib/prisma";
import { parsePeriodParams, resolvePeriodRange } from "@/lib/period-range";
import { pharmacyPageSchema } from "@/lib/validations";
import { cached } from "@/lib/upstash";
import { NextRequest, NextResponse } from "next/server";

type ReturnByCompanyRow = { company: string | null; amount: number; count: bigint };

// GET /api/pharmacy/sales-analysis — one materialised filtered data set, then
// compact aggregates, paired with returns from complete AR reporting months.
export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const requestedCompany = req.nextUrl.searchParams.get("company") ?? "";
  const parsedCompany = pharmacyCompanySchema.safeParse(requestedCompany);
  if (!parsedCompany.success) return NextResponse.json({ message: "Invalid company filter" }, { status: 400 });
  const company = salesCompanyKey(requestedCompany);
  const resolved = parsePeriodParams(req.nextUrl.searchParams);
  const { start, end } = resolvePeriodRange(resolved);
  const paging = pharmacyPageSchema.safeParse({ limit: req.nextUrl.searchParams.get("limit") ?? undefined });
  if (!paging.success) return NextResponse.json({ message: paging.error.issues[0]?.message ?? "Invalid paging" }, { status: 400 });

  const topN = paging.data.limit;
  const cacheKey = `sales-v10:${req.nextUrl.searchParams.toString()}`;
  const { data, hit } = await cached("pharmacy", session.user.id, cacheKey, 60, async () => {
    const [rows, returnRows] = await Promise.all([
      prisma.$queryRawTyped(pharmacySalesAnalysis(session.user.id, start, end, topN, company, salesCustomerAliases(session.user.id))),
      prisma.$queryRaw<ReturnByCompanyRow[]>(Prisma.sql`
        SELECT ${companyKeySql(Prisma.sql`company_name`, true)} AS company,
          COALESCE(SUM(return_amount), 0)::double precision AS amount,
          COUNT(*)::bigint AS count
        FROM receivable_snapshot snapshot
        CROSS JOIN LATERAL jsonb_to_recordset(snapshot.rows->'returns')
          AS returned(company_name text, return_amount double precision)
        WHERE snapshot.user_id = ${session.user.id}
          AND snapshot.deleted_at IS NULL
          AND (snapshot.period || '-01')::date >= ${start}::timestamp::date
          AND (snapshot.period || '-01')::date + INTERVAL '1 month' <= ${end}::timestamp
          AND EXISTS (SELECT 1 FROM receivable WHERE user_id = snapshot.user_id AND deleted_at IS NULL)
          ${companyWhere(Prisma.sql`company_name`, company, true)}
        GROUP BY 1
      `),
    ]);

    const returnsByLabel = new Map<string, { amount: number; count: number }>();
    let totalReturnAmount = 0;
    let totalReturnCount = 0;
    for (const row of returnRows) {
      const label = companyLabel(row.company ?? "unknown");
      const amount = Number(row.amount ?? 0);
      const count = Number(row.count ?? 0);
      totalReturnAmount += amount;
      totalReturnCount += count;
      const prev = returnsByLabel.get(label);
      returnsByLabel.set(label, { amount: (prev?.amount ?? 0) + amount, count: (prev?.count ?? 0) + count });
    }

    const total = rows.find((row) => row.kind === "total");
    const salesAmount = Number(total?.amount ?? 0);
    const seenCompanies = new Set<string>();
    const byCompany = rows
      .filter((row) => row.kind === "company")
      .map((row) => {
        const key = companyLabel(row.key ?? "unknown");
        seenCompanies.add(key);
        const amount = Number(row.amount);
        const returnAmount = returnsByLabel.get(key)?.amount ?? 0;
        return { key, amount, returnAmount, netAmount: amount - returnAmount, qty: Number(row.qty), lines: Number(row.lines) };
      });
    for (const [key, ret] of returnsByLabel) {
      if (!seenCompanies.has(key)) {
        byCompany.push({ key, amount: 0, returnAmount: ret.amount, netAmount: -ret.amount, qty: 0, lines: 0 });
      }
    }

    return {
      company,
      period: resolved.period,
      totals: {
        amount: salesAmount,
        returnAmount: totalReturnAmount,
        returnCount: totalReturnCount,
        netAmount: salesAmount - totalReturnAmount,
        qty: Number(total?.qty ?? 0),
        lines: Number(total?.lines ?? 0),
      },
      byCompany,
      byProduct: rows.filter((row) => row.kind === "product").map((row) => ({ key: row.key ?? "Unknown", name: row.name ?? row.key ?? "Unknown", amount: Number(row.amount), qty: Number(row.qty), foc: Number(row.foc), ret: Number(row.ret) })),
      byCustomer: rows.filter((row) => row.kind === "customer").map((row) => ({ key: row.key ?? "Unknown", sourceNames: row.name ? JSON.parse(row.name) as string[] : [], amount: Number(row.amount), lines: Number(row.lines) })),
      byChannel: rows.filter((row) => row.kind === "channel").map((row) => ({ key: row.key ?? "Unknown", amount: Number(row.amount), lines: Number(row.lines) })),
      trend: rows.filter((row) => row.kind === "trend").map((row) => ({ month: row.month ?? "", amount: Number(row.amount) })),
    };
  });
  return NextResponse.json(data, { headers: { "X-Cache": hit ? "HIT" : "MISS" } });
}
