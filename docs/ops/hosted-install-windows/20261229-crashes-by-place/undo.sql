-- Restores the three earlier definitions, then drops the index they do not use.
-- Reads no rows and changes none. DROP INDEX briefly blocks reads of safety_crashes.
CREATE OR REPLACE FUNCTION public.safety_ksi_tract_burden_for_ingests(p_workspace_id uuid, p_ingest_ids uuid[], p_min_lon double precision, p_min_lat double precision, p_max_lon double precision, p_max_lat double precision, p_project_id uuid DEFAULT NULL::uuid, p_severities text[] DEFAULT ARRAY['fatal'::text, 'severe_injury'::text], p_result_limit integer DEFAULT 10)
 RETURNS TABLE(rank integer, geoid text, tract_name text, ksi_crash_count bigint, fatal_crash_count bigint, serious_injury_crash_count bigint, population bigint, ksi_per_100k double precision, pct_poverty double precision, pct_nonwhite double precision, pct_zero_vehicle double precision, area_median_pct_poverty double precision, area_median_pct_nonwhite double precision, area_median_pct_zero_vehicle double precision)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  WITH area AS (
    SELECT ST_MakeEnvelope(p_min_lon, p_min_lat, p_max_lon, p_max_lat, 4326) AS geom
  ),
  tracts AS (
    SELECT
      t.geoid,
      t.name,
      t.geometry,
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
    SELECT c.geom, c.severity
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
  burden AS (
    SELECT
      t.geoid,
      t.name,
      t.pop_total,
      t.pct_poverty,
      t.pct_nonwhite,
      t.pct_zero_vehicle,
      count(*)::bigint AS ksi_crash_count,
      count(*) FILTER (WHERE c.severity = 'fatal')::bigint AS fatal_crash_count,
      count(*) FILTER (WHERE c.severity = 'severe_injury')::bigint AS serious_injury_crash_count
    FROM tracts t
    JOIN crashes c ON ST_Covers(t.geometry, c.geom)
    GROUP BY t.geoid, t.name, t.pop_total, t.pct_poverty, t.pct_nonwhite, t.pct_zero_vehicle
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
$function$
;
CREATE OR REPLACE FUNCTION public.safety_ksi_tract_burden(p_workspace_id uuid, p_min_lon double precision, p_min_lat double precision, p_max_lon double precision, p_max_lat double precision, p_project_id uuid DEFAULT NULL::uuid, p_severities text[] DEFAULT ARRAY['fatal'::text, 'severe_injury'::text], p_result_limit integer DEFAULT 10)
 RETURNS TABLE(rank integer, geoid text, tract_name text, ksi_crash_count bigint, fatal_crash_count bigint, serious_injury_crash_count bigint, population bigint, ksi_per_100k double precision, pct_poverty double precision, pct_nonwhite double precision, pct_zero_vehicle double precision, area_median_pct_poverty double precision, area_median_pct_nonwhite double precision, area_median_pct_zero_vehicle double precision)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  WITH area AS (
    SELECT ST_MakeEnvelope(p_min_lon, p_min_lat, p_max_lon, p_max_lat, 4326) AS geom
  ),
  tracts AS (
    SELECT
      t.geoid,
      t.name,
      t.geometry,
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
    SELECT c.geom, c.severity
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
  burden AS (
    SELECT
      t.geoid,
      t.name,
      t.pop_total,
      t.pct_poverty,
      t.pct_nonwhite,
      t.pct_zero_vehicle,
      count(*)::bigint AS ksi_crash_count,
      count(*) FILTER (WHERE c.severity = 'fatal')::bigint AS fatal_crash_count,
      count(*) FILTER (WHERE c.severity = 'severe_injury')::bigint AS serious_injury_crash_count
    FROM tracts t
    JOIN crashes c ON ST_Covers(t.geometry, c.geom)
    GROUP BY t.geoid, t.name, t.pop_total, t.pct_poverty, t.pct_nonwhite, t.pct_zero_vehicle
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
$function$
;
CREATE OR REPLACE FUNCTION public.engagement_items_with_nearby_crashes(p_workspace_id uuid, p_campaign_id uuid, p_radius_meters double precision, p_from_year integer DEFAULT NULL::integer, p_to_year integer DEFAULT NULL::integer)
 RETURNS TABLE(id uuid, campaign_id uuid, category_id uuid, title text, body text, latitude double precision, longitude double precision, votes_count integer, covered_by_ingest boolean, coverage_years integer[], coverage_severity_completeness text[], crash_total integer, fatal_count integer, severe_injury_count integer, injury_count integer, pdo_count integer, killed_total integer, injured_total integer, pedestrian_crashes integer, bicyclist_crashes integer, nearest_crash_meters double precision, earliest_crash_year integer, latest_crash_year integer)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  WITH radius AS (
    SELECT GREATEST(COALESCE(p_radius_meters, 0), 0) AS meters
  ),
  items AS (
    SELECT
      ei.id, ei.campaign_id, ei.category_id, ei.title, ei.body,
      ei.latitude, ei.longitude, ei.votes_count,
      COALESCE(
        ST_SetSRID(ST_GeomFromGeoJSON(ei.geometry::text), 4326),
        ST_SetSRID(ST_MakePoint(ei.longitude, ei.latitude), 4326)
      ) AS geom
    FROM engagement_items ei
    JOIN engagement_campaigns ec ON ec.id = ei.campaign_id
    WHERE ec.workspace_id = p_workspace_id
      AND ei.campaign_id = p_campaign_id
      -- Approved only, matching engagement_items_near_geometry: an unmoderated
      -- comment has not been established as a resident's genuine input, and the
      -- console discloses how many were excluded for that reason.
      AND ei.status = 'approved'
      AND (ei.geometry IS NOT NULL OR (ei.latitude IS NOT NULL AND ei.longitude IS NOT NULL))
  ),
  placed AS (
    SELECT
      i.*,
      i.geom::geography AS geog,
      -- Metres to degrees at THIS comment's latitude, deliberately generous —
      -- see the header. A wider box is only slower; a narrower one loses
      -- crashes without saying so.
      (SELECT meters FROM radius) / 110000.0 AS dy,
      (SELECT meters FROM radius)
        / (110000.0 * GREATEST(cos(radians(ST_Y(ST_Centroid(i.geom)))), 0.01)) AS dx
    FROM items i
  )
  SELECT
    p.id, p.campaign_id, p.category_id, p.title, p.body,
    p.latitude, p.longitude, p.votes_count,
    cov.covered, covyears.years, cov.completeness,
    COALESCE(c.crash_total, 0)::integer,
    COALESCE(c.fatal_count, 0)::integer,
    COALESCE(c.severe_injury_count, 0)::integer,
    COALESCE(c.injury_count, 0)::integer,
    COALESCE(c.pdo_count, 0)::integer,
    COALESCE(c.killed_total, 0)::integer,
    COALESCE(c.injured_total, 0)::integer,
    COALESCE(c.pedestrian_crashes, 0)::integer,
    COALESCE(c.bicyclist_crashes, 0)::integer,
    c.nearest_crash_meters,
    c.earliest_crash_year,
    c.latest_crash_year
  FROM placed p
  LEFT JOIN LATERAL (
    SELECT
      count(*)::integer AS crash_total,
      count(*) FILTER (WHERE sc.severity = 'fatal')::integer AS fatal_count,
      count(*) FILTER (WHERE sc.severity = 'severe_injury')::integer AS severe_injury_count,
      count(*) FILTER (WHERE sc.severity = 'injury')::integer AS injury_count,
      count(*) FILTER (WHERE sc.severity = 'pdo')::integer AS pdo_count,
      COALESCE(sum(sc.killed_count), 0)::integer AS killed_total,
      COALESCE(sum(sc.injured_count), 0)::integer AS injured_total,
      count(*) FILTER (WHERE sc.pedestrian_involved)::integer AS pedestrian_crashes,
      count(*) FILTER (WHERE sc.bicyclist_involved)::integer AS bicyclist_crashes,
      min(ST_Distance(sc.geom::geography, p.geog)) AS nearest_crash_meters,
      min(sc.collision_year)::integer AS earliest_crash_year,
      max(sc.collision_year)::integer AS latest_crash_year
    FROM safety_crashes sc
    WHERE sc.workspace_id = p_workspace_id
      AND (p_from_year IS NULL OR sc.collision_year >= p_from_year)
      AND (p_to_year IS NULL OR sc.collision_year <= p_to_year)
      AND sc.geom && ST_Expand(p.geom, p.dx, p.dy)
      AND ST_DWithin(sc.geom::geography, p.geog, (SELECT meters FROM radius))
  ) c ON TRUE
  LEFT JOIN LATERAL (
    SELECT
      count(*) > 0 AS covered,
      array_agg(DISTINCT si.severity_completeness) AS completeness
    FROM safety_crash_ingests si
    WHERE si.workspace_id = p_workspace_id
      AND si.status = 'ready'
      -- The bbox IS what the adapter queried, so containment in it is exactly
      -- "this place was asked about".
      AND p.longitude BETWEEN si.min_lon AND si.max_lon
      AND p.latitude BETWEEN si.min_lat AND si.max_lat
  ) cov ON TRUE
  -- The union of what the covering acquisitions ASKED FOR, which is what bounds
  -- any statement about a quiet year. Sorted, so a reader sees a GAP rather than
  -- inferring a continuous range from two endpoints.
  --
  -- Separate from `cov` on purpose: unnesting the year arrays would drop an
  -- ingest that requested no years at all, and that ingest still covers the
  -- point. Coverage and the years it covered are two different questions.
  LEFT JOIN LATERAL (
    SELECT array_agg(DISTINCT y ORDER BY y) AS years
    FROM safety_crash_ingests si2, unnest(si2.years_requested) AS y
    WHERE si2.workspace_id = p_workspace_id
      AND si2.status = 'ready'
      AND p.longitude BETWEEN si2.min_lon AND si2.max_lon
      AND p.latitude BETWEEN si2.min_lat AND si2.max_lat
  ) covyears ON TRUE
  ORDER BY
    COALESCE(c.killed_total, 0) DESC,
    COALESCE(c.injured_total, 0) DESC,
    COALESCE(c.crash_total, 0) DESC,
    p.id;
$function$
;

DROP INDEX IF EXISTS public.idx_safety_crashes_workspace_place;
