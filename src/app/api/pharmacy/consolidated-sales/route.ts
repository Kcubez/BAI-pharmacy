import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { confirmSales, previewSales } from "@/lib/consolidated-sales";
import { ImportBusyError } from "@/lib/pharmacy-import-audit";
import { ImportSourceError } from "@/lib/pharmacy-source-policy";
import { bumpCacheVersion, checkRateLimit, publishEvent } from "@/lib/upstash";

export const maxDuration = 180;

const channelMonth = z.string().regex(/^(MEGA|MAEI|ISTOCK):\d{4}-(0[1-9]|1[0-2])$/);
const selection = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  ids: z.array(channelMonth).min(1).max(9),
  upgrades: z.array(channelMonth).max(9),
});

export async function POST(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  const { id, name } = session.user;
  if (!(await checkRateLimit("import", id)).ok) {
    return NextResponse.json({ message: "Too many imports. Retry in a minute." }, { status: 429 });
  }
  const body = await req.formData().catch(() => null);
  const file = body?.get("file");
  if (!(file instanceof File) || !/\.xlsx$/i.test(file.name) || !file.size || file.size > 4 * 1024 ** 2) {
    return NextResponse.json({ message: "Choose an .xlsx file up to 4 MB." }, { status: 400 });
  }
  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (body?.get("mode") === "preview") return NextResponse.json(await previewSales(id, buffer));
    const parsed = selection.safeParse({ token: body?.get("token"), ids: body?.getAll("id"), upgrades: body?.getAll("upgrade") });
    if (!parsed.success || body?.get("mode") !== "confirm") {
      return NextResponse.json({ message: "Preview and select sales first." }, { status: 400 });
    }
    const result = await confirmSales(id, buffer, file.name, name, parsed.data.token, parsed.data.ids, parsed.data.upgrades);
    await bumpCacheVersion("pharmacy", id).catch(() => {});
    await publishEvent(id, "pharmacy").catch(() => {});
    return NextResponse.json({ batchId: result.batchId, created: result.summaries.reduce((sum,s) => sum+s.created,0) });
  } catch (e) {
    if (e instanceof ImportBusyError || e instanceof ImportSourceError) {
      return NextResponse.json({ message: e.message }, { status: 409 });
    }
    // Never log workbook cells, SQL parameters, or the raw exception message.
    const code = e instanceof Error && "code" in e && typeof e.code === "string" && /^P\d{4}$/.test(e.code)
      ? e.code : undefined;
    console.error("Consolidated sales import failed", {
      stage: body?.get("mode") === "preview" ? "preview" : "confirm",
      code, frames: e instanceof Error ? e.stack?.split("\n").filter(line => /^ +at /.test(line)).slice(0, 3) : undefined,
    });
    return NextResponse.json({ message: "Could not process sales. Check the workbook and preview again." }, { status: 500 });
  }
}
