import { expect, it } from "vitest";
import { companyKey, companyLabel, pharmacyCompanySchema } from "@/lib/pharmacy-company";
it.each(["ZIFAM-ALARIS", "ZIFAM - GRACE", "ZIFAM_ERA", "ZIFAM", "nova", " NOVA "])("groups the approved Zifam division %s", value => {
  expect(companyKey(value)).toBe("zifam");
  expect(companyLabel(value)).toBe("Zifam");
});
it("keeps other names, Unknown, and All Companies separate", () => {
  expect(companyKey("  Other   Company ")).toBe("other company");
  expect(companyKey("ZifamOther")).toBe("zifamother");
  expect(companyKey("NNMM")).toBe(companyKey("Hetero"));
  expect(companyKey(null)).toBe("");
  expect(companyLabel("unknown")).toBe("Unknown");
  expect(companyLabel("")).toBe("All Companies");
});
it("validates filters without interpreting SQL-like text", () => {
  expect(pharmacyCompanySchema.safeParse("x".repeat(201)).success).toBe(false);
  expect(pharmacyCompanySchema.parse("  A'; DROP TABLE sales_line; -- ")).toBe("a'; drop table sales_line; --");
});

it.each([
  ["Glanmark", "nnmm", "Ni Ni Myo Myo"], ["Glenmark", "nnmm", "Ni Ni Myo Myo"], ["HIMALAYA", "nnmm", "Ni Ni Myo Myo"], ["IPCA", "nnmm", "Ni Ni Myo Myo"],
  ["Dr Reddy", "hero", "Hero"], ["Dr.Reddy", "hero", "Hero"], ["Dr.Reddy's", "hero", "Hero"], ["USV", "hero", "Hero"], ["Wockhardt", "hero", "Hero"],
  ["Emcure", "kcl", "KCL"], ["Icon(Sun)", "kcl", "KCL"], ["Surgeway", "medizone", "Medizone"],
  ["Royal Care Plus", "rcp", "RCP"], ["Luckyday", "lucky day", "Lucky Day"], ["Alvor Healthcare", "alvor", "Alvor"],
  ["MegaBC", "mega", "Mega"], ["MegaAD", "mega", "Mega"], ["MegaSun", "mega", "Mega"],
])("resolves the supplier alias %s to its main company", (alias, key, label) => {
  expect(companyKey(alias)).toBe(key);
  expect(companyLabel(alias)).toBe(label);
});
it("keeps unconfirmed names separate instead of silently assigning them", () => {
  expect(companyKey("EVER")).toBe("ever");
  expect(companyKey("GRACE ONCO")).toBe("grace onco");
  expect(companyKey("Vega")).not.toBe("mega");
});
