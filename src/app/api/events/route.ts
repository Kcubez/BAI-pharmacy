import { auth } from "@/lib/auth";
import { readEventsSince, subscribeLocal, type BusEvent } from "@/lib/upstash";
import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";
// Hobby cap is 300s — stop just under it; EventSource reconnects silently.
export const maxDuration = 280;

// GET /api/events — Server-Sent Events stream for live dashboard updates.
// Auth via session cookie (Better Auth). Query: ?since=<ms epoch> for
// missed-event catch-up after reconnects.
export async function GET(req: NextRequest) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) {
    return new Response("Unauthorized", { status: 401 });
  }
  const userId = session.user.id;
  const rawCursor = Number(req.nextUrl.searchParams.get("since") ?? req.headers.get("last-event-id"));
  const hasCursor = Number.isFinite(rawCursor) && rawCursor > 0;
  let lastSeenAt = hasCursor ? Math.min(rawCursor, Date.now()) : Date.now();
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const deliveredIds = new Set<string>();

      const send = (data: string, event = "message", id?: string | number) => {
        if (closed) return;
        try {
          const idLine = id !== undefined ? `id: ${id}\n` : "";
          controller.enqueue(encoder.encode(`${idLine}event: ${event}\ndata: ${data}\n\n`));
        } catch {
          // client disconnected
        }
      };

      const onEvent = (e: BusEvent) => {
        const key = e.id ?? `${e.at}:${e.scope}`;
        if (deliveredIds.has(key)) return;
        deliveredIds.add(key);
        if (deliveredIds.size > 200) {
          const first = deliveredIds.values().next().value;
          if (first) deliveredIds.delete(first);
        }
        if (e.at > lastSeenAt) lastSeenAt = e.at;
        send(JSON.stringify(e), "data-changed", e.at);
      };

      // Local subscribers (dev / same-instance delivery).
      const unsubLocal = subscribeLocal(userId, onEvent);

      // Non-destructive Redis poll (production — instances don't share memory,
      // and multiple tabs for the same user each keep their own cursor).
      const pollEvents = async () => {
        if (closed) return;
        const events = await readEventsSince(userId, lastSeenAt);
        for (const event of events) {
          onEvent(event);
        }
      };

      // Heartbeat keeps proxies/load-balancers from idling the stream out.
      // Each tick also reads any cross-instance events published since lastSeenAt.
      const heartbeat = setInterval(() => {
        send("ping", "ping");
        void pollEvents();
      }, 25_000);

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        clearTimeout(cap);
        unsubLocal();
        try {
          controller.close();
        } catch {
          // already closed
        }
      };

      // Hard stop under the Hobby 300s cap — client reconnects silently.
      const cap = setTimeout(cleanup, 280_000);
      req.signal.addEventListener("abort", cleanup);

      // Catch up on anything published since `?since=` or `Last-Event-ID`.
      if (hasCursor) {
        await pollEvents();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
