"use client";
import { cn } from "@/lib/utils";
import { companyLabel, isMasterCompany } from "@/lib/pharmacy-company";
import { usePharmacyCompany } from "@/hooks/use-pharmacy-company";
import { Select, SelectTrigger, SelectContent, SelectItem, SelectGroup, SelectLabel } from "@/components/ui/select";
export function PharmacyCompanyFilter({ filter, className }: { filter: ReturnType<typeof usePharmacyCompany>; className?: string }) {
  const choices = filter.options.data?.companies ?? [];
  const mapped = choices.filter(c => c.mapped ?? isMasterCompany(c.value));
  const unmapped = choices.filter(c => !(c.mapped ?? isMasterCompany(c.value)));
  return <div className="min-w-0">
    <Select value={filter.company || "__all__"} onValueChange={value => filter.setCompany(value === "__all__" ? "" : value ?? "")}>
      <SelectTrigger aria-label="Company" className={cn("h-10 w-52 max-w-full rounded-lg border-border bg-card px-3 text-sm font-medium shadow-none data-[size=default]:h-10",className)}>{companyLabel(filter.company)}</SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className="max-h-80">
        <SelectItem value="__all__">All Companies</SelectItem>
        {filter.company && !choices.some(c => c.value === filter.company) && <SelectItem value={filter.company}>{companyLabel(filter.company)}</SelectItem>}
        {mapped.length > 0 && <SelectGroup><SelectLabel>Companies</SelectLabel>{mapped.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectGroup>}
        {unmapped.length > 0 && <SelectGroup><SelectLabel>Needs mapping</SelectLabel>{unmapped.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectGroup>}
      </SelectContent>
    </Select>
    {filter.options.isError && <button type="button" onClick={() => filter.options.refetch()} className="mt-1 block text-xs text-destructive underline">Retry loading companies</button>}
  </div>;
}
