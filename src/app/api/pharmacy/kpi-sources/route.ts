import { readApSnapshot } from "@/lib/pharmacy-ap-snapshot";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readArSnapshot } from "@/lib/pharmacy-ar";
import { kpiSourcesQuery, parseKpiSourceParams, sourceScopeDescription } from "@/lib/pharmacy-kpi-sources";
import type { KpiSourceResult } from "@/lib/pharmacy-kpi-source-types";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req:NextRequest) {
  const session=await auth.api.getSession({headers:req.headers});
  if(!session) return NextResponse.json({message:"Unauthorized"},{status:401});
  let input;
  try { input=parseKpiSourceParams(req.nextUrl.searchParams); }
  catch { return NextResponse.json({message:"Invalid KPI source query"},{status:400}); }
  const snapshot=input.metric==="ar" ? await readArSnapshot(session.user.id,input.asOf) : null;
  const apSnapshot=input.metric==="ap" ? await readApSnapshot(session.user.id,input.asOf,true) : null;
  const [result]=await prisma.$queryRaw<KpiSourceResult[]>(kpiSourcesQuery(session.user.id,input,snapshot,apSnapshot));
  return NextResponse.json({...result,metric:input.metric,company:input.company,reportAt:input.reportAt.toISOString(),
    asOf:input.metric==="ap" && !apSnapshot ? input.reportAt.toISOString().slice(0,10) : input.asOf,
    description:sourceScopeDescription(input,snapshot ?? apSnapshot),period:input.period,
    from:input.start.toISOString().slice(0,10),to:new Date(input.end.getTime()-1).toISOString().slice(0,10),
    page:input.page,limit:input.limit}, {headers:{"Cache-Control":"private, no-store"}});
}
