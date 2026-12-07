/* eslint-disable @typescript-eslint/no-require-imports -- Read-only uploaded-data audit. */
const fs = require('fs');
require('@next/env').loadEnvConfig(process.cwd());
const { Pool } = require('pg');
const owner = process.argv.find(arg => arg.startsWith('--owner='))?.slice(8);
if (!owner) throw Error('Explicit owner required');
(async () => {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 1,
    connectionTimeoutMillis: 10000,
  });
  let db;
  try {
    db = await pool.connect();
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const report = { checkedAt: new Date().toISOString(), owner };
    const query = async sql => (await db.query(sql, [owner])).rows;
    report.sales = await query(
      `SELECT channel,to_char(sale_date,'YYYY-MM') AS "month",count(*)::int records,sum(amount)::float8 amount FROM sales_line WHERE user_id=$1 AND deleted_at IS NULL GROUP BY 1,2 ORDER BY 2,1`
    );
    report.ar = await query(
      `SELECT to_char(invoice_date,'YYYY-MM') AS "month",payment_status,count(*)::int records,sum(coalesce(net_amount,amount,0))::float8 amount FROM receivable WHERE user_id=$1 AND deleted_at IS NULL GROUP BY 1,2 ORDER BY 1,2`
    );
    report.arSources = await query(
      `SELECT source_file_name,source_sheet,count(*)::int records,count(*) FILTER(WHERE invoice_no='Not supplied')::int missing_invoice_numbers FROM receivable WHERE user_id=$1 AND deleted_at IS NULL GROUP BY 1,2`
    );
    report.imports = await query(
      `SELECT file_name,status,to_char(started_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') started_at,to_char(completed_at,'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') completed_at,created_count,updated_count,removed_count,restored_count,error_message,summaries FROM pharmacy_import_batch WHERE user_id=$1 ORDER BY started_at DESC LIMIT 40`
    );
    report.sources = {};
    for (const table of [
      'purchase_invoice',
      'purchase_order',
      'stock_snapshot',
      'stock_movement',
      'expiry_lot',
      'store_in_lot',
      'stock_return',
      'sales_line',
    ])
      report.sources[table] = await query(
        `SELECT source_file_name,count(*)::int records FROM ${table} WHERE user_id=$1 AND deleted_at IS NULL GROUP BY 1 ORDER BY 1`
      );
    report.stock = await query(
      `SELECT year,month,count(*)::int records,sum(amount)::float8 amount FROM stock_snapshot WHERE user_id=$1 AND deleted_at IS NULL GROUP BY 1,2 ORDER BY 1,2`
    );
    report.products = await query(
      `SELECT count(*)::int records,count(*) FILTER(WHERE nullif(trim(principal),'') IS NULL)::int unmapped,count(*) FILTER(WHERE min_qty IS NOT NULL OR max_qty IS NOT NULL)::int with_min_max FROM pharma_product WHERE user_id=$1 AND deleted_at IS NULL`
    );
    report.purchaseRows = await query(
      `SELECT id,import_key,company_name,supplier_name,invoice_number,to_char(invoice_date,'YYYY-MM-DD') invoice_day,amount,net_amount,status,credit_note,in_time_disc_amt,source_file_name,source_sheet FROM purchase_invoice WHERE user_id=$1 AND deleted_at IS NULL`
    );
    report.megaEvidence = await query(
      `SELECT ref_no,item_code,to_char(sale_date,'YYYY-MM-DD') sale_day,amount,sale_qty,foc_qty FROM sales_line WHERE user_id=$1 AND deleted_at IS NULL AND item_code='ML1-G023892' AND ref_no IN ('139026000940','139026001041','139026001255') ORDER BY ref_no,amount`
    );
    report.payableConflicts = await query(
      `SELECT company_name,to_char(invoice_date,'YYYY-MM-DD') invoice_day,amount,count(*)::int records,array_agg(invoice_number ORDER BY invoice_number) invoices,array_agg(source_sheet ORDER BY invoice_number) sheets FROM purchase_invoice WHERE user_id=$1 AND deleted_at IS NULL AND amount>0 GROUP BY 1,2,3 HAVING count(DISTINCT invoice_number)>1 ORDER BY amount DESC LIMIT 25`
    );
    await db.query('ROLLBACK');
    fs.mkdirSync('reports/current-upload-audit', { recursive: true });
    fs.writeFileSync('reports/current-upload-audit/database.json', JSON.stringify(report, null, 2));
    console.log(
      JSON.stringify(
        {
          checkedAt: report.checkedAt,
          sales: report.sales,
          arSources: report.arSources,
          products: report.products,
          payableConflicts: report.payableConflicts,
          megaEvidence: report.megaEvidence,
          imports: report.imports.map(({ file_name, status, error_message }) => ({
            file_name,
            status,
            error_message,
          })),
        },
        null,
        2
      )
    );
  } finally {
    if (db) db.release();
    await pool.end();
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
