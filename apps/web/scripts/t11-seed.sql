-- T11 smoke seed (ids prefixed t11-); removed by t11-cleanup.sql
INSERT INTO projects (id, name, slug, "createdById", "createdAt", "updatedAt")
SELECT 't11-p' || n, name, slug, (SELECT id FROM users WHERE email = 'admin@example.com'), now(), now()
FROM (VALUES (1,'Loja Verde T11','loja-verde-t11'),(2,'Blog Âmbar T11','blog-ambar-t11'),
             (3,'Portal Vermelho T11','portal-vermelho-t11'),(4,'Projeto Sem Coletas T11','sem-coletas-t11')) v(n,name,slug);
INSERT INTO monitored_items (id, "projectId", label, url, strategy, "cronExpression", "scheduleSummary", "isActive", "updatedAt")
SELECT 't11-i' || n, 't11-p' || n, 'Home', 'https://example.com/t11/' || n, 'BOTH', '0 8 * * *', 'Diário às 08:00', (n <> 3), now()
FROM generate_series(1,4) n;
-- runs: ~1-5/day for 40 days, a few errors; latest SUCCESS run per project drives the badge
INSERT INTO pagespeed_runs (id, "itemId", "projectId", strategy, "triggerType", status, "performanceScore", "executedAt")
SELECT 't11-r' || p || '-' || d || '-' || k, 't11-i' || p, 't11-p' || p, 'MOBILE', 'CRON',
       CASE WHEN (d + k + p) % 7 = 0 THEN 'ERROR'::"RunStatus" ELSE 'SUCCESS'::"RunStatus" END,
       CASE WHEN (d + k + p) % 7 = 0 THEN NULL ELSE (ARRAY[95, 72, 30])[p] END,
       now() - (d || ' days')::interval - (k || ' hours')::interval
FROM generate_series(1,3) p, generate_series(0,40) d, generate_series(1,((d * 7 + p) % 4) + 1) k;
INSERT INTO usage_logs (id, "projectId", source, "actionName", "statusCode", success, "createdAt")
SELECT 't11-u-psi-' || d || '-' || k, 't11-p1', 'PAGESPEED_API', 'runPagespeed', 200, true,
       now() - (d || ' days')::interval - (k || ' minutes')::interval
FROM generate_series(0,40) d, generate_series(1, 30 - (d % 5) * 5) k;
INSERT INTO usage_logs (id, "projectId", source, "actionName", "statusCode", success, "createdAt")
SELECT 't11-u-mcp-' || d || '-' || k, 't11-p1', 'MCP_TOOL', 'get_project_summary', 200, true,
       now() - (d || ' days')::interval - (k || ' minutes')::interval
FROM generate_series(0,40) d, generate_series(1, (d * 3) % 9 + 1) k;
