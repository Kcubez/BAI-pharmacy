import { bumpCacheVersion, checkRateLimit, publishEvent } from "@/lib/upstash";
import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { megaCustomers, parseMegaMapping } from "@/lib/mega-mapping";
import { parsePeriodParams, resolvePeriodRange } from "@/lib/period-range";
import { normalizeName } from "@/lib/text-normalize";

function sales(userId: string, saleDate?: { gte: Date; lt: Date }) {
  return prisma.salesLine.findMany({
    where: { userId, deletedAt: null, channel: "MEGA", saleDate },
    select: { saleDate: true, refNo: true, customerName: true },
    distinct: ["saleDate", "refNo", "customerName"],
    orderBy: [{ saleDate: "desc" }, { refNo: "asc" }, { customerName: "asc" }],
  });
}

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  const userId = session.user.id;
  const params = req.nextUrl.searchParams;
  const { start, end } = resolvePeriodRange(parsePeriodParams(params));
  const q = normalizeName(params.get("q"));
  const page = Math.max(1, parseInt(params.get("page") ?? "", 10) || 1);
  try {
    const [rows, names] = await Promise.all([
      sales(userId, { gte: start, lt: end }),
      prisma.megaCustomerMapping.findMany({ where: { userId } }),
    ]);
    const matches = megaCustomers(rows, names).filter(r => !q ||
      [r.customerName, r.originalName, r.voucherName, r.refNo].some(v => normalizeName(v)?.includes(q)));
    return NextResponse.json({ total: matches.length, rows: matches.slice((page - 1) * 10, page * 10) });
  } catch {
    return NextResponse.json({ message: "Unable to load Mega customers." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  const userId = session.user.id;
  const limit = await checkRateLimit("import", userId);
  if (!limit.ok) {
    return NextResponse.json({ message: "Too many imports. Please wait a minute and retry." }, { status: 429 });
  }
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !/\.xlsx$/i.test(file.name) || file.size > 4 * 1024 ** 2) {
    return NextResponse.json({ message: "Choose an .xlsx file up to 4 MB." }, { status: 400 });
  }
  let parsed;
  try {
    parsed = parseMegaMapping(XLSX.read(await file.arrayBuffer(), { type: "array" }));
  } catch {
    return NextResponse.json({ message: "Unable to read this workbook." }, { status: 400 });
  }
  const { mappings, invalid, conflicts, blank } = parsed;
  if (!mappings.length || mappings.length > 10000) {
    return NextResponse.json({ message: "Expected 1–10,000 valid Mega mappings. Check the headers and original names." }, { status: 400 });
  }
  try {
    const matched = new Set(megaCustomers(await sales(userId), mappings)
      .filter(r => r.originalName).map(r => r.date + "|" + r.refNo)).size;
    const saved = form?.get("mode") === "confirm";
    if (saved) {
      await prisma.$transaction([
        prisma.megaCustomerMapping.deleteMany({ where: { userId, invoiceKey: { in: mappings.map(m => m.invoiceKey) } } }),
        prisma.megaCustomerMapping.createMany({ data: mappings.map(m => ({ ...m, userId })) }),
      ]);
      await bumpCacheVersion("pharmacy", userId).catch(() => {});
      // A notification failure must not report a committed import as failed.
      await publishEvent(userId, "pharmacy").catch(() => {
        console.warn("Mega mapping saved but live notification failed");
      });
    }
    return NextResponse.json({ saved, matched, count: mappings.length, blank, invalid, conflicts });
  } catch {
    return NextResponse.json({ message: "Unable to process Mega mappings." }, { status: 500 });
  }
}
