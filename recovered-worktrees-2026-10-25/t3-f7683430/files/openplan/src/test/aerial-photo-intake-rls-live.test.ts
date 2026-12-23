import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { isAbsolute } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { LIVE_RLS } from "./local-supabase-env";
import { resolveLocalDbContainer } from "./helpers/live-catalog";

// SERIAL SQL controls, separately opt-in, never installed Storage proof.
// Synthetic readiness/metadata exist only inside a rolled-back transaction.
// No object bytes, signed HTTP requests, workers or photogrammetry run here.
const live = LIVE_RLS && process.env.OPENPLAN_AERIAL_INTAKE_SQL_TESTS === "1" ? describe : describe.skip;
live("direct aerial intake SQL custody", () => {
  let container: string;
  beforeAll(() => {
    if (!isAbsolute(process.env.OPENPLAN_SUPABASE_WORKDIR ?? "")) throw new Error("Use an explicit isolated Supabase workdir.");
    container = resolveLocalDbContainer();
  });
  function exercise(body: string) {
    const actor = randomUUID(), mission = randomUUID();
    const sql = `BEGIN;
      INSERT INTO auth.users(id,email) VALUES('${actor}','${actor}@example.test');
      CREATE TEMP TABLE aerial_control_scope AS SELECT '${actor}'::uuid actor,'${mission}'::uuid mission,workspace_id workspace
        FROM public.workspace_members WHERE user_id='${actor}' AND role='owner' LIMIT 1;
      INSERT INTO public.aerial_missions(id,workspace_id,title)
        SELECT mission,workspace,'Synthetic SQL custody control, not aerial evidence' FROM aerial_control_scope;
      ${body}
      SELECT 'AERIAL_SQL_CONTROLS_REACHED'; ROLLBACK;`;
    const output = execFileSync("docker", ["exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-At"], { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    expect(output).toContain("AERIAL_SQL_CONTROLS_REACHED");
  }
  it("refuses unassessed admission and denies public/private ledger access", () => exercise(`
    DO $$ DECLARE s record; caller text; signature text; BEGIN
      SELECT * INTO STRICT s FROM aerial_control_scope;
      IF public.aerial_photo_intake_readiness('https://unassessed.example.test',67108864)->>'status'<>'unassessed' THEN
        RAISE EXCEPTION 'Unknown installation became ready'; END IF;
      BEGIN PERFORM public.start_aerial_photo_intake(s.actor,s.mission,gen_random_uuid(),'synthetic.jpg','synthetic.jpg',3,
        'https://unassessed.example.test',67108864,5368709120); RAISE EXCEPTION 'Unassessed admission succeeded';
        EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END;
      IF EXISTS(SELECT 1 FROM openplan_aerial_intake.intakes WHERE actor_id=s.actor) THEN RAISE EXCEPTION 'Refusal wrote intake'; END IF;
      FOREACH caller IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
        IF has_schema_privilege(caller,'openplan_aerial_intake','USAGE')
          OR has_table_privilege(caller,'openplan_aerial_intake.intakes','INSERT')
          OR has_table_privilege(caller,'openplan_aerial_intake.refusals','SELECT')
          OR has_table_privilege(caller,'openplan_aerial_intake.refusals','INSERT')
          OR has_table_privilege(caller,'openplan_aerial_intake.refusals','UPDATE')
          OR has_table_privilege(caller,'openplan_aerial_intake.refusals','DELETE')
          OR has_table_privilege(caller,'openplan_aerial_intake.readiness','UPDATE') THEN
          RAISE EXCEPTION '% can mutate private custody',caller; END IF;
      END LOOP;
      FOREACH signature IN ARRAY ARRAY[
        'public.start_aerial_photo_intake(uuid,uuid,uuid,text,text,bigint,text,bigint,bigint,boolean)',
        'public.pin_aerial_photo_intake(uuid,uuid,uuid,uuid,bigint,bigint,jsonb)',
        'public.attach_aerial_photo_intake(uuid,uuid,uuid,uuid,bigint,bigint,bigint,text)',
        'public.claim_aerial_photo_cleanup(integer)',
        'public.ack_aerial_photo_cleanup(uuid,text,uuid,bigint,bigint,text,text)'] LOOP
        IF has_function_privilege('anon',signature,'EXECUTE') OR has_function_privilege('authenticated',signature,'EXECUTE')
          OR NOT has_function_privilege('service_role',signature,'EXECUTE') THEN RAISE EXCEPTION 'RPC grants differ: %',signature; END IF;
        IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl
          WHERE p.oid=signature::regprocedure AND acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN
          RAISE EXCEPTION 'PUBLIC can call %',signature; END IF;
      END LOOP;
    END $$;`));

  // D=1 is a ledger boundary fixture, not an assertion that a one-byte JPEG is
  // valid. D=3 covers the existing signature-only reader's lower JPEG boundary.
  it.each([1, 3])("keeps D=%i continuously accounted through deletion, marker write and generation-fenced acknowledgment", D => exercise(`
    DO $$ DECLARE s record; a jsonb; c jsonb; pinned jsonb; terminal jsonb; old_winner uuid; deletion jsonb;
      claims jsonb; final_claim jsonb; stage_path text; final_path text; expected bigint; second jsonb; second_claim jsonb;
      old_claim jsonb; backup_actor uuid:=gen_random_uuid(); cascading jsonb; refused_request uuid:=gen_random_uuid(); rejected jsonb;
      unconfirmed jsonb; used_before bigint;
    BEGIN
      SELECT * INTO STRICT s FROM aerial_control_scope;
      INSERT INTO openplan_aerial_intake.readiness(target,status,staging_bound,application_ceiling,staging_bucket_limit,configuration,native_evidence)
      VALUES('https://synthetic-sql-only.example.test','verified',536870912,67108864,67108864,'{"synthetic":true}',
        '{"raw_known_length":true,"raw_unknown_length":true,"multipart_known_length":true,"multipart_unknown_length":true,"misleading_headers":true,"final_write":true,"one_byte_tombstone":true,"non_upsert_retirement":true,"configuration_fenced":true,"storage_version":"SYNTHETIC SQL ONLY","observation_ref":"rolled-back fixture","reviewed_by":"test fixture","candidate_commit":"test fixture"}');
      rejected:=public.start_aerial_photo_intake(s.actor,s.mission,refused_request,'fixture.jpg','fixture.jpg',${D},
        'https://synthetic-sql-only.example.test',67108864,603979775);
      IF rejected IS DISTINCT FROM jsonb_build_object('protocol','aerial-photo-no-admission.v1','state','not_admitted',
        'actorId',s.actor,'missionId',s.mission,'requestId',refused_request,'filename','fixture.jpg','byteSize',${D},'reason','quota_refused')
        OR public.workspace_storage_bytes(s.workspace)<>0
        OR EXISTS(SELECT 1 FROM openplan_aerial_intake.intakes WHERE actor_id=s.actor AND request_id=refused_request) THEN
        RAISE EXCEPTION 'B+C refusal did not confirm exact absence'; END IF;
      IF public.start_aerial_photo_intake(s.actor,s.mission,refused_request,'fixture.jpg','fixture.jpg',${D},
        'https://synthetic-sql-only.example.test',67108864,603979776) IS DISTINCT FROM rejected THEN
        RAISE EXCEPTION 'A refused request admitted after headroom changed'; END IF;
      IF public.start_aerial_photo_intake(s.actor,s.mission,refused_request,'fixture.jpg','fixture.jpg',${D},
        '',67108864,603979776,true) IS DISTINCT FROM rejected THEN RAISE EXCEPTION 'Refusal cancellation changed identity'; END IF;
      BEGIN PERFORM public.start_aerial_photo_intake(s.actor,s.mission,refused_request,'different.jpg','different.jpg',${D},
        '',67108864,603979776,true); RAISE EXCEPTION 'Foreign intent inherited absence'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
      refused_request:=gen_random_uuid();
      rejected:=public.start_aerial_photo_intake(s.actor,s.mission,refused_request,'large.jpg','large.jpg',67108865,
        'https://synthetic-sql-only.example.test',67108864,2147483648);
      IF rejected->>'reason' IS DISTINCT FROM 'over_ceiling' OR rejected->>'state' IS DISTINCT FROM 'not_admitted'
        OR EXISTS(SELECT 1 FROM openplan_aerial_intake.intakes WHERE actor_id=s.actor AND request_id=refused_request) THEN
        RAISE EXCEPTION 'Over-ceiling intent was not authoritatively refused'; END IF;
      refused_request:=gen_random_uuid();
      rejected:=public.start_aerial_photo_intake(s.actor,s.mission,refused_request,'cancel.jpg','cancel.jpg',3,'',67108864,2147483648,true);
      IF rejected->>'reason' IS DISTINCT FROM 'cancelled' OR public.workspace_storage_bytes(s.workspace)<>0 THEN
        RAISE EXCEPTION 'Lookup-only cancellation reserved storage'; END IF;
      IF public.start_aerial_photo_intake(s.actor,s.mission,refused_request,'cancel.jpg','cancel.jpg',3,
        'https://synthetic-sql-only.example.test',67108864,2147483648) IS DISTINCT FROM rejected THEN
        RAISE EXCEPTION 'A delayed start admitted after cancellation'; END IF;
      a:=public.start_aerial_photo_intake(s.actor,s.mission,gen_random_uuid(),'fixture.jpg','fixture.jpg',${D},
        'https://synthetic-sql-only.example.test',67108864,603979776);
      IF public.start_aerial_photo_intake(s.actor,s.mission,(a->>'request_id')::uuid,'fixture.jpg','fixture.jpg',${D},
        'https://unassessed.example.test',1,603979776)->>'id' IS DISTINCT FROM a->>'id' THEN
        RAISE EXCEPTION 'Changed readiness/ceiling lost existing row replay'; END IF;
      IF public.workspace_storage_bytes(s.workspace)<>603979776 THEN RAISE EXCEPTION 'B+C was not reserved'; END IF;
      stage_path:=a#>>'{keys,staging,path}'; final_path:=a#>>'{keys,final,path}';
      INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('aerial-imagery-staging',stage_path,jsonb_build_object('size',${D}));
      IF public.workspace_storage_bytes(s.workspace)<>603979776 THEN RAISE EXCEPTION 'Stage bytes counted twice'; END IF;
      c:=public.claim_aerial_photo_intake(s.actor,s.mission,(a->>'id')::uuid);
      pinned:=jsonb_build_object('byte_size',${D},'checksum_sha256',repeat('a',64),'content_type','image/jpeg',
        'captured_at',NULL,'gps_lat',NULL,'gps_lon',NULL,'gps_altitude_m',NULL,'camera_make',NULL,'camera_model',NULL,'parser_version','aerial-exif.v1');
      PERFORM public.pin_aerial_photo_intake(s.actor,s.mission,(a->>'id')::uuid,(c->>'claim_token')::uuid,(c->>'generation')::bigint,67108864,pinned);
      BEGIN PERFORM public.pin_aerial_photo_intake(s.actor,s.mission,(a->>'id')::uuid,(c->>'claim_token')::uuid,(c->>'generation')::bigint,
        67108864,pinned||'{"camera_model":"invented"}'); RAISE EXCEPTION 'Metadata was repinned'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
      old_claim:=c;
      IF NOT (public.claim_aerial_photo_intake(s.actor,s.mission,(a->>'id')::uuid)->>'busy')::boolean THEN
        RAISE EXCEPTION 'Live claim was taken over'; END IF;
      UPDATE openplan_aerial_intake.intakes SET claim_until=clock_timestamp()-interval '1 second' WHERE id=(a->>'id')::uuid;
      c:=public.claim_aerial_photo_intake(s.actor,s.mission,(a->>'id')::uuid);
      IF (c->>'generation')::bigint<=(old_claim->>'generation')::bigint OR c->'pinned' IS DISTINCT FROM pinned THEN
        RAISE EXCEPTION 'Takeover changed pin or reused generation'; END IF;
      BEGIN PERFORM public.attach_aerial_photo_intake(s.actor,s.mission,(a->>'id')::uuid,(old_claim->>'claim_token')::uuid,
        (old_claim->>'generation')::bigint,67108864,${D},repeat('a',64)); RAISE EXCEPTION 'Stale verifier attached';
        EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
      INSERT INTO auth.users(id,email) VALUES(backup_actor,backup_actor::text||'@example.test');
      INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES(s.workspace,backup_actor,'owner');
      UPDATE public.workspace_members SET role='viewer' WHERE workspace_id=s.workspace AND user_id=s.actor;
      BEGIN PERFORM public.attach_aerial_photo_intake(s.actor,s.mission,(a->>'id')::uuid,(c->>'claim_token')::uuid,
        (c->>'generation')::bigint,67108864,${D},repeat('a',64)); RAISE EXCEPTION 'Revoked writer attached';
        EXCEPTION WHEN SQLSTATE '42501' THEN NULL; END;
      UPDATE public.workspace_members SET role='owner' WHERE workspace_id=s.workspace AND user_id=s.actor;
      INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('aerial-imagery',final_path,jsonb_build_object('size',${D}));
      terminal:=public.attach_aerial_photo_intake(s.actor,s.mission,(a->>'id')::uuid,(c->>'claim_token')::uuid,(c->>'generation')::bigint,
        67108864,${D},repeat('a',64));
      old_winner:=(terminal#>>'{receipt,winnerId}')::uuid;
      IF public.workspace_storage_bytes(s.workspace)<>536870912+${D} THEN RAISE EXCEPTION 'Attached floor differs'; END IF;
      second:=public.start_aerial_photo_intake(s.actor,s.mission,gen_random_uuid(),'second.jpg','second.jpg',${D},
        'https://synthetic-sql-only.example.test',67108864,1140850688+${D});
      expected:=1140850688+${D};
      IF public.workspace_storage_bytes(s.workspace)<>expected THEN RAISE EXCEPTION 'Intervening admission differs'; END IF;
      second_claim:=public.claim_aerial_photo_intake(s.actor,s.mission,(second->>'id')::uuid);
      PERFORM public.pin_aerial_photo_intake(s.actor,s.mission,(second->>'id')::uuid,(second_claim->>'claim_token')::uuid,
        (second_claim->>'generation')::bigint,67108864,pinned);
      INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('aerial-imagery',second#>>'{keys,final,path}',jsonb_build_object('size',${D}));
      second:=public.attach_aerial_photo_intake(s.actor,s.mission,(second->>'id')::uuid,(second_claim->>'claim_token')::uuid,
        (second_claim->>'generation')::bigint,67108864,${D},repeat('a',64));
      IF second->>'state'<>'deduped' OR (second#>>'{receipt,winnerId}')::uuid<>old_winner
        OR (SELECT retired FROM openplan_aerial_intake.keys WHERE intake_id=(a->>'id')::uuid AND kind='final')
        OR NOT (SELECT retired FROM openplan_aerial_intake.keys WHERE intake_id=(second->>'id')::uuid AND kind='final') THEN
        RAISE EXCEPTION 'Dedupe retired another intake winner'; END IF;
      BEGIN UPDATE public.aerial_imagery SET camera_make='invented' WHERE id=old_winner;
        RAISE EXCEPTION 'Attached metadata changed'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
      BEGIN UPDATE openplan_aerial_intake.intakes SET receipt=receipt||'{"winnerPath":"foreign"}' WHERE id=(second->>'id')::uuid;
        RAISE EXCEPTION 'Saved winner changed'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
      deletion:=public.delete_aerial_photo_with_custody(s.actor,s.mission,old_winner);
      IF deletion->>'disposition'<>'direct_retired' OR public.workspace_storage_bytes(s.workspace)<>expected THEN
        RAISE EXCEPTION 'Row deletion released the retained final allowance'; END IF;
      claims:=public.claim_aerial_photo_cleanup(20);
      SELECT v INTO STRICT final_claim FROM jsonb_array_elements(claims) v WHERE v->>'intake_id'=a->>'id' AND v->>'kind'='final';
      -- Metadata represents a separately observed marker write; no Storage API runs here.
      UPDATE storage.objects SET metadata=jsonb_build_object('size',1) WHERE bucket_id='aerial-imagery' AND name=final_path;
      IF public.workspace_storage_bytes(s.workspace)<>expected THEN RAISE EXCEPTION 'Marker write alone released allowance'; END IF;
      IF public.ack_aerial_photo_cleanup((a->>'id')::uuid,'final',(final_claim->>'claim_token')::uuid,
        (final_claim->>'generation')::bigint-1,1,'5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9') THEN
        RAISE EXCEPTION 'Stale generation acknowledged cleanup'; END IF;
      IF NOT public.ack_aerial_photo_cleanup((a->>'id')::uuid,'final',(final_claim->>'claim_token')::uuid,
        (final_claim->>'generation')::bigint,1,'5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9') THEN
        RAISE EXCEPTION 'Exact marker acknowledgment failed'; END IF;
      IF public.workspace_storage_bytes(s.workspace)<>1140850689 THEN RAISE EXCEPTION 'Sealed floor differs'; END IF;
      terminal:=public.claim_aerial_photo_intake(s.actor,s.mission,(a->>'id')::uuid);
      IF (terminal#>>'{receipt,winnerId}')::uuid<>old_winner OR (terminal->>'present')::boolean THEN
        RAISE EXCEPTION 'Deleted receipt winner changed or resurrected'; END IF;
      IF EXISTS(SELECT 1 FROM public.aerial_imagery WHERE id=old_winner) THEN RAISE EXCEPTION 'Deleted row recreated'; END IF;
      second:=public.claim_aerial_photo_intake(s.actor,s.mission,(second->>'id')::uuid);
      IF (second#>>'{receipt,winnerId}')::uuid<>old_winner OR (second->>'present')::boolean THEN
        RAISE EXCEPTION 'Dedupe replay resolved a replacement winner'; END IF;
      cascading:=public.start_aerial_photo_intake(s.actor,s.mission,gen_random_uuid(),'cascade.jpg','cascade.jpg',${D},
        'https://synthetic-sql-only.example.test',67108864,2147483648);
      c:=public.claim_aerial_photo_intake(s.actor,s.mission,(cascading->>'id')::uuid);
      pinned:=pinned||jsonb_build_object('checksum_sha256',repeat('b',64));
      PERFORM public.pin_aerial_photo_intake(s.actor,s.mission,(cascading->>'id')::uuid,(c->>'claim_token')::uuid,
        (c->>'generation')::bigint,67108864,pinned);
      INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('aerial-imagery',cascading#>>'{keys,final,path}',jsonb_build_object('size',${D}));
      PERFORM public.attach_aerial_photo_intake(s.actor,s.mission,(cascading->>'id')::uuid,(c->>'claim_token')::uuid,
        (c->>'generation')::bigint,67108864,${D},repeat('b',64));
      unconfirmed:=public.start_aerial_photo_intake(s.actor,s.mission,gen_random_uuid(),'unconfirmed.jpg','unconfirmed.jpg',3,
        'https://synthetic-sql-only.example.test',67108864,3221225472);
      used_before:=public.workspace_storage_bytes(s.workspace);
      unconfirmed:=public.start_aerial_photo_intake(s.actor,s.mission,(unconfirmed->>'request_id')::uuid,'unconfirmed.jpg','unconfirmed.jpg',3,
        '',1,3221225472,true);
      IF unconfirmed->>'state' IS DISTINCT FROM 'cancelled' OR unconfirmed->>'protocol' IS NOT NULL
        OR public.workspace_storage_bytes(s.workspace)<>used_before
        OR (SELECT count(*) FROM openplan_aerial_intake.keys WHERE intake_id=(unconfirmed->>'id')::uuid AND retired)<>2 THEN
        RAISE EXCEPTION 'Cancellation of a lost-acknowledgment intake lost custody or claimed absence'; END IF;
      DELETE FROM public.aerial_missions WHERE id=s.mission;
      IF NOT EXISTS(SELECT 1 FROM openplan_aerial_intake.keys WHERE intake_id=(a->>'id')::uuid AND kind='final' AND retired)
        OR NOT EXISTS(SELECT 1 FROM openplan_aerial_intake.keys WHERE intake_id=(cascading->>'id')::uuid AND kind='final' AND retired)
        OR EXISTS(SELECT 1 FROM public.aerial_imagery WHERE id=(cascading->>'candidate_id')::uuid) THEN
        RAISE EXCEPTION 'Cascade erased cleanup authority'; END IF;
    END $$;`));
});
