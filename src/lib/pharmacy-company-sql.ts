import { Prisma } from "@/generated/prisma/client";
import master from "@/lib/pharmacy-company-master.json";
import salesAliases from "@/lib/pharmacy-sales-company-aliases.json";
import { aliasToken } from "@/lib/pharmacy-company";

const aliases = Object.fromEntries(master.flatMap(c => [c.key, ...c.aliases].map(a => [aliasToken(a), c.key])));
const companyAliases = JSON.stringify(aliases);
const salesCompanyAliases = JSON.stringify({ ...aliases, ...salesAliases });
/** SQL equivalent of companyKey; values and user input remain bound parameters. */
export function companyKeySql(expression: Prisma.Sql, sales = false): Prisma.Sql {
  const name = Prisma.sql`regexp_replace(lower(trim(COALESCE(${expression}, ''))), '[[:space:]]+', ' ', 'g')`;
  return Prisma.sql`COALESCE((${sales ? salesCompanyAliases : companyAliases}::jsonb ->> regexp_replace(${name}, '[^a-z0-9]', '', 'g')),
    NULLIF(regexp_replace(${name}, '^(zifam([[:space:]_-].*)?|nova)$', 'zifam'), ''), 'unknown')`;
}
export function companyWhere(expression: Prisma.Sql, company: string, sales = false): Prisma.Sql {
  return company ? Prisma.sql`AND ${companyKeySql(expression, sales)} = ${company}` : Prisma.empty;
}
// Aliases are internal SQL identifiers, never request input.
export function salesCompanySql(alias = "s"): Prisma.Sql {
  const s = Prisma.raw(alias);
  return Prisma.sql`CASE WHEN upper(trim(${s}.channel)) IN ('MAEI','ZIFAM') THEN 'Zifam'
    WHEN upper(trim(${s}.channel))='MEGA' THEN 'Mega'
    ELSE COALESCE(NULLIF(trim(${s}.principal),''), (SELECT p.principal FROM pharma_product p
      WHERE p.user_id=${s}.user_id AND p.deleted_at IS NULL
        AND (p.id=${s}.product_id OR (${s}.product_id IS NULL AND p.item_code=${s}.item_code)) ORDER BY p.id LIMIT 1)) END`;
}
export function storeInCompanySql(): Prisma.Sql {
  // Only a single canonical company across exact-name matches is sufficient evidence.
  return Prisma.sql`COALESCE((SELECT CASE WHEN count(DISTINCT ${companyKeySql(Prisma.sql`p.principal`)})=1
      THEN min(${companyKeySql(Prisma.sql`p.principal`)}) END FROM pharma_product p
      WHERE p.user_id=l.user_id AND p.deleted_at IS NULL AND NULLIF(trim(p.principal),'') IS NOT NULL
        AND lower(trim(p.item_name))=lower(trim(l.item_name))), l.supplier_name)`;
}
