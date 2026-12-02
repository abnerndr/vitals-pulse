-- T12 smoke seed (ids prefixed t12-); removed by t12-cleanup.sql
INSERT INTO projects (id, name, slug, description, "createdById", "createdAt", "updatedAt")
SELECT v.id, v.name, v.slug, v.descr, (SELECT id FROM users WHERE email = 'admin@example.com'), now(), now()
FROM (VALUES
  ('t12-p1','Loja Dashboard T12','loja-dashboard-t12','Loja virtual: home, produto e checkout'),
  ('t12-p2','Sem INP T12','sem-inp-t12',NULL),
  ('t12-p3','Vazio T12','vazio-t12',NULL),
  ('t12-p4','Sem Coletas T12','sem-coletas-t12',NULL)) v(id,name,slug,descr);
INSERT INTO monitored_items (id, "projectId", label, url, strategy, "cronExpression", "scheduleSummary", "isActive", "updatedAt")
SELECT v.id, v.pid, v.label, v.url, 'BOTH', '0 8 * * *', 'Diário às 08:00', false, now()
FROM (VALUES
  ('t12-i1','t12-p1','Home','https://example.com/t12/home'),
  ('t12-i2','t12-p1','Produto','https://example.com/t12/produto'),
  ('t12-i3','t12-p1','Checkout','https://example.com/t12/checkout'),
  ('t12-i4','t12-p2','Landing','https://example.com/t12/landing'),
  ('t12-i5','t12-p4','Contato','https://example.com/t12/contato')) v(id,pid,label,url);
-- one run per day, per item and strategy, 45 days; scores differ per item, improve over time
INSERT INTO pagespeed_runs (id, "itemId", "projectId", strategy, "triggerType", status,
  "performanceScore","accessibilityScore","bestPracticesScore","seoScore",
  "lcpMs","inpMs","cls","fcpMs","ttfbMs","tbtMs","speedIndexMs","executedAt")
SELECT 't12-r-' || i || '-' || s || '-' || d, 't12-i' || i, CASE WHEN i = 4 THEN 't12-p2' ELSE 't12-p1' END,
  s::"RunStrategy", 'CRON', 'SUCCESS',
  LEAST(100, GREATEST(0, (ARRAY[93, 68, 38, 80])[i] - (CASE WHEN s = 'MOBILE' THEN 10 ELSE 0 END) + (45 - d) / 6 + ((d * 7 + i) % 5) - 2)),
  (ARRAY[96, 88, 92, 90])[i], (ARRAY[100, 83, 79, 92])[i], (ARRAY[100, 92, 85, 90])[i],
  (ARRAY[1800, 3200, 5200, 2600])[i] + ((d * 37) % 300) - (CASE WHEN s = 'DESKTOP' THEN 400 ELSE 0 END),
  CASE WHEN i = 4 THEN NULL ELSE (ARRAY[150, 320, 650, 0])[i] + (d % 20) END,
  (ARRAY[0.04, 0.12, 0.31, 0.08])[i] + (d % 5) / 100.0,
  (ARRAY[1200, 2400, 3400, 1900])[i], (ARRAY[300, 900, 2000, 700])[i],
  (ARRAY[120, 350, 900, 450])[i], (ARRAY[2000, 3500, 5000, 3000])[i],
  now() - (d || ' days')::interval - interval '2 hours'
FROM generate_series(1,4) i, unnest(ARRAY['MOBILE','DESKTOP']) s, generate_series(0,44) d;
UPDATE monitored_items i SET "lastRunAt" = (SELECT max("executedAt") FROM pagespeed_runs r WHERE r."itemId" = i.id)
WHERE i.id LIKE 't12-%';
