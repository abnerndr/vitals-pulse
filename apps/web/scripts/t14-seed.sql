-- T14 smoke seed: usage_logs ids prefixed t14-; psql vars: :project_id, :token_id. Removed by t14-cleanup.sql
-- PSI: 20 days, mix of CRON/MANUAL, success/error/429; today gets a few rows too.
INSERT INTO usage_logs (id, "projectId", source, "actionName", "statusCode", success, "latencyMs", "createdAt")
SELECT 't14-psi-' || d || '-' || n, :'project_id', 'PAGESPEED_API',
  'runPagespeed:' || (CASE WHEN n % 2 = 0 THEN 'mobile' ELSE 'desktop' END) || ':' || (CASE WHEN n % 4 = 0 THEN 'MANUAL' ELSE 'CRON' END),
  CASE WHEN (d + n) % 9 = 0 THEN 429 WHEN (d + n) % 7 = 0 THEN 500 ELSE 200 END,
  NOT ((d + n) % 9 = 0 OR (d + n) % 7 = 0),
  800 + (d * 13 + n * 7) % 900,
  now() - (d || ' days')::interval - (n || ' minutes')::interval
FROM generate_series(0, 19) d, generate_series(1, 6 + (d % 5)) n;
-- MCP: token + project calls over the last 10 days
INSERT INTO usage_logs (id, "projectId", "tokenId", source, "actionName", "statusCode", success, "latencyMs", "createdAt")
SELECT 't14-mcp-' || d || '-' || n, :'project_id', :'token_id', 'MCP_TOOL',
  (ARRAY['get_project_summary','list_project_items','get_item_history_and_diagnostics','compare_strategies_or_periods'])[1 + (d + n) % 4],
  200, true, 120 + (d * 11 + n) % 200,
  now() - (d || ' days')::interval - (n || ' minutes')::interval
FROM generate_series(0, 9) d, generate_series(1, 2 + (d % 3)) n;
