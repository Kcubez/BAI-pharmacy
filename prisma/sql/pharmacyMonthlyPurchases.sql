-- @param {String} $4:company
-- @param {String} $1:userId
-- @param {DateTime} $2:since
-- @param {DateTime} $3:until
SELECT to_char(invoice_date, 'YYYY-MM') AS month, COALESCE(SUM(COALESCE(net_amount, amount)), 0) AS total
          FROM purchase_invoice
          WHERE user_id = $1 AND deleted_at IS NULL AND ($4='' OR (/* company-key:start Q09BTEVTQ0UoTlVMTElGKHRyaW0oY29tcGFueV9uYW1lKSwgJycpLCBzdXBwbGllcl9uYW1lKQ== */COALESCE(('{"nnmm":"nnmm","ninimyomyo":"nnmm","glanmark":"nnmm","hetero":"nnmm","himalaya":"nnmm","ipca":"nnmm","alvor":"alvor","alvorhealthcare":"alvor","ashro":"ashro","biosys":"biosys","hero":"hero","drreddy":"hero","drreddys":"hero","usv":"hero","wockhardt":"hero","kcl":"kcl","emcure":"kcl","icon":"kcl","iconsun":"kcl","giantwave":"giant wave","htatthihapaing":"htat thiha paing","hthp":"htat thiha paing","knowledgehouse":"knowledge house","luckyday":"lucky day","maharloka":"maharloka","medizone":"medizone","surgeway":"medizone","mega":"mega","megaad":"mega","megabc":"mega","megasun":"mega","rcp":"rcp","royalcareplus":"rcp","roasis":"roasis","zifam":"zifam","nova":"zifam","zizawa":"zizawa","abc":"abc"}'::jsonb ->> regexp_replace(regexp_replace(lower(trim(COALESCE(COALESCE(NULLIF(trim(company_name), ''), supplier_name), ''))), '\s+', ' ', 'g'), '[^a-z0-9]', '', 'g')), NULLIF(regexp_replace(regexp_replace(lower(trim(COALESCE(COALESCE(NULLIF(trim(company_name), ''), supplier_name), ''))), '\s+', ' ', 'g'), '^(zifam([[:space:]_-].*)?|nova)$', 'zifam'), ''), 'unknown')/* company-key:end */)=$4) AND invoice_date >= $2 AND invoice_date < $3
          GROUP BY 1
