import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isAbsolute } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { LIVE_RLS } from "./local-supabase-env";
import { resolveLocalDbContainer } from "./helpers/live-catalog";

/**
 * Migration 20261017000006 against the real schema. Every case runs in one
 * transaction that rolls back.
 *
 * - Contract role oracle: a signed-in person may not ask the two contract
 *   visibility functions about another person's id, while the policies that
 *   now use the caller-only wrappers still show owners their records and hide
 *   them from members and outsiders.
 * - Map packages: a grant application from another project in the same
 *   workspace is refused, and a retry that changes the client name or the
 *   practice marking is refused instead of returning the original.
 * - Census tract loads: viewers and outsiders are refused, each person has 20
 *   counties per rolling hour, a refusal records nothing, and a signed-in
 *   client cannot call the reservation directly.
 *
 * Each case fails on the SQL before this migration.
 */
const live = LIVE_RLS ? describe : describe.skip;

function psql(container: string, sql: string): string {
  return execFileSync("docker", ["exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"], {
    input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
  });
}

live("permission integrity (20261017000006)", () => {
  let container: string;
  beforeAll(() => {
    if (process.env.GITHUB_ACTIONS !== "true" && !isAbsolute(process.env.OPENPLAN_SUPABASE_WORKDIR ?? "")) {
      throw new Error("Permission integrity fixtures require an explicit absolute OPENPLAN_SUPABASE_WORKDIR for an isolated stack.");
    }
    container = resolveLocalDbContainer();
  });

  const contractSetup = readFileSync("src/test/fixtures/contracts/setup.sql", "utf8");
  function contract(body: string) {
    const output = psql(container, `BEGIN;\n${contractSetup.replace("-- TEST_BODY", `${body}\nRAISE NOTICE 'PERMISSION_INTEGRITY_REACHED';`)}\nSELECT 'PERMISSION_INTEGRITY_DONE';\nROLLBACK;`);
    expect(output).toContain("PERMISSION_INTEGRITY_DONE");
  }

  it("refuses another person's id in the contract visibility functions and keeps the policies working", () => contract(`
 report:=gen_random_uuid();
 INSERT INTO public.contract_snapshots(id,engagement_id,workspace_id,title,snapshot,snapshot_hash,created_by)
  VALUES(report,engagement,workspace,'Synthetic finance snapshot','{}'::jsonb,repeat('a',64),owner_id);
 PERFORM public.enqueue_contract_snapshot(report,'pdf',owner_id);
 INSERT INTO public.contract_calculation_jobs(engagement_id,workspace_id,actor_id,request_id,command,kind)
  VALUES(engagement,workspace,owner_id,gen_random_uuid(),'{}'::jsonb,'closeout');
 -- A workspace member and an outsider each try to learn the owner's access.
 FOREACH tab IN ARRAY ARRAY[member_id::text,outsider::text] LOOP
  PERFORM set_config('request.jwt.claim.sub',tab,true);EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN PERFORM public.contract_snapshot_can_read(report,owner_id);RAISE EXCEPTION 'Another person''s snapshot access answered';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  BEGIN PERFORM public.contract_calculation_job_visible(engagement,owner_id,'closeout');RAISE EXCEPTION 'Another person''s calculation access answered';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
  IF public.contract_snapshot_caller_can_read(report) OR public.contract_calculation_job_caller_visible(engagement,'closeout') THEN RAISE EXCEPTION 'Caller wrapper granted access it should not';END IF;
  SELECT count(*) INTO n FROM public.contract_snapshots WHERE id=report;IF n<>0 THEN RAISE EXCEPTION 'Private snapshot visible';END IF;
  SELECT count(*) INTO n FROM public.kb_documents WHERE contract_snapshot_id=report;IF n<>0 THEN RAISE EXCEPTION 'Private snapshot document visible';END IF;
  SELECT count(id) INTO n FROM public.contract_calculation_jobs;IF n<>0 THEN RAISE EXCEPTION 'Private calculation visible';END IF;
  EXECUTE 'RESET ROLE';
 END LOOP;
 -- The owner still reads through the rewired policies.
 PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);EXECUTE 'SET LOCAL ROLE authenticated';
 IF NOT public.contract_snapshot_caller_can_read(report) OR NOT public.contract_calculation_job_caller_visible(engagement,'closeout') THEN RAISE EXCEPTION 'Owner lost access through the wrapper';END IF;
 SELECT count(*) INTO n FROM public.contract_snapshots WHERE id=report;IF n<>1 THEN RAISE EXCEPTION 'Owner cannot read the snapshot';END IF;
 SELECT count(*) INTO n FROM public.kb_documents WHERE contract_snapshot_id=report;IF n<>1 THEN RAISE EXCEPTION 'Owner cannot read the snapshot document';END IF;
 SELECT count(id) INTO n FROM public.contract_calculation_jobs WHERE engagement_id=engagement;IF n<>1 THEN RAISE EXCEPTION 'Owner cannot read the calculation';END IF;
 EXECUTE 'RESET ROLE';
 EXECUTE 'SET LOCAL ROLE anon';
 BEGIN PERFORM public.contract_snapshot_caller_can_read(report);RAISE EXCEPTION 'Anonymous wrapper call allowed';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
 EXECUTE 'RESET ROLE';
 `));

  function workspace(body: string) {
    const keys = ["owner", "admin", "member", "viewer", "outsider", "workspace", "other", "project", "sibling", "otherProject", "connection", "request", "upload", "ownOpportunity", "siblingOpportunity"];
    const ids = Object.fromEntries(keys.map(key => [key, randomUUID()]));
    const sql = `BEGIN;
      INSERT INTO auth.users(id,email) VALUES('@owner','@owner@example.test'),('@admin','@admin@example.test'),('@member','@member@example.test'),('@viewer','@viewer@example.test'),('@outsider','@outsider@example.test');
      INSERT INTO public.workspaces(id,name,slug) VALUES('@workspace','Synthetic integrity workspace','@workspace'),('@other','Synthetic other workspace','@other');
      INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES('@workspace','@owner','owner'),('@workspace','@admin','admin'),('@workspace','@member','member'),('@workspace','@viewer','viewer'),('@other','@outsider','owner');
      INSERT INTO public.projects(id,workspace_id,name) VALUES('@project','@workspace','Synthetic map project'),('@sibling','@workspace','Synthetic sibling project'),('@otherProject','@other','Synthetic other project');
      INSERT INTO public.funding_opportunities(id,workspace_id,project_id,title) VALUES('@ownOpportunity','@workspace','@project','Synthetic own application'),('@siblingOpportunity','@workspace','@sibling','Synthetic sibling application');
      SELECT public.create_assistant_provider_connection_v2('@connection','@member','@workspace','@project','Synthetic computer',repeat('a',64),'claude_subscription','claude');
      CREATE FUNCTION pg_temp.brief(p_client text DEFAULT 'Synthetic Agency',p_practice boolean DEFAULT true) RETURNS text LANGUAGE sql AS $p$
        SELECT jsonb_build_object('version',1,'kind','openplan.map_package_brief','workspaceId','@workspace',
          'project',jsonb_build_object('id','@project','name','Synthetic map project','summary',NULL,'status',NULL,'planType',NULL,'deliveryPhase',NULL),
          'client',p_client,'deliverable','grant_application','fundingOpportunity',NULL,'place',NULL,
          'studyArea',jsonb_build_object('type','FeatureCollection','features','[]'::jsonb),'placeBoundary','none_recorded',
          'request','Figures for the application','practice',p_practice,'skill',jsonb_build_object('name','transportation-gis','treeHash',repeat('c',64)),
          'capturedAt','2026-10-10T00:00:00Z')::text;
      $p$;
      CREATE FUNCTION pg_temp.make(p_brief text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $p$
        SELECT public.create_project_map_package('@request','@member','@workspace','@project','Synthetic figures','agent','grant_application',NULL,
          '@connection','claude','claude_subscription','claude-fable-5-1','high',coalesce(p_brief,pg_temp.brief()),repeat('c',64),NULL);
      $p$;
      CREATE FUNCTION pg_temp.upload(p_request uuid,p_opportunity uuid) RETURNS jsonb LANGUAGE sql AS $p$
        SELECT public.create_project_map_package(p_request,'@member','@workspace','@project','Hand-built figures','upload','grant_application',p_opportunity,
          NULL,NULL,NULL,NULL,NULL,NULL,NULL,'figures.zip');
      $p$;
      ${body}
      SELECT 'PERMISSION_INTEGRITY_DONE'; ROLLBACK;`.replace(
      /@(owner|admin|member|viewer|outsider|workspace|otherProject|other|project|siblingOpportunity|sibling|connection|request|upload|ownOpportunity)/g,
      (_, key: string) => ids[key],
    );
    expect(psql(container, sql)).toContain("PERMISSION_INTEGRITY_DONE");
  }

  it("links a map package only to a grant application of its own project", () => workspace(`
    DO $$ BEGIN
      BEGIN PERFORM pg_temp.upload(gen_random_uuid(),'@siblingOpportunity'); RAISE EXCEPTION 'Another project''s application accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      IF NOT (pg_temp.upload('@upload','@ownOpportunity')->>'created')::boolean THEN RAISE EXCEPTION 'Own project''s application refused'; END IF;
      IF (pg_temp.upload('@upload','@ownOpportunity')->>'created')::boolean THEN RAISE EXCEPTION 'Unchanged retry made a second package'; END IF;
      IF (SELECT count(*) FROM public.project_map_packages WHERE workspace_id='@workspace') IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Refused link left a package'; END IF;
    END $$;`));

  it("refuses a retry that changes the client name or the practice marking", () => workspace(`
    DO $$ DECLARE first jsonb; BEGIN
      first:=pg_temp.make();
      IF NOT (first->>'created')::boolean THEN RAISE EXCEPTION 'First request was not created'; END IF;
      IF (pg_temp.make()->>'created')::boolean THEN RAISE EXCEPTION 'Unchanged retry made a second package'; END IF;
      BEGIN PERFORM pg_temp.make(pg_temp.brief('Another Agency',true)); RAISE EXCEPTION 'Changed client accepted as a retry'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
      BEGIN PERFORM pg_temp.make(pg_temp.brief('Synthetic Agency',false)); RAISE EXCEPTION 'Changed practice marking accepted as a retry'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
    END $$;`));

  it("meters census tract loads per person and refuses viewers, outsiders and signed-in clients", () => workspace(`
    CREATE FUNCTION pg_temp.reserve(p_user uuid,p_workspace uuid,p_count integer) RETURNS jsonb LANGUAGE sql AS $p$
      SELECT public.reserve_census_tract_ingest(p_user,p_workspace,
        ARRAY(SELECT '39'||lpad(i::text,3,'0') FROM generate_series(1,p_count) i),'/api/geographies/census-tracts/ingest');
    $p$;
    DO $$ DECLARE reply jsonb; BEGIN
      BEGIN PERFORM pg_temp.reserve('@viewer','@workspace',1); RAISE EXCEPTION 'Viewer reserved a load'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM pg_temp.reserve('@outsider','@workspace',1); RAISE EXCEPTION 'Outsider reserved a load'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      BEGIN PERFORM public.reserve_census_tract_ingest('@member','@workspace',ARRAY['3904'],'/x'); RAISE EXCEPTION 'Malformed county accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
      reply:=pg_temp.reserve('@member','@workspace',8);
      IF NOT (reply->>'allowed')::boolean OR (reply->>'recent')::int<>8 OR (reply->>'limit')::int<>20 THEN RAISE EXCEPTION 'First load refused: %',reply; END IF;
      PERFORM pg_temp.reserve('@member','@workspace',8);
      reply:=pg_temp.reserve('@member','@workspace',8);
      IF (reply->>'allowed')::boolean OR (reply->>'recent')::int<>16 OR (reply->>'retryAfterSeconds')::int NOT BETWEEN 1 AND 3600 THEN RAISE EXCEPTION 'Load over the allowance accepted: %',reply; END IF;
      IF (SELECT count(*) FROM public.usage_events WHERE event_key='census_tract_ingest:@member') IS DISTINCT FROM 16 THEN RAISE EXCEPTION 'A refusal recorded usage'; END IF;
      IF NOT (pg_temp.reserve('@member','@workspace',4)->>'allowed')::boolean THEN RAISE EXCEPTION 'Last four counties refused'; END IF;
      IF (pg_temp.reserve('@member','@workspace',1)->>'allowed')::boolean THEN RAISE EXCEPTION 'Twenty-first county accepted'; END IF;
      -- Another person in the same workspace has their own allowance.
      IF NOT (pg_temp.reserve('@owner','@workspace',8)->>'allowed')::boolean THEN RAISE EXCEPTION 'Another person was charged for the member'; END IF;
      -- Loads older than an hour no longer count.
      UPDATE public.usage_events SET occurred_at=clock_timestamp()-interval '61 minutes' WHERE event_key='census_tract_ingest:@member';
      IF NOT (pg_temp.reserve('@member','@workspace',8)->>'allowed')::boolean THEN RAISE EXCEPTION 'Expired loads still counted'; END IF;
    END $$;
    SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','@member',true);
    DO $$ BEGIN
      BEGIN PERFORM public.reserve_census_tract_ingest('@member','@workspace',ARRAY['39049'],'/api/geographies/census-tracts/ingest'); RAISE EXCEPTION 'A signed-in client reserved directly'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
    END $$;
    RESET ROLE;`));

  it("limits invitation history to managers and token reads to the service", () => workspace(`
    SET LOCAL ROLE service_role;
    INSERT INTO public.workspace_invitations(workspace_id,email,email_normalized,token_hash,token_prefix,expires_at)
      VALUES('@workspace','sample@example.test','sample@example.test','@request','sample',now()+interval '1 day');
    DO $$ DECLARE actor uuid; BEGIN
      IF NOT EXISTS(SELECT FROM public.workspace_invitations WHERE token_hash='@request' AND token_prefix='sample') THEN
        RAISE EXCEPTION 'Token lookup failed';
      END IF;
      SET LOCAL ROLE authenticated;
      FOREACH actor IN ARRAY ARRAY['@owner','@admin','@member','@viewer','@outsider']::uuid[] LOOP
        PERFORM set_config('request.jwt.claim.sub',actor::text,true);
        IF EXISTS(SELECT id,email,role,status,expires_at,created_at,accepted_at,declined_at,revoked_at
          FROM public.workspace_invitations WHERE workspace_id='@workspace') <> (actor IN ('@owner','@admin'))
        THEN RAISE EXCEPTION 'Incorrect invitation visibility'; END IF;
        BEGIN PERFORM token_hash FROM public.workspace_invitations; RAISE EXCEPTION 'Hash readable';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN PERFORM token_prefix FROM public.workspace_invitations; RAISE EXCEPTION 'Prefix readable';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
      END LOOP;
      RESET ROLE;
    END $$;
    DELETE FROM public.workspaces WHERE id='@workspace';
    DO $$ BEGIN IF EXISTS(SELECT FROM public.workspace_invitations WHERE workspace_id='@workspace')
      THEN RAISE EXCEPTION 'Invitation survived workspace deletion'; END IF; END $$;
  `));

  it("keeps comment connection codes private through review, history and repeat checks", () => workspace(`
    SET LOCAL ROLE service_role;
    INSERT INTO public.engagement_campaigns(id,workspace_id,project_id,title,created_by,status,allow_public_submissions)
      VALUES('@request','@workspace','@project','Synthetic comment test','@owner','active',true);
    INSERT INTO public.engagement_items(id,campaign_id,body,source_type,status,metadata_json)
      VALUES('@upload','@request','Synthetic comment','public','approved',
        '{"source_fingerprint":"synthetic","body_fingerprint":"words","ai_moderation":{"source":"test"}}');
    DO $$ DECLARE actor uuid; h uuid; plan json; BEGIN
      SELECT id INTO STRICT h FROM public.engagement_item_history WHERE item_id='@upload';
      SET LOCAL ROLE authenticated;
      -- A page must sort and limit the comments before it reads their details.
      EXECUTE 'EXPLAIN (VERBOSE, FORMAT JSON) SELECT id,metadata_json FROM public.engagement_items_for_review
        WHERE campaign_id=''@request'' ORDER BY updated_at DESC,id LIMIT 1' INTO plan;
      IF plan#>>'{0,Plan,Node Type}'<>'Limit' OR plan#>>'{0,Plan,Plans,0,Node Type}'<>'Result'
        OR plan#>>'{0,Plan,Plans,0,Plans,0,Output}' LIKE '%comment_review_metadata%'
        THEN RAISE EXCEPTION 'Each page reads every comment: %',plan; END IF;
      FOREACH actor IN ARRAY ARRAY['@owner','@admin','@member','@viewer','@outsider']::uuid[] LOOP
        PERFORM set_config('request.jwt.claim.sub',actor::text,true);
        BEGIN PERFORM metadata_json FROM public.engagement_items; RAISE EXCEPTION 'Raw code readable';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN PERFORM record_json FROM public.engagement_item_history; RAISE EXCEPTION 'History code readable';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        BEGIN PERFORM payload_json FROM public.engagement_response_write_receipts; RAISE EXCEPTION 'Withdrawal code readable';
        EXCEPTION WHEN insufficient_privilege THEN NULL; END;
        IF EXISTS(SELECT FROM public.engagement_items_for_review WHERE id='@upload'
            AND metadata_json->>'body_fingerprint'='words' AND NOT metadata_json?'source_fingerprint') <> (actor<>'@outsider')
          OR (public.comment_review_metadata('@upload') IS NOT NULL) <> (actor<>'@outsider')
          THEN RAISE EXCEPTION 'Wrong moderation scope'; END IF;
        IF EXISTS(SELECT FROM public.engagement_item_history_for_review WHERE id=h
            AND record_json->>'body'='Synthetic comment' AND NOT (record_json->'metadata_json')?'source_fingerprint')
            <> (actor NOT IN ('@viewer','@outsider'))
          OR (public.comment_review_history(h) IS NOT NULL) <> (actor NOT IN ('@viewer','@outsider'))
          THEN RAISE EXCEPTION 'Wrong history scope'; END IF;
        PERFORM public.read_engagement_response_snapshot('@request',true);
      END LOOP;
      PERFORM set_config('request.jwt.claim.sub','@member',true);
      UPDATE public.engagement_items SET metadata_json='{"source_fingerprint":"spoof","ai_moderation":{"source":"staff"}}'
        WHERE id='@upload';
      PERFORM public.engagement_cache_item_translation('@upload','es','Translated');
      SET LOCAL ROLE service_role;
      IF NOT EXISTS(SELECT FROM public.engagement_items WHERE id='@upload'
        AND metadata_json->>'source_fingerprint'='synthetic' AND metadata_json#>>'{ai_moderation,source}'='staff'
        AND metadata_json#>>'{ai_translations,es}'='Translated')
        THEN RAISE EXCEPTION 'Review erased the repeat check or translation'; END IF;
      RESET ROLE;
    END $$;
  `));

  it("checks a submittal award at insert, relink and parent moves", () => workspace(`
    INSERT INTO public.funding_awards(id,workspace_id,project_id,title)
      VALUES('@request','@workspace','@sibling','Synthetic award'),
            ('@upload','@other','@otherProject','Synthetic other award');
    DO $$ DECLARE actor uuid; sub uuid; BEGIN
      FOREACH actor IN ARRAY ARRAY['@owner','@admin','@member','@viewer','@outsider',NULL]::uuid[] LOOP
        IF actor IS NULL THEN SET LOCAL ROLE service_role;
        ELSE SET LOCAL ROLE authenticated; PERFORM set_config('request.jwt.claim.sub',actor::text,true); END IF;
        IF actor IN ('@viewer','@outsider') THEN
          BEGIN INSERT INTO public.project_submittals(project_id,title,funding_award_id)
            VALUES('@sibling','Synthetic report','@request'); RAISE EXCEPTION 'Read-only actor wrote a report';
          EXCEPTION WHEN insufficient_privilege OR foreign_key_violation THEN NULL; END;
          CONTINUE;
        END IF;
        BEGIN INSERT INTO public.project_submittals(project_id,title,funding_award_id)
          VALUES('@project','Synthetic report','@request'); RAISE EXCEPTION 'Wrong project inserted';
        EXCEPTION WHEN foreign_key_violation THEN IF SQLERRM<>'Choose an award recorded on this project.' THEN RAISE; END IF; END;
        INSERT INTO public.project_submittals(project_id,title,funding_award_id)
          VALUES('@sibling','Synthetic report','@request') RETURNING id INTO sub;
        BEGIN UPDATE public.project_submittals SET project_id='@project' WHERE id=sub;
          RAISE EXCEPTION 'Moved report off project';
        EXCEPTION WHEN foreign_key_violation THEN NULL; END;
        BEGIN UPDATE public.project_submittals SET funding_award_id='@upload' WHERE id=sub;
          RAISE EXCEPTION 'Linked outside workspace';
        EXCEPTION WHEN foreign_key_violation THEN NULL; END;
        UPDATE public.project_submittals SET notes='Ordinary edit' WHERE id=sub;
        IF NOT FOUND THEN RAISE EXCEPTION 'Ordinary edit lost'; END IF;
        IF actor IS NOT NULL THEN UPDATE public.project_submittals SET funding_award_id=NULL WHERE id=sub; END IF;
      END LOOP;
      BEGIN UPDATE public.funding_awards SET project_id='@project' WHERE id='@request';
        RAISE EXCEPTION 'Moved linked award';
      EXCEPTION WHEN foreign_key_violation THEN NULL; END;
      RESET ROLE;
      DELETE FROM public.projects WHERE id='@sibling';
      IF EXISTS(SELECT FROM public.project_submittals WHERE id=sub) THEN RAISE EXCEPTION 'Project cascade blocked'; END IF;
      UPDATE public.funding_awards SET title='Edited' WHERE id='@upload';
      DELETE FROM public.funding_awards WHERE id='@upload';
    END $$;
  `));

  it("checks both Title VI measures without assigning one to older policies", () => workspace(`
    DO $$ DECLARE actor uuid; policy uuid; BEGIN
      FOREACH actor IN ARRAY ARRAY['@owner','@admin','@member','@viewer','@outsider',NULL]::uuid[] LOOP
        IF actor IS NULL THEN SET LOCAL ROLE service_role;
        ELSE SET LOCAL ROLE authenticated; PERFORM set_config('request.jwt.claim.sub',actor::text,true); END IF;
        IF actor IN ('@viewer','@outsider') THEN
          BEGIN INSERT INTO public.title_vi_policies(workspace_id,adopted_on,adopted_by)
            VALUES('@workspace',current_date,'Synthetic board'); RAISE EXCEPTION 'Unauthorized adoption';
          EXCEPTION WHEN insufficient_privilege THEN NULL; END;
          CONTINUE;
        END IF;
        INSERT INTO public.title_vi_policies(workspace_id,adopted_on,adopted_by,disparate_impact_threshold_pct,disproportionate_burden_threshold_pct)
          VALUES('@workspace',current_date,'Synthetic board',15,120) RETURNING id INTO policy;
        IF EXISTS(SELECT FROM public.title_vi_policies WHERE id=policy AND
          (disparate_impact_measure IS NOT NULL OR disproportionate_burden_measure IS NOT NULL))
          THEN RAISE EXCEPTION 'Guessed legacy measure'; END IF;
        BEGIN UPDATE public.title_vi_policies SET disparate_impact_measure='minutes' WHERE id=policy;
          RAISE EXCEPTION 'Invalid impact measure'; EXCEPTION WHEN check_violation THEN NULL; END;
        BEGIN UPDATE public.title_vi_policies SET disproportionate_burden_measure='percentage_points' WHERE id=policy;
          RAISE EXCEPTION 'Over 100 points'; EXCEPTION WHEN check_violation THEN NULL; END;
        UPDATE public.title_vi_policies SET disparate_impact_measure='percentage_points',
          disproportionate_burden_measure='relative_percent',superseded_at=now() WHERE id=policy;
        IF NOT FOUND THEN RAISE EXCEPTION 'Adopted measures lost'; END IF;
      END LOOP;
      RESET ROLE;
    END $$;
  `));
});
