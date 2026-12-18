import { describe, expect, it } from "vitest";
import { pharmacyArAgingHref, pharmacyPayablesSnapshotHref } from "@/lib/pharmacy-links";

describe("pharmacyArAgingHref", () => {
  it("uses overall invoice scope with the overview as-of cutoff and company", () => {
    expect(pharmacyArAgingHref("", "2026-06-30")).toBe(
      "/pharmacy/ar?period=overall&asOf=2026-06-30&company=",
    );
    expect(pharmacyArAgingHref("zifam", "2026-08-31")).toBe(
      "/pharmacy/ar?period=overall&asOf=2026-08-31&company=zifam",
    );
  });

  it("omits asOf when not provided", () => {
    expect(pharmacyArAgingHref("mega")).toBe("/pharmacy/ar?period=overall&company=mega");
  });
});

it("opens Supplier Payables on the snapshot date and keeps the company", () => {
  expect(pharmacyPayablesSnapshotHref("zifam", "2026-08-31")).toBe(
    "/pharmacy/payables?period=overall&asOf=2026-08-31&company=zifam",
  );
});
