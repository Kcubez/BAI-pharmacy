// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const store = new Map<string, Array<{ score: number; member: string }>>();
const redis = vi.hoisted(() => ({
  zadd: vi.fn(async (key: string, entry: { score: number; member: string }) => {
    const list = store.get(key) ?? [];
    list.push(entry);
    store.set(key, list);
    return 1;
  }),
  zremrangebyscore: vi.fn(async (key: string, min: number, max: number) => {
    const list = store.get(key) ?? [];
    store.set(key, list.filter((item) => item.score < min || item.score > max));
    return 0;
  }),
  expire: vi.fn(async () => 1),
  zrange: vi.fn(async (key: string, min: number, max: number) => {
    const list = store.get(key) ?? [];
    return list
      .filter((item) => item.score >= min && item.score <= max)
      .sort((a, b) => a.score - b.score)
      .map((item) => item.member);
  }),
}));

const authSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: authSession } } }));

vi.mock("@upstash/redis", () => ({
  Redis: class {
    zadd = redis.zadd;
    zremrangebyscore = redis.zremrangebyscore;
    expire = redis.expire;
    zrange = redis.zrange;
  },
}));

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  vi.resetModules();
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://events.test");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

it("delivers published events non-destructively so multiple tabs receive the same update", async () => {
  const { publishEvent, readEventsSince } = await import("@/lib/upstash");
  const tab1Cursor = Date.now() - 10;
  const tab2Cursor = Date.now() - 10;

  await publishEvent("owner-1", "pharmacy");

  const tab1Events = await readEventsSince("owner-1", tab1Cursor);
  const tab2Events = await readEventsSince("owner-1", tab2Cursor);

  expect(tab1Events).toHaveLength(1);
  expect(tab2Events).toHaveLength(1);
  expect(tab1Events[0].scope).toBe("pharmacy");
  expect(tab2Events[0].id).toBe(tab1Events[0].id);

  // Advancing cursor past the event avoids redelivery.
  const afterCursor = await readEventsSince("owner-1", tab1Events[0].at);
  expect(afterCursor).toHaveLength(0);
});

it("replays missed events on reconnect via ?since= and Last-Event-ID", async () => {
  const { NextRequest } = await import("next/server");
  authSession.mockResolvedValue({ user: { id: "owner-1", role: "user" } });

  const { publishEvent } = await import("@/lib/upstash");
  const { GET } = await import("@/app/api/events/route");

  const before = Date.now() - 50;
  await publishEvent("owner-1", "pharmacy");

  const readChunk = async (req: InstanceType<typeof NextRequest>, ac: AbortController) => {
    const res = await GET(req);
    expect(res.status).toBe(200);
    const reader = res.body!.getReader();
    const { value } = await reader.read();
    const text = new TextDecoder().decode(value);
    ac.abort();
    await reader.cancel().catch(() => {});
    return text;
  };

  const ac1 = new AbortController();
  const sinceText = await readChunk(
    new NextRequest(`http://localhost/api/events?since=${before}`, { signal: ac1.signal }),
    ac1,
  );
  expect(sinceText).toContain("event: data-changed");
  expect(sinceText).toContain('"scope":"pharmacy"');
  expect(sinceText).toMatch(/^id: \d+\n/m);

  const ac2 = new AbortController();
  const headerText = await readChunk(
    new NextRequest("http://localhost/api/events", {
      headers: { "last-event-id": String(before) },
      signal: ac2.signal,
    }),
    ac2,
  );
  expect(headerText).toContain("event: data-changed");
  expect(headerText).toContain('"scope":"pharmacy"');
  expect(headerText).toMatch(/^id: \d+\n/m);
});
