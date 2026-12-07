import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { importHistorySchema } from "@/lib/pharmacy-import-history";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  const parsed = importHistorySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ message: "Invalid import history query" }, { status: 400 });
  const { page, limit, batchId, q, kind } = parsed.data;
  if (batchId) {
    const batch = await prisma.pharmacyImportBatch.findFirst({ where: { id: batchId, userId: session.user.id } });
    if (!batch) return NextResponse.json({ message: "Import not found" }, { status: 404 });
    const where = { batchId, batch: { userId: session.user.id }, ...(kind === "all" ? {} : { kind }) };
    const [total, changes] = await Promise.all([
      prisma.pharmacyImportChange.count({ where }),
      prisma.pharmacyImportChange.findMany({ where, orderBy: [{ entity: "asc" }, { recordLabel: "asc" }, { recordId: "asc" }], skip: (page - 1) * limit, take: limit }),
    ]);
    return NextResponse.json({ batch, changes, total, page, limit }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const where = { userId: session.user.id, ...(q ? { fileName: { contains: q, mode: "insensitive" as const } } : {}) };
  const [total, batches] = await Promise.all([
    prisma.pharmacyImportBatch.count({ where }),
    prisma.pharmacyImportBatch.findMany({ where, orderBy: [{ startedAt: "desc" }, { id: "desc" }], skip: (page - 1) * limit, take: limit,
      // Full row snapshots are loaded only in the selected batch's paginated detail.
      omit: { summaries: true } }),
  ]);
  return NextResponse.json({ batches, total, page, limit }, { headers: { "Cache-Control": "private, no-store" } });
}
