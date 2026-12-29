import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { validDateOnly } from "@/lib/date-only";
import {
  buildFlowCategoryWhere,
  CASH_BANK_FLOW_CATEGORIES,
} from "@/lib/pharmacy-cash-bank-flow";

export const cashBankQuerySchema = z.object({
  tab: z.enum(["statement", "transactions", "reconciliation", "issues"]).default("transactions"),
  range: z.enum(["all", "month", "day", "week", "custom"]).default("all"),
  period: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  account: z.string().trim().max(200).optional(),
  company: z.string().trim().max(200).optional(),
  flowCategory: z.enum(CASH_BANK_FLOW_CATEGORIES).optional(),
  companies: z.string().trim().max(1500).optional(),
  customer: z.string().trim().max(200).optional(),
  q: z.string().trim().max(200).default(""),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type CashBankQueryInput = z.infer<typeof cashBankQuerySchema>;

function addDaysUtc(dateStr: string, days: number): Date {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function resolveCashBankDateBounds(input: CashBankQueryInput): { gte?: Date; lt?: Date; label: string } {
  if (input.range === "day" && input.from && validDateOnly(input.from)) {
    return {
      gte: new Date(`${input.from}T00:00:00.000Z`),
      lt: addDaysUtc(input.from, 1),
      label: input.from,
    };
  }
  if (input.range === "week" && input.from && validDateOnly(input.from)) {
    const start = new Date(`${input.from}T00:00:00.000Z`);
    const end = addDaysUtc(input.from, 7);
    return { gte: start, lt: end, label: `${input.from}_7d` };
  }
  if (input.range === "custom") {
    const gte = input.from && validDateOnly(input.from) ? new Date(`${input.from}T00:00:00.000Z`) : undefined;
    const lt = input.to && validDateOnly(input.to) ? addDaysUtc(input.to, 1) : undefined;
    return {
      ...(gte ? { gte } : {}),
      ...(lt ? { lt } : {}),
      label: [input.from || "start", input.to || "end"].join("_to_"),
    };
  }
  if (input.range === "month" && input.period) {
    return { label: input.period };
  }
  return { label: "all" };
}

export function resolveMonthlyPeriodWhere(
  input: CashBankQueryInput,
  bounds: { gte?: Date; lt?: Date },
): { period?: string | { gte?: string; lte?: string } } {
  if (input.range === "month" && input.period) {
    return { period: input.period };
  }
  if (bounds.gte || bounds.lt) {
    const startYm = bounds.gte ? bounds.gte.toISOString().slice(0, 7) : undefined;
    const endYm = bounds.lt
      ? new Date(bounds.lt.getTime() - 1).toISOString().slice(0, 7)
      : undefined;
    if (startYm && endYm && startYm === endYm) {
      return { period: startYm };
    }
    return {
      period: {
        ...(startYm ? { gte: startYm } : {}),
        ...(endYm ? { lte: endYm } : {}),
      },
    };
  }
  return {};
}

export function buildCashBankFilters(userId: string, input: CashBankQueryInput) {
  const bounds = resolveCashBankDateBounds(input);
  const periodFilter = input.range === "month" && input.period ? { period: input.period } : {};
  const monthlyPeriodFilter = resolveMonthlyPeriodWhere(input, bounds);
  const q = input.q.trim();
  const companiesList = input.companies
    ? input.companies.split(",").map((c) => c.trim()).filter(Boolean)
    : undefined;
  const flowWhere = buildFlowCategoryWhere(input.flowCategory, companiesList, input.customer);

  const entryWhere: Prisma.CashBankEntryWhereInput = {
    userId,
    deletedAt: null,
    ...periodFilter,
    ...(bounds.gte || bounds.lt
      ? { entryDate: { ...(bounds.gte ? { gte: bounds.gte } : {}), ...(bounds.lt ? { lt: bounds.lt } : {}) } }
      : {}),
    ...(input.account ? { accountRaw: input.account } : {}),
    ...(input.company ? { companyRaw: input.company } : {}),
    ...(flowWhere ? { AND: [flowWhere] } : {}),
    ...(q
      ? {
          OR: [
            { companyRaw: { contains: q, mode: "insensitive" } },
            { accountRaw: { contains: q, mode: "insensitive" } },
            { voucherNo: { contains: q, mode: "insensitive" } },
            { pharmacyName: { contains: q, mode: "insensitive" } },
            { customerName: { contains: q, mode: "insensitive" } },
            { remark: { contains: q, mode: "insensitive" } },
            { sourceFileName: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const reconWhere: Prisma.CashBankReconciliationWhereInput = {
    userId,
    deletedAt: null,
    ...monthlyPeriodFilter,
    ...(input.account ? { accountRaw: input.account } : {}),
    ...(q
      ? {
          OR: [
            { accountRaw: { contains: q, mode: "insensitive" } },
            { section: { contains: q, mode: "insensitive" } },
            { remark: { contains: q, mode: "insensitive" } },
            { sourceFileName: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const issueWhere: Prisma.CashBankImportIssueWhereInput = {
    userId,
    deletedAt: null,
    ...monthlyPeriodFilter,
    ...(q
      ? {
          OR: [
            { issueKind: { contains: q, mode: "insensitive" } },
            { message: { contains: q, mode: "insensitive" } },
            { sourceSheet: { contains: q, mode: "insensitive" } },
            { sourceFileName: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  return { entryWhere, reconWhere, issueWhere, scopeLabel: bounds.label };
}

export function parseCashBankSearchParams(params: URLSearchParams) {
  return cashBankQuerySchema.safeParse({
    tab: params.get("tab") ?? undefined,
    range: params.get("range") ?? undefined,
    period: params.get("period") || undefined,
    from: params.get("from") || undefined,
    to: params.get("to") || undefined,
    account: params.get("account") || undefined,
    company: params.get("company") || undefined,
    flowCategory: params.get("flowCategory") || undefined,
    companies: params.get("companies") || undefined,
    customer: params.get("customer") || undefined,
    q: params.get("q") ?? undefined,
    page: params.get("page") ?? undefined,
    limit: params.get("limit") ?? undefined,
  });
}
