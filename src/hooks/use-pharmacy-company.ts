"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "@/lib/auth-client";
import { companyKey, companyLabel, isMasterCompany, salesCompanyKey } from "@/lib/pharmacy-company";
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
export function usePharmacyCompany(scope: "default" | "sales" = "default") {
  const normalize = scope === "sales" ? salesCompanyKey : companyKey;
  const params = useSearchParams();
  const { data: session } = useSession();
  const urlCompany = params.get("company");
  const storageKey = session?.user.id ? `pharmacy:company:${session.user.id}` : null;
  const stored = useSyncExternalStore(subscribe, () => read(storageKey), () => null);
  const company = normalize(urlCompany ?? stored);
  useEffect(() => {
    if (storageKey && urlCompany !== null && read(storageKey) !== normalize(urlCompany)) save(storageKey, normalize(urlCompany));
  }, [storageKey, urlCompany, normalize]);
  const setCompany = useCallback((value: string) => {
    const next = normalize(value);
    if (storageKey) save(storageKey, next);
    const query = new URLSearchParams(window.location.search);
    // Explicit empty value distinguishes All Companies from saved state.
    query.set("company", next);
    for (const key of ["ar-page", "ar-review-page", "inv-page", "ap-page", "ap-supplier-page"]) query.delete(key);
    window.history.replaceState(null, "", `${window.location.pathname}?${query}`);
  }, [storageKey, normalize]);
  const options = useQuery({
    queryKey: [...pharmacyKeys.all, "companies-v6", session?.user.id],
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/pharmacy/companies", { signal, cache: "no-store" });
      if (!res.ok) throw new Error("Could not load companies");
      return res.json() as Promise<{ companies: Array<{ value: string; label: string; mapped?: boolean }> }>;
    },
    select: scope === "sales" ? data => ({
      companies: [...new Set(data.companies.map(option => salesCompanyKey(option.value)))]
        .map(value => ({ value, label: companyLabel(value), mapped: isMasterCompany(value) }))
        .sort((a, b) => Number(b.mapped) - Number(a.mapped) || a.label.localeCompare(b.label)),
    }) : undefined,
    enabled: Boolean(session?.user.id), staleTime: 60_000,
  });
  return { company, setCompany, options, isReady: urlCompany !== null || stored !== null };
}
