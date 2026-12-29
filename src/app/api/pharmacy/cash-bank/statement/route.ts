import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { parseCashBankSearchParams } from "@/lib/pharmacy-cash-bank-query";
import { loadCashBankStatement } from "@/lib/pharmacy-cash-bank-statement";
import { cached } from "@/lib/upstash";

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const parsed = parseCashBankSearchParams(req.nextUrl.searchParams);
  if (!parsed.success) {
    return NextResponse.json(
      { message: parsed.error.issues[0]?.message ?? "Invalid Cash & Bank statement query" },
      { status: 400 },
    );
  }

  try {
    const cacheKey = `cash-bank-stmt-v1:${req.nextUrl.searchParams.toString()}`;
    const { data, hit } = await cached("pharmacy", session.user.id, cacheKey, 60, () =>
      loadCashBankStatement(session.user.id, parsed.data),
    );
    return NextResponse.json(data, { headers: { "X-Cache": hit ? "HIT" : "MISS" } });
  } catch {
    return NextResponse.json(
      { message: "Unable to compute Cash & Bank Flow statement." },
      { status: 500 },
    );
  }
}
