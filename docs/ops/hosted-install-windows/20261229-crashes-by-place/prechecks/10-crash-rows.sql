-- Rows and size set how long the index takes. About one second for 500,000 rows.
SELECT count(*) AS crash_rows, pg_size_pretty(pg_total_relation_size('public.safety_crashes')) AS size
FROM public.safety_crashes;
-- Must be 0. The new bounds read latitude and longitude in place of geom.
SELECT count(*) AS places_that_differ FROM public.safety_crashes
WHERE public.ST_X(geom) IS DISTINCT FROM longitude OR public.ST_Y(geom) IS DISTINCT FROM latitude;
-- Must be 's' (stored), so the two cannot come apart later.
SELECT attgenerated FROM pg_attribute
WHERE attrelid = 'public.safety_crashes'::regclass AND attname = 'geom';
-- The largest workspaces, which gain the most.
SELECT workspace_id, count(*) AS crash_rows FROM public.safety_crashes
GROUP BY 1 ORDER BY 2 DESC LIMIT 5;
