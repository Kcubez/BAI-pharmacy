import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const invalidateQueries = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn() },
}));

import { useLiveEvents } from "@/hooks/use-live-events";

type Listener = (ev: MessageEvent) => void;

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  listeners = new Map<string, Set<Listener>>();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, cb: Listener) {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(cb);
    this.listeners.set(type, set);
  }

  emit(type: string, data: string) {
    const ev = { data } as MessageEvent;
    for (const cb of this.listeners.get(type) ?? []) cb(ev);
  }

  close() {
    this.closed = true;
  }
}

function Harness() {
  useLiveEvents(true);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(1_700_000_000_000));
  MockEventSource.instances = [];
  invalidateQueries.mockClear();
  vi.stubGlobal("EventSource", MockEventSource);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("reconnects with ?since=<lastSeenAt> after an error and invalidates on updates", () => {
  const { unmount } = render(<Harness />);
  expect(MockEventSource.instances).toHaveLength(1);
  expect(MockEventSource.instances[0].url).toBe("/api/events");

  const first = MockEventSource.instances[0];
  const eventAt = 1_700_000_005_000;
  act(() => {
    first.onopen?.();
    first.emit("data-changed", JSON.stringify({ scope: "pharmacy", at: eventAt }));
  });
  expect(invalidateQueries).toHaveBeenCalledTimes(1);

  act(() => {
    first.onerror?.();
  });
  expect(first.closed).toBe(true);

  act(() => {
    vi.advanceTimersByTime(1_000);
  });
  expect(MockEventSource.instances).toHaveLength(2);
  expect(MockEventSource.instances[1].url).toBe(`/api/events?since=${eventAt}`);

  unmount();
  expect(MockEventSource.instances[1].closed).toBe(true);
});

it("does not advance the reconnect cursor on ping heartbeats", () => {
  const { unmount } = render(<Harness />);
  const first = MockEventSource.instances[0];
  const eventAt = 1_700_000_005_000;

  act(() => {
    first.onopen?.();
    first.emit("data-changed", JSON.stringify({ scope: "pharmacy", at: eventAt }));
    first.emit("ping", String(1_700_000_099_000));
    first.onerror?.();
  });

  act(() => {
    vi.advanceTimersByTime(1_000);
  });

  expect(MockEventSource.instances).toHaveLength(2);
  expect(MockEventSource.instances[1].url).toBe(`/api/events?since=${eventAt}`);

  unmount();
});
