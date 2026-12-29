-- Named roads near a project's crashes, one row per looked-up map cell.
--
-- A row exists only when the Census road service answered for the whole cell,
-- so a missing row means "not looked up yet" and an empty `roads` list means
-- "looked up, no named road here". Roads are half-mile pieces cut from the full
-- Census line, because a whole highway would repeat in every cell it crosses.
--
-- There is no workspace column. The project decides who may read a row, so the
-- two can never disagree and a moved project keeps its cells.
--
-- This is a cache. It may be emptied at any time and is filled again when
-- Safety is opened. Nothing saved or frozen points at it.
CREATE TABLE public.safety_road_cells (
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  source_id text NOT NULL CHECK (source_id = 'us-census-tiger-line-cache'),
  source_vintage text NOT NULL CHECK (source_vintage ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  cell bigint NOT NULL CHECK (cell BETWEEN 0 AND 2592071999),
  roads jsonb NOT NULL CHECK (jsonb_typeof(roads) = 'array'),
  confirmed_count integer NOT NULL CHECK (confirmed_count >= 0),
  looked_up_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, source_id, cell, source_vintage)
);

ALTER TABLE public.safety_road_cells ENABLE ROW LEVEL SECURITY;

CREATE POLICY safety_road_cells_read ON public.safety_road_cells
  FOR SELECT TO authenticated
  USING (project_id IN (
    SELECT p.id
    FROM public.projects p
    JOIN public.workspace_members m ON m.workspace_id = p.workspace_id
    WHERE m.user_id = (SELECT auth.uid())
  ));

-- The server adds and removes rows. It never changes one, so a finished cell
-- stays as it was answered.
REVOKE ALL ON TABLE public.safety_road_cells FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.safety_road_cells TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.safety_road_cells TO service_role;

COMMENT ON TABLE public.safety_road_cells IS
  'Cache of named Census road pieces, one row per completely looked-up map cell, project and Census edition. A missing row means not looked up. Safe to empty.';
COMMENT ON COLUMN public.safety_road_cells.cell IS
  'Row times 72000 plus column of a 0.005 degree grid counted from 90 south, 180 west.';
COMMENT ON COLUMN public.safety_road_cells.confirmed_count IS
  'Roads the Census service counted for the request that answered this cell.';
