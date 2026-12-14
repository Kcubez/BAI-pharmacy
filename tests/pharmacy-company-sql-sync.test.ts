// @vitest-environment node
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import master from "@/lib/pharmacy-company-master.json";
it("keeps every SQL company expression synchronized with the shared master", () => {
  expect(execFileSync(process.execPath, ["tooling/sync-pharmacy-company-sql.mjs", "--check"], { encoding: "utf8" })).toContain("0 file(s)");
});
it("has no aliases assigned to conflicting companies", () => {
  const assignments = new Map<string, string>();
  for (const company of master) for (const alias of [company.key, ...company.aliases]) {
    const token = alias.toLowerCase().replace(/[^a-z0-9]/g, "");
    expect(assignments.get(token) ?? company.key).toBe(company.key);
    assignments.set(token, company.key);
  }
});

it("applies Sales-specific aliases and shares confirmed ABC aliases across reports", async () => {
  const { companyKey, salesCompanyKey } = await import("@/lib/pharmacy-company");
  for (const [name, parent] of [
    ["GLANMARK", "nnmm"], ["Glenmark", "nnmm"], ["Glamour", "nnmm"], ["Hetero", "nnmm"], ["Himalaya", "nnmm"], ["Emcure", "kcl"],
    ["Incepta Pharma", "abc"], ["Sirius", "abc"], ["Vega", "abc"], ["ABC Incepta", "abc"],
    ["ABC Sirius", "abc"], ["ABC Vega", "abc"], ["NOVA", "zifam"],
  ]) expect(salesCompanyKey(name)).toBe(parent);
  expect(companyKey("Emcure")).toBe("kcl");
  for (const alias of ["Incepta", "Incepta Pharma", "ABC Incepta", "ABC Incepta Pharma", "Sirius", "ABC Sirius", "Vega", "ABC Vega"]) {
    expect(companyKey(alias)).toBe("abc");
  }
});
