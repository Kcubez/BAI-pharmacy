// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/pharmacy/consolidated-sales/route";
import { ImportSourceError } from "@/lib/pharmacy-source-policy";

const m = vi.hoisted(() => ({
  session: vi.fn(), limit: vi.fn(), preview: vi.fn(), confirm: vi.fn(), bump: vi.fn(), publish: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: m.session } } }));
vi.mock("@/lib/upstash", () => ({ checkRateLimit: m.limit, bumpCacheVersion: m.bump, publishEvent: m.publish }));
vi.mock("@/lib/consolidated-sales", () => ({ previewSales: m.preview, confirmSales: m.confirm }));
vi.mock("@/lib/pharmacy-import-audit", () => ({ ImportBusyError: class extends Error {} }));

const token = "a".repeat(64);
const id = "MEGA:2026-11";
function request(mode = "preview", selection = false) {
  const body = new FormData();
  body.set("file", new File(["data"], "private.xlsx"));
  body.set("mode", mode);
  if (selection) {
    body.set("token", token);
    body.set("id", id);
    body.set("upgrade", id);
  }
  return new NextRequest("https://example.com/api/pharmacy/consolidated-sales", { method: "POST", body });
}
beforeEach(() => {
  vi.resetAllMocks();
  m.session.mockResolvedValue({ user: { id: "owner", name: "Owner" } });
  m.limit.mockResolvedValue({ ok: true });
  m.bump.mockResolvedValue(undefined);
  m.publish.mockResolvedValue(undefined);
});

it("rejects anonymous uploads before rate limiting", async () => {
  m.session.mockResolvedValue(null);
  expect((await POST(request())).status).toBe(401);
  expect(m.limit).not.toHaveBeenCalled();
});
it("rate limits before parsing", async () => {
  m.limit.mockResolvedValue({ ok: false });
  expect((await POST(request())).status).toBe(429);
  expect(m.preview).not.toHaveBeenCalled();
});
it("requires a selection and preview token", async () => {
  expect((await POST(request("confirm"))).status).toBe(400);
  expect(m.confirm).not.toHaveBeenCalled();
});
it("returns a conflict without triggering refresh", async () => {
  m.confirm.mockRejectedValue(new ImportSourceError("Preview again"));
  expect((await POST(request("confirm", true))).status).toBe(409);
  expect(m.bump).not.toHaveBeenCalled();
  expect(m.publish).not.toHaveBeenCalled();
});
it("logs diagnostic metadata without raw error details", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    m.preview.mockRejectedValue(Object.assign(new Error("private invoice"), { code: "P2021" }));
    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private invoice");
    expect(log).toHaveBeenCalledWith("Consolidated sales import failed", expect.objectContaining({ stage: "preview", code: "P2021" }));
    expect(JSON.stringify(log.mock.calls)).not.toContain("private invoice");
  } finally { log.mockRestore(); }
});
it("previews without writing and forwards channel approvals on confirm", async () => {
  m.preview.mockResolvedValue({ token, rows: [] });
  expect(await (await POST(request())).json()).toEqual({ token, rows: [] });
  expect(m.confirm).not.toHaveBeenCalled();
  m.confirm.mockResolvedValue({ batchId: "batch", summaries: [{ created: 3 }] });
  expect(await (await POST(request("confirm", true))).json()).toEqual({ batchId: "batch", created: 3 });
  expect(m.confirm).toHaveBeenCalledWith("owner", Buffer.from("data"), "private.xlsx", "Owner", token, [id], [id]);
  expect(m.bump).toHaveBeenCalledWith("pharmacy", "owner");
  expect(m.publish).toHaveBeenCalledWith("owner", "pharmacy");
});
