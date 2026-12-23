import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { confirmCashBankImport, previewCashBankImport } from "@/lib/pharmacy-cash-bank";
import { ImportBusyError } from "@/lib/pharmacy-import-audit";
import { ImportSourceError } from "@/lib/pharmacy-source-policy";
import { bumpCacheVersion, checkRateLimit, publishEvent } from "@/lib/upstash";

const MAX_BYTES = 10 * 1024 * 1024;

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
  if (!(file instanceof File) || !/\.xlsx$/i.test(file.name) || file.size > MAX_BYTES) {
    return NextResponse.json({ message: "Choose an .xlsx Cash & Bank workbook up to 10 MB." }, { status: 400 });
  }

  const mode = form?.get("mode") === "confirm" ? "confirm" : "preview";
  const fileBuffer = Buffer.from(await file.arrayBuffer());

  try {
    if (mode === "preview") {
      const preview = await previewCashBankImport(userId, fileBuffer, file.name);
      return NextResponse.json({ saved: false, ...preview });
    }

    const token = String(form?.get("token") ?? "");
    const replaceMonth = form?.get("replaceMonth") === "true";
    if (!token) {
      return NextResponse.json({ message: "Preview the workbook before confirming import." }, { status: 400 });
    }

    const uploadedByName = session.user.name?.trim() || session.user.email || "Dashboard user";
    const { summaries, batchId } = await confirmCashBankImport(
      userId,
      fileBuffer,
      file.name,
      uploadedByName,
      token,
      replaceMonth,
    );

    await bumpCacheVersion("pharmacy", userId).catch(() => {});
    await publishEvent(userId, "pharmacy").catch(() => {
      console.warn("Cash & Bank import saved but live notification failed");
    });

    const created = summaries.reduce((s, x) => s + x.created, 0);
    const updated = summaries.reduce((s, x) => s + x.updated, 0);
    const skipped = summaries.reduce((s, x) => s + x.skipped, 0);
    return NextResponse.json({
      saved: true,
      batchId,
      created,
      updated,
      skipped,
      summaries,
    });
  } catch (error) {
    if (error instanceof ImportBusyError) {
      return NextResponse.json({ message: error.message }, { status: 409 });
    }
    if (error instanceof ImportSourceError) {
      const isStale = /changed since preview/i.test(error.message);
      return NextResponse.json({ message: error.message }, { status: isStale ? 409 : 400 });
    }
    return NextResponse.json({ message: "Unable to process Cash & Bank workbook." }, { status: 500 });
  }
}
