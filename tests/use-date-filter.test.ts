import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDateFilter } from "@/hooks/use-date-filter";

const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  pathname: "/inventory",
  router: { replace: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => navigation.router,
  usePathname: () => navigation.pathname,
  useSearchParams: () => navigation.params,
}));

afterEach(cleanup);

beforeEach(() => {
  navigation.pathname = "/inventory";
  sessionStorage.clear();
  navigation.params = new URLSearchParams("period=month&year=2026&month=10");
});

describe("date-filter navigation", () => {
  it("does not start server navigation when inventory adds a tab or page", async () => {
    const { result, rerender } = renderHook(() => useDateFilter("inventory"));
    await waitFor(() => expect(result.current.isReady).toBe(true));
    for (const query of [
      "period=month&year=2026&month=10&inv-tab=expiring",
      "period=month&year=2026&month=10&inv-tab=expiring&inv-page=2",
    ]) {
      navigation.params = new URLSearchParams(query);
      rerender();
      expect(result.current.isReady).toBe(true);
      expect(navigation.router.replace).not.toHaveBeenCalled();
    }
  });

  it("normalizes invalid dates while preserving the selected inventory tab and page", () => {
    navigation.params = new URLSearchParams("period=month&year=2026&month=99&inv-tab=expiring&inv-page=2");
    renderHook(() => useDateFilter("inventory"));
    expect(navigation.router.replace).toHaveBeenCalledOnce();
    const url = new URL(navigation.router.replace.mock.calls[0][0], "http://localhost");
    expect(url.searchParams.get("month")).toBe("12");
    expect(url.searchParams.get("inv-tab")).toBe("expiring");
    expect(url.searchParams.get("inv-page")).toBe("2");
  });
});

it("repairs impossible or reversed custom dates and preserves the company", () => {
  navigation.params = new URLSearchParams("period=custom&from=2026-02-30&to=2026-02-10&company=zifam");
  const {result} = renderHook(()=>useDateFilter("overview"));
  expect(result.current.customFrom).not.toBe("2026-02-30");
  const url = new URL(navigation.router.replace.mock.calls[0][0],"http://localhost");
  expect(url.searchParams.get("company")).toBe("zifam");
});

it("invoice range changes preserve the independently selected as-of date", async()=>{
 navigation.params=new URLSearchParams("period=overall&asOf=2026-08-15&company=zifam&ar-page=3");
 const {result}=renderHook(()=>useDateFilter("ar"));
 await waitFor(()=>expect(result.current.isReady).toBe(true));
 result.current.updatePeriod({period:"custom",customFrom:"2026-08-01",customTo:"2026-08-31"});
 const url=new URL(navigation.router.replace.mock.calls.at(-1)![0],"http://localhost");
 expect(url.searchParams.get("asOf")).toBe("2026-08-15");
 expect(url.searchParams.get("company")).toBe("zifam");expect(url.searchParams.get("ar-page")).toBe("3");
});

it("preserves a cutoff committed after the router search snapshot",async()=>{
 navigation.params=new URLSearchParams("period=overall&company=zifam");
 window.history.replaceState(null,"","/inventory?period=overall&company=zifam&asOf=2026-08-31");
 const {result}=renderHook(()=>useDateFilter("ar"));
 await waitFor(()=>expect(result.current.isReady).toBe(true));
 result.current.updatePeriod({period:"month",year:2026,month:7});
 const url=new URL(navigation.router.replace.mock.calls.at(-1)![0],"http://localhost");
 expect(url.searchParams.get("asOf")).toBe("2026-08-31");
 window.history.replaceState(null,"","/");
});

it("uses native pharmacy navigation while preserving the independent cutoff",async()=>{
 navigation.pathname="/pharmacy/ar";
 navigation.params=new URLSearchParams("period=overall&company=zifam");
 window.history.replaceState(null,"","/pharmacy/ar?period=overall&company=zifam&asOf=2026-08-31");
 const {result}=renderHook(()=>useDateFilter("ar"));
 await waitFor(()=>expect(result.current.isReady).toBe(true));
 result.current.updatePeriod({period:"month",year:2026,month:7});
 const params=new URLSearchParams(window.location.search);
 expect(params.get("asOf")).toBe("2026-08-31");expect(params.get("month")).toBe("7");
 expect(navigation.router.replace).not.toHaveBeenCalled();
 window.history.replaceState(null,"","/");
});
