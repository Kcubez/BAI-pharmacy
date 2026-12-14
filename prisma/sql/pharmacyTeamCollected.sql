-- @param {String} $4:company
-- @param {String} $1:userId
-- @param {DateTime} $2:start
-- @param {DateTime} $3:end
SELECT COALESCE(NULLIF(TRIM(salesperson), ''), 'Unknown') AS salesperson, COALESCE(SUM(COALESCE(net_amount,amount,0)), 0)::double precision AS collected,
          COUNT(*)::bigint AS "paidCount"
        FROM receivable
        WHERE user_id = $1 AND deleted_at IS NULL
          AND paid_date >= $2 AND paid_date < $3
          AND ($4='' OR /* company-key:start Y29tcGFueV9uYW1l */COALESCE(('{"nnmm":"nnmm","ninimyomyo":"nnmm","hetero":"nnmm","himalaya":"nnmm","ipca":"nnmm","glanmark":"nnmm","glenmark":"nnmm","alvor":"alvor","alvorhealthcare":"alvor","ashro":"ashro","biosys":"biosys","hero":"hero","drreddy":"hero","drreddys":"hero","usv":"hero","wockhardt":"hero","kcl":"kcl","emcure":"kcl","icon":"kcl","iconsun":"kcl","giantwave":"giant wave","htatthihapaing":"htat thiha paing","hthp":"htat thiha paing","knowledgehouse":"knowledge house","luckyday":"lucky day","maharloka":"maharloka","medizone":"medizone","surgeway":"medizone","mega":"mega","megaad":"mega","megabc":"mega","megasun":"mega","rcp":"rcp","royalcareplus":"rcp","roasis":"roasis","zifam":"zifam","nova":"zifam","zizawa":"zizawa","abc":"abc","incepta":"abc","inceptapharma":"abc","abcincepta":"abc","abcinceptapharma":"abc","sirius":"abc","abcsirius":"abc","vega":"abc","abcvega":"abc"}'::jsonb ->> regexp_replace(regexp_replace(lower(trim(COALESCE(company_name, ''))), '\s+', ' ', 'g'), '[^a-z0-9]', '', 'g')), NULLIF(regexp_replace(regexp_replace(lower(trim(COALESCE(company_name, ''))), '\s+', ' ', 'g'), '^(zifam([[:space:]_-].*)?|nova)$', 'zifam'), ''), 'unknown')/* company-key:end */=$4)
        GROUP BY COALESCE(NULLIF(TRIM(salesperson), ''), 'Unknown')
