import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { LIVE_RLS } from "./local-supabase-env";

const [workspace, other, member, viewer, stranger, plan, next, elsewhere, measure, later, wrong, request] =
  Array.from({ length: 12 }, () => randomUUID());
const actor = (id: string) => `SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claims = '{"sub":"${id}"}';`;
const seed = `
  INSERT INTO auth.users(id,email) SELECT id::uuid, id||'@example.test' FROM unnest(ARRAY['${member}','${viewer}','${stranger}']) id;
  -- Auth creates a personal workspace with the synthetic account as sole owner.
  DELETE FROM public.workspaces WHERE id IN (SELECT workspace_id FROM public.workspace_members
    WHERE user_id IN ('${member}','${viewer}','${stranger}') AND role='owner');
  INSERT INTO public.workspaces(id,name,slug) VALUES ('${workspace}','Synthetic region','${workspace}'),('${other}','Other','${other}');
  INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
    ('${workspace}','${member}','member'),('${workspace}','${viewer}','viewer'),('${other}','${stranger}','owner');
  INSERT INTO public.rtp_cycles(id,workspace_id,title,geography_label) VALUES
    ('${plan}','${workspace}','Earlier','Area A'),('${next}','${workspace}','Later',' area a '),('${elsewhere}','${workspace}','Other agency','Area B');
  INSERT INTO public.rtp_performance_measures(id,workspace_id,rtp_cycle_id,measure_key,label,unit,target_value,target_year) VALUES
    ('${measure}','${workspace}','${plan}','travel','Travel','minutes',99999999999999.9999,2035),
    ('${later}','${workspace}','${next}','travel','Travel time','minutes',8,2040),
    ('${wrong}','${workspace}','${elsewhere}','travel','Travel','minutes',2,2035);`;

// Use PostgREST's timestamp spelling, including microseconds. A refusal exposes only its SQL state.
const helpers = `
  CREATE FUNCTION pg_temp.save(p jsonb DEFAULT '{}', m uuid DEFAULT '${measure}', k uuid DEFAULT gen_random_uuid())
    RETURNS text LANGUAGE plpgsql AS $$
  DECLARE answer uuid;
  BEGIN
    SELECT public.record_measure_observation(c.workspace_id,c.id,x.id,k,
      jsonb_build_object('planUpdatedAt',c.updated_at,'updatedAt',x.updated_at,'year','2023','source','Survey','value','0') || p)
      INTO answer FROM public.rtp_performance_measures x JOIN public.rtp_cycles c ON c.id=x.rtp_cycle_id WHERE x.id=m;
    RETURN answer::text;
  EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE;
  END $$;
  CREATE FUNCTION pg_temp.change_result(id uuid, patch jsonb DEFAULT '{}', m uuid DEFAULT '${measure}')
    RETURNS text LANGUAGE sql AS $$
    SELECT pg_temp.save(jsonb_build_object('corrects',id,'reason','Recount') || patch,m)
  $$;`;

(LIVE_RLS ? describe : describe.skip)("yearly performance results", () => {
  let args: string[];
  beforeAll(() => {
    const container = resolveLocalDbContainer();
    args = ["exec", "-i", container, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"];
  });
  function run(input: string) {
    return execFileSync("docker", args, { input, encoding: "utf8", timeout: 30000 }).trim().split(/\r?\n/);
  }
  const check = (sql: string) => run(`BEGIN; ${seed} ${helpers} ${actor(member)} ${sql} ROLLBACK;`);
  const id = expect.stringMatching(/^[0-9a-f-]{36}$/);

  it("keeps zero, exact differences and the original target across matching plans only", () => {
    expect(check(`
      SELECT pg_temp.save();
      SELECT label,value,target_value,difference,plan_title FROM public.rtp_measure_results ORDER BY label;
      SELECT pg_temp.change_result(id,'{}','${wrong}') FROM public.measure_observations;
      SELECT pg_temp.save('{}','${later}');
      RESET ROLE;
      UPDATE public.rtp_performance_measures SET unit='hours' WHERE id='${later}';
      SELECT unit_differs, difference IS NULL FROM public.rtp_measure_results WHERE measure_id='${later}';
      UPDATE public.rtp_cycles SET geography_label=' ' WHERE id IN ('${next}','${elsewhere}');
      SELECT pg_temp.save('{"year":"2022"}','${later}');
      SELECT count(*) FROM public.rtp_measure_results WHERE rtp_cycle_id='${elsewhere}';
    `)).toEqual([id,"Travel|0|99999999999999.9999|-99999999999999.9999|Earlier",
      "Travel time|0|99999999999999.9999|-99999999999999.9999|Earlier","PT404","PT409","t|t",id,"0"]);
  });

  it("requires a real result, past or current year, source, correction reason and current revision", () => {
    const invalid = [{ value: "" }, { value: 0 }, { value: "1.23456" }, { value: "1e4" }, { value: "100000000000000" },
      { source: " \t" }, { year: "1899" }, { year: "2199" }, { year: "2023.5" }, { withdrawn: true }, { corrects: "bad" }];
    expect(check(`
      ${invalid.map((p) => `SELECT pg_temp.save('${JSON.stringify(p)}');`).join("\n")}
      SELECT pg_temp.save('{"updatedAt":"stale"}'),pg_temp.save('{"planUpdatedAt":"stale"}');
      SELECT pg_temp.save('{"value":"99999999999999.9998"}');
      SELECT difference FROM public.rtp_measure_results WHERE measure_id='${measure}';
      SELECT pg_temp.change_result(id,'{"reason":"  "}') FROM public.measure_observations;
    `)).toEqual([...invalid.map(() => "22023"),"PT409|PT409",id,"-0.0001","22023"]);
  });

  it("replays only identical saves, preserves corrections and freezes the adopted copy", () => {
    const save = `pg_temp.save('{}','${measure}','${request}')`;
    const answers = check(`
      SELECT ${save}; SELECT ${save};
      SELECT pg_temp.save('{"source":"Other"}','${measure}','${request}'),pg_temp.save('{}','${later}','${request}');
      RESET ROLE;
      UPDATE public.rtp_cycles SET status='adopted' WHERE id='${plan}';
      UPDATE public.rtp_cycles SET title='Renamed',performance_closed_at='infinity',performance_snapshot='[]' WHERE id='${plan}';
      ${actor(member)}
      SELECT pg_temp.change_result(id,'{"value":"-3.1234"}','${later}') FROM public.measure_observations;
      SELECT pg_temp.change_result(id) FROM public.measure_observations WHERE corrects IS NULL;
      SELECT pg_temp.change_result(id,'{"withdrawn":true}') FROM public.measure_observations WHERE corrects IS NOT NULL;
      SELECT pg_temp.change_result(id) FROM public.measure_observations WHERE withdrawn;
      SELECT yr,value,withdrawn,plan_title FROM public.rtp_measure_results WHERE measure_id='${measure}' AND in_editor ORDER BY recorded_at;
      SELECT yr,value,withdrawn,plan_title FROM public.rtp_measure_results WHERE measure_id='${measure}' AND in_document;
      SELECT performance_snapshot->0->>'targetValue' FROM public.rtp_cycles WHERE id='${plan}';
      SELECT pg_temp.save();
    `);
    expect(answers).toEqual([id,answers[0],"PT409|PT409",id,"PT409",id,"PT409",
      "2023|0|f|Earlier","2023|-3.1234|f|Earlier","2023|-3.1234|t|Earlier","2023|0|f|Earlier","99999999999999.9999",id]);
  });

  it("keeps adopted labels, membership, unit comparisons and targets after monitoring changes", () => {
    const document = `SELECT label,yr,own_plan,unit,difference FROM public.rtp_measure_results
      WHERE rtp_cycle_id='${next}' AND in_document ORDER BY yr;`;
    const adopted = ["Travel time|2022|f|minutes|-0.0001", "Travel time|2023|t|minutes|-8"];
    expect(check(`
      SELECT pg_temp.save('{"year":"2022","value":"99999999999999.9998"}');
      SELECT pg_temp.save('{}','${later}');
      SELECT pg_temp.save('{"year":"2021"}','${wrong}');
      UPDATE public.rtp_cycles SET status='adopted' WHERE id='${next}';
      ${document}
      RESET ROLE;
      SELECT performance_snapshot->0->>'targetValue',performance_snapshot->0->>'unit',
        performance_snapshot->0->>'label',performance_snapshot->0->>'sortOrder' FROM public.rtp_cycles WHERE id='${next}';
      UPDATE public.rtp_performance_measures SET label='Changed',unit='hours',target_value=NULL WHERE id='${later}';
      ${document}
      UPDATE public.rtp_cycles SET geography_label='Area B',status='archived' WHERE id='${next}';
      ${document}
      ${actor(member)}
      SELECT pg_temp.save('{"year":"2024"}','${later}');
      SELECT label,yr,unit FROM public.rtp_measure_results WHERE rtp_cycle_id='${next}' AND in_editor ORDER BY yr;
      RESET ROLE;
      DELETE FROM public.rtp_performance_measures WHERE id='${later}';
      ${document}
    `)).toEqual([id,id,id,...adopted,"8|minutes|Travel time|0",...adopted,...adopted,id,"Changed|2021|minutes","Changed|2023|minutes","Changed|2024|hours",...adopted]);
  });

  it("freezes the linked acceptance and explicit absence through replacement, reopening and source loss", () => {
    const [document, runId, prior, accepted, replacement, typed, mismatched, matchedValue] =
      Array.from({ length: 8 }, () => randomUUID());
    const citations = `
      SELECT m->>'measureKey', m->'citation' FROM public.rtp_cycles c,
        jsonb_array_elements(c.performance_snapshot) m WHERE c.id='${plan}' ORDER BY 1;`;
    const rows = check(`
      RESET ROLE;
      INSERT INTO public.kb_documents(id,workspace_id,title,source_kind,status)
        VALUES ('${document}','${workspace}','Original plan','uploaded_pdf','ready');
      INSERT INTO public.rtp_extraction_runs(id,workspace_id,rtp_cycle_id,kb_document_id,extraction_source,status)
        VALUES ('${runId}','${workspace}','${plan}','${document}','text_layer','succeeded');
      INSERT INTO public.rtp_extraction_candidates(id,workspace_id,rtp_cycle_id,run_id,target_kind,
        proposed_json,source_page,source_quote,quote_verified,status,accepted_row_id,reviewed_at) VALUES
        ('${prior}','${workspace}','${plan}','${runId}','performance_measure',
         '{"targetValue":1}',1,'Earlier target 1',true,'accepted','${measure}',now()),
        ('${accepted}','${workspace}','${plan}','${runId}','performance_measure',
         '{"targetValue":99999999999999.9998,"unit":"minutes"}',7,'Original 99999999999999.9998 minutes',true,'accepted','${measure}',now());
      UPDATE public.rtp_performance_measures SET extraction_candidate_id='${accepted}' WHERE id='${measure}';
      INSERT INTO public.rtp_performance_measures(id,workspace_id,rtp_cycle_id,measure_key,label,target_value,extraction_candidate_id)
        VALUES ('${typed}','${workspace}','${plan}','manual','Manual',4,NULL),
               ('${mismatched}','${workspace}','${plan}','mismatch','Wrong row',1,'${prior}');
      ${actor(member)}
      UPDATE public.rtp_cycles SET status='adopted' WHERE id='${plan}';
      ${citations}
      RESET ROLE;
      INSERT INTO public.rtp_extraction_candidates(id,workspace_id,rtp_cycle_id,run_id,target_kind,
        proposed_json,source_page,source_quote,quote_verified,status,accepted_row_id,reviewed_at)
        VALUES ('${replacement}','${workspace}','${plan}','${runId}','performance_measure',
          '{"targetValue":4}',12,'Later target 4',true,'accepted','${measure}',now()),
          ('${matchedValue}','${workspace}','${plan}','${runId}','performance_measure',
          '{"targetValue":4}',13,'Same target 4',true,'accepted','${typed}',now());
      UPDATE public.rtp_performance_measures SET extraction_candidate_id='${replacement}',target_value=4 WHERE id='${measure}';
      UPDATE public.rtp_performance_measures SET extraction_candidate_id='${matchedValue}' WHERE id='${typed}';
      UPDATE public.rtp_cycles SET status='draft' WHERE id='${plan}';
      ${citations}
      DELETE FROM public.rtp_extraction_runs WHERE id='${runId}';
      UPDATE public.rtp_cycles SET status='archived' WHERE id='${plan}';
      ${citations}
    `);
    expect(rows).toHaveLength(9);
    for (const offset of [0, 3, 6]) {
      expect(rows.slice(offset, offset + 2)).toEqual(["manual|null", "mismatch|null"]);
      const [key, citation] = rows[offset + 2].split("|");
      expect(key).toBe("travel");
      expect(JSON.parse(citation)).toEqual({
        candidateId: accepted, kbDocumentId: document, documentTitle: "Original plan",
        page: 7, quote: "Original 99999999999999.9998 minutes",
        proposedJson: { targetValue: "99999999999999.9998", unit: "minutes" },
      });
    }
  });

  it("keeps viewers read-only, strangers outside and direct writes closed", () => {
    expect(check(`
      SELECT pg_temp.save();
      ${actor(viewer)} SELECT pg_temp.save(),count(*) FROM public.measure_observations;
      ${actor(stranger)} SELECT count(*) FROM public.measure_observations;
      SELECT count(*) FROM public.rtp_measure_results WHERE rtp_cycle_id='${plan}';
      RESET ROLE;
      SELECT has_table_privilege(r,'public.measure_observations','INSERT,UPDATE,DELETE'),
        has_function_privilege(r,'public.record_measure_observation(uuid,uuid,uuid,uuid,jsonb)','EXECUTE')
        FROM unnest(ARRAY['anon','service_role','authenticated']) r;
    `)).toEqual([id,"PT404|1","0","0","f|f","f|f","f|t"]);
  });

  it("retains the series on measure, plan and account deletion, then removes it with the workspace", () => {
    expect(check(`
      SELECT pg_temp.save();
      SELECT pg_temp.change_result(id) FROM public.measure_observations;
      RESET ROLE;
      DELETE FROM public.rtp_performance_measures WHERE id='${measure}';
      DELETE FROM public.rtp_cycles WHERE id='${plan}';
      DELETE FROM auth.users WHERE id='${member}';
      SELECT count(*) FROM public.measure_observations WHERE rtp_cycle_id IS NULL AND recorded_by='${member}';
      SELECT count(*) FROM public.rtp_measure_results WHERE measure_id='${later}';
      DELETE FROM public.workspaces WHERE id='${workspace}';
      SELECT count(*) FROM public.measure_observations WHERE workspace_id='${workspace}';
    `)).toEqual([id,id,"2","2","0"]);
  });

  it("serializes two planners saving the same year in separate sessions", { timeout: 60000 }, async () => {
    // Committed synthetic parents let both sessions see the same plan. Release only after a real lock wait.
    run(seed);
    const first = spawn("docker", args);
    const closed = once(first, "close");
    try {
      first.stdin.write(`BEGIN; ${helpers} ${actor(member)} SELECT pg_temp.save();\n`);
      const [saved] = await once(first.stdout, "data");
      expect(String(saved).trim()).toEqual(id);
      const competing = run(`BEGIN; SET LOCAL lock_timeout='500ms'; ${helpers} ${actor(member)} SELECT pg_temp.save(); ROLLBACK;`);
      expect(competing).toEqual(["55P03"]);
      // A result on the earlier plan is still uncommitted when the matching plan closes.
      run(`UPDATE public.rtp_cycles SET status='adopted' WHERE id='${next}';`);
      first.stdin.end("COMMIT;\n");
      expect((await closed)[0]).toBe(0);
      expect(run(`SELECT count(*),count(*) FILTER (WHERE in_document) FROM public.rtp_measure_results
        WHERE rtp_cycle_id='${next}';`)).toEqual(["1|0"]);
      expect(run(`BEGIN; ${helpers} ${actor(member)} SELECT pg_temp.save(); ROLLBACK;`)).toEqual(["PT409"]);
    } finally {
      if (!first.stdin.writableEnded) first.stdin.end("ROLLBACK;\n");
      await closed;
      run(`DELETE FROM public.workspaces WHERE id IN ('${workspace}','${other}');
        DELETE FROM auth.users WHERE id IN ('${member}','${viewer}','${stranger}');`);
    }
  });
});
