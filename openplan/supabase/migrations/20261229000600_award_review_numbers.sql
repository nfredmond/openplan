-- JSON.parse loses scale, precision and even range. Keep safe whole numbers
-- (including byte counts) numeric. Carry every other number as exact text.
-- Bind the original state as well so a number cannot silently become a string.
CREATE FUNCTION public.award_review_numbers(value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER SET search_path = '' AS $$
DECLARE n numeric;
BEGIN
  CASE jsonb_typeof(value)
    WHEN 'object' THEN
      RETURN coalesce((SELECT jsonb_object_agg(e.key, public.award_review_numbers(e.value))
                       FROM jsonb_each(value) e), '{}'::jsonb);
    WHEN 'array' THEN
      RETURN coalesce((SELECT jsonb_agg(public.award_review_numbers(e.value) ORDER BY e.ord)
                       FROM jsonb_array_elements(value) WITH ORDINALITY e(value,ord)), '[]'::jsonb);
    WHEN 'number' THEN
      n := trim_scale(value::numeric);
      IF n = trunc(n) AND abs(n) <= 9007199254740991 THEN RETURN to_jsonb(n); END IF;
      RETURN to_jsonb(n::text);
    ELSE RETURN value;
  END CASE;
END $$;
REVOKE ALL ON FUNCTION public.award_review_numbers(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.award_review_numbers(jsonb) TO service_role;

-- Keep the lock order, provenance checks and field selection of 20261024200100.
-- Preview and apply both obtain this state. Receipt replay bypasses it.
CREATE OR REPLACE FUNCTION public.award_handoff_state(p_actor uuid,p_award uuid,p_opportunity uuid,p_sources jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE a public.funding_awards; o public.funding_opportunities; v_source jsonb; v_document public.kb_documents; e public.funding_opportunity_application_exports; obj storage.objects; refs jsonb:='[]'; proposal jsonb; application_snapshot jsonb; raw_state jsonb;
BEGIN
 IF current_user NOT IN ('service_role','postgres') OR p_actor IS NULL THEN RAISE EXCEPTION 'Server actor required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(713,1);
 SELECT * INTO STRICT a FROM public.funding_awards WHERE id=p_award;
 PERFORM pg_advisory_xact_lock(hashtextextended(a.workspace_id::text,713));
 PERFORM FROM public.workspace_members WHERE workspace_id=a.workspace_id AND user_id=p_actor AND role IN ('owner','admin','member') FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Current programs writer required' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT a FROM public.funding_awards WHERE id=p_award FOR UPDATE;
 SELECT * INTO STRICT o FROM public.funding_opportunities WHERE id=p_opportunity FOR UPDATE;
 IF o.workspace_id<>a.workspace_id OR o.project_id IS DISTINCT FROM a.project_id OR o.pursuit_kind<>'grant' OR a.funding_opportunity_id IS NOT NULL AND a.funding_opportunity_id<>o.id THEN RAISE EXCEPTION 'Select a grant and matching award/project' USING ERRCODE='22023'; END IF;
 PERFORM FROM public.projects WHERE id=a.project_id AND workspace_id=a.workspace_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Project unavailable' USING ERRCODE='42501'; END IF;
 PERFORM FROM public.funding_opportunity_application_sections WHERE opportunity_id=o.id ORDER BY id FOR UPDATE;
 PERFORM FROM public.funding_opportunity_section_drafts WHERE opportunity_id=o.id ORDER BY id FOR SHARE;
 PERFORM FROM public.funding_opportunity_attachments WHERE opportunity_id=o.id ORDER BY id FOR SHARE;
 PERFORM FROM public.funding_opportunity_application_exports WHERE opportunity_id=o.id ORDER BY id FOR SHARE;
 IF EXISTS(SELECT FROM public.funding_opportunity_application_sections s WHERE s.opportunity_id=o.id AND (s.workspace_id<>a.workspace_id OR s.finalized_from_draft_id IS NOT NULL AND NOT EXISTS(SELECT FROM public.funding_opportunity_section_drafts d WHERE d.id=s.finalized_from_draft_id AND d.opportunity_id=o.id AND d.section_id=s.id AND d.workspace_id=a.workspace_id)))
 OR EXISTS(SELECT FROM public.funding_opportunity_section_drafts d WHERE d.opportunity_id=o.id AND d.workspace_id<>a.workspace_id)
 OR EXISTS(SELECT FROM public.funding_opportunity_attachments x WHERE x.opportunity_id=o.id AND x.workspace_id<>a.workspace_id)
 THEN RAISE EXCEPTION 'Application provenance scope is inconsistent' USING ERRCODE='42501'; END IF;
 -- Final text and finalizer/provenance identity share the application audience.
 -- Never copy private draft grounding, report text, attachment metadata or arbitrary URLs.
 proposal:=jsonb_build_object('label','Current reviewed application, not proof of submission','opportunityId',o.id,'title',o.title,
  'sections',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'key',x.section_key,'title',x.title,'status',x.status,'finalText',x.final_markdown,'finalizer',x.finalized_by,'finalizedAt',x.finalized_at,'recordedEditor',x.updated_by,'finalizerBasis','Retained finalizer columns; null remains unrecorded legacy provenance','finalizedFromDraftId',x.finalized_from_draft_id,'updatedAt',x.updated_at) ORDER BY x.id) FROM public.funding_opportunity_application_sections x WHERE x.opportunity_id=o.id),'[]'),
  'draftProvenance',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'sectionId',x.section_id,'author',x.created_by,'createdAt',x.created_at,'revisionOf',x.revision_of,'model',x.model,'origin',x.origin,'groundedSentenceCount',x.grounded_sentence_count,'totalSentenceCount',x.total_sentence_count) ORDER BY x.id) FROM public.funding_opportunity_section_drafts x WHERE x.opportunity_id=o.id),'[]'),
  'attachments',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'key',x.attachment_key,'required',x.required,'status',x.status,'kbDocumentId',CASE WHEN EXISTS(SELECT FROM public.kb_documents d WHERE d.id=x.kb_document_id AND d.workspace_id=a.workspace_id AND public.handoff_ordinary_pdf(d)) THEN x.kb_document_id END,'availability',CASE WHEN x.report_artifact_id IS NOT NULL THEN 'Excluded source family; not retained' ELSE 'Select an allowed PDF separately' END) ORDER BY x.id) FROM public.funding_opportunity_attachments x WHERE x.opportunity_id=o.id),'[]'));
 application_snapshot:=proposal;
 IF a.latest_handoff_revision_id IS NOT NULL THEN SELECT r.proposal INTO proposal FROM public.funding_award_handoff_revisions r WHERE r.award_id=a.id ORDER BY r.sequence LIMIT 1; END IF;
 FOR v_source IN SELECT value FROM jsonb_array_elements(p_sources) ORDER BY value->>'family',value->>'id' LOOP
  IF v_source->>'family'='kb_pdf' THEN
   SELECT * INTO v_document FROM public.kb_documents WHERE id=(v_source->>'id')::uuid AND workspace_id=a.workspace_id FOR SHARE;
   IF v_document.id IS NULL OR NOT coalesce(public.handoff_ordinary_pdf(v_document),false) THEN RAISE EXCEPTION 'Only ordinary same-audience uploaded PDFs are allowed' USING ERRCODE='42501'; END IF;
   SELECT * INTO obj FROM storage.objects WHERE bucket_id='kb-documents' AND name=substring(v_document.storage_ref FROM length('storage://kb-documents/')+1) FOR SHARE;
   IF obj.id IS NULL THEN RAISE EXCEPTION 'Original PDF unavailable' USING ERRCODE='22023'; END IF;
   refs:=refs||jsonb_build_array(v_source||jsonb_build_object('bucket',obj.bucket_id,'objectName',obj.name,'objectIdentity',to_jsonb(obj)-'last_accessed_at'-'updated_at','checksum',v_document.checksum,'byteSize',v_document.byte_size));
  ELSIF v_source->>'family'='application_pdf' THEN
   SELECT * INTO e FROM public.funding_opportunity_application_exports WHERE id=(v_source->>'id')::uuid AND opportunity_id=o.id AND workspace_id=a.workspace_id FOR SHARE;
   IF e.id IS NULL OR e.storage_path NOT LIKE a.workspace_id||'/'||o.id||'/%' THEN RAISE EXCEPTION 'Application export unavailable' USING ERRCODE='42501'; END IF;
   -- Legacy exports have no checksum. Explicitly refuse rather than attest guessed bytes.
   RAISE EXCEPTION 'Application PDF exports lack an immutable upload checksum in this installation; use reviewed application rows and an ordinary uploaded notice PDF. Export retention is not enabled.' USING ERRCODE='22023';
  ELSE RAISE EXCEPTION 'Source family excluded' USING ERRCODE='42501'; END IF;
 END LOOP;
 PERFORM FROM public.project_submittals WHERE project_id=a.project_id ORDER BY id FOR UPDATE;
 PERFORM FROM public.project_milestones WHERE project_id=a.project_id ORDER BY id FOR UPDATE;
 PERFORM FROM public.billing_invoice_records WHERE funding_award_id=a.id ORDER BY id FOR UPDATE;
 raw_state:=jsonb_build_object('awardId',a.id,'workspaceId',a.workspace_id,'projectId',a.project_id,'opportunityId',o.id,
  'expectedLatest',a.latest_handoff_revision_id,'expectedCurrent',a.current_handoff_revision_id,'spendingStatus',a.spending_status,
  'proposal',proposal,'currentApplicationSnapshot',application_snapshot,'applicationMemberFingerprint',encode(sha256(convert_to(coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id)::text FROM public.funding_opportunity_application_sections x WHERE x.opportunity_id=o.id),'[]')||coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id)::text FROM public.funding_opportunity_section_drafts x WHERE x.opportunity_id=o.id),'[]')||coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id)::text FROM public.funding_opportunity_attachments x WHERE x.opportunity_id=o.id),'[]')||coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id)::text FROM public.funding_opportunity_application_exports x WHERE x.opportunity_id=o.id),'[]'),'UTF8')),'hex'),'sources',refs,
  'occurrences',coalesce((SELECT jsonb_agg(to_jsonb(x)||jsonb_build_object('outcome',coalesce((SELECT to_jsonb(t) FROM public.project_submittals t WHERE t.id=x.submittal_id),(SELECT to_jsonb(t) FROM public.project_milestones t WHERE t.id=x.milestone_id))) ORDER BY x.id) FROM public.funding_award_handoff_occurrences x WHERE x.revision_id=a.current_handoff_revision_id AND x.requirement->>'disposition'<>'withdraw'),'[]'),
  'legacyObligations',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM public.project_milestones m WHERE m.funding_award_id=a.id AND m.project_id=a.project_id AND m.milestone_type='obligation' AND m.handoff_origin_revision_id IS NULL),'[]'),
  'invoices',coalesce((SELECT jsonb_agg(to_jsonb(i)||jsonb_build_object('amount',i.amount::text,'retention_amount',i.retention_amount::text,'net_amount',i.net_amount::text) ORDER BY i.id) FROM public.billing_invoice_records i WHERE i.funding_award_id=a.id),'[]'));
 RETURN public.award_review_numbers(raw_state) || jsonb_build_object(
   'rawStateSha256', encode(sha256(convert_to(raw_state::text,'UTF8')),'hex'));
END $$;
