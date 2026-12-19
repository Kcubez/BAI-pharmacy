import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";

/**
 * Upstash layer (optional — everything degrades to direct execution when the
 * env keys are absent, so local dev works with zero setup).
 *
 * 1. `cached()` — API response cache with per-user versioned keys.
 *    Bump the version on import to invalidate instantly.
 * 2. Event bus — Redis pub/sub in production (serverless instances don't
 *    share memory), in-memory fallback for local dev.
 * 3. Rate limiters — login + import brute-force protection.
 */

const URL = process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;

export const upstashEnabled = Boolean(URL && TOKEN);

let client: Redis | null = null;
export function upstash(): Redis | null {
  if (!upstashEnabled) return null;
  if (!client) client = new Redis({ url: URL as string, token: TOKEN as string });
  return client;
}

// ─── Cached fetch ────────────────────────────────────────────────────────────

const VERSION_PREFIX = "bai:ver";
const CACHE_REQUEST_TIMEOUT_MS = 150;
let cacheUnavailableUntil = 0;

type LocalCacheEntry = { expiresAt: number; data: unknown };
type LocalCacheStore = {
  entries: Map<string, LocalCacheEntry>;
  inFlight: Map<string, Promise<unknown>>;
  generations?: Map<string, number>;
};

// Development and single-instance deployments should not repeat expensive
// dashboard aggregates merely because Redis is intentionally unconfigured.
// This is deliberately process-local: it has no external service dependency,
// and production multi-instance deployments can still opt into Upstash.
const localCacheStore = globalThis as typeof globalThis & { __baiLocalCache?: LocalCacheStore };
const localCache = localCacheStore.__baiLocalCache ?? {
  entries: new Map<string, LocalCacheEntry>(),
  inFlight: new Map<string, Promise<unknown>>(),
};
if (!localCacheStore.__baiLocalCache) localCacheStore.__baiLocalCache = localCache;
const generations = localCache.generations ??= new Map<string, number>();

function localCacheKey(scope: string, userId: string, key: string) {
  return `${scope}:${userId}:${key}`;
}

/** Never let an optional remote cache delay a dashboard response. */
function cacheRequest<T>(operation: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Cache request timed out")),
      CACHE_REQUEST_TIMEOUT_MS,
    );
    operation.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

async function versionOf(scope: string, userId: string): Promise<number | null> {
  const r = upstash();
  if (!r) return 0;
  try {
    const v = await cacheRequest(r.get<number>(`${VERSION_PREFIX}:${scope}:${userId}`));
    return typeof v === "number" ? v : 0;
  } catch {
    return null;
  }
}

async function cachedLocally<T>(
  scope: string,
  userId: string,
  key: string,
  ttlSec: number,
  fetcher: () => Promise<T>,
): Promise<{ data: T; hit: boolean }> {
  const cacheKey = localCacheKey(scope, userId, key);
  const existing = localCache.entries.get(cacheKey);
  if (existing && existing.expiresAt > Date.now()) return { data: existing.data as T, hit: true };

  const pending = localCache.inFlight.get(cacheKey) as Promise<T> | undefined;
  if (pending) return { data: await pending, hit: true };

  const work = fetcher();
  const scopeKey = `${scope}:${userId}`;
  const generation = generations.get(scopeKey) ?? 0;
  localCache.inFlight.set(cacheKey, work);
  try {
    const data = await work;
    if ((generations.get(scopeKey) ?? 0) === generation) {
      // Bound process memory and remove expired entries during writes.
      for (const [key, entry] of localCache.entries) if (entry.expiresAt <= Date.now()) localCache.entries.delete(key);
      if (localCache.entries.size >= 500) localCache.entries.delete(localCache.entries.keys().next().value!);
      localCache.entries.set(cacheKey, { data, expiresAt: Date.now() + ttlSec * 1000 });
    }
    return { data, hit: false };
  } finally {
    if (localCache.inFlight.get(cacheKey) === work) localCache.inFlight.delete(cacheKey);
  }
}

export async function bumpCacheVersion(scope: string, userId: string): Promise<void> {
  const scopeKey = `${scope}:${userId}`;
  generations.set(scopeKey, (generations.get(scopeKey) ?? 0) + 1);
  const prefix = `${scope}:${userId}:`;
  for (const key of localCache.entries.keys()) {
    if (key.startsWith(prefix)) localCache.entries.delete(key);
  }
  for (const key of localCache.inFlight.keys()) if (key.startsWith(prefix)) localCache.inFlight.delete(key);
  const r = upstash();
  if (!r) return;
  await r.incr(`${VERSION_PREFIX}:${scope}:${userId}`);
}

/** Run `fetcher`, caching the JSON-serialisable result for `ttlSec`.
 *  Falls back to a bounded-lifetime, process-local cache when Redis is absent.
 *  Concurrent matching requests share one in-flight database calculation. */
export async function cached<T>(
  scope: string,
  userId: string,
  key: string,
  ttlSec: number,
  fetcher: () => Promise<T>,
): Promise<{ data: T; hit: boolean }> {
  const r = upstash();
  // Development has one process; imports invalidate its local cache directly.
  // Production retains remote version checks for cross-instance invalidation.
  if (!r || process.env.NODE_ENV === "development" || Date.now() < cacheUnavailableUntil) {
    return cachedLocally(scope, userId, key, ttlSec, fetcher);
  }

  const ver = await versionOf(scope, userId);
  if (ver === null) {
    cacheUnavailableUntil = Date.now() + 30_000;
    return cachedLocally(scope, userId, key, ttlSec, fetcher);
  }
  const cacheKey = `bai:cache:${scope}:${userId}:v${ver}:${key}`;
  try {
    const hit = await cacheRequest(r.get<T>(cacheKey));
    if (hit !== null && hit !== undefined) return { data: hit, hit: true };
  } catch {
    // Cache read failure must never break the request.
    cacheUnavailableUntil = Date.now() + 30_000;
    return cachedLocally(scope, userId, key, ttlSec, fetcher);
  }
  const data = await fetcher();
  try {
    await cacheRequest(r.set(cacheKey, data, { ex: ttlSec }));
  } catch {
    // ignore write failures
  }
  return { data, hit: false };
}

// ─── Event bus (SSE fan-out) ─────────────────────────────────────────────────

export interface BusEvent {
  id?: string;
  type: "data-changed";
  scope: string;
  at: number;
}

const EVENT_WINDOW_MS = 600_000;
const EVENT_KEY_PREFIX = "bai:events";

// Local-dev fallback: in-process subscribers (NOT shared across instances).
type Handler = (e: BusEvent) => void;
const localSubs = new Map<string, Set<Handler>>();

export async function publishEvent(userId: string, scope: string): Promise<void> {
  const at = Date.now();
  const event: BusEvent = {
    id: `${at}-${Math.random().toString(36).slice(2, 10)}`,
    type: "data-changed",
    scope,
    at,
  };
  const r = upstash();
  if (r) {
    // Non-destructive per-user sorted set so multiple open browser tabs all
    // receive the event independently via their own timestamp cursor.
    const key = `${EVENT_KEY_PREFIX}:${userId}`;
    try {
      await r.zadd(key, { score: at, member: JSON.stringify(event) });
      await r.zremrangebyscore(key, 0, at - EVENT_WINDOW_MS);
      await r.expire(key, Math.ceil(EVENT_WINDOW_MS / 1000));
    } catch {
      // fall through to local delivery attempt
    }
  }
  const subs = localSubs.get(userId);
  if (subs) for (const h of subs) h(event);
}

/** Read events published strictly after `sinceMs` without deleting them,
 *  so other open tabs for the same user also receive cross-instance events. */
export async function readEventsSince(userId: string, sinceMs: number): Promise<BusEvent[]> {
  const r = upstash();
  if (!r) return [];
  try {
    const raw = await r.zrange<unknown[]>(`${EVENT_KEY_PREFIX}:${userId}`, sinceMs + 1, Number.MAX_SAFE_INTEGER, {
      byScore: true,
    });
    const events: BusEvent[] = [];
    for (const item of raw) {
      try {
        const parsed = (typeof item === "string" ? JSON.parse(item) : item) as Partial<BusEvent>;
        if (parsed && parsed.type === "data-changed" && typeof parsed.scope === "string" && typeof parsed.at === "number") {
          events.push({
            id: typeof parsed.id === "string" ? parsed.id : undefined,
            type: "data-changed",
            scope: parsed.scope,
            at: parsed.at,
          });
        }
      } catch {
        // drop malformed entry
      }
    }
    return events;
  } catch {
    return [];
  }
}

export function subscribeLocal(userId: string, handler: Handler): () => void {
  let set = localSubs.get(userId);
  if (!set) {
    set = new Set();
    localSubs.set(userId, set);
  }
  set.add(handler);
  return () => {
    set?.delete(handler);
  };
}

// ─── Rate limiters ───────────────────────────────────────────────────────────

let loginLimiter: Ratelimit | null = null;
let importLimiter: Ratelimit | null = null;

function limiter(kind: "login" | "import"): Ratelimit | null {
  const r = upstash();
  if (!r) return null;
  if (kind === "login") {
    if (!loginLimiter) {
      loginLimiter = new Ratelimit({
        redis: r,
        limiter: Ratelimit.slidingWindow(10, "1 m"),
        prefix: "bai:rl:login",
      });
    }
    return loginLimiter;
  }
  if (!importLimiter) {
    importLimiter = new Ratelimit({
      redis: r,
      limiter: Ratelimit.slidingWindow(5, "1 m"),
      prefix: "bai:rl:import",
    });
  }
  return importLimiter;
}

export async function checkRateLimit(
  kind: "login" | "import",
  key: string,
): Promise<{ ok: boolean; resetMs?: number }> {
  const l = limiter(kind);
  if (!l) return { ok: true };
  try {
    const res = await l.limit(key);
    return { ok: res.success, resetMs: res.reset };
  } catch {
    return { ok: true };
  }
}
