-- @param {String} $7:company
-- @param {DateTime} $1:asOf
-- @param {String} $2:userId
-- @param {DateTime} $4:start
-- @param {DateTime} $5:end
-- @param {Boolean} $6:overall
-- Match Supplier Payables: currently open invoices issued in the selected period.
SELECT
  COALESCE(SUM(COALESCE(net_amount, amount, 0)), 0)::double precision AS outstanding,
  COALESCE(SUM(CASE WHEN status = 'overdue' OR due_date < $1
    THEN COALESCE(net_amount, amount, 0) ELSE 0 END), 0)::double precision AS overdue,
  COUNT(*)::bigint AS invoices
FROM purchase_invoice
WHERE user_id = $2 AND deleted_at IS NULL AND ($7='' OR (/* company-key:start Q09BTEVTQ0UoTlVMTElGKHRyaW0oY29tcGFueV9uYW1lKSwgJycpLCBzdXBwbGllcl9uYW1lKQ== */COALESCE(('{"nnmm":"nnmm","ninimyomyo":"nnmm","hetero":"nnmm","himalaya":"nnmm","ipca":"nnmm","glanmark":"nnmm","glenmark":"nnmm","alvor":"alvor","alvorhealthcare":"alvor","ashro":"ashro","biosys":"biosys","hero":"hero","drreddy":"hero","drreddys":"hero","usv":"hero","wockhardt":"hero","kcl":"kcl","emcure":"kcl","icon":"kcl","iconsun":"kcl","giantwave":"giant wave","htatthihapaing":"htat thiha paing","hthp":"htat thiha paing","knowledgehouse":"knowledge house","luckyday":"lucky day","maharloka":"maharloka","medizone":"medizone","surgeway":"medizone","mega":"mega","megaad":"mega","megabc":"mega","megasun":"mega","rcp":"rcp","royalcareplus":"rcp","roasis":"roasis","zifam":"zifam","nova":"zifam","zizawa":"zizawa","abc":"abc","incepta":"abc","inceptapharma":"abc","abcincepta":"abc","abcinceptapharma":"abc","sirius":"abc","abcsirius":"abc","vega":"abc","abcvega":"abc"}'::jsonb ->> regexp_replace(regexp_replace(lower(trim(COALESCE(COALESCE(NULLIF(trim(company_name), ''), supplier_name), ''))), '\s+', ' ', 'g'), '[^a-z0-9]', '', 'g')), NULLIF(regexp_replace(regexp_replace(lower(trim(COALESCE(COALESCE(NULLIF(trim(company_name), ''), supplier_name), ''))), '\s+', ' ', 'g'), '^(zifam([[:space:]_-].*)?|nova)$', 'zifam'), ''), 'unknown')/* company-key:end */)=$7)
  AND status = ANY($3::text[])
  AND ($6 OR (invoice_date >= $4 AND invoice_date < $5))
