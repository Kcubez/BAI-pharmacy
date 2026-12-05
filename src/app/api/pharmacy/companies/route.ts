import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { pharmacyCompanies } from "@/generated/prisma/sql";
import { companyLabel, companyKey, isMasterCompany } from "@/lib/pharmacy-company";
import master from "@/lib/pharmacy-company-master.json";
import { cached } from "@/lib/upstash";
export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  const { data } = await cached("pharmacy", session.user.id, "company-options-v3", 60, async () => {
    const rows = await prisma.$queryRawTyped(pharmacyCompanies(session.user.id));
    const keys = [...new Set([...master.map(company => company.key), ...rows.map(row => companyKey(row.company ?? "unknown") || "unknown")])];
    return { companies: keys.map(value => ({ value, label: companyLabel(value), mapped: isMasterCompany(value) }))
      .sort((a, b) => Number(b.mapped) - Number(a.mapped) || a.label.localeCompare(b.label)) };
  });
  return NextResponse.json(data);
}
