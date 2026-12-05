import { companyKey, isMasterCompany } from "@/lib/pharmacy-company";
import { makeRowAccessor, normalizeCode, normalizeName } from "@/lib/text-normalize";

export interface CompanyEvidence { code: string | null; name: string | null; company: string; source: string }
export function productNameKey(value: unknown): string {
  // Keep strengths, packing, FOC and Myanmar characters; only normalize typography.
  return (normalizeName(value) ?? "").normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");
}
/** Explicit client confirmation; takes precedence over conflicting workbook rows. */
const confirmedProducts = [
  { code: "KLB-K00015-1S", name: "KALMECO 500MCG (10X10S) CAP-FOC", company: "mega" },
  { code: "LUP-R050852", name: "RCINEX KID NS (3X28 )TABLET", company: "mega" },
  { code: "UNP-P051212-G", name: "PM-MUG (UNIENZYME)", company: "mega" },
  { code: "RC036", name: "Ostonil Plus", company: "rcp" },
];
export function confirmedProductCompany(code: unknown, name: unknown): string | null {
  return confirmedProducts.find(p => normalizeCode(code) === p.code || productNameKey(name) === productNameKey(p.name))?.company ?? null;
}
export function isStockArtifact(code: unknown, name: unknown): boolean {
  const c = normalizeCode(code), n = normalizeName(name);
  return (c === "CODE" && n === "description") || (c === "TOTAL" && (!n || n === "total")) || c === "ITEMCODE";
}
export function companyEvidenceFromSheets(sheets: Array<{sheetName: string; rows: Record<string, unknown>[]}>, source: string): CompanyEvidence[] {
  return sheets.flatMap(sheet => sheet.rows.flatMap(row => {
    const get = makeRowAccessor(row);
    const code = normalizeCode(get("item code", "code"));
    const name = normalizeName(get("item name", "item description", "description"));
    if ((!code && !name) || isStockArtifact(code, name)) return [];
    const explicit = get("company name", "principal(supplier)", "principal", "category", "supplier name");
    const channel = /^(mega|mega sale)/i.test(sheet.sheetName.trim()) ? "Mega"
      : /^(zifam|ma ei)/i.test(sheet.sheetName.trim()) ? "Zifam" : null;
    const company = companyKey(channel ?? (explicit ? String(explicit) : ""));
    if (!isMasterCompany(company)) return [];
    return [{ code, name, company, source: `${source} / ${sheet.sheetName}` }];
  }));
}
export function createCompanyMatcher(evidence: CompanyEvidence[]) {
  const codes = new Map<string, CompanyEvidence[]>(), names = new Map<string, CompanyEvidence[]>();
  for (const e of evidence) {
    if (!isMasterCompany(e.company)) continue;
    if (e.code) { const k = normalizeCode(e.code)!; codes.set(k, [...(codes.get(k) ?? []), e]); }
    const n = productNameKey(e.name);
    if (n) names.set(n, [...(names.get(n) ?? []), e]);
  }
  return (product: { itemCode: string; itemName: string }) => {
    const confirmed = confirmedProductCompany(product.itemCode, product.itemName);
    if (confirmed) return { company: confirmed, status: "confirmed", method: "client confirmation", evidence: [] as CompanyEvidence[] };
    const byCode = codes.get(normalizeCode(product.itemCode)!) ?? [];
    const byName = names.get(productNameKey(product.itemName)) ?? [];
    const hits = [...byCode, ...byName];
    const companies = [...new Set(hits.map(e => companyKey(e.company)))];
    return { company: companies.length === 1 ? companies[0] : null,
      status: companies.length > 1 ? "conflict" : companies.length === 1 ? "matched" : "unresolved",
      method: byCode.length ? "item code" : "normalized name", evidence: hits };
  };
}
