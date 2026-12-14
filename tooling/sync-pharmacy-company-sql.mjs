import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const master = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/pharmacy-company-master.json'), 'utf8'));
const salesAliases = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/pharmacy-sales-company-aliases.json'), 'utf8'));
const salesFiles = new Set(['pharmacyCompanySales.sql', 'pharmacyMonthlySales.sql', 'pharmacyOverviewTotals.sql', 'pharmacySalesAnalysis.sql']);
const token = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
export const aliases = Object.fromEntries(master.flatMap(c => [c.key, ...c.aliases].map(alias => [token(alias), c.key])));
export function companySql(expression, sales = false) {
  const mapping = JSON.stringify(sales ? { ...aliases, ...salesAliases } : aliases).replaceAll("'", "''");
  const normalized = `regexp_replace(lower(trim(COALESCE(${expression}, ''))), '\\s+', ' ', 'g')`;
  return `COALESCE(('${mapping}'::jsonb ->> regexp_replace(${normalized}, '[^a-z0-9]', '', 'g')), NULLIF(regexp_replace(${normalized}, '^(zifam([[:space:]_-].*)?|nova)$', 'zifam'), ''), 'unknown')`;
}
function closing(sql, start) {
  let depth = 0, quoted = false;
  for (let i = start; i < sql.length; i++) {
    if (sql[i] === "'") { if (quoted && sql[i+1] === "'") { i++; continue; } quoted = !quoted; }
    if (quoted) continue;
    if (sql[i] === '(') depth++;
    if (sql[i] === ')' && --depth === 0) return i;
  }
  throw new Error('Unbalanced company expression');
}
const prefix = 'COALESCE(NULLIF(regexp_replace(regexp_replace(lower(trim(COALESCE(';
export function synchronize(sql, fileName) {
  const forSales = expr => salesFiles.has(fileName) && expr.startsWith("CASE WHEN upper(trim(s.channel))");
  // Markers keep future master updates deterministic. Initial conversion reads
  // the prior expression's first COALESCE argument with balanced SQL parentheses.
  const marker = /\/\* company-key:start ([\s\S]*?) \*\/[\s\S]*?\/\* company-key:end \*\//g;
  let hadMarkers = false;
  sql = sql.replace(marker, (_all, encoded) => {
    hadMarkers = true;
    const expr = Buffer.from(encoded, 'base64').toString().replace(
      /'\{"nnmm":"nnmm"[^']*\}'::jsonb/g,
      `'${JSON.stringify(aliases)}'::jsonb`,
    );
    return wrap(expr, forSales(expr));
  });
  if (hadMarkers) return sql;
  let cursor = 0;
  while (true) {
    const start = sql.indexOf(prefix, cursor);
    if (start < 0) break;
    const inner = start + prefix.length;
    const end = closing(sql, start + 'COALESCE'.length);
    let depth = 0, quoted = false, comma = -1;
    for (let i = inner; i <= end; i++) {
      if (sql[i] === "'") { if (quoted && sql[i+1] === "'") { i++; continue; } quoted = !quoted; }
      if (quoted) continue;
      if (sql[i] === '(') depth++;
      if (sql[i] === ')') depth--;
      if (sql[i] === ',' && depth === 0) { comma = i; break; }
    }
    if (comma < 0) throw new Error('Could not identify company input');
    let expr = sql.slice(inner, comma);
    // Source identity is confirmed by the client. This changes company scope
    // only: stored channel values/import keys and UI import labels are untouched.
    if (expr.startsWith("COALESCE(NULLIF(trim(s.principal), ''),")) expr = `CASE WHEN upper(trim(s.channel)) IN ('MAEI', 'ZIFAM') THEN 'Zifam' WHEN upper(trim(s.channel)) = 'MEGA' THEN 'Mega' ELSE ${expr} END`;
    const replacement = wrap(expr, forSales(expr));
    sql = sql.slice(0, start) + replacement + sql.slice(end+1);
    cursor = start + replacement.length;
  }
  return sql;
}
function wrap(expr, sales) { return `/* company-key:start ${Buffer.from(expr).toString('base64')} */${companySql(expr, sales)}/* company-key:end */`; }
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let changed = 0;
  for (const name of fs.readdirSync(path.join(root, 'prisma/sql')).filter(n => n.startsWith('pharmacy') && n.endsWith('.sql'))) {
    const file = path.join(root, 'prisma/sql', name), original = fs.readFileSync(file, 'utf8'), updated = synchronize(original, name);
    if (original !== updated) { changed++; if (process.argv.includes('--check')) throw new Error(`${name} is out of sync; run node tooling/sync-pharmacy-company-sql.mjs`); fs.writeFileSync(file, updated); }
  }
  console.log(`Company SQL mapping: ${changed} file(s) ${process.argv.includes('--check') ? 'need updates' : 'updated'}.`);
}
