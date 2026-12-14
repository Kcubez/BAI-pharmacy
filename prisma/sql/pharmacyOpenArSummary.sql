-- @param {String} $5:company
-- @param {DateTime} $1:asOf
-- @param {String} $2:userId
-- @param {Boolean} $4:historical
-- Exclusive cutoff for historical dates; current reporting uses its calendar date.
WITH reporting AS (
 SELECT CASE WHEN $4 THEN ($1::timestamp::date-1) ELSE $1::timestamp::date END AS as_of
), eligible AS (
 SELECT *, COALESCE(due_date::date,invoice_date::date+credit_terms) AS effective_due,
   (CASE WHEN net_amount IS NOT NULL THEN net_amount + CASE WHEN $4 AND return_date::date>as_of THEN COALESCE(return_amount,0) ELSE 0 END
     ELSE COALESCE(amount,0) - CASE WHEN return_date::date<=as_of THEN COALESCE(return_amount,0) ELSE 0 END END)::double precision AS effective_outstanding,
   (invoice_date IS NULL OR payment_status='partial' OR ($4 AND payment_status='paid' AND paid_date IS NULL)
    OR ($4 AND COALESCE(return_amount,0)<>0 AND (return_date IS NULL OR return_date::date<invoice_date::date OR (paid_date IS NOT NULL AND return_date::date>paid_date::date))) OR COALESCE(net_amount,amount) IS NULL) AS unavailable
 FROM receivable CROSS JOIN reporting
 WHERE user_id=$2 AND deleted_at IS NULL AND ($5='' OR /* company-key:start Y29tcGFueV9uYW1l */COALESCE(('{"nnmm":"nnmm","ninimyomyo":"nnmm","hetero":"nnmm","himalaya":"nnmm","ipca":"nnmm","glanmark":"nnmm","glenmark":"nnmm","alvor":"alvor","alvorhealthcare":"alvor","ashro":"ashro","biosys":"biosys","hero":"hero","drreddy":"hero","drreddys":"hero","usv":"hero","wockhardt":"hero","kcl":"kcl","emcure":"kcl","icon":"kcl","iconsun":"kcl","giantwave":"giant wave","htatthihapaing":"htat thiha paing","hthp":"htat thiha paing","knowledgehouse":"knowledge house","luckyday":"lucky day","maharloka":"maharloka","medizone":"medizone","surgeway":"medizone","mega":"mega","megaad":"mega","megabc":"mega","megasun":"mega","rcp":"rcp","royalcareplus":"rcp","roasis":"roasis","zifam":"zifam","nova":"zifam","zizawa":"zizawa","abc":"abc","incepta":"abc","inceptapharma":"abc","abcincepta":"abc","abcinceptapharma":"abc","sirius":"abc","abcsirius":"abc","vega":"abc","abcvega":"abc"}'::jsonb ->> regexp_replace(regexp_replace(lower(trim(COALESCE(company_name, ''))), '\s+', ' ', 'g'), '[^a-z0-9]', '', 'g')), NULLIF(regexp_replace(regexp_replace(lower(trim(COALESCE(company_name, ''))), '\s+', ' ', 'g'), '^(zifam([[:space:]_-].*)?|nova)$', 'zifam'), ''), 'unknown')/* company-key:end */=$5)
   AND (invoice_date::date<=as_of OR invoice_date IS NULL)
   AND (payment_status=ANY($3::text[]) OR payment_status='partial' OR (payment_status='return' AND $4 AND (return_date IS NULL OR return_date::date>as_of)) OR (payment_status='paid' AND (paid_date::date>as_of OR ($4 AND paid_date IS NULL))))
   AND (paid_date IS NULL OR paid_date::date>as_of OR payment_status='partial')
)
SELECT /* company-key:start Y29tcGFueV9uYW1l */COALESCE(('{"nnmm":"nnmm","ninimyomyo":"nnmm","hetero":"nnmm","himalaya":"nnmm","ipca":"nnmm","glanmark":"nnmm","glenmark":"nnmm","alvor":"alvor","alvorhealthcare":"alvor","ashro":"ashro","biosys":"biosys","hero":"hero","drreddy":"hero","drreddys":"hero","usv":"hero","wockhardt":"hero","kcl":"kcl","emcure":"kcl","icon":"kcl","iconsun":"kcl","giantwave":"giant wave","htatthihapaing":"htat thiha paing","hthp":"htat thiha paing","knowledgehouse":"knowledge house","luckyday":"lucky day","maharloka":"maharloka","medizone":"medizone","surgeway":"medizone","mega":"mega","megaad":"mega","megabc":"mega","megasun":"mega","rcp":"rcp","royalcareplus":"rcp","roasis":"roasis","zifam":"zifam","nova":"zifam","zizawa":"zizawa","abc":"abc","incepta":"abc","inceptapharma":"abc","abcincepta":"abc","abcinceptapharma":"abc","sirius":"abc","abcsirius":"abc","vega":"abc","abcvega":"abc"}'::jsonb ->> regexp_replace(regexp_replace(lower(trim(COALESCE(company_name, ''))), '\s+', ' ', 'g'), '[^a-z0-9]', '', 'g')), NULLIF(regexp_replace(regexp_replace(lower(trim(COALESCE(company_name, ''))), '\s+', ' ', 'g'), '^(zifam([[:space:]_-].*)?|nova)$', 'zifam'), ''), 'unknown')/* company-key:end */ AS company,
 COALESCE(sum(effective_outstanding) FILTER (WHERE NOT unavailable),0)::double precision AS outstanding,
 COALESCE(sum(effective_outstanding) FILTER (WHERE NOT unavailable AND effective_due<as_of),0)::double precision AS overdue,
 count(*) FILTER (WHERE NOT unavailable)::bigint AS invoices,
 count(*) FILTER (WHERE unavailable)::bigint AS unavailable
FROM eligible WHERE unavailable OR effective_outstanding<>0 GROUP BY 1
