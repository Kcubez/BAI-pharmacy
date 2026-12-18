/** Build an AR Aging link matching CEO Overview's balance cutoff (all invoices <= asOf). */
export function pharmacyArAgingHref(company: string, asOf?: string): string {
  const params = new URLSearchParams({ period: "overall" });
  if (asOf) params.set("asOf", asOf);
  params.set("company", company);
  return `/pharmacy/ar?${params}`;
}

export function pharmacyPayablesSnapshotHref(company: string, asOf: string): string {
  return `/pharmacy/payables?${new URLSearchParams({ period: "overall", asOf, company })}`;
}
