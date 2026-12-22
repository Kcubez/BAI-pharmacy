-- @param {String} $5:company
-- @param {String} $1:userId
-- @param {DateTime} $2:start
-- @param {DateTime} $3:end
-- @param {Int} $4:topN
-- @param {String} $6:customerAliases
WITH base AS MATERIALIZED (
        SELECT /* company-key:start Q0FTRSBXSEVOIHVwcGVyKHRyaW0ocy5jaGFubmVsKSkgSU4gKCdNQUVJJywgJ1pJRkFNJykgVEhFTiAnWmlmYW0nIFdIRU4gdXBwZXIodHJpbShzLmNoYW5uZWwpKSA9ICdNRUdBJyBUSEVOICdNZWdhJyBFTFNFIENPQUxFU0NFKE5VTExJRih0cmltKHMucHJpbmNpcGFsKSwgJycpLCAoU0VMRUNUIHAucHJpbmNpcGFsIEZST00gcGhhcm1hX3Byb2R1Y3QgcCBXSEVSRSBwLnVzZXJfaWQ9cy51c2VyX2lkIEFORCBwLmRlbGV0ZWRfYXQgSVMgTlVMTCBBTkQgKHAuaWQ9cy5wcm9kdWN0X2lkIE9SIChzLnByb2R1Y3RfaWQgSVMgTlVMTCBBTkQgcC5pdGVtX2NvZGU9cy5pdGVtX2NvZGUpKSBPUkRFUiBCWSBwLmlkIExJTUlUIDEpKSBFTkQ= */COALESCE(('{"nnmm":"nnmm","ninimyomyo":"nnmm","hetero":"nnmm","himalaya":"nnmm","ipca":"nnmm","glanmark":"nnmm","glenmark":"nnmm","alvor":"alvor","alvorhealthcare":"alvor","ashro":"ashro","biosys":"biosys","hero":"hero","drreddy":"hero","drreddys":"hero","usv":"hero","wockhardt":"hero","kcl":"kcl","emcure":"kcl","icon":"kcl","iconsun":"kcl","giantwave":"giant wave","htatthihapaing":"htat thiha paing","hthp":"htat thiha paing","knowledgehouse":"knowledge house","luckyday":"lucky day","maharloka":"maharloka","medizone":"medizone","surgeway":"medizone","mega":"mega","megaad":"mega","megabc":"mega","megasun":"mega","rcp":"rcp","royalcareplus":"rcp","roasis":"roasis","zifam":"zifam","nova":"zifam","zizawa":"zizawa","abc":"abc","incepta":"abc","inceptapharma":"abc","abcincepta":"abc","abcinceptapharma":"abc","sirius":"abc","abcsirius":"abc","vega":"abc","abcvega":"abc","glamour":"nnmm"}'::jsonb ->> regexp_replace(regexp_replace(lower(trim(COALESCE(CASE WHEN upper(trim(s.channel)) IN ('MAEI', 'ZIFAM') THEN 'Zifam' WHEN upper(trim(s.channel)) = 'MEGA' THEN 'Mega' ELSE COALESCE(NULLIF(trim(s.principal), ''), (SELECT p.principal FROM pharma_product p WHERE p.user_id=s.user_id AND p.deleted_at IS NULL AND (p.id=s.product_id OR (s.product_id IS NULL AND p.item_code=s.item_code)) ORDER BY p.id LIMIT 1)) END, ''))), '\s+', ' ', 'g'), '[^a-z0-9]', '', 'g')), NULLIF(regexp_replace(regexp_replace(lower(trim(COALESCE(CASE WHEN upper(trim(s.channel)) IN ('MAEI', 'ZIFAM') THEN 'Zifam' WHEN upper(trim(s.channel)) = 'MEGA' THEN 'Mega' ELSE COALESCE(NULLIF(trim(s.principal), ''), (SELECT p.principal FROM pharma_product p WHERE p.user_id=s.user_id AND p.deleted_at IS NULL AND (p.id=s.product_id OR (s.product_id IS NULL AND p.item_code=s.item_code)) ORDER BY p.id LIMIT 1)) END, ''))), '\s+', ' ', 'g'), '^(zifam([[:space:]_-].*)?|nova)$', 'zifam'), ''), 'unknown')/* company-key:end */ AS principal, item_code, item_name, customer_name, channel, sale_date, ref_no,
          COALESCE(amount, 0)::double precision AS amount,
          COALESCE(sale_qty, 0)::double precision AS qty,
          COALESCE(foc_qty, 0)::double precision AS foc,
          COALESCE(return_qty, 0)::double precision AS ret
        FROM sales_line s
        WHERE user_id = $1 AND deleted_at IS NULL
          AND sale_date >= $2 AND sale_date < $3
          AND ($5='' OR (/* company-key:start Q0FTRSBXSEVOIHVwcGVyKHRyaW0ocy5jaGFubmVsKSkgSU4gKCdNQUVJJywgJ1pJRkFNJykgVEhFTiAnWmlmYW0nIFdIRU4gdXBwZXIodHJpbShzLmNoYW5uZWwpKSA9ICdNRUdBJyBUSEVOICdNZWdhJyBFTFNFIENPQUxFU0NFKE5VTExJRih0cmltKHMucHJpbmNpcGFsKSwgJycpLCAoU0VMRUNUIHAucHJpbmNpcGFsIEZST00gcGhhcm1hX3Byb2R1Y3QgcCBXSEVSRSBwLnVzZXJfaWQ9cy51c2VyX2lkIEFORCBwLmRlbGV0ZWRfYXQgSVMgTlVMTCBBTkQgKHAuaWQ9cy5wcm9kdWN0X2lkIE9SIChzLnByb2R1Y3RfaWQgSVMgTlVMTCBBTkQgcC5pdGVtX2NvZGU9cy5pdGVtX2NvZGUpKSBPUkRFUiBCWSBwLmlkIExJTUlUIDEpKSBFTkQ= */COALESCE(('{"nnmm":"nnmm","ninimyomyo":"nnmm","hetero":"nnmm","himalaya":"nnmm","ipca":"nnmm","glanmark":"nnmm","glenmark":"nnmm","alvor":"alvor","alvorhealthcare":"alvor","ashro":"ashro","biosys":"biosys","hero":"hero","drreddy":"hero","drreddys":"hero","usv":"hero","wockhardt":"hero","kcl":"kcl","emcure":"kcl","icon":"kcl","iconsun":"kcl","giantwave":"giant wave","htatthihapaing":"htat thiha paing","hthp":"htat thiha paing","knowledgehouse":"knowledge house","luckyday":"lucky day","maharloka":"maharloka","medizone":"medizone","surgeway":"medizone","mega":"mega","megaad":"mega","megabc":"mega","megasun":"mega","rcp":"rcp","royalcareplus":"rcp","roasis":"roasis","zifam":"zifam","nova":"zifam","zizawa":"zizawa","abc":"abc","incepta":"abc","inceptapharma":"abc","abcincepta":"abc","abcinceptapharma":"abc","sirius":"abc","abcsirius":"abc","vega":"abc","abcvega":"abc","glamour":"nnmm"}'::jsonb ->> regexp_replace(regexp_replace(lower(trim(COALESCE(CASE WHEN upper(trim(s.channel)) IN ('MAEI', 'ZIFAM') THEN 'Zifam' WHEN upper(trim(s.channel)) = 'MEGA' THEN 'Mega' ELSE COALESCE(NULLIF(trim(s.principal), ''), (SELECT p.principal FROM pharma_product p WHERE p.user_id=s.user_id AND p.deleted_at IS NULL AND (p.id=s.product_id OR (s.product_id IS NULL AND p.item_code=s.item_code)) ORDER BY p.id LIMIT 1)) END, ''))), '\s+', ' ', 'g'), '[^a-z0-9]', '', 'g')), NULLIF(regexp_replace(regexp_replace(lower(trim(COALESCE(CASE WHEN upper(trim(s.channel)) IN ('MAEI', 'ZIFAM') THEN 'Zifam' WHEN upper(trim(s.channel)) = 'MEGA' THEN 'Mega' ELSE COALESCE(NULLIF(trim(s.principal), ''), (SELECT p.principal FROM pharma_product p WHERE p.user_id=s.user_id AND p.deleted_at IS NULL AND (p.id=s.product_id OR (s.product_id IS NULL AND p.item_code=s.item_code)) ORDER BY p.id LIMIT 1)) END, ''))), '\s+', ' ', 'g'), '^(zifam([[:space:]_-].*)?|nova)$', 'zifam'), ''), 'unknown')/* company-key:end */)=$5)
      ),
      company AS (
        SELECT COALESCE(NULLIF(TRIM(principal), ''), 'Unknown') AS key,
          SUM(amount)::double precision AS amount, SUM(qty)::double precision AS qty, COUNT(*)::bigint AS lines
        FROM base GROUP BY 1 ORDER BY amount DESC
      ),
      product AS (
        SELECT COALESCE(NULLIF(item_code, ''), NULLIF(item_name, ''), 'Unknown') AS key,
          MAX(item_name) AS name, SUM(amount)::double precision AS amount, SUM(qty)::double precision AS qty,
          SUM(foc)::double precision AS foc, SUM(ret)::double precision AS ret
        FROM base GROUP BY 1 ORDER BY amount DESC LIMIT $4
      ),
      customer AS (
        SELECT COALESCE(
          $6::jsonb ->> concat_ws('|', b.channel, b.sale_date::date::text, trim(b.ref_no), b.resolved_name),
          $6::jsonb ->> concat_ws('|', b.channel, b.sale_date::date::text, trim(b.ref_no), trim(COALESCE(b.customer_name, ''))),
          $6::jsonb ->> b.resolved_name,
          NULLIF(b.resolved_name, ''), 'Unknown'
        ) AS key,
          SUM(b.amount)::double precision AS amount, COUNT(*)::bigint AS lines,
          jsonb_agg(DISTINCT b.source_name) FILTER (WHERE b.source_name IS NOT NULL)::text AS source_names
        FROM (
          SELECT b.channel, b.sale_date, b.ref_no, b.customer_name, b.amount,
            CASE
              WHEN m.original_name IS NOT NULL AND (
                lower(regexp_replace(translate(trim(m.voucher_name), '၀၁၂၃၄၅၆၇၈၉', '0123456789'), '[[:space:]]+', ' ', 'g'))
                  = lower(regexp_replace(translate(trim(COALESCE(b.customer_name, '')), '၀၁၂၃၄၅၆၇၈၉', '0123456789'), '[[:space:]]+', ' ', 'g'))
                OR lower(regexp_replace(translate(trim(m.original_name), '၀၁၂၃၄၅၆၇၈၉', '0123456789'), '[[:space:]]+', ' ', 'g'))
                  = lower(regexp_replace(translate(trim(COALESCE(b.customer_name, '')), '၀၁၂၃၄၅၆၇၈၉', '0123456789'), '[[:space:]]+', ' ', 'g'))
              ) THEN trim(m.original_name)
              ELSE trim(COALESCE(b.customer_name, ''))
            END AS resolved_name,
            NULLIF(trim(b.customer_name), '') AS source_name
          FROM base b
          LEFT JOIN mega_customer_mapping m
            ON m.user_id = $1
            AND upper(trim(b.channel)) = 'MEGA'
            AND b.sale_date IS NOT NULL
            AND NULLIF(trim(b.ref_no), '') IS NOT NULL
            AND m.invoice_key = concat_ws('|', b.sale_date::date::text, trim(b.ref_no))
        ) b
        GROUP BY 1 ORDER BY amount DESC, key LIMIT $4
      ),
      channel AS (
        SELECT channel AS key, SUM(amount)::double precision AS amount, COUNT(*)::bigint AS lines
        FROM base GROUP BY 1 ORDER BY amount DESC
      ),
      trend AS (
        SELECT to_char(sale_date, 'YYYY-MM') AS month, SUM(amount)::double precision AS amount
        FROM base GROUP BY 1 ORDER BY 1
      )
      SELECT 'total'::text AS kind, NULL::text AS key, NULL::text AS name, NULL::text AS month,
        COALESCE(SUM(amount), 0)::double precision AS amount, COALESCE(SUM(qty), 0)::double precision AS qty,
        0::double precision AS foc, 0::double precision AS ret, COUNT(*)::bigint AS lines
      FROM base
      UNION ALL SELECT 'company', key, NULL, NULL, amount, qty, 0::double precision, 0::double precision, lines FROM company
      UNION ALL SELECT 'product', key, name, NULL, amount, qty, foc, ret, 0::bigint FROM product
      UNION ALL SELECT 'customer', key, source_names, NULL, amount, 0::double precision, 0::double precision, 0::double precision, lines FROM customer
      UNION ALL SELECT 'channel', key, NULL, NULL, amount, 0::double precision, 0::double precision, 0::double precision, lines FROM channel
      UNION ALL SELECT 'trend', NULL, NULL, month, amount, 0::double precision, 0::double precision, 0::double precision, 0::bigint FROM trend
