-- Source candidate only. No installation is marked ready by this migration.
-- Native hard bounds for every signed request shape and occupied-key retirement
-- must be established separately before the database owner records readiness.
BEGIN;
CREATE SCHEMA openplan_aerial_intake;
REVOKE ALL ON SCHEMA openplan_aerial_intake FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA openplan_aerial_intake REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA openplan_aerial_intake REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA openplan_aerial_intake REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE openplan_aerial_intake.readiness (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), target text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'unassessed' CHECK (status IN ('unassessed','verified','revoked')),
  staging_bound bigint CHECK (staging_bound > 0), application_ceiling bigint CHECK (application_ceiling > 0),
  staging_bucket_limit bigint CHECK (staging_bucket_limit > 0),
  configuration jsonb, native_evidence jsonb,
  CHECK (status <> 'verified' OR ((
    staging_bound IS NOT NULL AND application_ceiling IS NOT NULL AND staging_bucket_limit IS NOT NULL
    AND jsonb_typeof(configuration)='object' AND jsonb_typeof(native_evidence)='object'
    AND native_evidence @> '{"raw_known_length":true,"raw_unknown_length":true,"multipart_known_length":true,"multipart_unknown_length":true,"misleading_headers":true,"final_write":true,"one_byte_tombstone":true,"non_upsert_retirement":true,"configuration_fenced":true}'::jsonb
    AND length(native_evidence->>'storage_version') > 0
    AND length(native_evidence->>'observation_ref') > 0
    AND length(native_evidence->>'reviewed_by') > 0
    AND length(native_evidence->>'candidate_commit') > 0
  ) IS TRUE))
);
COMMENT ON TABLE openplan_aerial_intake.readiness IS
  'Empty by default. No application RPC can grant readiness. Owner-recorded native evidence requires separate review; an operator byte declaration alone is insufficient.';

-- Terminal request refusals have no object keys or byte reservations. Retain
-- their identity so an in-flight duplicate cannot admit after safe dismissal.
CREATE TABLE openplan_aerial_intake.refusals (
  actor_id uuid NOT NULL, request_id uuid NOT NULL, workspace_id uuid NOT NULL, project_id uuid, mission_id uuid NOT NULL,
  filename text NOT NULL, safe_filename text NOT NULL, declared_bytes bigint NOT NULL CHECK (declared_bytes>0),
  reason text NOT NULL CHECK (reason IN ('over_ceiling','quota_refused','cancelled')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(actor_id,request_id)
);

CREATE TABLE openplan_aerial_intake.intakes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), request_id uuid NOT NULL,
  actor_id uuid NOT NULL, workspace_id uuid NOT NULL, project_id uuid, mission_id uuid NOT NULL,
  candidate_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(), filename text NOT NULL,
  safe_filename text NOT NULL, declared_bytes bigint NOT NULL CHECK (declared_bytes > 0),
  staging_bound bigint NOT NULL CHECK (staging_bound > 0), final_bound bigint NOT NULL CHECK (final_bound > 0),
  readiness_id uuid NOT NULL, configuration jsonb NOT NULL, native_evidence jsonb NOT NULL,
  state text NOT NULL DEFAULT 'awaiting_upload' CHECK (state IN ('awaiting_upload','verifying','pinned','attached','deduped','rejected','cancelled','expired')),
  pinned jsonb, receipt jsonb, generation bigint NOT NULL DEFAULT 0,
  claim_token uuid, claim_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  admission_until timestamptz NOT NULL DEFAULT clock_timestamp() + interval '2 hours',
  signing_possible boolean NOT NULL DEFAULT true,
  UNIQUE(actor_id,request_id), CHECK (declared_bytes <= final_bound AND declared_bytes <= staging_bound),
  CHECK ((claim_token IS NULL) = (claim_until IS NULL)),
  CHECK ((state IN ('attached','deduped')) = (receipt IS NOT NULL))
);
-- No parent foreign keys: custody and cleanup survive every parent deletion.
CREATE TABLE openplan_aerial_intake.keys (
  intake_id uuid NOT NULL REFERENCES openplan_aerial_intake.intakes(id),
  kind text NOT NULL CHECK (kind IN ('staging','final')), workspace_id uuid NOT NULL,
  bucket text NOT NULL, path text NOT NULL, allowance bigint NOT NULL CHECK (allowance >= 1),
  retired boolean NOT NULL DEFAULT false, sealed boolean NOT NULL DEFAULT false,
  tombstone_hex text NOT NULL DEFAULT '30' CHECK (tombstone_hex='30'),
  tombstone_size integer NOT NULL DEFAULT 1 CHECK (tombstone_size=1),
  tombstone_sha256 text NOT NULL DEFAULT '5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9'
    CHECK (tombstone_sha256='5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9'),
  generation bigint NOT NULL DEFAULT 0, claim_token uuid, claim_until timestamptz,
  last_selected_at timestamptz, last_failure text,
  PRIMARY KEY(intake_id,kind), UNIQUE(bucket,path),
  CHECK (NOT sealed OR retired), CHECK ((claim_token IS NULL)=(claim_until IS NULL))
);
CREATE INDEX aerial_intake_expiry ON openplan_aerial_intake.intakes(admission_until,id)
  WHERE state IN ('awaiting_upload','verifying','pinned');
CREATE INDEX aerial_intake_cleanup_rotation ON openplan_aerial_intake.keys(last_selected_at ASC NULLS FIRST,intake_id,kind) WHERE retired;
ALTER TABLE openplan_aerial_intake.readiness ENABLE ROW LEVEL SECURITY;
ALTER TABLE openplan_aerial_intake.refusals ENABLE ROW LEVEL SECURITY;
ALTER TABLE openplan_aerial_intake.intakes ENABLE ROW LEVEL SECURITY;
ALTER TABLE openplan_aerial_intake.keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA openplan_aerial_intake FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA openplan_aerial_intake FROM PUBLIC,anon,authenticated,service_role;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES('aerial-imagery-staging','aerial-imagery-staging',false,67108864,NULL)
ON CONFLICT(id) DO NOTHING;
-- Existing incompatible provisioning is not silently repaired or marked ready.

CREATE FUNCTION openplan_aerial_intake.guard_intake() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF (to_jsonb(NEW)-ARRAY['state','pinned','receipt','generation','claim_token','claim_until'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['state','pinned','receipt','generation','claim_token','claim_until'])
    OR (OLD.pinned IS NOT NULL AND NEW.pinned IS DISTINCT FROM OLD.pinned)
    OR (OLD.receipt IS NOT NULL AND NEW.receipt IS DISTINCT FROM OLD.receipt)
    OR (OLD.state IN ('attached','deduped','rejected','cancelled','expired') AND NEW IS DISTINCT FROM OLD)
    OR (NEW.state IN ('attached','deduped') AND OLD.state<>'pinned')
    OR NEW.generation<OLD.generation
    OR (NEW.state NOT IN ('attached','deduped','rejected','cancelled','expired') AND
      NOT ((OLD.state='awaiting_upload' AND NEW.state IN ('awaiting_upload','verifying'))
        OR (OLD.state='verifying' AND NEW.state IN ('verifying','pinned'))
        OR (OLD.state='pinned' AND NEW.state='pinned')))
  THEN RAISE EXCEPTION 'Aerial intake identity or transition differs' USING ERRCODE='PT409'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aerial_intake_identity BEFORE UPDATE ON openplan_aerial_intake.intakes
FOR EACH ROW EXECUTE FUNCTION openplan_aerial_intake.guard_intake();

CREATE FUNCTION openplan_aerial_intake.guard_key() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF (to_jsonb(NEW)-ARRAY['allowance','retired','sealed','generation','claim_token','claim_until','last_selected_at','last_failure'])
    IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['allowance','retired','sealed','generation','claim_token','claim_until','last_selected_at','last_failure'])
    OR (OLD.retired AND NOT NEW.retired) OR (OLD.sealed AND NOT NEW.sealed)
    OR NEW.allowance > OLD.allowance THEN
    RAISE EXCEPTION 'Aerial object custody cannot be reassigned' USING ERRCODE='PT409';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aerial_key_identity BEFORE UPDATE ON openplan_aerial_intake.keys
FOR EACH ROW EXECUTE FUNCTION openplan_aerial_intake.guard_key();

CREATE OR REPLACE FUNCTION public.workspace_storage_bytes(p_workspace_id uuid)
RETURNS bigint LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actual numeric; reserved numeric;
BEGIN
  IF p_workspace_id IS NULL THEN RAISE EXCEPTION 'Name the workspace' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM storage.objects o WHERE o.name LIKE p_workspace_id::text||'/%'
    AND (o.metadata->>'size' IS NULL OR o.metadata->>'size' !~ '^[0-9]{1,18}$')) THEN
    RAISE EXCEPTION 'Workspace storage size is unknown' USING ERRCODE='55000';
  END IF;
  SELECT coalesce(sum((o.metadata->>'size')::numeric),0) INTO actual
    FROM storage.objects o WHERE o.name LIKE p_workspace_id::text||'/%';
  SELECT coalesce(sum(greatest(k.allowance-coalesce((o.metadata->>'size')::bigint,0),0)),0) INTO reserved
    FROM openplan_aerial_intake.keys k LEFT JOIN storage.objects o ON o.bucket_id=k.bucket AND o.name=k.path
    WHERE k.workspace_id=p_workspace_id;
  RETURN (actual+reserved)::bigint;
END $$;

CREATE FUNCTION openplan_aerial_intake.writer(p_actor uuid,p_mission uuid)
RETURNS public.aerial_missions LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE original public.aerial_missions; current_mission public.aerial_missions; member_role text;
BEGIN
  SELECT * INTO original FROM public.aerial_missions WHERE id=p_mission;
  IF NOT FOUND OR NOT openplan_odm_private.lock_actor(p_actor) THEN
    RAISE EXCEPTION 'Aerial writer unavailable' USING ERRCODE='42501'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('aerial-intake-workspace:'||original.workspace_id::text,0)) THEN
    RAISE EXCEPTION 'Aerial admission is busy' USING ERRCODE='55P03'; END IF;
  PERFORM 1 FROM public.workspaces WHERE id=original.workspace_id FOR KEY SHARE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Aerial workspace unavailable' USING ERRCODE='42501'; END IF;
  IF original.project_id IS NOT NULL THEN
    PERFORM 1 FROM public.projects WHERE id=original.project_id AND workspace_id=original.workspace_id FOR SHARE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'Aerial project scope differs' USING ERRCODE='42501'; END IF;
  END IF;
  SELECT * INTO current_mission FROM public.aerial_missions WHERE id=p_mission FOR SHARE NOWAIT;
  IF NOT FOUND OR current_mission.workspace_id IS DISTINCT FROM original.workspace_id
    OR current_mission.project_id IS DISTINCT FROM original.project_id THEN
    RAISE EXCEPTION 'Aerial mission scope differs' USING ERRCODE='42501'; END IF;
  SELECT role INTO member_role FROM public.workspace_members
    WHERE workspace_id=original.workspace_id AND user_id=p_actor FOR SHARE NOWAIT;
  IF NOT FOUND OR member_role IS NULL OR member_role NOT IN ('owner','admin','member') THEN
    RAISE EXCEPTION 'Aerial writer permission unavailable' USING ERRCODE='42501'; END IF;
  RETURN current_mission;
END $$;

CREATE FUNCTION public.aerial_photo_intake_readiness(p_target text,p_app_ceiling bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r openplan_aerial_intake.readiness; b storage.buckets; f storage.buckets;
BEGIN
  SELECT * INTO r FROM openplan_aerial_intake.readiness WHERE target=p_target AND status='verified';
  IF NOT FOUND OR r.application_ceiling IS DISTINCT FROM p_app_ceiling THEN RETURN jsonb_build_object('status','unassessed'); END IF;
  SELECT * INTO b FROM storage.buckets WHERE id='aerial-imagery-staging';
  SELECT * INTO f FROM storage.buckets WHERE id='aerial-imagery';
  IF b.id IS NULL OR f.id IS NULL OR b.public OR f.public OR b.allowed_mime_types IS NOT NULL
    OR f.allowed_mime_types IS NOT NULL OR b.file_size_limit IS DISTINCT FROM r.staging_bucket_limit
    OR (f.file_size_limit IS NOT NULL AND f.file_size_limit < p_app_ceiling) THEN
    RETURN jsonb_build_object('status','unassessed'); END IF;
  RETURN jsonb_build_object('status','ready','id',r.id,'stagingBound',r.staging_bound,
    'finalBound',r.application_ceiling,'configuration',r.configuration,'nativeEvidence',r.native_evidence);
END $$;

CREATE FUNCTION openplan_aerial_intake.snapshot(p_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT to_jsonb(i)||jsonb_build_object('keys',(SELECT jsonb_object_agg(k.kind,to_jsonb(k))
    FROM openplan_aerial_intake.keys k WHERE k.intake_id=i.id),
    'admission_open',i.state IN ('awaiting_upload','verifying','pinned') AND i.admission_until>clock_timestamp(),
    'present',CASE WHEN i.receipt IS NULL THEN false ELSE EXISTS(SELECT 1 FROM public.aerial_imagery a
      WHERE a.id=(i.receipt->>'winnerId')::uuid AND a.storage_bucket=i.receipt->>'winnerBucket'
        AND a.storage_path=i.receipt->>'winnerPath') END)
  FROM openplan_aerial_intake.intakes i WHERE i.id=p_id;
$$;

CREATE FUNCTION openplan_aerial_intake.close_intake(p_id uuid,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i openplan_aerial_intake.intakes;
BEGIN
  IF p_reason NOT IN ('rejected','cancelled','expired') THEN RAISE EXCEPTION 'Invalid intake closure' USING ERRCODE='22023'; END IF;
  SELECT * INTO i FROM openplan_aerial_intake.intakes WHERE id=p_id FOR UPDATE NOWAIT;
  IF NOT FOUND OR i.state IN ('attached','deduped','rejected','cancelled','expired') THEN RETURN; END IF;
  UPDATE openplan_aerial_intake.intakes SET state=p_reason, generation=generation+1,claim_token=NULL,claim_until=NULL WHERE id=p_id;
  UPDATE openplan_aerial_intake.keys SET retired=true WHERE intake_id=p_id;
END $$;

CREATE FUNCTION public.start_aerial_photo_intake(p_actor uuid,p_mission uuid,p_request uuid,
  p_filename text,p_safe_filename text,p_declared bigint,p_target text,p_app_ceiling bigint,p_quota bigint,p_cancel boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.aerial_missions; i openplan_aerial_intake.intakes; r openplan_aerial_intake.refusals;
  ready jsonb; used bigint; refusal jsonb; reason text;
BEGIN
  m:=openplan_aerial_intake.writer(p_actor,p_mission);
  IF p_cancel IS NULL OR p_request IS NULL OR p_declared IS NULL OR p_declared < 1 OR p_app_ceiling IS NULL OR p_app_ceiling < 1 OR p_quota IS NULL OR p_quota < 1
    OR p_filename IS NULL OR length(p_filename) NOT BETWEEN 1 AND 255
    OR p_safe_filename IS NULL OR p_safe_filename !~ '^[A-Za-z0-9-][A-Za-z0-9._-]{0,159}$' THEN
    RAISE EXCEPTION 'Invalid photo intent' USING ERRCODE='22023'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('aerial-intake-request:'||p_actor::text||':'||p_request::text,0)) THEN
    RAISE EXCEPTION 'Photo request is busy' USING ERRCODE='55P03'; END IF;
  SELECT * INTO i FROM openplan_aerial_intake.intakes WHERE actor_id=p_actor AND request_id=p_request FOR UPDATE NOWAIT;
  IF FOUND THEN
    IF i.mission_id<>p_mission OR i.workspace_id<>m.workspace_id OR i.project_id IS DISTINCT FROM m.project_id
      OR i.filename<>p_filename OR i.safe_filename<>p_safe_filename OR i.declared_bytes<>p_declared THEN
      RAISE EXCEPTION 'Photo request identity differs' USING ERRCODE='PT409'; END IF;
    IF p_cancel THEN PERFORM openplan_aerial_intake.close_intake(i.id,'cancelled');
    ELSIF i.admission_until<=clock_timestamp() THEN PERFORM openplan_aerial_intake.close_intake(i.id,'expired'); END IF;
    RETURN openplan_aerial_intake.snapshot(i.id);
  END IF;
  -- Only this locked, identity-bound absence path can confirm no admission.
  -- Recovery cancellation never inserts an intake or object key.
  refusal:=jsonb_build_object('protocol','aerial-photo-no-admission.v1','state','not_admitted',
    'actorId',p_actor,'missionId',p_mission,'requestId',p_request,'filename',p_filename,'byteSize',p_declared);
  SELECT * INTO r FROM openplan_aerial_intake.refusals WHERE actor_id=p_actor AND request_id=p_request;
  IF FOUND THEN
    IF r.mission_id<>p_mission OR r.workspace_id<>m.workspace_id OR r.project_id IS DISTINCT FROM m.project_id
      OR r.filename<>p_filename OR r.safe_filename<>p_safe_filename OR r.declared_bytes<>p_declared THEN
      RAISE EXCEPTION 'Photo refusal identity differs' USING ERRCODE='PT409'; END IF;
    RETURN refusal||jsonb_build_object('reason',r.reason);
  END IF;
  IF p_cancel THEN reason:='cancelled';
  ELSE
    ready:=public.aerial_photo_intake_readiness(p_target,p_app_ceiling);
    IF ready->>'status' IS DISTINCT FROM 'ready' THEN RAISE EXCEPTION 'Direct photo intake is unassessed' USING ERRCODE='55000'; END IF;
    IF p_declared>p_app_ceiling OR p_declared>(ready->>'stagingBound')::bigint THEN reason:='over_ceiling';
    ELSE
      used:=public.workspace_storage_bytes(m.workspace_id);
      IF used::numeric+(ready->>'stagingBound')::numeric+p_app_ceiling::numeric>p_quota::numeric THEN reason:='quota_refused'; END IF;
    END IF;
  END IF;
  IF reason IS NOT NULL THEN
    INSERT INTO openplan_aerial_intake.refusals(actor_id,request_id,workspace_id,project_id,mission_id,filename,safe_filename,declared_bytes,reason)
      VALUES(p_actor,p_request,m.workspace_id,m.project_id,p_mission,p_filename,p_safe_filename,p_declared,reason);
    RETURN refusal||jsonb_build_object('reason',reason);
  END IF;
  INSERT INTO openplan_aerial_intake.intakes(request_id,actor_id,workspace_id,project_id,mission_id,filename,safe_filename,
    declared_bytes,staging_bound,final_bound,readiness_id,configuration,native_evidence)
  VALUES(p_request,p_actor,m.workspace_id,m.project_id,p_mission,p_filename,p_safe_filename,p_declared,
    (ready->>'stagingBound')::bigint,p_app_ceiling,(ready->>'id')::uuid,ready->'configuration',ready->'nativeEvidence') RETURNING * INTO i;
  INSERT INTO openplan_aerial_intake.keys(intake_id,kind,workspace_id,bucket,path,allowance) VALUES
    (i.id,'staging',i.workspace_id,'aerial-imagery-staging',i.workspace_id::text||'/'||i.mission_id::text||'/'||i.actor_id::text||'/'||i.id::text||'.upload',i.staging_bound),
    (i.id,'final',i.workspace_id,'aerial-imagery',i.workspace_id::text||'/'||i.mission_id::text||'/'||i.candidate_id::text||'/'||i.safe_filename,i.final_bound);
  RETURN openplan_aerial_intake.snapshot(i.id);
END $$;

CREATE FUNCTION public.aerial_photo_intake_status(p_actor uuid,p_mission uuid,p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.aerial_missions;
BEGIN
  m:=openplan_aerial_intake.writer(p_actor,p_mission);
  IF NOT EXISTS(SELECT 1 FROM openplan_aerial_intake.intakes WHERE id=p_intake AND actor_id=p_actor AND mission_id=p_mission
    AND workspace_id=m.workspace_id AND project_id IS NOT DISTINCT FROM m.project_id) THEN
    RAISE EXCEPTION 'Photo intake unavailable' USING ERRCODE='42501'; END IF;
  RETURN openplan_aerial_intake.snapshot(p_intake);
END $$;

CREATE FUNCTION public.claim_aerial_photo_intake(p_actor uuid,p_mission uuid,p_intake uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i openplan_aerial_intake.intakes; m public.aerial_missions;
BEGIN
  m:=openplan_aerial_intake.writer(p_actor,p_mission);
  SELECT * INTO i FROM openplan_aerial_intake.intakes WHERE id=p_intake AND actor_id=p_actor AND mission_id=p_mission FOR UPDATE NOWAIT;
  IF NOT FOUND OR i.workspace_id<>m.workspace_id OR i.project_id IS DISTINCT FROM m.project_id THEN
    RAISE EXCEPTION 'Photo intake unavailable' USING ERRCODE='42501'; END IF;
  IF i.state IN ('attached','deduped','rejected','cancelled','expired') THEN RETURN openplan_aerial_intake.snapshot(i.id); END IF;
  IF i.admission_until<=clock_timestamp() THEN
    PERFORM openplan_aerial_intake.close_intake(i.id,'expired'); RETURN openplan_aerial_intake.snapshot(i.id); END IF;
  IF i.claim_until>clock_timestamp() THEN RETURN openplan_aerial_intake.snapshot(i.id)||'{"busy":true}'::jsonb; END IF;
  UPDATE openplan_aerial_intake.intakes SET state=CASE WHEN pinned IS NULL THEN 'verifying' ELSE 'pinned' END,
    generation=generation+1,claim_token=gen_random_uuid(),claim_until=clock_timestamp()+interval '90 seconds' WHERE id=i.id;
  RETURN openplan_aerial_intake.snapshot(i.id);
END $$;

CREATE FUNCTION openplan_aerial_intake.active(p_actor uuid,p_mission uuid,p_intake uuid,p_token uuid,p_generation bigint,p_current_ceiling bigint)
RETURNS openplan_aerial_intake.intakes LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i openplan_aerial_intake.intakes; m public.aerial_missions;
BEGIN
  m:=openplan_aerial_intake.writer(p_actor,p_mission);
  SELECT * INTO i FROM openplan_aerial_intake.intakes WHERE id=p_intake AND actor_id=p_actor AND mission_id=p_mission FOR UPDATE NOWAIT;
  IF NOT FOUND OR i.workspace_id IS DISTINCT FROM m.workspace_id OR i.project_id IS DISTINCT FROM m.project_id
    OR i.state NOT IN ('verifying','pinned') OR i.claim_token IS DISTINCT FROM p_token OR i.generation IS DISTINCT FROM p_generation
    OR i.claim_until IS NULL OR i.claim_until<=clock_timestamp() OR i.admission_until<=clock_timestamp()
    OR p_current_ceiling IS NULL OR p_current_ceiling<i.declared_bytes THEN
    RAISE EXCEPTION 'Photo claim or current authority expired' USING ERRCODE='PT409'; END IF;
  RETURN i;
END $$;

CREATE FUNCTION public.pin_aerial_photo_intake(p_actor uuid,p_mission uuid,p_intake uuid,p_token uuid,p_generation bigint,p_current_ceiling bigint,p_metadata jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i openplan_aerial_intake.intakes; k text; expected text[]:=ARRAY['byte_size','checksum_sha256','content_type','captured_at','gps_lat','gps_lon','gps_altitude_m','camera_make','camera_model','parser_version'];
BEGIN
  i:=openplan_aerial_intake.active(p_actor,p_mission,p_intake,p_token,p_generation,p_current_ceiling);
  IF p_metadata IS NULL OR jsonb_typeof(p_metadata)<>'object' OR NOT p_metadata ?& expected
    OR (SELECT count(*) FROM jsonb_object_keys(p_metadata))<>array_length(expected,1)
    OR jsonb_typeof(p_metadata->'byte_size')<>'number' OR (p_metadata->>'byte_size') !~ '^[0-9]+$'
    OR (p_metadata->>'byte_size')::bigint<>i.declared_bytes
    OR jsonb_typeof(p_metadata->'checksum_sha256') IS DISTINCT FROM 'string'
    OR (p_metadata->>'checksum_sha256') !~ '^[0-9a-f]{64}$'
    OR jsonb_typeof(p_metadata->'content_type') IS DISTINCT FROM 'string'
    OR p_metadata->>'content_type' NOT IN ('image/jpeg','image/png','image/tiff')
    OR p_metadata->>'parser_version' IS DISTINCT FROM 'aerial-exif.v1' THEN
    RAISE EXCEPTION 'Measured photo metadata differs' USING ERRCODE='22023'; END IF;
  FOREACH k IN ARRAY ARRAY['captured_at','camera_make','camera_model'] LOOP
    IF jsonb_typeof(p_metadata->k) NOT IN ('string','null') THEN RAISE EXCEPTION 'Invalid photo text metadata' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF p_metadata->>'captured_at' IS NOT NULL THEN
    IF (p_metadata->>'captured_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
      RAISE EXCEPTION 'Invalid photo capture instant' USING ERRCODE='22023'; END IF;
    PERFORM (p_metadata->>'captured_at')::timestamptz;
  END IF;
  FOREACH k IN ARRAY ARRAY['gps_lat','gps_lon','gps_altitude_m'] LOOP
    IF jsonb_typeof(p_metadata->k) NOT IN ('number','null') THEN RAISE EXCEPTION 'Invalid photo coordinate metadata' USING ERRCODE='22023'; END IF;
  END LOOP;
  IF (p_metadata->>'gps_lat' IS NULL)<>(p_metadata->>'gps_lon' IS NULL)
    OR abs((p_metadata->>'gps_lat')::numeric)>90 OR abs((p_metadata->>'gps_lon')::numeric)>180 THEN
    RAISE EXCEPTION 'Invalid photo location' USING ERRCODE='22023'; END IF;
  IF i.pinned IS NOT NULL AND i.pinned IS DISTINCT FROM p_metadata THEN
    RAISE EXCEPTION 'Photo metadata cannot be repinned' USING ERRCODE='PT409'; END IF;
  UPDATE openplan_aerial_intake.intakes SET state='pinned',pinned=p_metadata WHERE id=i.id;
  RETURN openplan_aerial_intake.snapshot(i.id);
END $$;

CREATE FUNCTION public.attach_aerial_photo_intake(p_actor uuid,p_mission uuid,p_intake uuid,p_token uuid,p_generation bigint,p_current_ceiling bigint,p_verified_bytes bigint,p_verified_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i openplan_aerial_intake.intakes; final_key openplan_aerial_intake.keys; winner public.aerial_imagery; result jsonb;
BEGIN
  i:=openplan_aerial_intake.active(p_actor,p_mission,p_intake,p_token,p_generation,p_current_ceiling);
  IF i.state<>'pinned' OR i.pinned IS NULL OR p_verified_bytes IS DISTINCT FROM (i.pinned->>'byte_size')::bigint
    OR p_verified_sha256 IS DISTINCT FROM i.pinned->>'checksum_sha256' THEN
    RAISE EXCEPTION 'Final photo readback differs' USING ERRCODE='PT409'; END IF;
  SELECT * INTO final_key FROM openplan_aerial_intake.keys WHERE intake_id=i.id AND kind='final' FOR UPDATE NOWAIT;
  IF NOT FOUND OR final_key.retired THEN RAISE EXCEPTION 'Final photo key is retired' USING ERRCODE='PT409'; END IF;
  INSERT INTO public.aerial_imagery(id,workspace_id,mission_id,storage_bucket,storage_path,original_filename,byte_size,checksum_sha256,
    content_type,captured_at,gps_lat,gps_lon,gps_altitude_m,camera_make,camera_model,uploaded_by)
  VALUES(i.candidate_id,i.workspace_id,i.mission_id,final_key.bucket,final_key.path,i.filename,p_verified_bytes,p_verified_sha256,
    i.pinned->>'content_type',(i.pinned->>'captured_at')::timestamptz,(i.pinned->>'gps_lat')::float8,(i.pinned->>'gps_lon')::float8,
    (i.pinned->>'gps_altitude_m')::numeric,i.pinned->>'camera_make',i.pinned->>'camera_model',i.actor_id)
  ON CONFLICT(mission_id,checksum_sha256) DO NOTHING;
  SELECT * INTO winner FROM public.aerial_imagery WHERE mission_id=i.mission_id AND checksum_sha256=p_verified_sha256 FOR SHARE NOWAIT;
  IF NOT FOUND OR winner.workspace_id<>i.workspace_id OR winner.byte_size<>p_verified_bytes THEN
    RAISE EXCEPTION 'Photo winner identity differs' USING ERRCODE='PT409'; END IF;
  result:=jsonb_build_object('winnerId',winner.id,'winnerBucket',winner.storage_bucket,'winnerPath',winner.storage_path,
    'imagery',to_jsonb(winner),'deduped',winner.id<>i.candidate_id,'completedAt',clock_timestamp());
  UPDATE openplan_aerial_intake.intakes SET state=CASE WHEN winner.id=i.candidate_id THEN 'attached' ELSE 'deduped' END,
    receipt=result,claim_token=NULL,claim_until=NULL WHERE id=i.id;
  UPDATE openplan_aerial_intake.keys SET retired=true WHERE intake_id=i.id AND kind='staging';
  IF winner.id=i.candidate_id THEN
    UPDATE openplan_aerial_intake.keys SET allowance=p_verified_bytes WHERE intake_id=i.id AND kind='final';
  ELSE
    UPDATE openplan_aerial_intake.keys SET retired=true WHERE intake_id=i.id AND kind='final';
  END IF;
  RETURN openplan_aerial_intake.snapshot(i.id);
END $$;

CREATE FUNCTION public.close_aerial_photo_intake(p_actor uuid,p_mission uuid,p_intake uuid,p_reason text,p_token uuid DEFAULT NULL,p_generation bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i openplan_aerial_intake.intakes;
BEGIN
  PERFORM public.aerial_photo_intake_status(p_actor,p_mission,p_intake);
  SELECT * INTO i FROM openplan_aerial_intake.intakes WHERE id=p_intake FOR UPDATE NOWAIT;
  IF p_reason='rejected' AND i.state NOT IN ('attached','deduped','rejected','cancelled','expired') THEN
    PERFORM openplan_aerial_intake.active(p_actor,p_mission,p_intake,p_token,p_generation,i.final_bound);
  END IF;
  IF p_reason='expired' AND i.admission_until>clock_timestamp() THEN
    RAISE EXCEPTION 'Admission has not expired' USING ERRCODE='PT409'; END IF;
  PERFORM openplan_aerial_intake.close_intake(p_intake,p_reason);
  RETURN openplan_aerial_intake.snapshot(p_intake);
END $$;

CREATE FUNCTION openplan_aerial_intake.guard_photo() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i openplan_aerial_intake.intakes; key_row openplan_aerial_intake.keys;
BEGIN
  SELECT * INTO i FROM openplan_aerial_intake.intakes WHERE candidate_id=OLD.id FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
  SELECT * INTO key_row FROM openplan_aerial_intake.keys WHERE intake_id=i.id AND kind='final' FOR UPDATE NOWAIT;
  IF key_row.bucket IS DISTINCT FROM OLD.storage_bucket OR key_row.path IS DISTINCT FROM OLD.storage_path
    OR i.workspace_id<>OLD.workspace_id OR i.mission_id<>OLD.mission_id THEN
    RAISE EXCEPTION 'Owned photo key differs' USING ERRCODE='PT409'; END IF;
  IF TG_OP='DELETE' THEN
    UPDATE openplan_aerial_intake.keys SET retired=true WHERE intake_id=i.id AND kind='final';
    RETURN OLD;
  END IF;
  IF (to_jsonb(NEW)-ARRAY['uploaded_by','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['uploaded_by','updated_at'])
    OR (NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by AND NOT (NEW.uploaded_by IS NULL
      AND OLD.uploaded_by IS NOT NULL AND NOT openplan_odm_private.actor_exists(OLD.uploaded_by))) THEN
    RAISE EXCEPTION 'Published photo metadata is immutable' USING ERRCODE='PT409'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER aerial_direct_photo_custody BEFORE UPDATE OR DELETE ON public.aerial_imagery
FOR EACH ROW EXECUTE FUNCTION openplan_aerial_intake.guard_photo();

CREATE FUNCTION public.delete_aerial_photo_with_custody(p_actor uuid,p_mission uuid,p_imagery uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE m public.aerial_missions; photo public.aerial_imagery; owned boolean;
BEGIN
  m:=openplan_aerial_intake.writer(p_actor,p_mission);
  SELECT * INTO photo FROM public.aerial_imagery WHERE id=p_imagery AND mission_id=p_mission AND workspace_id=m.workspace_id FOR UPDATE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Photo unavailable' USING ERRCODE='P0002'; END IF;
  IF EXISTS(SELECT 1 FROM public.aerial_processing_jobs WHERE mission_id=p_mission) THEN
    RAISE EXCEPTION 'Photo is potential processing evidence' USING ERRCODE='PT409'; END IF;
  SELECT EXISTS(SELECT 1 FROM openplan_aerial_intake.intakes i JOIN openplan_aerial_intake.keys k ON k.intake_id=i.id AND k.kind='final'
    WHERE i.candidate_id=photo.id AND k.bucket=photo.storage_bucket AND k.path=photo.storage_path) INTO owned;
  DELETE FROM public.aerial_imagery WHERE id=photo.id;
  RETURN jsonb_build_object('disposition',CASE WHEN owned THEN 'direct_retired' ELSE 'legacy_removed' END,
    'imageryId',photo.id,'bucket',photo.storage_bucket,'path',photo.storage_path);
END $$;

CREATE FUNCTION public.claim_aerial_photo_cleanup(p_limit integer DEFAULT 10)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i openplan_aerial_intake.intakes; k openplan_aerial_intake.keys; result jsonb:='[]'::jsonb;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Bound cleanup page' USING ERRCODE='22023'; END IF;
  FOR i IN SELECT * FROM openplan_aerial_intake.intakes x WHERE x.state IN ('awaiting_upload','verifying','pinned')
    AND (x.admission_until<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM public.aerial_missions m WHERE m.id=x.mission_id AND m.workspace_id=x.workspace_id)
      OR NOT openplan_odm_private.actor_exists(x.actor_id) OR NOT EXISTS(SELECT 1 FROM public.workspace_members w
        WHERE w.workspace_id=x.workspace_id AND w.user_id=x.actor_id AND w.role IN ('owner','admin','member')))
    ORDER BY x.admission_until,x.id LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
    PERFORM openplan_aerial_intake.close_intake(i.id,'expired');
  END LOOP;
  FOR k IN SELECT * FROM openplan_aerial_intake.keys x WHERE x.retired AND (x.claim_until IS NULL OR x.claim_until<=clock_timestamp())
    ORDER BY x.last_selected_at ASC NULLS FIRST,x.intake_id,x.kind LIMIT p_limit FOR UPDATE SKIP LOCKED LOOP
    IF EXISTS(SELECT 1 FROM public.aerial_imagery a WHERE a.storage_bucket=k.bucket AND a.storage_path=k.path) THEN CONTINUE; END IF;
    SELECT * INTO i FROM openplan_aerial_intake.intakes WHERE id=k.intake_id;
    IF i.native_evidence->>'one_byte_tombstone' IS DISTINCT FROM 'true'
      OR i.native_evidence->>'non_upsert_retirement' IS DISTINCT FROM 'true' THEN CONTINUE; END IF;
    UPDATE openplan_aerial_intake.keys SET generation=generation+1,claim_token=gen_random_uuid(),
      claim_until=clock_timestamp()+interval '90 seconds',last_selected_at=clock_timestamp() WHERE intake_id=k.intake_id AND kind=k.kind RETURNING * INTO k;
    result:=result||jsonb_build_array(to_jsonb(k)||jsonb_build_object('mission_id',i.mission_id,
      'actor_id',i.actor_id,'candidate_id',i.candidate_id,'safe_filename',i.safe_filename));
  END LOOP;
  RETURN result;
END $$;

CREATE FUNCTION public.ack_aerial_photo_cleanup(p_intake uuid,p_kind text,p_token uuid,p_generation bigint,p_bytes bigint,p_sha256 text,p_failure text DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE k openplan_aerial_intake.keys;
BEGIN
  SELECT * INTO k FROM openplan_aerial_intake.keys WHERE intake_id=p_intake AND kind=p_kind FOR UPDATE NOWAIT;
  IF NOT FOUND OR NOT k.retired OR k.claim_token IS DISTINCT FROM p_token OR k.generation IS DISTINCT FROM p_generation
    OR k.claim_until IS NULL OR k.claim_until<=clock_timestamp() THEN RETURN false; END IF;
  IF EXISTS(SELECT 1 FROM public.aerial_imagery a WHERE a.storage_bucket=k.bucket AND a.storage_path=k.path) THEN RETURN false; END IF;
  IF p_failure IS NOT NULL THEN
    UPDATE openplan_aerial_intake.keys SET last_failure=left(p_failure,256),claim_token=NULL,claim_until=NULL WHERE intake_id=p_intake AND kind=p_kind;
    RETURN false;
  END IF;
  IF p_bytes IS DISTINCT FROM 1 OR p_sha256 IS DISTINCT FROM k.tombstone_sha256 THEN
    RAISE EXCEPTION 'Tombstone readback differs' USING ERRCODE='PT409'; END IF;
  UPDATE openplan_aerial_intake.keys SET sealed=true,allowance=1,last_failure=NULL,claim_token=NULL,claim_until=NULL WHERE intake_id=p_intake AND kind=p_kind;
  RETURN true;
END $$;

-- Revoke every new function, including trigger/private helpers. Only named RPCs
-- below are available to the backend. No readiness-grant RPC is supplied.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA openplan_aerial_intake FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.aerial_photo_intake_readiness(text,bigint),
  public.start_aerial_photo_intake(uuid,uuid,uuid,text,text,bigint,text,bigint,bigint,boolean),
  public.aerial_photo_intake_status(uuid,uuid,uuid),public.claim_aerial_photo_intake(uuid,uuid,uuid),
  public.pin_aerial_photo_intake(uuid,uuid,uuid,uuid,bigint,bigint,jsonb),
  public.attach_aerial_photo_intake(uuid,uuid,uuid,uuid,bigint,bigint,bigint,text),
  public.close_aerial_photo_intake(uuid,uuid,uuid,text,uuid,bigint),public.delete_aerial_photo_with_custody(uuid,uuid,uuid),
  public.claim_aerial_photo_cleanup(integer),public.ack_aerial_photo_cleanup(uuid,text,uuid,bigint,bigint,text,text),
  public.workspace_storage_bytes(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.aerial_photo_intake_readiness(text,bigint),
  public.start_aerial_photo_intake(uuid,uuid,uuid,text,text,bigint,text,bigint,bigint,boolean),
  public.aerial_photo_intake_status(uuid,uuid,uuid),public.claim_aerial_photo_intake(uuid,uuid,uuid),
  public.pin_aerial_photo_intake(uuid,uuid,uuid,uuid,bigint,bigint,jsonb),
  public.attach_aerial_photo_intake(uuid,uuid,uuid,uuid,bigint,bigint,bigint,text),
  public.close_aerial_photo_intake(uuid,uuid,uuid,text,uuid,bigint),public.delete_aerial_photo_with_custody(uuid,uuid,uuid),
  public.claim_aerial_photo_cleanup(integer),public.ack_aerial_photo_cleanup(uuid,text,uuid,bigint,bigint,text,text),
  public.workspace_storage_bytes(uuid) TO service_role;
COMMIT;
