-- Install only after the signed-in comment readers (15dbb46ca). History
-- and automatic withdrawal receipts also retain copies of the original row.
REVOKE SELECT ON public.engagement_items, public.engagement_item_history,
  public.engagement_response_write_receipts FROM PUBLIC, anon, authenticated;
REVOKE SELECT (metadata_json) ON public.engagement_items FROM PUBLIC, anon, authenticated;
REVOKE SELECT (record_json) ON public.engagement_item_history FROM PUBLIC, anon, authenticated;
REVOKE SELECT (payload_json) ON public.engagement_response_write_receipts FROM PUBLIC, anon, authenticated;
GRANT SELECT (id,campaign_id,category_id,title,body,submitted_by,status,source_type,
  latitude,longitude,moderation_notes,created_by,created_at,updated_at,geometry,photo_path,
  votes_count,parent_item_id,request_id,request_sha256,configuration_version_id,
  review_expected_updated_at,review_reason) ON public.engagement_items TO authenticated;
GRANT SELECT (id,campaign_id,item_id,actor_id,recorded_at,event,reason)
  ON public.engagement_item_history TO authenticated;
GRANT SELECT (campaign_id,request_id,workspace_id,response_id,actor_id,operation,
  payload_sha256,before_record,result_json,created_at)
  ON public.engagement_response_write_receipts TO authenticated;

-- Each invoker view still applies the base table's RLS. Only these two
-- helpers can read the hidden columns. Repeat the row checks here because
-- callers may also invoke the helpers directly with an arbitrary id.
CREATE FUNCTION public.comment_review_metadata(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = '' AS $$
  SELECT CASE WHEN jsonb_typeof(i.metadata_json)='object' THEN i.metadata_json - 'source_fingerprint' ELSE i.metadata_json END
  FROM public.engagement_items i JOIN public.engagement_campaigns c ON c.id=i.campaign_id
  LEFT JOIN public.workspace_members m ON m.workspace_id=c.workspace_id AND m.user_id=auth.uid()
  WHERE i.id=p_id AND (m.user_id IS NOT NULL OR current_setting('role')='service_role'
    OR (session_user='postgres' AND current_setting('role')='none'))
$$;
CREATE FUNCTION public.comment_review_history(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = '' AS $$
  SELECT h.record_json #- '{metadata_json,source_fingerprint}'
  FROM public.engagement_item_history h JOIN public.engagement_campaigns c ON c.id=h.campaign_id
  JOIN public.workspace_members m ON m.workspace_id=c.workspace_id
  WHERE h.id=p_id AND m.user_id=auth.uid() AND m.role IN ('owner','admin','member')
$$;
REVOKE ALL ON FUNCTION public.comment_review_metadata(uuid), public.comment_review_history(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.comment_review_metadata(uuid), public.comment_review_history(uuid)
  TO authenticated, service_role;

-- No security_barrier: neither view filters rows, and the base table's row
-- rules already run first. The barrier would run the helper on every comment
-- in a campaign before the sort and limit of each page.
CREATE VIEW public.engagement_items_for_review WITH (security_invoker=true) AS
  SELECT id,campaign_id,category_id,title,body,submitted_by,status,source_type,
    latitude,longitude,moderation_notes,created_at,updated_at,geometry,photo_path,
    votes_count,parent_item_id,public.comment_review_metadata(id) AS metadata_json
  FROM public.engagement_items;
CREATE VIEW public.engagement_item_history_for_review WITH (security_invoker=true) AS
  SELECT id,campaign_id,item_id,actor_id,recorded_at,event,reason,
    public.comment_review_history(id) AS record_json FROM public.engagement_item_history;
REVOKE ALL ON public.engagement_items_for_review, public.engagement_item_history_for_review
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.engagement_items_for_review, public.engagement_item_history_for_review
  TO authenticated, service_role;

-- A signed-in moderator writes the redacted object back. Preserve the
-- server-only field even when the submitted JSON tries to replace it.
CREATE FUNCTION public.preserve_comment_code() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF current_user IN ('authenticated','anon') THEN
    IF jsonb_typeof(NEW.metadata_json) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Comment metadata must be an object' USING ERRCODE='22023';
    END IF;
    NEW.metadata_json := NEW.metadata_json - 'source_fingerprint';
  END IF;
  -- Translation cache writes may run under the service role too.
  IF TG_OP='UPDATE' AND jsonb_typeof(OLD.metadata_json)='object' AND OLD.metadata_json ? 'source_fingerprint' THEN
    NEW.metadata_json := NEW.metadata_json || jsonb_build_object('source_fingerprint',OLD.metadata_json->'source_fingerprint');
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.preserve_comment_code() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER preserve_comment_code BEFORE INSERT OR UPDATE OF metadata_json ON public.engagement_items
FOR EACH ROW EXECUTE FUNCTION public.preserve_comment_code();

-- Both invoker functions below checked publication against raw metadata.
-- Keep their RLS and privacy tests while using the redacted fields.
CREATE OR REPLACE FUNCTION public.engagement_cache_item_translation(p_item_id uuid, p_language text, p_translation text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE metadata jsonb;
BEGIN
  PERFORM FROM public.engagement_items WHERE id=p_item_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT i.metadata_json INTO metadata FROM public.engagement_items_for_review i
    WHERE i.id=p_item_id AND public.engagement_item_public_copy_allowed(i.status,i.metadata_json)
    AND (i.parent_item_id IS NULL OR EXISTS (
      SELECT FROM public.engagement_items_for_review p WHERE p.id=i.parent_item_id AND p.campaign_id=i.campaign_id
      AND p.parent_item_id IS NULL AND public.engagement_item_public_copy_allowed(p.status,p.metadata_json)));
  IF FOUND THEN
    UPDATE public.engagement_items SET metadata_json=coalesce(metadata,'{}') || jsonb_build_object(
      'ai_translations',coalesce(metadata->'ai_translations','{}') || jsonb_build_object(p_language,p_translation))
    WHERE id=p_item_id;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.read_engagement_response_snapshot(p_campaign uuid, p_published_only boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE STRICT SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $$
 SELECT jsonb_build_object('campaignId',p_campaign,'publishedOnly',p_published_only,'count',count(*),
  'entries',COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY entry.sort_order,entry.created_at,entry.id),'[]'::jsonb))
 FROM (
  SELECT id,campaign_id,category_id,theme_title,you_said,we_did,status,ai_assisted,source_item_ids,sort_order,published_at,created_at,updated_at
  FROM public.engagement_closeloop_entries
  WHERE campaign_id=p_campaign AND (NOT p_published_only OR (status='published'
   AND public.read_engagement_synthesis_response_public_eligibility(p_campaign,id)
   AND NOT EXISTS(SELECT 1 FROM unnest(source_item_ids) source_id WHERE NOT EXISTS(
    SELECT 1 FROM public.engagement_items_for_review i WHERE i.id=source_id AND i.campaign_id=p_campaign AND public.engagement_item_public_copy_allowed(i.status,i.metadata_json)
     AND (i.parent_item_id IS NULL OR EXISTS(SELECT 1 FROM public.engagement_items_for_review p WHERE p.id=i.parent_item_id AND p.campaign_id=p_campaign
      AND p.parent_item_id IS NULL AND public.engagement_item_public_copy_allowed(p.status,p.metadata_json)))
   ))))
 ) entry;
$$;
