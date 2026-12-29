-- Serialize saves on the program, including swaps at the limit. The existing
-- link checks and row policies still run for each change under the caller.
CREATE FUNCTION public.change_program_links(p_program_id uuid, p_add jsonb, p_remove jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  prior_count bigint;
  final_count bigint;
  added integer;
  removed integer;
BEGIN
  PERFORM 1 FROM public.programs WHERE id = p_program_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Program not found';
  END IF;
  SELECT count(*) INTO prior_count FROM public.program_links WHERE program_id = p_program_id;

  INSERT INTO public.program_links (program_id, link_type, linked_id, label, created_by)
    SELECT p_program_id, a.link_type, a.linked_id, a.label, auth.uid()
    FROM jsonb_to_recordset(p_add) AS a(link_type text, linked_id uuid, label text)
    ON CONFLICT (program_id, link_type, linked_id) DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;

  DELETE FROM public.program_links l
    USING jsonb_to_recordset(p_remove) AS r(link_type text, linked_id uuid)
    WHERE l.program_id = p_program_id AND l.link_type = r.link_type AND l.linked_id = r.linked_id;
  GET DIAGNOSTICS removed = ROW_COUNT;

  -- A program already over 500 can shrink or trade one link for another.
  SELECT count(*) INTO final_count FROM public.program_links WHERE program_id = p_program_id;
  IF final_count > 500 AND final_count > prior_count THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Program link limit exceeded';
  END IF;
  RETURN jsonb_build_object('added', added, 'removed', removed);
END
$function$;

REVOKE ALL ON FUNCTION public.change_program_links(uuid, jsonb, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.change_program_links(uuid, jsonb, jsonb) TO authenticated;
