"use client";

import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { pharmacyKeys } from "@/hooks/use-pharmacy";

const INITIAL_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 15_000;

/**
 * Live dashboard updates over Server-Sent Events (replaces sync-polling).
 * The server pushes `data-changed` when imports land or Telegram data is
 * processed; the client invalidates pharmacy queries and toasts.
 * On reconnect, passes `?since=<lastSeenAt>` so updates published while
 * disconnected are replayed without gaps.
 */
export function useLiveEvents(enabled = true) {
  const queryClient = useQueryClient();
  const toastShownAt = useRef(0);
  const lastSeenAt = useRef<number>(0);
  const retryDelay = useRef<number>(INITIAL_RETRY_DELAY_MS);

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof EventSource === "undefined") return;
    if (lastSeenAt.current === 0) {
      lastSeenAt.current = Date.now();
    }

    let disposed = false;
    let src: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = (isReconnect: boolean) => {
      if (disposed) return;
      const url = isReconnect ? `/api/events?since=${lastSeenAt.current}` : "/api/events";
      const next = new EventSource(url);
      src = next;

      next.onopen = () => {
        retryDelay.current = INITIAL_RETRY_DELAY_MS;
      };

      next.addEventListener("data-changed", (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data as string) as {
            scope?: string;
            at?: number;
          };
          if (typeof data.at === "number" && Number.isFinite(data.at) && data.at > lastSeenAt.current) {
            lastSeenAt.current = data.at;
          }
          if (data.scope && data.scope !== "pharmacy" && data.scope !== "commerce") return;
        } catch {
          return;
        }
        void queryClient.invalidateQueries({ queryKey: pharmacyKeys.all });
        const now = Date.now();
        if (now - toastShownAt.current > 10_000) {
          toastShownAt.current = now;
          toast.success("New data received — dashboard updated");
        }
      });

      next.onerror = () => {
        if (disposed) return;
        next.close();
        if (src === next) src = null;
        if (reconnectTimer !== null) {
          clearTimeout(reconnectTimer);
        }
        const delay = retryDelay.current;
        retryDelay.current = Math.min(delay * 2, MAX_RETRY_DELAY_MS);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connect(true);
        }, delay);
      };
    };

    connect(false);

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (src) {
        src.close();
        src = null;
      }
    };
  }, [enabled, queryClient]);
}
