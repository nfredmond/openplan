-- Staff record receipt of a particular generated file. No file or report is
-- changed. Keep the original scope too: moving a file cannot carry recipients
-- into another report or workspace. Account removal leaves authorship intact.
CREATE TABLE public.report_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Deleting a file must not erase the report's receipt history.
  artifact_id uuid NOT NULL,
  file_identity jsonb NOT NULL,
  report_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  organization text NOT NULL CHECK (length(organization) BETWEEN 1 AND 200),
  day date NOT NULL,
  note text CHECK (length(note) BETWEEN 1 AND 1000),
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  recorded_by uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  corrects uuid UNIQUE REFERENCES public.report_deliveries(id),
  withdrawn boolean NOT NULL DEFAULT false,
  reason text,
  CHECK (corrects IS NULL OR coalesce(length(reason), 0) BETWEEN 1 AND 500),
  CHECK (NOT withdrawn OR corrects IS NOT NULL),
  UNIQUE (artifact_id, request_id)
);
CREATE INDEX report_deliveries_history ON public.report_deliveries(report_id, day, recorded_at, id);

-- Receipts still belong to the original report after its last file is gone.
CREATE TRIGGER report_deliveries_keep_report
  BEFORE UPDATE OF id, workspace_id ON public.reports
  FOR EACH ROW WHEN (NEW.workspace_id IS DISTINCT FROM OLD.workspace_id OR NEW.id IS DISTINCT FROM OLD.id)
  EXECUTE FUNCTION public.refuse_linked_record_move('workspace_id', 'report_deliveries.report_id');

-- A report foreign key would also lock the report during saves, conflicting
-- with generation. Clean up after the parent's file cascade instead. The
-- deleting user may not see all receipts, including those of moved files.
CREATE FUNCTION public.remove_deleted_report_deliveries()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.report_deliveries WHERE report_id = OLD.id;
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.remove_deleted_report_deliveries() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER remove_deleted_report_deliveries AFTER DELETE ON public.reports
  FOR EACH ROW EXECUTE FUNCTION public.remove_deleted_report_deliveries();

-- PostgREST computed field for file headers, previews and saves. Keep the
-- generation instant and format, and fingerprint the download sources without
-- copying a preview or letting unrelated metadata edits invalidate a receipt.
CREATE FUNCTION public.report_delivery_identity(public.report_artifacts)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' SET timezone = 'UTC' AS $$
  SELECT jsonb_build_object(
    'kind', $1.artifact_kind, 'generatedAt', $1.generated_at,
    'digest', encode(sha256(convert_to(jsonb_build_array(
      $1.storage_path, $1.metadata_json->'htmlContent', $1.metadata_json->'sha256',
      $1.metadata_json->'engagementReviewJobId'
    )::text, 'UTF8')), 'hex')
  );
$$;
REVOKE ALL ON FUNCTION public.report_delivery_identity(public.report_artifacts) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.report_delivery_identity(public.report_artifacts) TO authenticated;

ALTER TABLE public.report_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_deliveries FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.report_deliveries TO authenticated, service_role;
CREATE POLICY report_deliveries_read ON public.report_deliveries FOR SELECT TO authenticated USING (
  public.workspace_member_can_write(workspace_id) AND EXISTS (
    SELECT FROM public.report_artifacts a JOIN public.reports r ON r.id = a.report_id
    WHERE a.id = report_deliveries.artifact_id AND r.id = report_deliveries.report_id
      AND r.workspace_id = report_deliveries.workspace_id
      AND public.report_delivery_identity(a) = report_deliveries.file_identity
  )
);

CREATE FUNCTION public.record_report_delivery(p_report uuid, p_artifact uuid, p_request uuid, p_entry jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  file record;
  previous public.report_deliveries;
  saved public.report_deliveries;
  entry public.report_deliveries;
  today date;
  zone text;
  fingerprint text := encode(sha256(convert_to(p_entry::text, 'UTF8')), 'hex');
BEGIN
  -- Lock only the file against moves or replacement. A normal report edit
  -- and generation of a different file can still proceed.
  SELECT a.generated_at, r.workspace_id, public.report_delivery_identity(a) AS identity INTO file
    FROM public.report_artifacts a JOIN public.reports r ON r.id = a.report_id
    WHERE a.id = p_artifact AND r.id = p_report FOR SHARE OF a;
  IF NOT FOUND OR NOT public.can_read_engagement_report(p_report) THEN
    RAISE EXCEPTION 'Record not found' USING ERRCODE = 'PT404';
  END IF;
  today := public.record_writer(file.workspace_id, false);
  IF p_entry->>'workspaceId' IS DISTINCT FROM file.workspace_id::text
     OR p_entry->'fileIdentity' IS DISTINCT FROM file.identity THEN
    RAISE EXCEPTION 'The report file changed. Reload and try again' USING ERRCODE = 'PT409';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('report_deliveries:' || p_artifact, 0));
  SELECT * INTO saved FROM public.report_deliveries WHERE artifact_id = p_artifact AND request_id = p_request;
  IF FOUND THEN
    IF saved.report_id <> p_report OR saved.workspace_id <> file.workspace_id OR saved.recorded_by <> auth.uid()
       OR saved.file_identity <> file.identity OR saved.request_hash IS DISTINCT FROM fingerprint THEN
      RAISE EXCEPTION 'This save was already used for a different delivery' USING ERRCODE = 'PT409';
    END IF;
    RETURN saved.id;
  END IF;

  IF p_request IS NULL OR jsonb_typeof(p_entry) IS DISTINCT FROM 'object'
     OR (p_entry ? 'withdrawn' AND jsonb_typeof(p_entry->'withdrawn') <> 'boolean') THEN
    RAISE EXCEPTION 'Check the delivery details' USING ERRCODE = '22023';
  END IF;
  entry.withdrawn := coalesce((p_entry->>'withdrawn')::boolean, false);
  IF p_entry->>'corrects' IS NOT NULL THEN
    SELECT * INTO previous FROM public.report_deliveries
      WHERE id = (p_entry->>'corrects')::uuid AND artifact_id = p_artifact
        AND report_id = p_report AND workspace_id = file.workspace_id AND file_identity = file.identity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'That delivery is not on this file' USING ERRCODE = '22023';
    END IF;
    IF previous.withdrawn OR EXISTS (SELECT FROM public.report_deliveries WHERE corrects = previous.id) THEN
      RAISE EXCEPTION 'That delivery was already changed. Reload and try again' USING ERRCODE = 'PT409';
    END IF;
    entry.reason := btrim(p_entry->>'reason', E' \t\r\n');
    IF jsonb_typeof(p_entry->'reason') IS DISTINCT FROM 'string' OR length(entry.reason) NOT BETWEEN 1 AND 500 THEN
      RAISE EXCEPTION 'Give a reason in 500 characters or fewer' USING ERRCODE = '22023';
    END IF;
  ELSIF entry.withdrawn THEN
    RAISE EXCEPTION 'Choose a delivery to withdraw' USING ERRCODE = '22023';
  END IF;

  IF entry.withdrawn THEN
    entry.organization := previous.organization;
    entry.day := previous.day;
    entry.note := previous.note;
  ELSE
    entry.organization := btrim(p_entry->>'organization', E' \t\r\n');
    entry.note := nullif(btrim(p_entry->>'note', E' \t\r\n'), '');
    IF jsonb_typeof(p_entry->'organization') IS DISTINCT FROM 'string' OR length(entry.organization) NOT BETWEEN 1 AND 200 THEN
      RAISE EXCEPTION 'Name the organization in 200 characters or fewer' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_entry->'note') NOT IN ('null','string') OR length(entry.note) > 1000 THEN
      RAISE EXCEPTION 'Use 1,000 characters or fewer for the note' USING ERRCODE = '22023';
    END IF;
    entry.day := public.record_day(p_entry->>'day', today);
    -- Without a saved zone or one for its country, a workspace falls back to UTC.
    -- The file may then have been made on the day before, so use the last zone to
    -- reach each day rather than refuse a true date.
    zone := public.reimbursement_workspace_zone(file.workspace_id);
    IF zone = 'UTC' AND EXISTS (SELECT FROM public.workspaces WHERE id = file.workspace_id AND time_zone IS NULL) THEN
      zone := 'Etc/GMT+12';
    END IF;
    IF entry.day < (file.generated_at AT TIME ZONE zone)::date THEN
      RAISE EXCEPTION 'The file did not exist on that day' USING ERRCODE = '22023';
    END IF;
  END IF;
  INSERT INTO public.report_deliveries
    (artifact_id, file_identity, report_id, workspace_id, organization, day, note, corrects, withdrawn, reason, request_id, request_hash, recorded_by)
  VALUES
    (p_artifact, file.identity, p_report, file.workspace_id, entry.organization, entry.day, entry.note, previous.id, entry.withdrawn,
     entry.reason, p_request, fingerprint, auth.uid())
  RETURNING id INTO saved.id;
  RETURN saved.id;
EXCEPTION WHEN foreign_key_violation THEN
  RAISE EXCEPTION 'Record not found' USING ERRCODE = 'PT404';
END;
$$;
REVOKE ALL ON FUNCTION public.record_report_delivery(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.record_report_delivery(uuid, uuid, uuid, jsonb) TO authenticated;
