"use client";

import type { ReactNode } from "react";
import { DateRangePicker } from "@/components/date-range-picker";
import type { useDateFilter } from "@/hooks/use-date-filter";

export type DateFilter = ReturnType<typeof useDateFilter>;

export function PeriodFilterBar({ filter, action, isLoading = false, fullWidth = false }: { filter: DateFilter; action?: ReactNode; isLoading?: boolean; fullWidth?: boolean }) {
  const busy = !filter.isReady || filter.isPending || isLoading;
  return <div aria-busy={busy} className="flex min-w-0 flex-wrap items-center gap-2">
    <DateRangePicker period={filter.period} from={filter.dateFrom} to={filter.dateTo} onApply={filter.updatePeriod} disabled={busy} triggerClassName={fullWidth ? "w-full justify-between" : undefined} />
    {action}
  </div>;
}

/** Convert a date filter to the period key consumed by pharma query hooks
 *  ("overall" | "YYYY-MM" | "YYYY" | "YYYY-MM-DD" | "custom:from:to"). */
export function filterToPeriodKey(f: DateFilter): string {
  if (f.period === "overall") return "overall";
  if (f.period === "custom") return `custom:${f.customFrom}:${f.customTo}`;
  if (f.period === "day") {
    return `${f.year}-${String(f.month).padStart(2, "0")}-${String(f.day).padStart(2, "0")}`;
  }
  if (f.period === "year") return `${f.year}`;
  return `${f.year}-${String(f.month).padStart(2, "0")}`;
}
