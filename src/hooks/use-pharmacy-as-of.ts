"use client";

import { useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { validDateOnly } from "@/lib/date-only";

const changed = "pharmacy-asof-changed";
function subscribe(notify: () => void) {
  window.addEventListener(changed, notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener(changed, notify);
    window.removeEventListener("popstate", notify);
  };
}
const snapshot = () => new URLSearchParams(window.location.search).get("asOf") ?? "";
const serverSnapshot = () => null;

/** Separate report cutoff from the invoice-date range. */
export function usePharmacyAsOf(pageKeys: string[] = ["ar-page", "ar-review-page"]) {
  const params = useSearchParams();
  const liveValue = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const today = new Date().toISOString().slice(0, 10);
  const selectedAsOf = (liveValue ?? params.get("asOf")) || today;
  const setAsOf = (value: string) => {
    if (!validDateOnly(value) || value < "1900-01-01" || value > today) return;
    const next = new URLSearchParams(window.location.search);
    if (next.get("asOf") === value) return;
    next.set("asOf", value);
    for (const key of pageKeys) next.delete(key);
    window.history.replaceState(null, "", `${window.location.pathname}?${next}${window.location.hash}`);
    window.dispatchEvent(new Event(changed));
  };
  return { selectedAsOf, today, setAsOf };
}
