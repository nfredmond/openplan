-- Count crashes by Census tract through an index.
--
-- Both functions tested every crash in the area against every tract, because the
-- index a spatial join would use is closed to a signed-in member (see
-- 20261229030000). Each tract now reads only the crashes between its own edges,
-- through idx_safety_crashes_workspace_place. ST_Covers still decides. The edges are
-- widened by a millionth of a degree so rounding cannot leave a crash outside.
--
-- Values, order, columns, grants and SECURITY INVOKER are unchanged.

CREATE OR REPLACE FUNCTION public.safety_ksi_tract_burden_for_ingests(
  p_workspace_id uuid,
  p_ingest_ids uuid[],
  p_min_lon double precision,
  p_min_lat double precision,
  p_max_lon double precision,
  p_max_lat double precision,
  p_project_id uuid DEFAULT NULL,
  p_severities text[] DEFAULT ARRAY['fatal', 'severe_injury']::text[],
  p_result_limit integer DEFAULT 10
)
RETURNS TABLE (
  rank integer,
  geoid text,
  tract_name text,
  ksi_crash_count bigint,
  fatal_crash_count bigint,
  serious_injury_crash_count bigint,
  population bigint,
  ksi_per_100k double precision,
  pct_poverty double precision,
  pct_nonwhite double precision,
  pct_zero_vehicle double precision,
  area_median_pct_poverty double precision,
  area_median_pct_nonwhite double precision,
  area_median_pct_zero_vehicle double precision
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
  WITH area AS (
    SELECT ST_MakeEnvelope(p_min_lon, p_min_lat, p_max_lon, p_max_lat, 4326) AS geom
  ),
  tracts AS (
    SELECT
      t.geoid,
      t.name,
      t.geometry,
      ST_YMin(t.geometry) - 0.000001 AS south,
      ST_YMax(t.geometry) + 0.000001 AS north,
      ST_XMin(t.geometry) - 0.000001 AS west,
      ST_XMax(t.geometry) + 0.000001 AS east,
      t.pop_total,
      CASE WHEN t.pop_total > 0
        THEN 100.0 * t.pop_below_poverty::double precision / t.pop_total
      END AS pct_poverty,
      CASE WHEN t.pop_total > 0
        THEN 100.0 * (t.pop_total - t.pop_white)::double precision / t.pop_total
      END AS pct_nonwhite,
      CASE WHEN t.households > 0
        THEN 100.0 * t.households_zero_vehicle::double precision / t.households
      END AS pct_zero_vehicle
    FROM census_tracts t, area
    WHERE ST_Intersects(t.geometry, area.geom)
  ),
  area_medians AS (
    SELECT
      percentile_cont(0.5) WITHIN GROUP (ORDER BY pct_poverty)
        FILTER (WHERE pct_poverty IS NOT NULL) AS poverty,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY pct_nonwhite)
        FILTER (WHERE pct_nonwhite IS NOT NULL) AS nonwhite,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY pct_zero_vehicle)
        FILTER (WHERE pct_zero_vehicle IS NOT NULL) AS zero_vehicle
    FROM tracts
  ),
  crashes AS (
    SELECT c.geom, c.latitude, c.longitude, c.severity
    FROM safety_crashes c
    WHERE c.workspace_id = p_workspace_id
      AND c.ingest_id = ANY (COALESCE(p_ingest_ids, '{}'::uuid[]))
      AND c.longitude BETWEEN p_min_lon AND p_max_lon
      AND c.latitude BETWEEN p_min_lat AND p_max_lat
      AND c.severity = ANY (COALESCE(p_severities, '{}'::text[]))
      AND (
        p_project_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM safety_crash_ingests i
          WHERE i.id = c.ingest_id
            AND i.workspace_id = p_workspace_id
            AND i.project_id = p_project_id
        )
      )
  ),
  -- One count per tract, not a join: the planner could answer a join by reading
  -- every crash in the area for each tract again.
  burden AS (
    SELECT t.geoid, t.name, t.pop_total, t.pct_poverty, t.pct_nonwhite, t.pct_zero_vehicle, counts.*
    FROM tracts t
    CROSS JOIN LATERAL (
      SELECT
        count(*)::bigint AS ksi_crash_count,
        count(*) FILTER (WHERE c.severity = 'fatal')::bigint AS fatal_crash_count,
        count(*) FILTER (WHERE c.severity = 'severe_injury')::bigint AS serious_injury_crash_count
      FROM crashes c
      WHERE c.latitude BETWEEN t.south AND t.north
        AND c.longitude BETWEEN t.west AND t.east
        AND ST_Covers(t.geometry, c.geom)
    ) counts
    WHERE counts.ksi_crash_count > 0
  ),
  ranked AS (
    SELECT
      row_number() OVER (ORDER BY ksi_crash_count DESC, fatal_crash_count DESC, geoid)::integer AS rank,
      *
    FROM burden
  )
  SELECT
    r.rank,
    r.geoid,
    r.name,
    r.ksi_crash_count,
    r.fatal_crash_count,
    r.serious_injury_crash_count,
    r.pop_total::bigint,
    CASE WHEN r.pop_total > 0
      THEN r.ksi_crash_count::double precision * 100000.0 / r.pop_total
    END,
    r.pct_poverty,
    r.pct_nonwhite,
    r.pct_zero_vehicle,
    m.poverty,
    m.nonwhite,
    m.zero_vehicle
  FROM ranked r
  CROSS JOIN area_medians m
  ORDER BY r.rank
  LIMIT LEAST(GREATEST(p_result_limit, 1), 50);
$$;

CREATE OR REPLACE FUNCTION public.safety_ksi_tract_burden(
  p_workspace_id uuid,
  p_min_lon double precision,
  p_min_lat double precision,
  p_max_lon double precision,
  p_max_lat double precision,
  p_project_id uuid DEFAULT NULL,
  p_severities text[] DEFAULT ARRAY['fatal', 'severe_injury']::text[],
  p_result_limit integer DEFAULT 10
)
RETURNS TABLE (
  rank integer,
  geoid text,
  tract_name text,
  ksi_crash_count bigint,
  fatal_crash_count bigint,
  serious_injury_crash_count bigint,
  population bigint,
  ksi_per_100k double precision,
  pct_poverty double precision,
  pct_nonwhite double precision,
  pct_zero_vehicle double precision,
  area_median_pct_poverty double precision,
  area_median_pct_nonwhite double precision,
  area_median_pct_zero_vehicle double precision
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
  WITH area AS (
    SELECT ST_MakeEnvelope(p_min_lon, p_min_lat, p_max_lon, p_max_lat, 4326) AS geom
  ),
  tracts AS (
    SELECT
      t.geoid,
      t.name,
      t.geometry,
      ST_YMin(t.geometry) - 0.000001 AS south,
      ST_YMax(t.geometry) + 0.000001 AS north,
      ST_XMin(t.geometry) - 0.000001 AS west,
      ST_XMax(t.geometry) + 0.000001 AS east,
      t.pop_total,
      CASE WHEN t.pop_total > 0
        THEN 100.0 * t.pop_below_poverty::double precision / t.pop_total
      END AS pct_poverty,
      CASE WHEN t.pop_total > 0
        THEN 100.0 * (t.pop_total - t.pop_white)::double precision / t.pop_total
      END AS pct_nonwhite,
      CASE WHEN t.households > 0
        THEN 100.0 * t.households_zero_vehicle::double precision / t.households
      END AS pct_zero_vehicle
    FROM census_tracts t, area
    WHERE ST_Intersects(t.geometry, area.geom)
  ),
  area_medians AS (
    SELECT
      percentile_cont(0.5) WITHIN GROUP (ORDER BY pct_poverty)
        FILTER (WHERE pct_poverty IS NOT NULL) AS poverty,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY pct_nonwhite)
        FILTER (WHERE pct_nonwhite IS NOT NULL) AS nonwhite,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY pct_zero_vehicle)
        FILTER (WHERE pct_zero_vehicle IS NOT NULL) AS zero_vehicle
    FROM tracts
  ),
  crashes AS (
    SELECT c.geom, c.latitude, c.longitude, c.severity
    FROM safety_crashes c
    WHERE c.workspace_id = p_workspace_id
      AND c.longitude BETWEEN p_min_lon AND p_max_lon
      AND c.latitude BETWEEN p_min_lat AND p_max_lat
      AND c.severity = ANY (COALESCE(p_severities, '{}'::text[]))
      AND (
        p_project_id IS NULL
        OR EXISTS (
          SELECT 1
          FROM safety_crash_ingests i
          WHERE i.id = c.ingest_id
            AND i.workspace_id = p_workspace_id
            AND i.project_id = p_project_id
        )
      )
  ),
  -- One count per tract, not a join: the planner could answer a join by reading
  -- every crash in the area for each tract again.
  burden AS (
    SELECT t.geoid, t.name, t.pop_total, t.pct_poverty, t.pct_nonwhite, t.pct_zero_vehicle, counts.*
    FROM tracts t
    CROSS JOIN LATERAL (
      SELECT
        count(*)::bigint AS ksi_crash_count,
        count(*) FILTER (WHERE c.severity = 'fatal')::bigint AS fatal_crash_count,
        count(*) FILTER (WHERE c.severity = 'severe_injury')::bigint AS serious_injury_crash_count
      FROM crashes c
      WHERE c.latitude BETWEEN t.south AND t.north
        AND c.longitude BETWEEN t.west AND t.east
        AND ST_Covers(t.geometry, c.geom)
    ) counts
    WHERE counts.ksi_crash_count > 0
  ),
  ranked AS (
    SELECT
      row_number() OVER (ORDER BY ksi_crash_count DESC, fatal_crash_count DESC, geoid)::integer AS rank,
      *
    FROM burden
  )
  SELECT
    r.rank,
    r.geoid,
    r.name,
    r.ksi_crash_count,
    r.fatal_crash_count,
    r.serious_injury_crash_count,
    r.pop_total::bigint,
    CASE WHEN r.pop_total > 0
      THEN r.ksi_crash_count::double precision * 100000.0 / r.pop_total
    END,
    r.pct_poverty,
    r.pct_nonwhite,
    r.pct_zero_vehicle,
    m.poverty,
    m.nonwhite,
    m.zero_vehicle
  FROM ranked r
  CROSS JOIN area_medians m
  ORDER BY r.rank
  LIMIT LEAST(GREATEST(p_result_limit, 1), 50);
$$;
