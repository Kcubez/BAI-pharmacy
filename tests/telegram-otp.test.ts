// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  botFindFirst: vi.fn(),
  senderFindFirst: vi.fn(),
  senderUpdate: vi.fn(),
  senderUpdateMany: vi.fn(),
  senderDelete: vi.fn(),
  txUpdateMany: vi.fn(),
  txUpdate: vi.fn(),
  txDelete: vi.fn(),
  fetchSpy: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    botSettings: { findFirst: mocks.botFindFirst },
    telegramSender: {
      findFirst: mocks.senderFindFirst,
      update: mocks.senderUpdate,
      updateMany: mocks.senderUpdateMany,
      delete: mocks.senderDelete,
    },
    $transaction: async <T>(run: (tx: unknown) => Promise<T>) =>
      run({
        telegramSender: {
          updateMany: mocks.txUpdateMany,
          update: mocks.txUpdate,
          delete: mocks.txDelete,
        },
      }),
  },
}));

vi.mock("@/lib/email", () => ({ sendOTPEmail: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/upstash", () => ({ bumpCacheVersion: vi.fn(), publishEvent: vi.fn() }));

import { POST } from "@/app/api/telegram/webhook/route";

function webhookRequest(text: string) {
  return new NextRequest("http://localhost/api/telegram/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-telegram-bot-api-secret-token": "secret-token",
    },
    body: JSON.stringify({
      update_id: 1,
      message: {
        message_id: 10,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 999, type: "private" },
        from: { id: 12345, first_name: "Staff", username: "staff_user" },
        text,
      },
    }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", mocks.fetchSpy);
  mocks.fetchSpy.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
  mocks.botFindFirst.mockResolvedValue({
    userId: "owner-1",
    botToken: "bot-token",
    geminiApiKey: null,
    geminiModel: "gemini-3.1-flash-lite-preview",
  });
  mocks.senderUpdateMany.mockResolvedValue({ count: 1 });
  mocks.txUpdateMany.mockResolvedValue({ count: 1 });
  mocks.txUpdate.mockResolvedValue({});
  mocks.txDelete.mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it("increments otpFailedAttempts on a wrong 6-digit OTP", async () => {
  const expiresAt = new Date(Date.now() + 60_000);
  const sender = {
    id: "sender-1",
    email: "staff@example.com",
    isVerified: false,
    isAuthorized: false,
    activeReportType: "awaiting_otp",
    otpCode: "123456",
    otpExpiresAt: expiresAt,
    otpFailedAttempts: 2,
  };
  mocks.senderFindFirst.mockResolvedValueOnce(sender);
  mocks.senderUpdate.mockResolvedValueOnce(sender);

  const res = await POST(webhookRequest("000000"));
  expect(res.status).toBe(200);
  expect(mocks.senderUpdateMany).toHaveBeenCalledWith({
    where: expect.objectContaining({
      id: "sender-1",
      otpCode: "123456",
      otpFailedAttempts: { lt: 5 },
    }),
    data: { otpFailedAttempts: { increment: 1 } },
  });
  expect(mocks.txUpdateMany).not.toHaveBeenCalled();
});

it("locks out verification once otpFailedAttempts reaches 5 even with the right OTP", async () => {
  const expiresAt = new Date(Date.now() + 60_000);
  const sender = {
    id: "sender-1",
    email: "staff@example.com",
    isVerified: false,
    isAuthorized: false,
    activeReportType: "awaiting_otp",
    otpCode: "123456",
    otpExpiresAt: expiresAt,
    otpFailedAttempts: 5,
  };
  mocks.senderFindFirst.mockResolvedValueOnce(sender);
  mocks.senderUpdate.mockResolvedValueOnce(sender);

  const res = await POST(webhookRequest("123456"));
  expect(res.status).toBe(200);
  expect(mocks.senderUpdateMany).not.toHaveBeenCalled();
  expect(mocks.txUpdateMany).not.toHaveBeenCalled();
});

it("safely rejects a legacy row with null otpExpiresAt without calling updateMany", async () => {
  const sender = {
    id: "sender-1",
    email: "staff@example.com",
    isVerified: false,
    isAuthorized: false,
    activeReportType: "awaiting_otp",
    otpCode: "123456",
    otpExpiresAt: null,
    otpFailedAttempts: 0,
  };
  mocks.senderFindFirst.mockResolvedValueOnce(sender);
  mocks.senderUpdate.mockResolvedValueOnce(sender);

  const res = await POST(webhookRequest("654321"));
  expect(res.status).toBe(200);
  expect(mocks.senderUpdateMany).not.toHaveBeenCalled();
});

it("claims a valid OTP atomically, resets otpFailedAttempts, and blocks replay if already claimed", async () => {
  const expiresAt = new Date(Date.now() + 60_000);
  const sender = {
    id: "sender-1",
    email: "staff@example.com",
    isVerified: false,
    isAuthorized: false,
    activeReportType: "awaiting_otp",
    otpCode: "654321",
    otpExpiresAt: expiresAt,
    otpFailedAttempts: 2,
  };
  const preRegistered = {
    id: "placeholder-1",
    isAuthorized: true,
    allowedDepartments: ["sales"],
  };

  // First attempt: claim succeeds
  mocks.senderFindFirst.mockResolvedValueOnce(sender).mockResolvedValueOnce(preRegistered);
  mocks.senderUpdate.mockResolvedValueOnce(sender);
  mocks.txUpdateMany.mockResolvedValueOnce({ count: 1 });

  const first = await POST(webhookRequest("654321"));
  expect(first.status).toBe(200);
  expect(mocks.txUpdateMany).toHaveBeenCalledWith({
    where: expect.objectContaining({
      id: "sender-1",
      otpCode: "654321",
      otpFailedAttempts: { lt: 5 },
    }),
    data: { otpCode: null, otpExpiresAt: null, otpFailedAttempts: 0 },
  });
  expect(mocks.txUpdate).toHaveBeenCalledTimes(1);
  expect(mocks.txDelete).toHaveBeenCalledWith({ where: { id: "placeholder-1" } });

  // Concurrent replay: atomic claim returns count 0, no merge/delete runs
  mocks.senderFindFirst.mockResolvedValueOnce(sender).mockResolvedValueOnce(preRegistered);
  mocks.senderUpdate.mockResolvedValueOnce(sender);
  mocks.txUpdateMany.mockResolvedValueOnce({ count: 0 });

  const replay = await POST(webhookRequest("654321"));
  expect(replay.status).toBe(200);
  expect(mocks.txUpdate).toHaveBeenCalledTimes(1);
  expect(mocks.txDelete).toHaveBeenCalledTimes(1);
});
