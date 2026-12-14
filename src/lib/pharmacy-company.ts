import { z } from "zod";
import master from "@/lib/pharmacy-company-master.json";
import salesAliases from "@/lib/pharmacy-sales-company-aliases.json";

export const aliasToken = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
const aliases = new Map(master.flatMap(company => [company.key, ...company.aliases].map(alias => [aliasToken(alias), company.key] as const)));
const labels = new Map(master.map(company => [company.key, company.label]));
const salesParents = new Map(Object.entries(salesAliases));
export const pharmacyCompanySchema = z.string().trim().max(200).transform(companyKey);
/** Main companies and supplier/sub-category aliases from the client master. */
export function companyKey(value: string | null | undefined): string {
  const name = (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  if (!name) return "";
  const mapped = aliases.get(aliasToken(name));
  if (mapped) return mapped;
  if (/^zifam(?:[\s_-]|$)/.test(name)) return "zifam";
  // Preserve unconfirmed names; never silently merge or discard their records.
  return name;
}
export function isMasterCompany(value: string): boolean { return labels.has(companyKey(value)); }
export function companyLabel(value: string): string {
  const key = companyKey(value);
  if (!key) return "All Companies";
  if (key === "unknown") return "Unknown";
  return labels.get(key) ?? key.replace(/\b\w/g, c => c.toUpperCase());
}


export function salesCompanyKey(value: string | null | undefined): string {
  const token = aliasToken(value ?? "");
  return salesParents.get(token) ?? companyKey(value);
}
