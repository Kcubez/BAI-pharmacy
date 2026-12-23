// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const mocks = vi.hoisted(() => ({ session: vi.fn(), count: vi.fn(), updateMany: vi.fn(), bump: vi.fn(), publish: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/lib/prisma", () => {
  const models = Object.fromEntries([
    "purchaseOrder", "purchaseInvoice", "salesLine", "receivable", "stockSnapshot", "stockMovement",
    "expiryLot", "stockReturn", "storeInLot", "supplier", "pharmaProduct",
    "cashBankEntry", "cashBankReconciliation", "cashBankImportIssue",
  ].map(key => [key, { count: mocks.count, updateMany: mocks.updateMany }]));
  const transaction = {
    ...models,
    purchasePayableSnapshot: { updateMany: mocks.updateMany },
    receivableSnapshot: { updateMany: mocks.updateMany },
  };
  return { prisma: { ...models, $transaction: (run: (tx: typeof transaction) => unknown) => run(transaction) } };
});
vi.mock("@/lib/upstash", () => ({ bumpCacheVersion: mocks.bump, publishEvent: mocks.publish }));
import { POST as restore } from "@/app/api/pharmacy/restore/route";
import { GET, DELETE } from "@/app/api/pharmacy/delete-all/route";
beforeEach(() => {
  mocks.session.mockResolvedValue({ user: { id: "owner", role: "user" } });
  mocks.count.mockResolvedValue(2);
  mocks.updateMany.mockResolvedValue({ count: 2 });
});
it("requires authentication for preview and reset", async () => {
  mocks.session.mockResolvedValue(null);
  for (const method of [GET, DELETE]) expect((await method(new NextRequest("http://localhost/api/pharmacy/delete-all?scope=all"))).status).toBe(401);
  expect(mocks.count).not.toHaveBeenCalled();
  expect(mocks.updateMany).not.toHaveBeenCalled();
});
it("previews all 14 record types, including masters and Cash & Bank, scoped to the current account", async () => {
  const result = await (await GET(new NextRequest("http://localhost/api/pharmacy/delete-all"))).json();
  expect(result).toMatchObject({ total: 28, counts: { products: 2, suppliers: 2, cashBankEntries: 2, cashBankReconciliations: 2, cashBankImportIssues: 2 } });
  expect(mocks.count).toHaveBeenCalledTimes(14);
  for (const [args] of mocks.count.mock.calls) expect(args.where).toEqual({ userId: "owner", deletedAt: null });
  expect(mocks.updateMany).not.toHaveBeenCalled();
});
it("rejects an all-data reset without its explicit confirmation", async () => {
  expect((await DELETE(new NextRequest("http://localhost/api/pharmacy/delete-all?scope=all", { method: "DELETE" }))).status).toBe(400);
  expect(mocks.updateMany).not.toHaveBeenCalled();
});
it("moves only the owner's active records to Trash, preserving product levels", async () => {
  const response = await DELETE(new NextRequest("http://localhost/api/pharmacy/delete-all?scope=all", { method: "DELETE", headers: { "x-pharmacy-confirmation": "RESET" } }));
  expect(await response.json()).toMatchObject({ success: true, total: 28, counts: { products: 2, suppliers: 2, cashBankEntries: 2 } });
  expect(mocks.updateMany).toHaveBeenCalledTimes(16);
  expect(mocks.updateMany).toHaveBeenCalledWith({
    where: { userId: "owner", deletedAt: null }, data: { deletedAt: expect.any(Date) },
  });
  for (const [args] of mocks.updateMany.mock.calls) {
    expect(args.where).toEqual({ userId: "owner", deletedAt: null });
    expect(args.data.deletedAt).toBeInstanceOf(Date);
    if ("deletedByUserId" in args.data) expect(args.data.deletedByUserId).toBe("owner");
    expect(args.data).not.toHaveProperty("minQty");
  }
  expect(mocks.bump).toHaveBeenCalledWith("pharmacy", "owner");
});

it("restricts pharmacy restore to administrators", async () => {
  const response = await restore(new NextRequest("http://localhost/api/pharmacy/restore", {
    method: "POST",
    body: JSON.stringify({ scope: "receivable" }),
  }));
  expect(response.status).toBe(403);
  expect(mocks.updateMany).not.toHaveBeenCalled();
});

it("supports scoped cash_bank reset and admin restore", async () => {
  const del = await DELETE(new NextRequest("http://localhost/api/pharmacy/delete-all?scope=cash_bank", { method: "DELETE" }));
  expect(await del.json()).toMatchObject({
    success: true,
    scope: "cash_bank",
    total: 6,
    counts: { cashBankEntries: 2, cashBankReconciliations: 2, cashBankImportIssues: 2 },
  });
  mocks.session.mockResolvedValue({ user: { id: "admin", role: "admin" } });
  const res = await restore(new NextRequest("http://localhost/api/pharmacy/restore", {
    method: "POST",
    body: JSON.stringify({ scope: "cash_bank" }),
  }));
  expect(await res.json()).toMatchObject({
    success: true,
    scope: "cash_bank",
    total: 6,
    counts: { cashBankEntries: 2, cashBankReconciliations: 2, cashBankImportIssues: 2 },
  });
});
