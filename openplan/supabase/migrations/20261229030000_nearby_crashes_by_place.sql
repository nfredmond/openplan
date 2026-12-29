-- Find the crashes near each comment through an index.
--
-- The function from 20260821000001 narrowed crashes with `geom && box`. A signed-in
-- member reads safety_crashes under row security, and PostgreSQL runs an operator
-- ahead of a row policy only when it is marked leakproof. PostGIS operators are not,
-- so the spatial index was never used and every comment read every crash in the
-- workspace. Plain comparisons on numbers are leakproof, so this version compares
-- latitude and longitude. safety_crashes generates `geom` from those two columns,
-- which are never null, so they always name the same place.
--
-- THE BOUNDS MAY BE TOO WIDE. THEY MAY NEVER BE TOO NARROW. ST_DWithin decides which
-- crashes count. A bound inside the true circle would drop crashes with no error.
--   * A degree of latitude is at least 110,574 m, so dividing by 110,000 reaches past
--     the circle. One more meter covers rounding and the tolerance of ST_DWithin.
--   * Longitude uses the latitude in the bounds nearest a pole, where a degree is
--     shortest.
--   * The sides of a line or area are great circles. They bend toward the pole between
--     their ends, by at most what `bend` allows for the width of the shape.
--   * Within a degree of a pole, across 180 degrees, or for a shape half the globe
--     wide, the bounds take every longitude.
--
-- Values, order, columns, grants and SECURITY INVOKER are unchanged, with one
-- exception. The old box was too narrow across 180 degrees, beside a pole and along
-- a very wide or tall shape. Crashes it dropped there are now counted.
--
-- CREATE INDEX makes writes to safety_crashes wait until this commits. Reads go on.

CREATE INDEX IF NOT EXISTS idx_safety_crashes_workspace_place
  ON public.safety_crashes (workspace_id, latitude, longitude);

CREATE OR REPLACE FUNCTION public.engagement_items_with_nearby_crashes(
  p_workspace_id uuid,
  p_campaign_id uuid,
  p_radius_meters double precision,
  p_from_year integer DEFAULT NULL,
  p_to_year integer DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  campaign_id uuid,
  category_id uuid,
  title text,
  body text,
  latitude double precision,
  longitude double precision,
  votes_count integer,
  covered_by_ingest boolean,
  coverage_years integer[],
  coverage_severity_completeness text[],
  crash_total integer,
  fatal_count integer,
  severe_injury_count integer,
  injury_count integer,
  pdo_count integer,
  killed_total integer,
  injured_total integer,
  pedestrian_crashes integer,
  bicyclist_crashes integer,
  nearest_crash_meters double precision,
  earliest_crash_year integer,
  latest_crash_year integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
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
  placed AS MATERIALIZED (
    SELECT
      i.*,
      i.geom::geography AS geog,
      lat.south,
      lat.north,
      CASE WHEN lon.fits THEN lon.west ELSE '-Infinity' END AS west,
      CASE WHEN lon.fits THEN lon.east ELSE 'Infinity' END AS east
    FROM items i
    CROSS JOIN LATERAL (
      SELECT
        ((SELECT meters FROM radius) + 1) / 110000.0 AS reach,
        ST_XMax(i.geom) - ST_XMin(i.geom) AS width
    ) size
    CROSS JOIN LATERAL (
      -- 1 for a pin, smaller for a wider shape.
      SELECT cos(radians(LEAST(size.width, 180) / 2)) AS bend
    ) shape
    CROSS JOIN LATERAL (
      SELECT
        LEAST(ST_YMin(i.geom), degrees(atan(tan(radians(ST_YMin(i.geom))) / shape.bend))) - size.reach AS south,
        GREATEST(ST_YMax(i.geom), degrees(atan(tan(radians(ST_YMax(i.geom))) / shape.bend))) + size.reach AS north
    ) lat
    CROSS JOIN LATERAL (
      SELECT GREATEST(abs(lat.south), abs(lat.north)) AS latitude
    ) farthest
    CROSS JOIN LATERAL (
      SELECT
        ST_XMin(i.geom) - size.reach / cos(radians(farthest.latitude)) AS west,
        ST_XMax(i.geom) + size.reach / cos(radians(farthest.latitude)) AS east
    ) side
    CROSS JOIN LATERAL (
      SELECT
        side.west,
        side.east,
        size.width < 180 AND farthest.latitude < 89 AND side.west >= -180 AND side.east <= 180 AS fits
    ) lon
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
      AND sc.latitude BETWEEN p.south AND p.north
      AND sc.longitude BETWEEN p.west AND p.east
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
$$;
