-- Read looked-up road cells for a set of places, with only the roads close to them.
--
-- A cell holds every named road within its half kilometer. A ranking needs the
-- few beside its crashes, so reading whole cells sends about 2.7 times as much.
--
-- One row comes back for each cell asked about, always. `complete` is false when
-- the cell is not stored for that edition, or the caller may not read it, so a
-- missing cell never looks like a cell without roads. Roads are whole stored
-- pieces, never cut.
--
-- The box is 180 meters each way: the 150 meters a road name reaches, and 30 for
-- a caller that rounds its points to 0.0005 degree. It lets through a little too
-- much and never too little. The caller measures the exact distance. A box that
-- reaches 180 degrees takes every longitude, and a piece that crosses 180 degrees
-- takes every point within 10 degrees of there, so neither side is missed.
--
-- The box is tested with JSON paths, which stop at the first vertex that
-- answers. Taking every line apart into rows took about four times as long.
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
    SELECT DISTINCT a.cell FROM unnest(p_cells) AS a(cell) WHERE a.cell IS NOT NULL
  ), boxes AS (
    SELECT p.cell, array_agg(jsonb_build_object(
      'west', CASE WHEN p.across THEN -180 ELSE p.longitude - p.width END,
      'east', CASE WHEN p.across THEN 180 ELSE p.longitude + p.width END,
      'south', p.latitude - 180 / 111195.0::double precision,
      'north', p.latitude + 180 / 111195.0::double precision,
      'beside180', abs(p.longitude) > 170
    )) AS sides
    FROM (
      SELECT q.cell, q.longitude, q.latitude, w.width, abs(q.longitude) + w.width >= 180 AS across
      FROM unnest(p_point_cells, p_point_longitudes, p_point_latitudes) AS q(cell, longitude, latitude)
      CROSS JOIN LATERAL (
        SELECT (180 / 111195.0::double precision) / greatest(0.01, cos(radians(q.latitude))) AS width
      ) w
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
    WHERE EXISTS (
        SELECT 1
        FROM unnest(boxes.sides) AS box(sides)
        WHERE jsonb_path_match(
          piece.value,
          'exists($.line[*][1] ? (@ <= $north)) && exists($.line[*][1] ? (@ >= $south))
            && ((exists($.line[*][0] ? (@ <= $east)) && exists($.line[*][0] ? (@ >= $west)))
              || ($beside180 == true && exists($.line[*][0] ? (@ > 170)) && exists($.line[*][0] ? (@ < -170))))',
          box.sides
        )
      )
      -- A piece that cannot be read is passed on, so the caller sees the bad row.
      OR jsonb_path_match(
        piece.value,
        'strict exists($.line[0]) && !exists($.line[*][0 to 1] ? (@.type() != "number"))',
        '{}',
        true
      ) IS NOT TRUE
  ) near ON true
  ORDER BY asked.cell;
END;
$$;

COMMENT ON FUNCTION public.safety_road_cells_near_points(uuid, text, text, bigint[], bigint[], double precision[], double precision[]) IS
  'One row per asked road cell, with a complete flag and only the whole road pieces near the given points. Reads what the caller may read.';
REVOKE ALL ON FUNCTION public.safety_road_cells_near_points(uuid, text, text, bigint[], bigint[], double precision[], double precision[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.safety_road_cells_near_points(uuid, text, text, bigint[], bigint[], double precision[], double precision[]) TO authenticated, service_role;
