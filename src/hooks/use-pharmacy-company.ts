"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/lib/auth-client";
import { companyKey } from "@/lib/pharmacy-company";
import { pharmacyKeys } from "@/hooks/use-pharmacy";
const eventName = "pharmacy-company-changed";
function subscribe(listener: () => void) {
  window.addEventListener(eventName, listener);
  window.addEventListener("storage", listener);
  return () => { window.removeEventListener(eventName, listener); window.removeEventListener("storage", listener); };
}
function read(key: string | null) {
  if (!key) return null;
  try { return companyKey(sessionStorage.getItem(key)); } catch { return ""; }
}
function save(key: string, value: string) {
  try { sessionStorage.setItem(key, value); } catch { /* URL state works without storage. */ }
  window.dispatchEvent(new Event(eventName));
}
export function usePharmacyCompany() {
  const params = useSearchParams();
  const { data: session } = useSession();
  const urlCompany = params.get("company");
  const storageKey = session?.user.id ? `pharmacy:company:${session.user.id}` : null;
  const stored = useSyncExternalStore(subscribe, () => read(storageKey), () => null);
  const company = urlCompany !== null ? companyKey(urlCompany) : stored ?? "";
  useEffect(() => {
    if (storageKey && urlCompany !== null && read(storageKey) !== companyKey(urlCompany)) save(storageKey, companyKey(urlCompany));
  }, [storageKey, urlCompany]);
  const setCompany = useCallback((value: string) => {
    const next = companyKey(value);
    if (storageKey) save(storageKey, next);
    const query = new URLSearchParams(window.location.search);
    // Explicit empty value distinguishes All Companies from saved state.
    query.set("company", next);
    for (const key of ["ar-page", "ar-review-page", "inv-page", "ap-page", "ap-supplier-page"]) query.delete(key);
    window.history.replaceState(null, "", `${window.location.pathname}?${query}`);
  }, [storageKey]);
  const options = useQuery({
    queryKey: [...pharmacyKeys.all, "companies-v3", session?.user.id],
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/pharmacy/companies", { signal, cache: "no-store" });
      if (!res.ok) throw new Error("Could not load companies");
      return res.json() as Promise<{ companies: Array<{ value: string; label: string; mapped?: boolean }> }>;
    },
    enabled: Boolean(session?.user.id), staleTime: 60_000,
  });
  return { company, setCompany, options, isReady: urlCompany !== null || stored !== null };
}
