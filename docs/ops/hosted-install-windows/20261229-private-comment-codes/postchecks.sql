DO $check$
BEGIN
  IF EXISTS (SELECT FROM (VALUES ('public.engagement_items','metadata_json'),
          ('public.engagement_item_history','record_json'),
          ('public.engagement_response_write_receipts','payload_json')) AS t(rel,col)
        WHERE has_column_privilege('authenticated',rel,col,'SELECT')
           OR has_column_privilege('anon',rel,col,'SELECT')
           OR NOT has_column_privilege('service_role',rel,col,'SELECT'))
    OR NOT has_column_privilege('authenticated','public.engagement_items','body','SELECT')
    OR NOT has_column_privilege('authenticated','public.engagement_item_history','id','SELECT')
    OR NOT has_column_privilege('authenticated','public.engagement_response_write_receipts','request_id','SELECT')
  THEN RAISE EXCEPTION 'Comment column permissions differ'; END IF;
  IF (SELECT count(*) FROM pg_class WHERE oid IN ('public.engagement_items_for_review'::regclass,
        'public.engagement_item_history_for_review'::regclass)
      AND reloptions @> ARRAY['security_invoker=true','security_barrier=true']
      AND has_table_privilege('authenticated',oid,'SELECT') AND NOT has_table_privilege('anon',oid,'SELECT'))<>2
    OR (SELECT count(*) FROM pg_proc WHERE oid IN ('public.comment_review_metadata(uuid)'::regprocedure,
        'public.comment_review_history(uuid)'::regprocedure)
      AND prosecdef AND proconfig=ARRAY['search_path=""'] AND prosrc LIKE '%source_fingerprint%'
      AND prosrc LIKE '%auth.uid()%' AND NOT has_function_privilege('anon',oid,'EXECUTE'))<>2
    OR NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.engagement_items'::regclass
      AND tgfoid='public.preserve_comment_code()'::regprocedure AND tgenabled='O')
    OR (SELECT count(*) FROM pg_proc WHERE oid IN ('public.engagement_cache_item_translation(uuid,text,text)'::regprocedure,
        'public.read_engagement_response_snapshot(uuid,boolean)'::regprocedure)
      AND NOT prosecdef AND prosrc LIKE '%engagement_items_for_review%')<>2
  THEN RAISE EXCEPTION 'Comment views, functions or preservation trigger differ'; END IF;
END
$check$;
