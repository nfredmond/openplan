import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { LIVE_RLS } from "./local-supabase-env";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { awardTermsFixture } from "./fixtures/grants/award-handoff";

/**
 * Direct reimbursement writes and both award closeout commands, against the
 * installed PostgreSQL functions, RLS and triggers. No source-text assertions.
 * Every fixture is contained in one rolled-back session.
 *
 * Historical rows are deliberately inserted as postgres with replication
 * triggers temporarily suppressed. That represents pre-migration data only.
 * Exercise statements run after normal triggers are restored, with the real
 * authenticated or service_role and membership checks. Synthetic Storage rows
 * establish handoff identity, not uploaded PDF bytes or Storage acceptance.
 *
 * Blind categories: HTTP/authentication, route projections/error translation,
 * browser defaults, deployed state, concurrent writers and a midnight rollover
 * deliberately occurring inside a command. No database clock is mocked.
 */
type CalendarFixture = {
  zone?: string | null;
  country?: string | null;
  expectedZone?: string;
  managed?: boolean;
};

const literal = (value: string | null) => value === null ? "NULL" : `'${value.replaceAll("'", "''")}'`;

(LIVE_RLS ? describe : describe.skip)("award payment dates use the workspace calendar", () => {
  let container: string;
  beforeAll(() => {
    if (process.env.GITHUB_ACTIONS !== "true" && !isAbsolute(process.env.OPENPLAN_SUPABASE_WORKDIR ?? "")) {
      throw new Error("Award calendar fixtures require an explicit absolute isolated OPENPLAN_SUPABASE_WORKDIR.");
    }
    container = resolveLocalDbContainer();
  });

  function exercise(body: string, options: CalendarFixture = {}) {
    const ids = Object.fromEntries(
      ["owner", "admin", "member", "viewer", "outsider", "workspace", "project", "award", "opportunity", "document"]
        .map((key) => [key, randomUUID()]),
    );
    const terms = awardTermsFixture();
    terms.noticeSourceId = ids.document;
    terms.sources[0].id = ids.document;
    const zone = options.zone === undefined ? "west" : options.zone;
    // Pick a zone well away from midnight for the two signed-offset groups.
    // The oracle below uses the saved zone, never a production resolver.
    const zoneSql = zone === "east"
      ? "pg_temp.far_zone(ARRAY['Pacific/Kiritimati','Asia/Tokyo','Asia/Dubai'])"
      : zone === "west"
        ? "pg_temp.far_zone(ARRAY['Pacific/Pago_Pago','America/Los_Angeles','America/New_York'])"
        : literal(zone);
    const expectedZoneSql = options.expectedZone ? literal(options.expectedZone)
      : zone === null ? "'UTC'" : "(SELECT time_zone FROM public.workspaces WHERE id='__workspace__')";
    const sql = `BEGIN ISOLATION LEVEL READ COMMITTED;
      SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s';
      CREATE FUNCTION pg_temp.assert_calendar(ok boolean, why text) RETURNS void LANGUAGE plpgsql AS $f$
      BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'AWARD_CALENDAR: %', why; END IF; END $f$;
      CREATE FUNCTION pg_temp.expect_state(command text, wanted text, why text, message_part text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $f$
      DECLARE actual text; message text;
      BEGIN
        BEGIN EXECUTE command;
        EXCEPTION WHEN OTHERS THEN
          GET STACKED DIAGNOSTICS actual=RETURNED_SQLSTATE, message=MESSAGE_TEXT;
          IF actual IS DISTINCT FROM wanted THEN
            RAISE EXCEPTION 'AWARD_CALENDAR: %: expected %, received % (%)', why,wanted,actual,message;
          END IF;
          IF message_part IS NOT NULL AND strpos(message,message_part)=0 THEN
            RAISE EXCEPTION 'AWARD_CALENDAR: %: wrong refusal reason (%)',why,message;
          END IF;
          RETURN;
        END;
        RAISE EXCEPTION 'AWARD_CALENDAR: %: statement unexpectedly accepted', why;
      END $f$;
      CREATE FUNCTION pg_temp.far_zone(zones text[]) RETURNS text LANGUAGE sql AS $f$
        SELECT z FROM unnest(zones) z ORDER BY
          least(extract(epoch FROM (clock_timestamp() AT TIME ZONE z)::time),
            86400-extract(epoch FROM (clock_timestamp() AT TIME ZONE z)::time)) DESC LIMIT 1
      $f$;
      INSERT INTO auth.users(id,email) VALUES
        ('__owner__','__owner__@example.test'),('__admin__','__admin__@example.test'),
        ('__member__','__member__@example.test'),('__viewer__','__viewer__@example.test'),
        ('__outsider__','__outsider__@example.test');
      INSERT INTO public.workspaces(id,name,slug,time_zone,home_country_code)
        VALUES('__workspace__','Synthetic award calendar','__workspace__',${zoneSql},${literal(options.country ?? null)});
      INSERT INTO public.workspace_members(workspace_id,user_id,role) VALUES
        ('__workspace__','__owner__','owner'),('__workspace__','__admin__','admin'),
        ('__workspace__','__member__','member'),('__workspace__','__viewer__','viewer');
      INSERT INTO public.projects(id,workspace_id,name) VALUES('__project__','__workspace__','Synthetic calendar project');
      INSERT INTO public.funding_opportunities(id,workspace_id,project_id,title,pursuit_kind)
        VALUES('__opportunity__','__workspace__','__project__','Synthetic grant','grant');
      INSERT INTO public.funding_awards(id,workspace_id,project_id,funding_opportunity_id,title,awarded_amount,spending_status)
        VALUES('__award__','__workspace__','__project__','__opportunity__','Synthetic calendar award',100.01,'active');
      CREATE TEMP TABLE calendar_fixture AS SELECT ${expectedZoneSql}::text zone;
      GRANT SELECT ON calendar_fixture TO authenticated,service_role;
      CREATE FUNCTION pg_temp.today() RETURNS date LANGUAGE sql AS $f$
        SELECT (clock_timestamp() AT TIME ZONE zone)::date FROM calendar_fixture
      $f$;
      CREATE FUNCTION pg_temp.as_user(who uuid) RETURNS void LANGUAGE sql AS $f$
        SELECT set_config('request.jwt.claims',jsonb_build_object('sub',who,'role','authenticated')::text,true)
      $f$;
      CREATE FUNCTION pg_temp.draft(gross numeric DEFAULT 100.01, held numeric DEFAULT 0,
        invoiced date DEFAULT NULL, starts date DEFAULT NULL, ends date DEFAULT NULL, due date DEFAULT NULL)
        RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER AS $f$
      DECLARE result uuid;
      BEGIN
        INSERT INTO public.billing_invoice_records(workspace_id,project_id,funding_award_id,invoice_number,
          status,amount,retention_amount,retention_percent,net_amount,currency_code,award_handoff_revision_id,
          invoice_date,period_start,period_end,due_date)
        SELECT '__workspace__','__project__','__award__',gen_random_uuid()::text,'draft',gross,held,0,gross-held,
          'USD',current_handoff_revision_id,invoiced,starts,ends,due FROM public.funding_awards WHERE id='__award__'
        RETURNING id INTO STRICT result;
        RETURN result;
      END $f$;
      CREATE FUNCTION pg_temp.pay(request uuid, paid date) RETURNS void LANGUAGE plpgsql SECURITY INVOKER AS $f$
      BEGIN
        UPDATE public.billing_invoice_records SET status='approved_for_payment' WHERE id=request;
        PERFORM pg_temp.assert_calendar(FOUND,'approval matched no request');
        UPDATE public.billing_invoice_records SET status='paid',paid_date=paid WHERE id=request;
        PERFORM pg_temp.assert_calendar(FOUND,'payment matched no request');
      END $f$;
      CREATE FUNCTION pg_temp.close_award(event text DEFAULT 'earned_coverage',day date DEFAULT pg_temp.today(),
        actor uuid DEFAULT '__owner__', destination text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER AS $f$
        SELECT public.funding_award_closeout_command(actor,'__award__',event,'Synthetic engineering exercise',day,destination)
      $f$;
      CREATE FUNCTION pg_temp.close_managed(event text DEFAULT 'earned_coverage',actor uuid DEFAULT '__owner__',
        expected uuid DEFAULT NULL,destination text DEFAULT NULL) RETURNS jsonb LANGUAGE sql SECURITY INVOKER AS $f$
        SELECT public.managed_award_closeout(actor,'__award__',coalesce(expected,current_handoff_revision_id),
          event,'Synthetic engineering exercise',destination) FROM public.funding_awards WHERE id='__award__'
      $f$;
      CREATE FUNCTION pg_temp.assert_close(result jsonb, managed boolean DEFAULT false) RETURNS void LANGUAGE plpgsql AS $f$
      DECLARE a public.funding_awards; milestone public.project_milestones; zone text;
      BEGIN
        SELECT * INTO STRICT a FROM public.funding_awards WHERE id='__award__';
        SELECT f.zone INTO STRICT zone FROM calendar_fixture f;
        PERFORM pg_temp.assert_calendar(result->>'status'='closed' AND a.spending_status='fully_spent','close not persisted');
        PERFORM pg_temp.assert_calendar((result->>'closedAt')::timestamptz=a.closed_at,'returned close stamp differs from stored closed_at');
        SELECT * INTO STRICT milestone FROM public.project_milestones WHERE funding_award_id=a.id AND milestone_type='closeout';
        PERFORM pg_temp.assert_calendar(milestone.actual_date=(a.closed_at AT TIME ZONE zone)::date,'milestone uses another calendar or decision instant');
        IF NOT managed THEN
          PERFORM pg_temp.assert_calendar(milestone.target_date=milestone.actual_date,'ordinary milestone target differs');
        ELSE
          PERFORM pg_temp.assert_calendar((SELECT count(*)=1 FROM public.funding_award_closure_receipts WHERE award_id=a.id),'managed close receipt missing or duplicated');
        END IF;
      END $f$;
      -- Capture complete affected rows, including cached posture and immutable history.
      -- Membership is separate so a deliberate role downgrade can be tested.
      CREATE FUNCTION pg_temp.closeout_rows() RETURNS jsonb LANGUAGE sql SECURITY INVOKER AS $f$
        SELECT jsonb_build_object(
          'award',(SELECT to_jsonb(a) FROM public.funding_awards a WHERE id='__award__'),
          'project',(SELECT to_jsonb(p) FROM public.projects p WHERE id='__project__'),
          'requests',(SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.id),'[]'::jsonb)
            FROM public.billing_invoice_records i WHERE funding_award_id='__award__'),
          'milestones',(SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id),'[]'::jsonb)
            FROM public.project_milestones m WHERE funding_award_id='__award__'),
          'receipts',(SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id),'[]'::jsonb)
            FROM public.funding_award_closure_receipts c WHERE award_id='__award__'),
          'revisions',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]'::jsonb)
            FROM public.funding_award_handoff_revisions r WHERE award_id='__award__'))
      $f$;
      CREATE FUNCTION pg_temp.assert_open() RETURNS void LANGUAGE plpgsql AS $f$
      BEGIN
        PERFORM pg_temp.assert_calendar((SELECT spending_status='active' AND closed_at IS NULL AND closure_basis IS NULL
          FROM public.funding_awards WHERE id='__award__'),'refused close changed award');
        PERFORM pg_temp.assert_calendar(NOT EXISTS(SELECT FROM public.project_milestones WHERE funding_award_id='__award__' AND milestone_type='closeout'),'refused close left milestone');
        PERFORM pg_temp.assert_calendar(NOT EXISTS(SELECT FROM public.funding_award_closure_receipts WHERE award_id='__award__'),'refused close left receipt');
      END $f$;
      ${options.managed ? `
        INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('kb-documents','__workspace__/__document__/notice.pdf','{"size":5}');
        INSERT INTO public.kb_documents(id,workspace_id,title,source_kind,content_type,byte_size,checksum,storage_ref,status)
          VALUES('__document__','__workspace__','Synthetic notice identity','uploaded_pdf','application/pdf',5,repeat('a',64),
            'storage://kb-documents/__workspace__/__document__/notice.pdf','stored');
        SET LOCAL ROLE service_role;
        DO $setup$ DECLARE preview jsonb; receipt jsonb; BEGIN
          preview:=public.award_handoff_command('__owner__','__award__','preview',jsonb_build_object(
            'requestKey',gen_random_uuid(),'opportunityId','__opportunity__','terms',${literal(JSON.stringify(terms))}::jsonb));
          receipt:=public.award_handoff_command('__owner__','__award__','apply',preview->'reviewed',preview->>'reviewHash',
            (SELECT jsonb_agg(jsonb_build_object('id',s->>'id','checksum',s->>'checksum','byteSize',s->'byteSize','objectIdentity',s->'objectIdentity'))
              FROM jsonb_array_elements(preview->'reviewed'->'state'->'sources') s));
          PERFORM pg_temp.assert_calendar((SELECT current_handoff_revision_id=(receipt->>'revisionId')::uuid FROM public.funding_awards WHERE id='__award__'),'managed handoff fixture absent');
        END $setup$;
        RESET ROLE;` : ""}
      -- Force a session day different from the workspace day, including JP/UTC
      -- fallback tests. Pick the less midnight-adjacent of two opposite zones.
      SELECT set_config('TimeZone',(SELECT z FROM unnest(ARRAY['Pacific/Kiritimati','Pacific/Pago_Pago']) z
        WHERE (clock_timestamp() AT TIME ZONE z)::date<>pg_temp.today()
        ORDER BY least(extract(epoch FROM (clock_timestamp() AT TIME ZONE z)::time),
          86400-extract(epoch FROM (clock_timestamp() AT TIME ZONE z)::time)) DESC LIMIT 1),true);
      SELECT pg_temp.assert_calendar(current_date<>pg_temp.today(),'session day mismatch fixture absent');
      SELECT pg_temp.assert_calendar(current_setting('session_replication_role')='origin','normal triggers not active');
      ${body}
      RESET ROLE;
      SELECT pg_temp.assert_calendar(current_setting('session_replication_role')='origin','fixture bypass escaped its seed');
      SELECT 'AWARD_CALENDAR_ASSERTIONS_REACHED'; ROLLBACK;`;
    const input = sql.replace(/__(owner|admin|member|viewer|outsider|workspace|project|award|opportunity|document)__/g,
      (_, key: string) => ids[key]);
    const result = spawnSync("docker", ["exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1"], {
      input, encoding: "utf8", timeout: 18_000, maxBuffer: 2 * 1024 * 1024,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("AWARD_CALENDAR_ASSERTIONS_REACHED");
  }

  const owner = "SELECT pg_temp.as_user('__owner__'); SET LOCAL ROLE authenticated;";
  const service = "SET LOCAL ROLE service_role;";
  // Bypass only while seeding pre-migration history. No guard is replaced.
  const historicalPaid = (paid: string, invoiced = "pg_temp.today()-3") => `
    RESET ROLE; SET LOCAL session_replication_role=replica;
    INSERT INTO public.billing_invoice_records(workspace_id,project_id,funding_award_id,invoice_number,status,
      amount,retention_amount,retention_percent,net_amount,currency_code,award_handoff_revision_id,paid_date,invoice_date)
      SELECT '__workspace__','__project__','__award__','Historical synthetic paid','paid',100.01,0,0,100.01,'USD',
        current_handoff_revision_id,${paid},${invoiced} FROM public.funding_awards WHERE id='__award__';
    SET LOCAL session_replication_role=origin;
    SELECT pg_temp.assert_calendar((SELECT count(*)=1 FROM public.billing_invoice_records WHERE funding_award_id='__award__' AND status='paid'),'historical fixture absent');`;

  it("resolves all fallback zones in this PostgreSQL installation", () => {
    const sql = readFileSync("supabase/migrations/20261215000300_award_workspace_payment_dates.sql", "utf8");
    const map = sql.match(/country_zones constant jsonb := '([^']+)'/);
    expect(map).toBeTruthy();
    const expected = Object.values(JSON.parse(map![1]) as Record<string, string>);
    expect(expected).toContain("Asia/Tokyo");
    exercise(`SELECT pg_temp.assert_calendar(NOT EXISTS (
      SELECT FROM unnest(ARRAY[${expected.map(literal).join(",")}]) AS expected(name)
      WHERE NOT EXISTS (SELECT FROM pg_catalog.pg_timezone_names z WHERE z.name = expected.name)
    ), 'workspace fallback zone unavailable');`);
  });

  it("rejects reversed and nonfinite request dates on direct owner inserts and edits", () => exercise(`${owner}
    DO $test$ DECLARE request uuid; field text; bad text; BEGIN
      PERFORM pg_temp.expect_state('SELECT pg_temp.draft(100.01,0,NULL,current_date,current_date-1)','23514','reversed draft period');
      FOREACH field IN ARRAY ARRAY['invoice_date','period_start','period_end','due_date'] LOOP
        FOREACH bad IN ARRAY ARRAY['infinity','-infinity'] LOOP
          PERFORM pg_temp.expect_state(format('INSERT INTO public.billing_invoice_records(workspace_id,project_id,funding_award_id,invoice_number,%I) VALUES(%L,%L,%L,%L,%L::date)',
            field,'__workspace__','__project__','__award__',gen_random_uuid()::text,bad),'23514','nonfinite draft '||field||' '||bad);
        END LOOP;
      END LOOP;
      request:=pg_temp.draft(100.01,0,pg_temp.today()-2,pg_temp.today()-4,pg_temp.today()-3);
      PERFORM pg_temp.expect_state(format('UPDATE public.billing_invoice_records SET period_start=period_end+1 WHERE id=%L',request),'23514','edited period start');
      PERFORM pg_temp.expect_state(format('UPDATE public.billing_invoice_records SET period_end=period_start-1 WHERE id=%L',request),'23514','edited period end');
      FOREACH field IN ARRAY ARRAY['invoice_date','period_start','period_end','due_date'] LOOP
        FOREACH bad IN ARRAY ARRAY['infinity','-infinity'] LOOP
          PERFORM pg_temp.expect_state(format('UPDATE public.billing_invoice_records SET %I=%L::date WHERE id=%L',field,bad,request),'23514','nonfinite edit '||field||' '||bad);
        END LOOP;
      END LOOP;
      PERFORM pg_temp.assert_calendar((SELECT period_start=pg_temp.today()-4 AND period_end=pg_temp.today()-3 AND invoice_date=pg_temp.today()-2 AND due_date IS NULL FROM public.billing_invoice_records WHERE id=request),'refused edit altered request');
    END $test$;`));

  it("allows incomplete periods, equal endpoints, future due dates and periods after payment", () => exercise(`${owner}
    DO $test$ DECLARE request uuid; BEGIN
      PERFORM pg_temp.draft(0,0,NULL,pg_temp.today()+5,NULL,pg_temp.today()+30);
      PERFORM pg_temp.draft(0,0,NULL,NULL,pg_temp.today()+6);
      request:=pg_temp.draft(100.01,0,NULL,pg_temp.today()+5,pg_temp.today()+5,pg_temp.today()+30);
      PERFORM pg_temp.pay(request,pg_temp.today()-1);
      UPDATE public.billing_invoice_records SET invoice_date=paid_date,notes='Harmless clerical edit' WHERE id=request;
      PERFORM pg_temp.assert_calendar(FOUND,'allowed chronology edit matched no row');
      PERFORM pg_temp.assert_calendar((SELECT status='paid' AND invoice_date=paid_date AND period_start>paid_date AND due_date>paid_date FROM public.billing_invoice_records WHERE id=request),'unsupported chronology constraint introduced');
    END $test$;`));

  const paymentBoundary = `${owner}
    DO $test$ DECLARE request uuid; day date:=pg_temp.today(); bad date; BEGIN
      request:=pg_temp.draft(100.01,0,day-2);
      UPDATE public.billing_invoice_records SET status='approved_for_payment' WHERE id=request;
      FOREACH bad IN ARRAY ARRAY[NULL::date,'infinity'::date,'-infinity'::date,day+1,day-3] LOOP
        PERFORM pg_temp.expect_state(format('UPDATE public.billing_invoice_records SET status=%L,paid_date=%L::date WHERE id=%L','paid',bad,request),'23514','invalid payment '||coalesce(bad::text,'NULL'));
        PERFORM pg_temp.assert_calendar((SELECT status='approved_for_payment' AND paid_date IS NULL FROM public.billing_invoice_records WHERE id=request),'invalid payment was partially stored');
      END LOOP;
      UPDATE public.billing_invoice_records SET status='paid',paid_date=day WHERE id=request;
      PERFORM pg_temp.assert_calendar((SELECT status='paid' AND paid_date=day FROM public.billing_invoice_records WHERE id=request),'workspace today refused or not stored');
    END $test$;`;
  it.each([
    ["east of UTC", { zone: "east" }],
    ["west of UTC", { zone: "west" }],
    ["Japan without a saved zone", { zone: null, country: "JP", expectedZone: "Asia/Tokyo" }],
    ["United States without a saved zone", { zone: null, country: "US", expectedZone: "UTC" }],
    ["no home country or saved zone", { zone: null, expectedZone: "UTC" }],
    ["saved zone before single-country inference", { zone: "west", country: "JP" }],
  ] satisfies [string, CalendarFixture][])("uses the workspace payment day %s despite a different session day", (_label, fixture) => {
    exercise(paymentBoundary, fixture);
  });

  it("preserves admin and service writes and denies member, viewer and foreign writes through actual RLS", () => exercise(`
    SELECT pg_temp.as_user('__admin__'); SET LOCAL ROLE authenticated;
    SELECT pg_temp.draft(0);
    RESET ROLE; SET LOCAL ROLE service_role;
    DO $test$ DECLARE request uuid; BEGIN
      request:=pg_temp.draft(100.01,0,pg_temp.today()-1);
      UPDATE public.billing_invoice_records SET status='approved_for_payment' WHERE id=request;
      PERFORM pg_temp.expect_state(format('UPDATE public.billing_invoice_records SET status=%L,paid_date=%L::date WHERE id=%L','paid',pg_temp.today()+1,request),'23514','service cannot bypass future-payment rule');
      UPDATE public.billing_invoice_records SET status='paid',paid_date=pg_temp.today() WHERE id=request;
    END $test$;
    RESET ROLE; SET LOCAL ROLE authenticated;
    DO $test$ DECLARE who uuid; changed integer; BEGIN
      FOREACH who IN ARRAY ARRAY['__member__'::uuid,'__viewer__'::uuid,'__outsider__'::uuid] LOOP
        PERFORM pg_temp.as_user(who);
        -- Do not SELECT the hidden parent to construct this insert. All
        -- three callers must reach the invoice policy with a real row.
        PERFORM pg_temp.assert_calendar(
          (SELECT count(*) FROM public.billing_invoice_records WHERE funding_award_id='__award__') =
          CASE WHEN who='__outsider__'::uuid THEN 0 ELSE 2 END, 'unexpected request visibility');
        PERFORM pg_temp.expect_state($insert$
          INSERT INTO public.billing_invoice_records(workspace_id,project_id,funding_award_id,invoice_number,
            status,amount,retention_amount,retention_percent,net_amount,currency_code)
          VALUES('__workspace__','__project__','__award__',gen_random_uuid()::text,'draft',1,0,0,1,'USD')
        $insert$,'42501','non-writer insert');
        -- Only member and viewer see the rows. For the outsider this also
        -- depends on read visibility. The operator checks both records below.
        UPDATE public.billing_invoice_records SET notes='Unauthorized' WHERE funding_award_id='__award__';
        GET DIAGNOSTICS changed=ROW_COUNT;
        PERFORM pg_temp.assert_calendar(changed=0,'non-writer updated request');
      END LOOP;
    END $test$;
    RESET ROLE;
    SELECT pg_temp.assert_calendar((SELECT count(*)=2 AND bool_and(notes IS NULL) FROM public.billing_invoice_records WHERE funding_award_id='__award__'),'RLS probes changed fixture');`));

  it("checks later invoice edits before and after ordinary financial closeout and preserves paid-date finality", () => exercise(`${owner}
    DO $test$ DECLARE request uuid; BEGIN
      request:=pg_temp.draft(100.01,0,pg_temp.today()-3);
      PERFORM pg_temp.pay(request,pg_temp.today()-1);
      PERFORM pg_temp.expect_state(format('UPDATE public.billing_invoice_records SET invoice_date=paid_date+1 WHERE id=%L',request),'23514','later invoice date before close');
      UPDATE public.billing_invoice_records SET invoice_date=paid_date WHERE id=request;
      PERFORM pg_temp.assert_calendar(FOUND,'equal invoice date not saved');
    END $test$;
    RESET ROLE; ${service} SELECT pg_temp.assert_close(pg_temp.close_award());
    RESET ROLE; ${owner}
    DO $test$ DECLARE request uuid; BEGIN
      SELECT id INTO STRICT request FROM public.billing_invoice_records WHERE funding_award_id='__award__';
      PERFORM pg_temp.expect_state(format('UPDATE public.billing_invoice_records SET invoice_date=paid_date+1 WHERE id=%L',request),'23514','later invoice date after close');
      UPDATE public.billing_invoice_records SET notes='Clerical edit after ordinary closure',invoice_date=paid_date WHERE id=request;
      PERFORM pg_temp.assert_calendar(FOUND,'ordinary safe clerical edit refused');
      PERFORM pg_temp.expect_state(format('UPDATE public.billing_invoice_records SET paid_date=paid_date-1 WHERE id=%L',request),'23514','paid date remains immutable');
    END $test$;`));

  it("preserves historical NULL payment dates, safe clerical edits and their unknown date", () => exercise(`
    ${historicalPaid("NULL")}
    ${owner}
    UPDATE public.billing_invoice_records SET notes='Historical date remains unknown' WHERE funding_award_id='__award__';
    SELECT pg_temp.assert_calendar((SELECT paid_date IS NULL AND notes='Historical date remains unknown' FROM public.billing_invoice_records WHERE funding_award_id='__award__'),'NULL history changed or clerical edit refused');
    RESET ROLE; ${service} SELECT pg_temp.assert_close(pg_temp.close_award());
    RESET ROLE;
    SELECT pg_temp.assert_calendar((SELECT paid_date IS NULL FROM public.billing_invoice_records WHERE funding_award_id='__award__'),'close inferred a historical date');`));

  for (const managed of [false, true]) {
    const close = managed ? "pg_temp.close_managed()" : "pg_temp.close_award()";
    const label = managed ? "managed" : "ordinary";
    it.each([
      ["future payment", "pg_temp.today()+2", "pg_temp.today()-3"],
      ["payment before invoice", "pg_temp.today()-2", "pg_temp.today()-1"],
      ["positive infinite payment", "'infinity'::date", "pg_temp.today()-3"],
      ["negative infinite payment", "'-infinity'::date", "pg_temp.today()-3"],
    ])(`refuses new ${label} financial closeout for historical %s without side effects`, (_name, paid, invoiced) => {
      exercise(`${historicalPaid(paid, invoiced)} ${service}
        SELECT pg_temp.expect_state('SELECT ${close}','23514','invalid historical evidence at ${label} close');
        SELECT pg_temp.assert_open();
        RESET ROLE;
        SELECT pg_temp.assert_calendar((SELECT paid_date IS NOT DISTINCT FROM ${paid} AND invoice_date IS NOT DISTINCT FROM ${invoiced} FROM public.billing_invoice_records WHERE funding_award_id='__award__'),'close corrected old dates');`, { managed });
    });
    it.each([
      ["east of UTC", { zone: "east" }],
      ["west of UTC", { zone: "west" }],
      ["Japan without a saved zone", { zone: null, country: "JP", expectedZone: "Asia/Tokyo" }],
      ["United States without a saved zone", { zone: null, country: "US", expectedZone: "UTC" }],
      ["no saved geography", { zone: null, expectedZone: "UTC" }],
    ] satisfies [string, CalendarFixture][])(`dates new ${label} milestones %s from closed_at, allowing historical NULL evidence`, (_name, fixture) => {
      exercise(`${historicalPaid("NULL")} ${service}
        SELECT pg_temp.assert_close(${close},${managed});`, { ...fixture, managed });
    });
    it(`preserves ${label} already_closed and reopen without rechecking invalid old evidence`, () => {
      exercise(`${historicalPaid("pg_temp.today()+2")}
        SET LOCAL session_replication_role=replica;
        UPDATE public.funding_awards SET spending_status='fully_spent',closure_basis='earned_coverage',
          closed_at=clock_timestamp()-interval '3 days',closed_by='__owner__',closure_note='Synthetic old closure'
          WHERE id='__award__';
        SET LOCAL session_replication_role=origin;
        CREATE TEMP TABLE prior_closure AS SELECT to_jsonb(a) value FROM public.funding_awards a WHERE id='__award__';
        GRANT SELECT ON prior_closure TO service_role;
        ${service}
        SELECT pg_temp.assert_calendar((${close})->>'status'='already_closed','historical already_closed revalidated evidence');
        SELECT pg_temp.assert_calendar((SELECT to_jsonb(a)=(SELECT value FROM prior_closure) FROM public.funding_awards a WHERE id='__award__'),'already_closed rewrote history');
        SELECT pg_temp.assert_calendar(NOT EXISTS(SELECT FROM public.funding_award_closure_receipts WHERE award_id='__award__'),'already_closed added a receipt');
        SELECT pg_temp.assert_calendar(NOT EXISTS(SELECT FROM public.project_milestones WHERE funding_award_id='__award__' AND milestone_type='closeout'),'already_closed added a milestone');
        SELECT pg_temp.assert_calendar((${managed ? "pg_temp.close_managed('reopen','__owner__',NULL,'delayed')" : "pg_temp.close_award('reopen',pg_temp.today(),'__owner__','delayed')"})->>'status'='reopened','reopen revalidated paid evidence');
        SELECT pg_temp.assert_calendar((SELECT spending_status='delayed' AND closed_at IS NULL AND closure_basis IS NULL FROM public.funding_awards WHERE id='__award__'),'reopen destination or clearing changed');
        RESET ROLE;
        SELECT pg_temp.assert_calendar((SELECT paid_date=pg_temp.today()+2 FROM public.billing_invoice_records WHERE funding_award_id='__award__'),'reopen corrected historical evidence');`, { managed });
    });
    it(`keeps ${label} role and held-retention controls for otherwise valid calendar evidence`, () => {
      exercise(`${service}
        DO $test$ DECLARE request uuid; BEGIN
          request:=pg_temp.draft(${managed ? "110.01" : "100.01"},10,pg_temp.today()-2);
          PERFORM pg_temp.pay(request,pg_temp.today()-1);
        END $test$;
        SELECT pg_temp.expect_state('SELECT ${managed ? "pg_temp.close_managed(''earned_coverage'',''__viewer__'')" : "pg_temp.close_award(''reconciled_with_balance'',pg_temp.today(),''__viewer__'')"}','42501','viewer actor cannot close');
        SELECT pg_temp.expect_state('SELECT ${managed ? "pg_temp.close_managed()" : "pg_temp.close_award(''reconciled_with_balance'')"}','22023','held retention still prevents financial closeout','held retention');
        SELECT pg_temp.assert_open();`, { managed });
    });
  }

  // Exercise actual service commands with otherwise valid financial evidence.
  // A refusal must come from current authority, including both managed overloads.
  for (const entry of ["ordinary", "managed-five", "managed-six"] as const) {
    const managed = entry !== "ordinary";
    const actions = managed
      ? ["earned_coverage", "reopen", "already_closed"]
      : ["earned_coverage", "reconciled_with_balance", "recorded_on_import", "reopen", "already_closed"];
    for (const action of actions) {
      const event = action === "already_closed" ? "earned_coverage" : action;
      const command = (actor: string, requested = event) => {
        const destination = requested === "reopen" ? "'delayed'" : "NULL";
        return managed
          ? `public.managed_award_closeout(${actor},'__award__',
              (SELECT current_handoff_revision_id FROM public.funding_awards WHERE id='__award__'),
              '${requested}','Synthetic reviewed role command'${entry === "managed-six" ? `,${destination}` : ""})`
          : `public.funding_award_closeout_command(${actor},'__award__','${requested}',
              'Synthetic reviewed role command',pg_temp.today(),${destination})`;
      };
      const prepare = `${service}
        DO $seed$ DECLARE request uuid; BEGIN
          request:=pg_temp.draft(${action === "reconciled_with_balance" ? "50.00" : "100.01"},0,pg_temp.today()-2);
          PERFORM pg_temp.pay(request,pg_temp.today()-1);
        END $seed$;
        ${action === "reopen" || action === "already_closed"
          ? `SELECT pg_temp.assert_close(${command("'__owner__'", "earned_coverage")},${managed});` : ""}`;
      const accept = (actor: string) => `
        DO $accept$ DECLARE result jsonb; before_rows jsonb:=pg_temp.closeout_rows(); BEGIN
          result:=${command(actor)};
          PERFORM pg_temp.assert_calendar(result->>'status'='${action === "reopen" ? "reopened" : action === "already_closed" ? "already_closed" : "closed"}',
            '${entry} ${action} authorized result');
          ${action === "already_closed" ? `
            PERFORM pg_temp.assert_calendar(pg_temp.closeout_rows()=before_rows,'authorized replay rewrote rows');`
          : action === "reopen" ? `
            PERFORM pg_temp.assert_calendar((SELECT spending_status='${entry === "managed-five" ? "active" : "delayed"}'
              AND closed_at IS NULL AND closure_basis IS NULL AND reopened_by=${actor}
              FROM public.funding_awards WHERE id='__award__'),'authorized reopen identity or destination');`
          : `
            PERFORM pg_temp.assert_calendar((SELECT spending_status='fully_spent' AND closed_by=${actor}
              AND closure_basis='${event}' FROM public.funding_awards WHERE id='__award__'),'authorized closure identity');
            ${action === "recorded_on_import"
              ? "PERFORM pg_temp.assert_calendar(NOT EXISTS(SELECT FROM public.project_milestones WHERE funding_award_id='__award__' AND milestone_type='closeout'),'authorized import fabricated milestone');"
              : `PERFORM pg_temp.assert_close(result,${managed});`}`}
          ${managed && action !== "already_closed" ? `
            PERFORM pg_temp.assert_calendar((SELECT actor_id=${actor} AND event='${event}'
              FROM public.funding_award_closure_receipts WHERE id=(result->>'closureReceiptId')::uuid),
              'authorized managed receipt actor or event');` : ""}
        END $accept$;`;

      it.each(["owner", "admin"])(`requires a current administrator for ${entry} ${action}, then permits %s`, (role) => {
        exercise(`${prepare}
          DO $deny$ DECLARE who uuid; before_rows jsonb:=pg_temp.closeout_rows(); BEGIN
            FOREACH who IN ARRAY ARRAY['__member__'::uuid,'__viewer__'::uuid,'__outsider__'::uuid] LOOP
              PERFORM pg_temp.expect_state(format(${literal(`SELECT ${command("%L")}`)},who),
                '42501','${entry} ${action} denied actor '||who,'Current award administrator required');
              PERFORM pg_temp.assert_calendar(pg_temp.closeout_rows()=before_rows,
                '${entry} ${action} refusal changed award, requests, milestone, receipt, revision or project');
            END LOOP;
          END $deny$;
          ${accept(`'__${role}__'`)}`, { managed });
      });

      it.each(["owner", "admin"])(`rechecks a reviewed %s after downgrade for ${entry} ${action}`, (role) => {
        exercise(`${prepare}
          RESET ROLE;
          -- Represents the earlier route review. SQL receives the same actor and
          -- award after that person's authority changes before the command.
          ${role === "owner" ? `
            -- Keep another owner so the real last-owner guard remains active.
            UPDATE public.workspace_members SET role='owner'
              WHERE workspace_id='__workspace__' AND user_id='__admin__';` : ""}
          CREATE TEMP TABLE reviewed_closeout AS
            SELECT m.user_id actor,m.role,pg_temp.closeout_rows() row_snapshot
            FROM public.workspace_members m WHERE m.workspace_id='__workspace__' AND m.user_id='__${role}__';
          GRANT SELECT ON reviewed_closeout TO service_role;
          SELECT pg_temp.assert_calendar((SELECT count(*)=1 AND bool_and(role='${role}') FROM reviewed_closeout),'reviewed authority absent');
          UPDATE public.workspace_members SET role='member'
            WHERE workspace_id='__workspace__' AND user_id='__${role}__' AND role='${role}';
          SELECT pg_temp.assert_calendar((SELECT role='member' FROM public.workspace_members
            WHERE workspace_id='__workspace__' AND user_id='__${role}__'),'downgrade fixture absent');
          ${service}
          SELECT pg_temp.expect_state(${literal(`SELECT ${command(`'__${role}__'`)}`)},
            '42501','${entry} ${action} role downgrade after review','Current award administrator required');
          SELECT pg_temp.assert_calendar(pg_temp.closeout_rows()=(SELECT row_snapshot FROM reviewed_closeout),
            '${entry} ${action} downgraded command changed reviewed rows');
          RESET ROLE;
          UPDATE public.workspace_members SET role='${role}'
            WHERE workspace_id='__workspace__' AND user_id='__${role}__' AND role='member';
          SELECT pg_temp.assert_calendar((SELECT role='${role}' FROM public.workspace_members
            WHERE workspace_id='__workspace__' AND user_id='__${role}__'),'authority restore fixture absent');
          ${service}
          ${accept(`'__${role}__'`)}`, { managed });
      });
    }
  }

  it.each([
    ["future payment", "pg_temp.today()+2", "pg_temp.today()-3"],
    ["payment before invoice", "pg_temp.today()-2", "pg_temp.today()-1"],
    ["positive infinite payment", "'infinity'::date", "pg_temp.today()-3"],
    ["negative infinite payment", "'-infinity'::date", "pg_temp.today()-3"],
  ])("rejects historical %s for new reconciled ordinary closeout", (_name, paid, invoiced) => exercise(`
    ${historicalPaid(paid, invoiced)}
    UPDATE public.funding_awards SET awarded_amount=200 WHERE id='__award__';
    ${service}
    SELECT pg_temp.expect_state('SELECT pg_temp.close_award(''reconciled_with_balance'')','23514','reconciled invalid paid evidence');
    SELECT pg_temp.assert_open();`));

  it("uses PT409 for yesterday or tomorrow at new ordinary earned and reconciled closeout", () => {
    for (const event of ["earned_coverage", "reconciled_with_balance"]) {
      exercise(`${owner}
        DO $test$ DECLARE request uuid; BEGIN request:=pg_temp.draft(${event === "earned_coverage" ? "100.01" : "50.00"},0,pg_temp.today()-2); PERFORM pg_temp.pay(request,pg_temp.today()-1); END $test$;
        RESET ROLE; ${service}
        DO $test$ DECLARE delta integer; BEGIN
          FOREACH delta IN ARRAY ARRAY[-1,1] LOOP
            PERFORM pg_temp.expect_state(format('SELECT pg_temp.close_award(%L,%L::date)','${event}',pg_temp.today()+delta),'PT409','stale workspace closeout day');
            PERFORM pg_temp.assert_open();
          END LOOP;
          PERFORM pg_temp.assert_close(pg_temp.close_award('${event}',pg_temp.today()));
        END $test$;`, { zone: "east" });
    }
  });

  it("preserves ordinary imported closure and replay despite impossible historical paid evidence", () => exercise(`
    ${historicalPaid("'-infinity'::date")}
    ${service}
    SELECT pg_temp.assert_calendar((pg_temp.close_award('recorded_on_import'))->>'status'='closed','import incorrectly rechecked payment evidence');
    SELECT pg_temp.assert_calendar((pg_temp.close_award())->>'status'='already_closed','import replay changed basis');
    SELECT pg_temp.assert_calendar((SELECT closure_basis='recorded_on_import' FROM public.funding_awards WHERE id='__award__'),'import became earned');
    SELECT pg_temp.assert_calendar(NOT EXISTS(SELECT FROM public.project_milestones WHERE funding_award_id='__award__' AND milestone_type='closeout'),'import fabricated a milestone');`));

  it("keeps managed revision, currency, overload permissions and unsupported-event boundaries", () => exercise(`
    ${service}
    DO $test$ DECLARE request uuid; BEGIN
      request:=pg_temp.draft(100.01,0,pg_temp.today()-2); PERFORM pg_temp.pay(request,pg_temp.today()-1);
      PERFORM pg_temp.expect_state('SELECT pg_temp.close_managed(''earned_coverage'',''__owner__'',gen_random_uuid())','PT409','stale applicable revision');
      PERFORM pg_temp.expect_state('SELECT pg_temp.close_managed(''reconciled_with_balance'')','22023','managed reconciled remains unsupported');
      PERFORM pg_temp.expect_state('SELECT pg_temp.close_managed(''recorded_on_import'')','22023','managed import remains unsupported');
      PERFORM pg_temp.assert_open();
    END $test$;
    RESET ROLE;
    -- Only the historical seed bypasses currency/version trigger custody.
    SET LOCAL session_replication_role=replica;
    UPDATE public.billing_invoice_records SET currency_code='EUR' WHERE funding_award_id='__award__';
    SET LOCAL session_replication_role=origin;
    ${service}
    SELECT pg_temp.expect_state('SELECT pg_temp.close_managed()','22023','currency mismatch still refuses','Paid coverage is unassessed');
    SELECT pg_temp.assert_open();
    RESET ROLE;
    SET LOCAL session_replication_role=replica;
    UPDATE public.billing_invoice_records SET currency_code='USD' WHERE funding_award_id='__award__';
    SET LOCAL session_replication_role=origin;
    ${owner}
    SELECT pg_temp.expect_state('SELECT pg_temp.close_award()','42501','authenticated ordinary command execution');
    SELECT pg_temp.expect_state('SELECT pg_temp.close_managed()','42501','authenticated managed six-argument execution');
    SELECT pg_temp.expect_state('SELECT public.managed_award_closeout(''__owner__'',''__award__'',NULL,''earned_coverage'',NULL)','42501','authenticated managed five-argument execution');
    RESET ROLE;
    DO $test$ DECLARE signature text; role_name text; BEGIN
      FOREACH signature IN ARRAY ARRAY[
        'public.funding_award_closeout_command(uuid,uuid,text,text,date,text)',
        'public.apply_funding_award_closeout(uuid,uuid,text,text,date,text,numeric,numeric)',
        'public.reviewed_funding_award_closeout(uuid,uuid,text,text,date,numeric,numeric)',
        'public.managed_award_closeout(uuid,uuid,uuid,text,text)',
        'public.managed_award_closeout(uuid,uuid,uuid,text,text,text)'] LOOP
        FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
          PERFORM pg_temp.assert_calendar(NOT has_function_privilege(role_name,signature,'EXECUTE'),'client execute grant on '||signature);
        END LOOP;
        PERFORM pg_temp.assert_calendar(has_function_privilege('service_role',signature,'EXECUTE'),'service execute missing on '||signature);
      END LOOP;
    END $test$;
    ${service}
    SELECT pg_temp.assert_close(public.managed_award_closeout('__owner__','__award__',
      (SELECT current_handoff_revision_id FROM public.funding_awards WHERE id='__award__'),'earned_coverage','Synthetic five-argument compatibility'),true);`, { managed: true, zone: "east" }));
});
