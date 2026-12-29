-- Read looked-up road cells for a set of places, with only the roads close to them.
--
-- A cell holds every named road within its half kilometer. A ranking needs the
-- few beside its crashes, so reading whole cells sends about four times too much.
--
-- One row comes back for each cell asked about, always. `complete` is false when
-- the cell is not stored for that edition, or the caller may not read it, so a
-- missing cell never looks like a cell without roads. Roads are whole stored
-- pieces, never cut.
--
-- The box is 180 meters each way: the 150 meters a road name reaches, and 30 for
-- a caller that rounds its points to 0.0005 degree. It lets through a little too
-- much and never too little. The caller measures the exact distance.
--
-- SECURITY INVOKER, so the read policy on safety_road_cells decides.
CREATE FUNCTION public.safety_road_cells_near_points(
  p_project_id uuid,
  p_source_id text,
  p_source_vintage text,
  p_cells bigint[],
  -- One entry per point in each of these three, in the same order.
  p_point_cells bigint[],
  p_point_longitudes double precision[],
  p_point_latitudes double precision[]
)
RETURNS TABLE (cell bigint, complete boolean, roads jsonb)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF cardinality(p_cells) > 100 OR cardinality(p_point_cells) > 20000 THEN
    RAISE EXCEPTION 'Ask for at most 100 cells and 20000 points' USING ERRCODE = '22023';
  END IF;
  IF cardinality(p_point_cells) IS DISTINCT FROM cardinality(p_point_longitudes)
    OR cardinality(p_point_cells) IS DISTINCT FROM cardinality(p_point_latitudes) THEN
    RAISE EXCEPTION 'Every point needs a cell, a longitude and a latitude' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH asked AS (
    -- Longitudes are measured from the west side of the cell, the short way
    -- round, so nothing here changes at 180 degrees.
    SELECT DISTINCT a.cell, mod(a.cell, 72000) * 0.005::double precision - 180 AS west
    FROM unnest(p_cells) AS a(cell)
    WHERE a.cell IS NOT NULL
  ), boxes AS (
    SELECT p.cell, array_agg(p.x) AS xs, array_agg(p.y) AS ys,
      array_agg((180 / 111195.0::double precision) / greatest(0.01, cos(radians(p.y)))) AS widths
    FROM (
      SELECT q.cell, q.longitude - asked.west - 360 * round((q.longitude - asked.west) / 360) AS x, q.latitude AS y
      FROM unnest(p_point_cells, p_point_longitudes, p_point_latitudes) AS q(cell, longitude, latitude)
      JOIN asked ON asked.cell = q.cell
    ) p
    GROUP BY p.cell
  )
  SELECT asked.cell, stored.cell IS NOT NULL, COALESCE(near.roads, '[]'::jsonb)
  FROM asked
  LEFT JOIN boxes ON boxes.cell = asked.cell
  LEFT JOIN public.safety_road_cells stored
    ON stored.project_id = p_project_id
    AND stored.source_id = p_source_id
    AND stored.cell = asked.cell
    AND stored.source_vintage = p_source_vintage
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(piece.value ORDER BY piece.ordinality) AS roads
    FROM jsonb_array_elements(stored.roads) WITH ORDINALITY AS piece(value, ordinality)
    CROSS JOIN LATERAL (
      SELECT min(turned.x) AS west, max(turned.x) AS east, min(turned.y) AS south, max(turned.y) AS north,
        COALESCE(bool_or(turned.x IS NULL OR turned.y IS NULL), true) AS unreadable
      FROM (
        SELECT at.longitude - asked.west - 360 * round((at.longitude - asked.west) / 360) AS x, at.latitude AS y
        FROM (
          SELECT
            CASE WHEN jsonb_typeof(position.value -> 0) = 'number' THEN (position.value ->> 0)::double precision END AS longitude,
            CASE WHEN jsonb_typeof(position.value -> 1) = 'number' THEN (position.value ->> 1)::double precision END AS latitude
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(piece.value -> 'line') = 'array' THEN piece.value -> 'line' ELSE '[]'::jsonb END
          ) AS position(value)
        ) at
      ) turned
    ) extent
    -- A piece that cannot be read is passed on, so the caller sees the bad row.
    WHERE extent.unreadable OR EXISTS (
      SELECT 1
      FROM unnest(boxes.xs, boxes.ys, boxes.widths) AS point(x, y, width)
      WHERE extent.west <= point.x + point.width
        AND extent.east >= point.x - point.width
        AND extent.south <= point.y + 180 / 111195.0::double precision
        AND extent.north >= point.y - 180 / 111195.0::double precision
    )
  ) near ON true
  ORDER BY asked.cell;
END;
$$;

COMMENT ON FUNCTION public.safety_road_cells_near_points(uuid, text, text, bigint[], bigint[], double precision[], double precision[]) IS
  'One row per asked road cell, with a complete flag and only the whole road pieces near the given points. Reads what the caller may read.';
REVOKE ALL ON FUNCTION public.safety_road_cells_near_points(uuid, text, text, bigint[], bigint[], double precision[], double precision[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.safety_road_cells_near_points(uuid, text, text, bigint[], bigint[], double precision[], double precision[]) TO authenticated, service_role;
