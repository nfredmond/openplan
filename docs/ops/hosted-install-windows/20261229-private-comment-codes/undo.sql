-- Pre-cutover only. Restoring these grants reopens the exposure.
CREATE OR REPLACE FUNCTION public.read_engagement_response_snapshot(p_campaign uuid,p_published_only boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('campaignId',p_campaign,'publishedOnly',p_published_only,'count',count(*),
  'entries',COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY entry.sort_order,entry.created_at,entry.id),'[]'::jsonb))
 FROM (
  SELECT id,campaign_id,category_id,theme_title,you_said,we_did,status,ai_assisted,source_item_ids,sort_order,published_at,created_at,updated_at
  FROM engagement_closeloop_entries
  WHERE campaign_id=p_campaign AND (NOT p_published_only OR (status='published'
   AND public.read_engagement_synthesis_response_public_eligibility(p_campaign,id)
   AND NOT EXISTS(SELECT 1 FROM unnest(source_item_ids) source_id WHERE NOT EXISTS(
    SELECT 1 FROM engagement_items i WHERE i.id=source_id AND i.campaign_id=p_campaign AND public.engagement_item_public_copy_allowed(i.status,i.metadata_json)
     AND (i.parent_item_id IS NULL OR EXISTS(SELECT 1 FROM engagement_items p WHERE p.id=i.parent_item_id AND p.campaign_id=p_campaign
      AND p.parent_item_id IS NULL AND public.engagement_item_public_copy_allowed(p.status,p.metadata_json)))
   ))))
 ) entry;
$$;
CREATE OR REPLACE FUNCTION public.engagement_cache_item_translation(p_item_id uuid, p_language text, p_translation text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'public', 'pg_catalog'
AS $function$
  UPDATE engagement_items
  SET metadata_json =
        coalesce(metadata_json, '{}'::jsonb)
        || jsonb_build_object(
             'ai_translations',
             coalesce(metadata_json -> 'ai_translations', '{}'::jsonb)
               || jsonb_build_object(p_language, p_translation)
           )
  WHERE id = p_item_id
    AND public.engagement_item_public_copy_allowed(status,metadata_json)
    AND (parent_item_id IS NULL OR EXISTS (
      SELECT 1 FROM public.engagement_items parent WHERE parent.id=engagement_items.parent_item_id
        AND parent.campaign_id=engagement_items.campaign_id AND parent.parent_item_id IS NULL
        AND public.engagement_item_public_copy_allowed(parent.status,parent.metadata_json)));
$function$;
DROP TRIGGER preserve_comment_code ON public.engagement_items;
DROP FUNCTION public.preserve_comment_code();
DROP VIEW public.engagement_items_for_review, public.engagement_item_history_for_review;
DROP FUNCTION public.comment_review_metadata(uuid), public.comment_review_history(uuid);
REVOKE SELECT (id,campaign_id,category_id,title,body,submitted_by,status,source_type,
  latitude,longitude,moderation_notes,created_by,created_at,updated_at,geometry,photo_path,
  votes_count,parent_item_id,request_id,request_sha256,configuration_version_id,
  review_expected_updated_at,review_reason) ON public.engagement_items FROM authenticated;
REVOKE SELECT (id,campaign_id,item_id,actor_id,recorded_at,event,reason)
  ON public.engagement_item_history FROM authenticated;
REVOKE SELECT (campaign_id,request_id,workspace_id,response_id,actor_id,operation,
  payload_sha256,before_record,result_json,created_at)
  ON public.engagement_response_write_receipts FROM authenticated;

GRANT SELECT ON public.engagement_items TO anon, authenticated;
GRANT SELECT ON public.engagement_item_history, public.engagement_response_write_receipts TO authenticated;
