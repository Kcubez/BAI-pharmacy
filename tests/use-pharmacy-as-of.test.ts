import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("next/navigation",()=>({useSearchParams:()=>new URLSearchParams(window.location.search)}));
import { usePharmacyAsOf } from "@/hooks/use-pharmacy-as-of";
afterEach(cleanup);
it("commits cutoff immediately, preserves independent range and company, resets paging",()=>{
 window.history.replaceState(null,"","/pharmacy/ar?period=custom&from=2026-06-01&to=2026-08-31&company=mega&ar-page=3");
 const {result}=renderHook(()=>usePharmacyAsOf());
 act(()=>result.current.setAsOf("2026-08-31"));
 expect(result.current.selectedAsOf).toBe("2026-08-31");
 const params=new URLSearchParams(window.location.search);
 expect(params.get("from")).toBe("2026-06-01");expect(params.get("to")).toBe("2026-08-31");expect(params.get("company")).toBe("mega");expect(params.has("ar-page")).toBe(false);
 act(()=>result.current.setAsOf("2026-07-31"));expect(result.current.selectedAsOf).toBe("2026-07-31");
 act(()=>{window.history.replaceState(null,"","/pharmacy/ar?asOf=2026-06-30");window.dispatchEvent(new PopStateEvent("popstate"));});
 expect(result.current.selectedAsOf).toBe("2026-06-30");
});
it("rejects incomplete, impossible and future dates without requesting another cutoff",()=>{
 window.history.replaceState(null,"","/pharmacy/ar?asOf=2026-08-31");
 const {result}=renderHook(()=>usePharmacyAsOf());
 for(const value of ["", "2026-02-30", "2026-08", "2999-01-01"]) act(()=>result.current.setAsOf(value));
 expect(result.current.selectedAsOf).toBe("2026-08-31");
});
