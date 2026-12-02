DELETE FROM pagespeed_runs WHERE id LIKE 't12-%';
DELETE FROM monitored_items WHERE id LIKE 't12-%';
DELETE FROM projects WHERE id LIKE 't12-%' OR slug LIKE '%-t12-tmp%';
