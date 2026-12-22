// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import * as XLSX from "xlsx";
import { GET, POST } from "@/app/api/pharmacy/mega-mapping/route";

const mocks = vi.hoisted(() => ({
  limit: vi.fn(), bump: vi.fn(), publish: vi.fn(), session: vi.fn(), sales: vi.fn(), names: vi.fn(), transaction: vi.fn(),
  remove: vi.fn(), insert: vi.fn(),
}));
vi.mock("@/lib/upstash", () => ({ checkRateLimit: mocks.limit, bumpCacheVersion: mocks.bump, publishEvent: mocks.publish }));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.limit.mockResolvedValue({ ok: true });
  mocks.bump.mockResolvedValue(undefined);
  mocks.publish.mockResolvedValue(undefined);
  mocks.session.mockResolvedValue({ user: { id: "owner" } });
  mocks.sales.mockResolvedValue([]);
});
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/lib/prisma", () => ({ prisma: {
  salesLine: { findMany: mocks.sales },
  megaCustomerMapping: { findMany: mocks.names, deleteMany: mocks.remove, createMany: mocks.insert },
  $transaction: mocks.transaction,
} }));

const url = "https://example.com/api/pharmacy/mega-mapping";
function upload(mode: string) {
  const w = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet([
    ["Order Date", "Customer Name", "Order No", "Original Name"],
    [46147, "Voucher", 123, "Clinic"],
  ]), "May");
  const body = new FormData();
  body.set("mode", mode);
  body.set("file", new File([XLSX.write(w, { type: "buffer", bookType: "xlsx" })], "credit.xlsx"));
  return new NextRequest(url, { method: "POST", body });
}

it("requires a session, previews without writes, then replaces only the owner's matching key", async () => {
  mocks.session.mockResolvedValueOnce(null);
  expect((await POST(upload("confirm"))).status).toBe(401);
  expect(mocks.limit).not.toHaveBeenCalled();
  mocks.session.mockResolvedValue({ user: { id: "owner" } });
  mocks.sales.mockResolvedValue([{ saleDate: new Date("2026-05-05"), refNo: "123", customerName: "Voucher" }]);
  expect(await (await POST(upload("preview"))).json()).toMatchObject({ matched: 1, saved: false });
  expect(mocks.bump).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  expect(mocks.remove).not.toHaveBeenCalled();
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(await (await POST(upload("confirm"))).json()).toMatchObject({ saved: true });
  expect(mocks.transaction).toHaveBeenCalledTimes(1);
  expect(mocks.bump).toHaveBeenCalledWith("pharmacy", "owner");
  expect(mocks.publish).toHaveBeenCalledWith("owner", "pharmacy");
  expect(mocks.remove).toHaveBeenCalledWith({ where: { userId: "owner", invoiceKey: { in: ["2026-05-05|123"] } } });
  const data = [{ userId: "owner", invoiceKey: "2026-05-05|123", voucherName: "Voucher", originalName: "Clinic" }];
  expect(mocks.insert).toHaveBeenCalledWith({ data });
  mocks.names.mockResolvedValue(data);
  const response = await GET(new NextRequest(url + "?period=month&year=2026&month=5&q=clinic"));
  expect(await response.json()).toMatchObject({ total: 1, rows: [{ originalName: "Clinic", customerName: "Voucher" }] });
  expect(mocks.names).toHaveBeenCalledWith({ where: { userId: "owner" } });
  expect(mocks.sales).toHaveBeenLastCalledWith(expect.objectContaining({ where: {
    userId: "owner", channel: "MEGA", deletedAt: null,
    saleDate: { gte: new Date("2026-05-01"), lt: new Date("2026-06-01") },
  } }));
});

it.each(["preview", "confirm"])("limits %s before reading sales", async mode => {
  mocks.limit.mockResolvedValue({ ok: false });
  expect((await POST(upload(mode))).status).toBe(429);
  expect(mocks.limit).toHaveBeenCalledWith("import", "owner");
  expect(mocks.sales).not.toHaveBeenCalled();
  expect(mocks.transaction).not.toHaveBeenCalled();
});

it("keeps database errors private and skips failed import notifications", async () => {
  mocks.transaction.mockRejectedValue(new Error("private database details"));
  const response = await POST(upload("confirm"));
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ message: "Unable to process Mega mappings." });
  expect(mocks.bump).not.toHaveBeenCalled();
  expect(mocks.publish).not.toHaveBeenCalled();
  mocks.names.mockRejectedValue(new Error("private database details"));
  const read = await GET(new NextRequest(url));
  expect(read.status).toBe(500);
  expect(await read.json()).toEqual({ message: "Unable to load Mega customers." });
});
