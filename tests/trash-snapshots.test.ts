// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  arSnapFindMany: vi.fn(),
  arSnapCount: vi.fn(),
  arSnapFindFirst: vi.fn(),
  arSnapUpdateMany: vi.fn(),
  arSnapDeleteMany: vi.fn(),
  apSnapFindMany: vi.fn(),
  apSnapCount: vi.fn(),
  apSnapFindFirst: vi.fn(),
  apSnapUpdateMany: vi.fn(),
  apSnapDeleteMany: vi.fn(),
  salesFindMany: vi.fn(),
  salesUpdateMany: vi.fn(),
  rrFindMany: vi.fn(),
  rrFindFirst: vi.fn(),
  rrGroupBy: vi.fn(),
  rrUpsert: vi.fn(),
  rrUpdateMany: vi.fn(),
  bump: vi.fn().mockResolvedValue(undefined),
  publish: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: mocks.session } } }));
vi.mock("@/lib/upstash", () => ({ bumpCacheVersion: mocks.bump, publishEvent: mocks.publish }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    receivableSnapshot: {
      findMany: mocks.arSnapFindMany,
      count: mocks.arSnapCount,
      findFirst: mocks.arSnapFindFirst,
      updateMany: mocks.arSnapUpdateMany,
      deleteMany: mocks.arSnapDeleteMany,
    },
    purchasePayableSnapshot: {
      findMany: mocks.apSnapFindMany,
      count: mocks.apSnapCount,
      findFirst: mocks.apSnapFindFirst,
      updateMany: mocks.apSnapUpdateMany,
      deleteMany: mocks.apSnapDeleteMany,
    },
    salesLine: {
      findMany: mocks.salesFindMany,
      updateMany: mocks.salesUpdateMany,
    },
    restoreRequest: {
      findMany: mocks.rrFindMany,
      findFirst: mocks.rrFindFirst,
      groupBy: mocks.rrGroupBy,
      upsert: mocks.rrUpsert,
      updateMany: mocks.rrUpdateMany,
    },
  },
}));

import { DELETE, GET, POST } from "@/app/api/trash/route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rrFindMany.mockResolvedValue([]);
  mocks.rrGroupBy.mockResolvedValue([]);
  mocks.rrUpdateMany.mockResolvedValue({ count: 1 });
  mocks.arSnapUpdateMany.mockResolvedValue({ count: 1 });
  mocks.apSnapDeleteMany.mockResolvedValue({ count: 1 });
});

it("lists deleted AR snapshots in Trash and lets an owner request restore", async () => {
  mocks.session.mockResolvedValue({ user: { id: "owner-1", role: "user" } });
  mocks.arSnapFindMany.mockResolvedValue([
    {
      userId: "owner-1",
      period: "2026-06",
      sourceFile: "June_AR.xlsx",
      sheetName: "June",
      deletedAt: new Date("2026-12-17T10:00:00Z"),
    },
  ]);
  mocks.arSnapCount.mockResolvedValue(1);

  const listRes = await GET(new NextRequest("http://localhost/api/trash?type=pharma_ar_snapshot"));
  const listBody = await listRes.json();
  expect(listRes.status).toBe(200);
  expect(listBody.records).toHaveLength(1);
  expect(listBody.records[0]).toMatchObject({
    type: "pharma_ar_snapshot",
    id: "owner-1:2026-06",
    title: "AR Snapshot 2026-06",
    subtitle: "June_AR.xlsx · June",
  });

  mocks.arSnapFindFirst.mockResolvedValue({ period: "2026-06" });
  const reqRes = await POST(
    new NextRequest("http://localhost/api/trash", {
      method: "POST",
      body: JSON.stringify({ type: "pharma_ar_snapshot", id: "owner-1:2026-06", action: "request_restore" }),
    }),
  );
  expect(reqRes.status).toBe(200);
  expect(mocks.rrUpsert).toHaveBeenCalledWith(
    expect.objectContaining({
      create: expect.objectContaining({
        recordType: "pharma_ar_snapshot",
        recordId: "owner-1:2026-06",
        requestedByUserId: "owner-1",
      }),
    }),
  );
});

it("allows an admin to restore a requested AR snapshot and invalidates the owner's pharmacy cache", async () => {
  mocks.session.mockResolvedValue({ user: { id: "admin-1", role: "admin" } });
  mocks.arSnapFindFirst.mockResolvedValue(null);
  mocks.rrFindFirst.mockResolvedValue({ id: "req-1" });

  const res = await POST(
    new NextRequest("http://localhost/api/trash", {
      method: "POST",
      body: JSON.stringify({ type: "pharma_ar_snapshot", id: "owner-1:2026-06", action: "restore" }),
    }),
  );
  expect(res.status).toBe(200);
  expect(mocks.arSnapUpdateMany).toHaveBeenCalledWith({
    where: { OR: [{ userId: "owner-1", period: "2026-06" }], deletedAt: { not: null } },
    data: { deletedAt: null },
  });
  expect(mocks.bump).toHaveBeenCalledWith("pharmacy", "owner-1");
  expect(mocks.publish).toHaveBeenCalledWith("owner-1", "pharmacy");
});

it("permanently deletes an owned AP snapshot when confirmed", async () => {
  mocks.session.mockResolvedValue({ user: { id: "owner-1", role: "user" } });
  mocks.apSnapFindFirst.mockResolvedValue({ period: "2026-07" });

  const res = await DELETE(
    new NextRequest("http://localhost/api/trash", {
      method: "DELETE",
      body: JSON.stringify({
        type: "pharma_ap_snapshot",
        id: "owner-1:2026-07",
        confirmation: "PERMANENT DELETE",
      }),
    }),
  );
  expect(res.status).toBe(200);
  expect(mocks.apSnapDeleteMany).toHaveBeenCalledWith({
    where: { OR: [{ userId: "owner-1", period: "2026-07" }], deletedAt: { not: null } },
  });
});

it("chunks bulk restore_all into batches of 1000 IDs to avoid Postgres parameter limits", async () => {
  mocks.session.mockResolvedValue({ user: { id: "admin-1", role: "admin" } });
  const ids = Array.from({ length: 2300 }, (_, i) => ({ id: `sale-${i}` }));
  mocks.salesFindMany.mockResolvedValue(ids);
  mocks.salesUpdateMany.mockResolvedValue({ count: 1000 });

  const res = await POST(
    new NextRequest("http://localhost/api/trash", {
      method: "POST",
      body: JSON.stringify({ type: "pharma_sales", action: "restore_all" }),
    }),
  );
  expect(res.status).toBe(200);
  expect(mocks.salesUpdateMany).toHaveBeenCalledTimes(3);
  expect(mocks.salesUpdateMany.mock.calls[0][0].where.id.in).toHaveLength(1000);
  expect(mocks.salesUpdateMany.mock.calls[1][0].where.id.in).toHaveLength(1000);
  expect(mocks.salesUpdateMany.mock.calls[2][0].where.id.in).toHaveLength(300);
});

it("filters pending restore requests by deletedAt range during restore_all", async () => {
  mocks.session.mockResolvedValue({ user: { id: "admin-1", role: "admin" } });
  mocks.salesFindMany
    .mockResolvedValueOnce([]) // owned trashed sales in range
    .mockResolvedValueOnce([{ id: "sale-in-range" }]); // pending requests filtered by date
  mocks.rrFindMany.mockResolvedValueOnce([
    { recordId: "sale-in-range" },
    { recordId: "sale-out-of-range" },
  ]);
  mocks.salesUpdateMany.mockResolvedValueOnce({ count: 1 });

  const res = await POST(
    new NextRequest("http://localhost/api/trash", {
      method: "POST",
      body: JSON.stringify({
        type: "pharma_sales",
        action: "restore_all",
        dateFrom: "2026-11-01",
        dateTo: "2026-11-30",
      }),
    }),
  );
  expect(res.status).toBe(200);
  const expectedDeletedAt = {
    not: null,
    gte: new Date("2026-11-01T00:00:00.000Z"),
    lte: new Date("2026-11-30T23:59:59.999Z"),
  };
  expect(mocks.salesFindMany).toHaveBeenNthCalledWith(2, {
    where: {
      id: { in: ["sale-in-range", "sale-out-of-range"] },
      deletedAt: expectedDeletedAt,
    },
    select: { id: true },
  });
  expect(mocks.salesUpdateMany).toHaveBeenCalledTimes(1);
  expect(mocks.salesUpdateMany).toHaveBeenCalledWith({
    where: {
      id: { in: ["sale-in-range"] },
      deletedAt: expectedDeletedAt,
    },
    data: expect.any(Object),
  });
  expect(mocks.rrUpdateMany).toHaveBeenCalledTimes(1);
  expect(mocks.rrUpdateMany).toHaveBeenCalledWith({
    where: {
      recordType: "pharma_sales",
      recordId: { in: ["sale-in-range"] },
      status: "pending",
    },
    data: expect.objectContaining({ status: "approved" }),
  });
});
