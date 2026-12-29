import { Prisma } from "@/generated/prisma/client";
import { companyWhere } from "@/lib/pharmacy-company-sql";
import { prisma } from "@/lib/prisma";

export interface OverviewCollectionSnapshotResult {
  collected: number;
  invoices: number;
  minPaidDate?: string | null;
  maxPaidDate?: string | null;
  collectionByBank: Array<{ bank: string | null; amount: number; invoices: number }>;
  monthly: Array<{ month: string; total: number }>;
}

export interface TeamCollectedRow {
  salesperson: string;
  collected: number;
  paidCount: number;
}

function snapshotPeriodsCte(userId: string) {
  return Prisma.sql`snapshot_periods AS (
    SELECT period, source_file, sheet_name, rows->'collections' AS collections
    FROM receivable_snapshot
    WHERE user_id = ${userId} AND deleted_at IS NULL
      AND jsonb_typeof(rows) = 'object'
      AND jsonb_typeof(rows->'collections') = 'array'
      AND EXISTS (SELECT 1 FROM receivable WHERE user_id = ${userId} AND deleted_at IS NULL)
  )`;
}

function combinedCollectionSelect(userId: string, start: Date, end: Date, company: string) {
  return Prisma.sql`SELECT
      (c->>'company_name')::text AS company_name,
      (c->>'bank')::text AS bank,
      (c->>'salesperson')::text AS salesperson,
      (c->>'paid_date')::timestamp AS paid_date,
      COALESCE((c->>'amount')::double precision, 0) AS amount,
      s.source_file AS source_file_name,
      s.sheet_name AS source_sheet
    FROM snapshot_periods s
    CROSS JOIN LATERAL jsonb_array_elements(s.collections) AS c
    WHERE (c->>'paid_date')::timestamp >= ${start}
      AND (c->>'paid_date')::timestamp < ${end}
      ${companyWhere(Prisma.sql`(c->>'company_name')::text`, company)}
    UNION ALL
    SELECT
      r.company_name,
      r.bank,
      r.salesperson,
      r.paid_date,
      COALESCE(r.net_amount, r.amount, 0)::double precision AS amount,
      r.source_file_name,
      r.source_sheet
    FROM receivable r
    WHERE r.user_id = ${userId} AND r.deleted_at IS NULL
      AND r.paid_date >= ${start} AND r.paid_date < ${end}
      ${companyWhere(Prisma.sql`r.company_name`, company)}
      AND NOT EXISTS (
        SELECT 1 FROM snapshot_periods s
        WHERE s.period = to_char(r.paid_date, 'YYYY-MM')
      )`;
}

/**
 * Single query returning deduplicated collections for CEO Overview (selected period + cashflow window).
 * Returns null when no receivable_snapshot has `collections` saved yet so callers fall back to live receivable.
 */
export async function readOverviewCollections(
  userId: string,
  start: Date,
  end: Date,
  cfFrom: Date,
  cfUntil: Date,
  company: string,
): Promise<OverviewCollectionSnapshotResult | null> {
  const [row] = await prisma.$queryRaw<Array<{
    snapshotCount: number;
    collected: number;
    invoices: number;
    minPaidDate: string | null;
    maxPaidDate: string | null;
    collectionByBank: Array<{ bank: string | null; amount: number; invoices: number }>;
    monthly: Array<{ month: string; total: number }>;
  }>>(Prisma.sql`WITH ${snapshotPeriodsCte(userId)},
    period_rows AS MATERIALIZED (${combinedCollectionSelect(userId, start, end, company)}),
    cashflow_rows AS MATERIALIZED (${combinedCollectionSelect(userId, cfFrom, cfUntil, company)})
    SELECT
      (SELECT count(*)::int FROM snapshot_periods) AS "snapshotCount",
      (SELECT COALESCE(sum(amount), 0)::double precision FROM period_rows) AS collected,
      (SELECT count(*)::int FROM period_rows) AS invoices,
      (SELECT to_char(MIN(paid_date), 'YYYY-MM-DD') FROM period_rows) AS "minPaidDate",
      (SELECT to_char(MAX(paid_date), 'YYYY-MM-DD') FROM period_rows) AS "maxPaidDate",
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('bank', bank, 'amount', amount, 'invoices', invoices))
        FROM (
          SELECT bank, COALESCE(sum(amount), 0)::double precision AS amount, count(*)::int AS invoices
          FROM period_rows GROUP BY bank
        ) b
      ), '[]'::jsonb) AS "collectionByBank",
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('month', month, 'total', total))
        FROM (
          SELECT to_char(paid_date, 'YYYY-MM') AS month, COALESCE(sum(amount), 0)::double precision AS total
          FROM cashflow_rows GROUP BY 1
        ) m
      ), '[]'::jsonb) AS monthly`);
  if (!row || !row.snapshotCount) return null;
  return {
    collected: Number(row.collected ?? 0),
    invoices: Number(row.invoices ?? 0),
    minPaidDate: row.minPaidDate ?? null,
    maxPaidDate: row.maxPaidDate ?? null,
    collectionByBank: Array.isArray(row.collectionByBank) ? row.collectionByBank : [],
    monthly: Array.isArray(row.monthly) ? row.monthly : [],
  };
}

/**
 * Deduplicated per-salesperson collections for Team KPI.
 * Returns null when no receivable_snapshot has `collections` saved yet.
 */
export async function readTeamCollected(
  userId: string,
  start: Date,
  end: Date,
  company: string,
): Promise<TeamCollectedRow[] | null> {
  const [row] = await prisma.$queryRaw<Array<{
    snapshotCount: number;
    rows: TeamCollectedRow[];
  }>>(Prisma.sql`WITH ${snapshotPeriodsCte(userId)},
    period_rows AS (${combinedCollectionSelect(userId, start, end, company)})
    SELECT
      (SELECT count(*)::int FROM snapshot_periods) AS "snapshotCount",
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'salesperson', salesperson,
          'collected', collected,
          'paidCount', "paidCount"
        ))
        FROM (
          SELECT COALESCE(NULLIF(TRIM(salesperson), ''), 'Unknown') AS salesperson,
            COALESCE(sum(amount), 0)::double precision AS collected,
            count(*)::int AS "paidCount"
          FROM period_rows
          GROUP BY COALESCE(NULLIF(TRIM(salesperson), ''), 'Unknown')
        ) t
      ), '[]'::jsonb) AS rows`);
  if (!row || !row.snapshotCount) return null;
  return Array.isArray(row.rows) ? row.rows : [];
}

/** Deduplicated collection provenance subquery for kpiSourcesQuery (metric = collection | comparison). */
export function collectionKpiSourcesSql(userId: string, start: Date, end: Date, company: string) {
  return Prisma.sql`SELECT 'collection'::text AS component, s.source_file AS source_file_name, s.sheet_name AS source_sheet,
      COALESCE((c->>'amount')::double precision, 0) AS amount, false AS unavailable, NULL::text AS stock_period
    FROM receivable_snapshot s
    CROSS JOIN LATERAL jsonb_array_elements(s.rows->'collections') AS c
    WHERE s.user_id = ${userId} AND s.deleted_at IS NULL
      AND jsonb_typeof(s.rows) = 'object'
      AND jsonb_typeof(s.rows->'collections') = 'array'
      AND EXISTS (SELECT 1 FROM receivable WHERE user_id = ${userId} AND deleted_at IS NULL)
      AND (c->>'paid_date')::timestamp >= ${start} AND (c->>'paid_date')::timestamp < ${end}
      ${companyWhere(Prisma.sql`(c->>'company_name')::text`, company)}
    UNION ALL
    SELECT 'collection'::text AS component, r.source_file_name, r.source_sheet,
      COALESCE(r.net_amount, r.amount, 0)::double precision AS amount, false AS unavailable, NULL::text AS stock_period
    FROM receivable r
    WHERE r.user_id = ${userId} AND r.deleted_at IS NULL
      AND r.paid_date >= ${start} AND r.paid_date < ${end}
      ${companyWhere(Prisma.sql`r.company_name`, company)}
      AND NOT EXISTS (
        SELECT 1 FROM receivable_snapshot s
        WHERE s.user_id = ${userId} AND s.deleted_at IS NULL
          AND s.period = to_char(r.paid_date, 'YYYY-MM')
          AND jsonb_typeof(s.rows) = 'object'
          AND jsonb_typeof(s.rows->'collections') = 'array'
      )`;
}
