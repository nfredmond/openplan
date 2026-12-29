import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projectDecisionSchema } from "@/lib/engagement/decision-links";
import { readBudgetClear } from "@/lib/projects/budget-history";
import { missingWriteRpc } from "@/lib/supabase/pending-schema";
import { executeSql, queryCatalog, resolveLocalDbContainer } from "./helpers/live-catalog";
import { getLocalSupabaseEnv, LIVE_RLS, liveClient } from "./local-supabase-env";

/**
 * Migrations 20261229000100 to 20261229000500 through the real Data API.
 *
 * One person can edit in two workspaces, so row access alone lets them pair one
 * workspace's record with the other's. Each link is tried four ways: to the
 * other workspace, to nothing, to the same workspace, and by changing a stored
 * row. The first two must get the same answer. The schema before these migrations accepts
 * them, except where the migration says otherwise.
 */
const live = LIVE_RLS ? describe : describe.skip;

type Row = Record<string, unknown>;
type Records = Record<string, string>;

const REFUSED = { code: "23503", message: "Linked record not found in this workspace" };
const REFUSED_MOVE = { code: "23514", message: "A record with linked records cannot change its workspace or id" };

/** Row access answers these before the link check: a grant's opportunity, and a data set's project that does not exist. */
const DENIED = { code: "42501" };
const PERSON_CROSSED: Record<string, object> = { "funding_opportunity_attachments.opportunity_id": DENIED };
const PERSON_MISSING: Record<string, object> = { ...PERSON_CROSSED, "data_dataset_project_links.project_id": DENIED };

/** table, the rest of a valid row, the linking column, and the record it names. */
const LINKS: Array<[table: string, row: (own: Records) => Row, column: string, target: string]> = [
  ["model_runs", (own) => ({ workspace_id: own.workspace, run_title: "Synthetic" }), "model_id", "model"],
  ...(
    [
      ["scenario_set_id", "scenarioSet"],
      ["scenario_entry_id", "scenarioEntry"],
      ["source_analysis_run_id", "run"],
    ] as const
  ).map(([column, target]): (typeof LINKS)[number] => [
    "model_runs",
    (own) => ({ workspace_id: own.workspace, model_id: own.model, run_title: "Synthetic" }),
    column,
    target,
  ]),
  ["scenario_entries", entryRow, "attached_run_id", "run"],
  ["scenario_entries", entryRow, "attached_model_run_id", "modelRun"],
  ["network_connectors", (own) => ({ package_version_id: own.packageVersion }), "zone_id", "zone"],
  ["models", (own) => ({ workspace_id: own.workspace, title: "Synthetic", model_family: "other" }), "project_id", "project"],
  ["models", (own) => ({ workspace_id: own.workspace, title: "Synthetic", model_family: "other" }), "scenario_set_id", "scenarioSet"],
  ["scenario_sets", (own) => ({ workspace_id: own.workspace, title: "Synthetic" }), "project_id", "project"],
  ["plans", (own) => ({ workspace_id: own.workspace, title: "Synthetic", plan_type: "other" }), "project_id", "project"],
  ["programs", programRow, "project_id", "project"],
  ["workspace_gis_layers", (own) => ({ workspace_id: own.workspace, name: randomUUID(), created_by: own.person }), "project_id", "project"],
  ["reports", reportRow, "project_id", "project"],
  ["reports", reportRow, "rtp_cycle_id", "rtpCycle"],
  ["reports", reportRow, "engagement_campaign_id", "campaign"],
  ["reports", reportRow, "land_use_plan_id", "landUsePlan"],
  ["report_runs", (own) => ({ report_id: own.report }), "run_id", "run"],
  ["report_runs", (own) => ({ report_id: own.report }), "model_run_id", "modelRun"],
  ["report_runs", (own) => ({ report_id: own.report }), "county_run_id", "countyRun"],
  ["engagement_campaigns", (own) => ({ workspace_id: own.workspace, title: "Synthetic" }), "project_id", "project"],
  ["engagement_campaigns", (own) => ({ workspace_id: own.workspace, title: "Synthetic" }), "rtp_cycle_id", "rtpCycle"],
  [
    "engagement_campaigns",
    (own) => ({ workspace_id: own.workspace, title: "Synthetic", rtp_cycle_id: own.rtpCycle }),
    "rtp_cycle_chapter_id",
    "rtpChapter",
  ],
  ["funding_opportunities", (own) => ({ workspace_id: own.workspace, title: "Synthetic" }), "project_id", "project"],
  ["funding_opportunities", (own) => ({ workspace_id: own.workspace, title: "Synthetic" }), "program_id", "program"],
  ["funding_awards", (own) => ({ workspace_id: own.workspace, title: "Synthetic" }), "project_id", "project"],
  ["funding_awards", awardRow, "program_id", "program"],
  ["funding_awards", awardRow, "funding_opportunity_id", "opportunity"],
  ["funding_opportunity_attachments", attachmentRow, "opportunity_id", "opportunity"],
  ["funding_opportunity_attachments", (own) => ({ ...attachmentRow(own), opportunity_id: own.opportunity }), "kb_document_id", "document"],
  ["funding_opportunity_attachments", (own) => ({ ...attachmentRow(own), opportunity_id: own.opportunity }), "report_artifact_id", "reportArtifact"],
  ["data_datasets", (own) => ({ workspace_id: own.workspace, name: "Synthetic" }), "connector_id", "connector"],
  ["data_dataset_project_links", (own) => ({ dataset_id: own.dataset }), "project_id", "project"],
  ...(["scenario_set", "report", "data_dataset", "plan", "project_record", "run"] as const).map(
    (kind): (typeof LINKS)[number] => ["model_links", (own) => ({ model_id: own.model, link_type: kind }), "linked_id", LINK_TARGET(kind)]
  ),
  ...(["scenario_set", "engagement_campaign", "report", "project_record"] as const).map(
    (kind): (typeof LINKS)[number] => ["plan_links", (own) => ({ plan_id: own.plan, link_type: kind }), "linked_id", LINK_TARGET(kind)]
  ),
  ...(["plan", "report", "engagement_campaign", "project_record"] as const).map(
    (kind): (typeof LINKS)[number] => ["program_links", (own) => ({ program_id: own.program, link_type: kind }), "linked_id", LINK_TARGET(kind)]
  ),
  ["land_use_plan_content_nodes", (own) => ({ ...landUseRow(own), node_kind: "section", title: "Synthetic" }), "evidence_document_id", "document"],
  [
    "land_use_plan_process_records",
    (own) => ({ ...landUseRow(own), plan_id: own.landUsePlan, descriptor_id: "synthetic", process_key: randomUUID() }),
    "evidence_document_id",
    "document",
  ],
  [
    "land_use_plan_consultation_records",
    (own) => ({ ...landUseRow(own), plan_id: own.landUsePlan, status: "initiated" }),
    "evidence_document_id",
    "document",
  ],
  ["land_use_plan_implementation_actions", (own) => ({ ...landUseRow(own), title: "Synthetic" }), "evidence_document_id", "document"],
  ["land_use_plan_implementation_actions", (own) => ({ ...landUseRow(own), title: "Synthetic" }), "project_id", "project"],
  ["land_use_plan_implementation_actions", (own) => ({ ...landUseRow(own), title: "Synthetic" }), "program_id", "program"],
  ["land_use_plan_review_events", (own) => ({ ...landUseRow(own), event_kind: "hearing" }), "evidence_document_id", "document"],
  ["land_use_plan_review_events", (own) => ({ ...landUseRow(own), event_kind: "hearing" }), "engagement_campaign_id", "campaign"],
];

function LINK_TARGET(kind: string): string {
  return (
    { scenario_set: "scenarioSet", data_dataset: "dataset", project_record: "project", engagement_campaign: "campaign" }[kind] ?? kind
  );
}
function entryRow(own: Records): Row {
  return { scenario_set_id: own.scenarioSet, entry_type: "alternative", label: "Synthetic", slug: randomUUID() };
}
function programRow(own: Records): Row {
  return { workspace_id: own.workspace, title: "Synthetic", program_type: "other", cycle_name: "Synthetic" };
}
function reportRow(own: Records): Row {
  return { workspace_id: own.workspace, title: "Synthetic", report_type: "project_status" };
}
function awardRow(own: Records): Row {
  return { workspace_id: own.workspace, project_id: own.project, title: "Synthetic" };
}
function attachmentRow(own: Records): Row {
  return { workspace_id: own.workspace, attachment_key: randomUUID(), title: "Synthetic" };
}
function landUseRow(own: Records): Row {
  return { workspace_id: own.workspace, version_id: own.landUseVersion };
}

live("links between records stay inside one workspace", () => {
  let service: SupabaseClient;
  let person: SupabaseClient;
  let personId: string;
  let container: string;
  let a: Records;
  let b: Records;
  const workspaces: string[] = [];

  async function add(client: SupabaseClient, table: string, row: Row): Promise<string> {
    const { data, error } = await client.from(table).insert(row).select().single();
    if (error) throw new Error(`${table}: ${error.code} ${error.message}`);
    return data.id;
  }

  /** One of everything a link can name. */
  async function seed({ retained = true } = {}): Promise<Records> {
    const workspace = await add(service, "workspaces", { name: "Synthetic links", slug: `synthetic-links-${randomUUID()}` });
    workspaces.push(workspace);
    const member = await service.from("workspace_members").insert({ workspace_id: workspace, user_id: personId, role: "member" });
    if (member.error) throw member.error;
    const own: Records = { workspace, person: personId };
    const make = async (name: string, table: string, row: Row) => {
      own[name] = await add(service, table, row);
    };
    await make("project", "projects", { workspace_id: workspace, name: "Synthetic" });
    await make("run", "runs", { workspace_id: workspace, query_text: "Synthetic" });
    await make("countyRun", "county_runs", { workspace_id: workspace, geography_id: "00000", run_name: "Synthetic" });
    await make("model", "models", { workspace_id: workspace, title: "Synthetic", model_family: "other" });
    if (retained) await make("modelRun", "model_runs", { workspace_id: workspace, model_id: own.model, run_title: "Synthetic" });
    await make("scenarioSet", "scenario_sets", { workspace_id: workspace, project_id: own.project, title: "Synthetic" });
    await make("scenarioEntry", "scenario_entries", entryRow(own));
    await make("networkPackage", "network_packages", { workspace_id: workspace, name: "Synthetic" });
    await make("packageVersion", "network_package_versions", { package_id: own.networkPackage, version_name: "1" });
    await make("zone", "network_zones", { package_version_id: own.packageVersion });
    await make("plan", "plans", { workspace_id: workspace, title: "Synthetic", plan_type: "other" });
    await make("program", "programs", programRow(own));
    await make("report", "reports", { ...reportRow(own), project_id: own.project });
    await make("reportArtifact", "report_artifacts", { report_id: own.report, artifact_kind: "html" });
    if (retained) await make("campaign", "engagement_campaigns", { workspace_id: workspace, title: "Synthetic" });
    await make("rtpCycle", "rtp_cycles", { workspace_id: workspace, title: "Synthetic" });
    await make("rtpChapter", "rtp_cycle_chapters", {
      workspace_id: workspace, rtp_cycle_id: own.rtpCycle, chapter_key: "synthetic", title: "Synthetic",
    });
    await make("opportunity", "funding_opportunities", { workspace_id: workspace, title: "Synthetic" });
    await make("document", "kb_documents", { workspace_id: workspace, title: "Synthetic", source_kind: "pasted_text" });
    await make("connector", "data_connectors", { workspace_id: workspace, key: randomUUID(), display_name: "Synthetic" });
    await make("dataset", "data_datasets", { workspace_id: workspace, name: "Synthetic" });
    await make("landUsePlan", "land_use_plans", {
      workspace_id: workspace, title: "Synthetic", descriptor_id: "synthetic", plan_kind_key: "synthetic",
      authority_label: "Synthetic", geography_label: "Synthetic",
    });
    await make("landUseVersion", "land_use_plan_versions", {
      workspace_id: workspace, plan_id: own.landUsePlan, version_number: 1, version_kind: "original",
    });
    return own;
  }

  /** Store a row an older schema would have taken, with the triggers off for this one statement. */
  function storeOldRow(sql: string) {
    executeSql(container, `SET session_replication_role = replica; ${sql}`);
  }

  /** An account owns the personal workspace made at sign-up, which must go first. */
  async function removeAccount(id: string) {
    const owned = await service.from("workspace_members").select("workspace_id").eq("user_id", id).eq("role", "owner");
    for (const row of owned.data ?? []) await service.from("workspaces").delete().eq("id", row.workspace_id);
    return service.auth.admin.deleteUser(id);
  }

  beforeAll(async () => {
    const env = getLocalSupabaseEnv();
    container = resolveLocalDbContainer();
    service = liveClient(env.API_URL, env.SERVICE_ROLE_KEY, "links-service");
    person = liveClient(env.API_URL, env.ANON_KEY, "links-person");
    const email = `links-${randomUUID()}@example.test`;
    const password = randomUUID();
    const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
    if (created.error) throw created.error;
    personId = created.data.user.id;
    const signedIn = await person.auth.signInWithPassword({ email, password });
    if (signedIn.error) throw signedIn.error;
    a = await seed();
    b = await seed();
  }, 120_000);

  afterAll(async () => {
    if (!service) return;
    // Workspaces holding a campaign or a model run are kept by design. The test database is thrown away.
    for (const id of workspaces) await service.from("workspaces").delete().eq("id", id);
    if (personId) await removeAccount(personId);
  }, 60_000);

  it.each(LINKS.map(([table, row, column, target]) => [`${table}.${column} names a ${target} in its own workspace only`, { table, row, column, target }] as const))(
    "%s",
    async (_title, { table, row, column, target }) => {
      const crossed = await person.from(table).insert({ ...row(a), [column]: b[target] }).select();
      const link = `${table}.${column}`;
      expect(crossed.error, "another workspace's record").toMatchObject(
        PERSON_CROSSED[link] ?? { ...REFUSED, details: `${column}=${b[target]}` }
      );
      const nowhere = randomUUID();
      const missing = await person.from(table).insert({ ...row(a), [column]: nowhere }).select();
      expect(missing.error, "a record that does not exist").toMatchObject(
        PERSON_MISSING[link] ?? { ...crossed.error, details: `${column}=${nowhere}` }
      );

      const kept = await person.from(table).insert({ ...row(a), [column]: a[target] }).select().single();
      expect(kept.error, "its own workspace's record").toBeNull();
      const key = "id" in kept.data ? { id: kept.data.id } : { dataset_id: a.dataset, project_id: a.project };
      const changed = await person.from(table).update({ [column]: b[target] }).match(key).select();
      expect(changed.error, "a stored row changed to another workspace's record").toMatchObject(PERSON_CROSSED[link] ?? REFUSED);

      const worker = await service.from(table).insert({ ...row(a), [column]: b[target] }).select();
      expect(worker.error, "the service role").toMatchObject(REFUSED);
    }
  );

  it("checks the two land-use records that only a frozen version can hold", () => {
    // Their own checks need a frozen plan version. Those are off for this rolled-back transaction only.
    const base = `'${a.workspace}', '${a.landUsePlan}', '${a.landUseVersion}', repeat('a', 64)`;
    const attempt = (sql: string) =>
      execFileSync("docker", ["exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-At"], {
        encoding: "utf8",
        stdio: ["pipe", "pipe", "pipe"],
        input: `BEGIN;
          ALTER TABLE public.land_use_plan_review_releases DISABLE TRIGGER land_use_plan_review_release_guard;
          ALTER TABLE public.land_use_plan_decisions DISABLE TRIGGER land_use_plan_decisions_verify_hash;
          DO $t$ BEGIN ${sql}; PERFORM set_config('t.result', 'accepted', true);
          EXCEPTION WHEN foreign_key_violation THEN PERFORM set_config('t.result', SQLERRM, true); END $t$;
          SELECT current_setting('t.result'); ROLLBACK;`,
      });
    const release = (column: string, method: string, id: string) =>
      attempt(`INSERT INTO public.land_use_plan_review_releases
        (workspace_id, plan_id, version_id, version_content_hash, round_number, review_method, review_open_on, review_close_on, ${column})
        VALUES (${base}, 1, '${method}', '2026-01-01', '2026-02-01', '${id}')`);
    const decision = (id: string) =>
      attempt(`INSERT INTO public.land_use_plan_decisions
        (workspace_id, plan_id, version_id, version_content_hash, decision_kind, decision_body, instrument_type, instrument_identifier, decided_on, supporting_document_id)
        VALUES (${base}, 'adoption', 'Synthetic', 'Synthetic', 'Synthetic', '2026-01-01', '${id}')`);

    expect(release("engagement_campaign_id", "engagement_campaign", b.campaign)).toContain(REFUSED.message);
    expect(release("engagement_campaign_id", "engagement_campaign", a.campaign)).toContain("accepted");
    expect(release("external_review_document_id", "external_process", b.document)).toContain(REFUSED.message);
    expect(release("external_review_document_id", "external_process", a.document)).toContain("accepted");
    expect(decision(b.document)).toContain(REFUSED.message);
    expect(decision(a.document)).toContain("accepted");
  });

  it("tells a stranger nothing about what belongs to a workspace", async () => {
    const row = { workspace_id: a.workspace, run_title: "Synthetic" };
    const anonymous = liveClient(getLocalSupabaseEnv().API_URL, getLocalSupabaseEnv().ANON_KEY, "links-stranger");
    const right = await anonymous.from("model_runs").insert({ ...row, model_id: a.model });
    const wrong = await anonymous.from("model_runs").insert({ ...row, model_id: b.model });
    expect(right.error).toMatchObject({ code: "42501" });
    expect({ ...wrong.error }).toEqual({ ...right.error });
  });

  it("refuses to move a linked record, or a row away from what it links to", async () => {
    const run = await add(person, "model_runs", { workspace_id: a.workspace, model_id: a.model, run_title: "Synthetic" });
    const moved = await person.from("model_runs").update({ workspace_id: b.workspace }).eq("id", run).select();
    expect(moved.error).toMatchObject(REFUSED);

    const model = await person.from("models").update({ workspace_id: b.workspace }).eq("id", a.model).select();
    expect(model.error).toMatchObject(REFUSED_MOVE);
    const project = await person.from("projects").update({ workspace_id: b.workspace }).eq("id", a.project).select();
    expect(project.error).toMatchObject(REFUSED_MOVE);

    // An entry a run names cannot go to the other workspace's scenario set, and
    // can go to another set in its own workspace.
    const entry = await add(person, "scenario_entries", entryRow(a));
    await add(person, "model_runs", { workspace_id: a.workspace, model_id: a.model, scenario_entry_id: entry, run_title: "Synthetic" });
    const away = await person.from("scenario_entries").update({ scenario_set_id: b.scenarioSet }).eq("id", entry).select();
    expect(away.error).toMatchObject(REFUSED_MOVE);
    const sibling = await add(person, "scenario_sets", { workspace_id: a.workspace, project_id: a.project, title: "Synthetic" });
    const within = await person.from("scenario_entries").update({ scenario_set_id: sibling }).eq("id", entry).select();
    expect(within.error).toBeNull();
    expect(within.data).toHaveLength(1);

    // Nothing links to this one, so it can move.
    const plan = await add(person, "plans", { workspace_id: a.workspace, title: "Synthetic", plan_type: "other" });
    const free = await person.from("plans").update({ workspace_id: b.workspace }).eq("id", plan).select();
    expect(free.error).toBeNull();
    expect(free.data).toHaveLength(1);
  });

  /** A record of each kind a link can name, that nothing links to yet. */
  const UNLINKED: Record<string, () => [table: string, row: Row]> = {
    project_record: () => ["projects", { workspace_id: a.workspace, name: "Synthetic" }],
    run: () => ["runs", { workspace_id: a.workspace, query_text: "Synthetic" }],
    scenario_set: () => ["scenario_sets", { workspace_id: a.workspace, project_id: a.project, title: "Synthetic" }],
    plan: () => ["plans", { workspace_id: a.workspace, title: "Synthetic", plan_type: "other" }],
    report: () => ["reports", { ...reportRow(a), project_id: a.project }],
    engagement_campaign: () => ["engagement_campaigns", { workspace_id: a.workspace, title: "Synthetic" }],
    data_dataset: () => ["data_datasets", { workspace_id: a.workspace, name: "Synthetic" }],
  };

  it.each(LINKS.filter(([, , column]) => column === "linked_id").map(([table, row]) => [table, String(row({}).link_type), row] as const))(
    "keeps the id and the workspace of a record named by %s as a %s",
    async (links, kind, row) => {
      const [table, record] = UNLINKED[kind]();
      const id = await add(service, table, record);
      const link = await add(person, links, { ...row(a), linked_id: id });

      const renamed = await person.from(table).update({ id: randomUUID() }).eq("id", id).select("id");
      expect(renamed.error, "a new id").toMatchObject(REFUSED_MOVE);
      const moved = await person.from(table).update({ workspace_id: b.workspace }).eq("id", id).select("id");
      expect(moved.error, "another workspace").toMatchObject(REFUSED_MOVE);
      // An ordinary save sends both back unchanged.
      const saved = await person.from(table).update({ ...record, id }).eq("id", id).select("id");
      expect(saved).toMatchObject({ error: null, data: [{ id }] });
      const upserted = await person.from(table).upsert({ ...record, id }).select("id");
      expect(upserted).toMatchObject({ error: null, data: [{ id }] });

      expect((await person.from(links).delete().eq("id", link).select("id")).data).toHaveLength(1);
      const free = await person.from(table).update({ id: randomUUID() }).eq("id", id).select("id");
      // A campaign's own configuration history still holds its id.
      expect(free.error?.code, "no longer linked").toBe(kind === "engagement_campaign" ? "23503" : undefined);
    }
  );

  it("counts only links that name this kind of record", async () => {
    const id = randomUUID();
    const plan = await add(service, "plans", { id, workspace_id: a.workspace, title: "Synthetic", plan_type: "other" });
    const run = await add(service, "runs", { id, workspace_id: a.workspace, query_text: "Synthetic" });
    await add(person, "model_links", { model_id: a.model, link_type: "run", linked_id: run });

    const linked = await person.from("runs").update({ workspace_id: b.workspace }).eq("id", run).select("id");
    expect(linked.error).toMatchObject(REFUSED_MOVE);
    const other = await person.from("plans").update({ workspace_id: b.workspace }).eq("id", plan).select("id");
    expect(other).toMatchObject({ error: null, data: [{ id }] });
  });

  it("refuses to hand a linked record's id to another workspace's record in one save", async () => {
    // A foreign key accepts this: the id still exists when the statement ends.
    const entry = entryRow(a);
    const other = entryRow(b);
    const id = await add(person, "scenario_entries", entry);
    await add(person, "scenario_entries", other);
    const run = await add(person, "model_runs", {
      workspace_id: a.workspace, model_id: a.model, scenario_entry_id: id, run_title: "Synthetic",
    });
    const swapped = await person
      .from("scenario_entries")
      .upsert([{ ...entry, id: randomUUID() }, { ...other, id }], { onConflict: "scenario_set_id,slug" });
    expect(swapped.error).toMatchObject(REFUSED_MOVE);

    // With nothing linked, the same save goes through.
    expect((await service.from("model_runs").update({ scenario_entry_id: null }).eq("id", run)).error).toBeNull();
    const free = await person
      .from("scenario_entries")
      .upsert([{ ...entry, id: randomUUID() }, { ...other, id }], { onConflict: "scenario_set_id,slug" });
    expect(free.error).toBeNull();
  });

  it("moves a record under read committed isolation only, and saves one under any", async () => {
    const plan = await add(service, "plans", { workspace_id: a.workspace, title: "Synthetic", plan_type: "other" });
    const attempt = (isolation: string, change: string) => () =>
      executeSql(container, `BEGIN ISOLATION LEVEL ${isolation}; UPDATE public.plans SET ${change} WHERE id = '${plan}'; COMMIT`);
    const move = `workspace_id = '${b.workspace}'`;
    for (const isolation of ["REPEATABLE READ", "SERIALIZABLE"]) {
      expect(attempt(isolation, move)).toThrow("Record moves require read committed isolation");
      expect(attempt(isolation, `id = '${randomUUID()}'`)).toThrow("Record moves require read committed isolation");
      expect(attempt(isolation, `id = id, workspace_id = workspace_id, title = 'Renamed'`)).not.toThrow();
    }
    expect(attempt("READ COMMITTED", move)).not.toThrow();
  });

  /**
   * Run `first` and leave its transaction open, start `second` in another
   * session, and commit `first` once `second` has finished or is waiting for a
   * lock. Returns what each session said.
   */
  async function race(first: string, second: string): Promise<[first: string, second: string]> {
    const name = `race-${randomUUID()}`;
    const session = () => {
      const child = spawn("docker", [
        "exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1",
      ]);
      const own = { child, said: "", ended: false, done: Promise.resolve() };
      child.stdout.on("data", (text) => (own.said += text));
      child.stderr.on("data", (text) => (own.said += text));
      own.done = new Promise((resolve) => child.on("close", () => ((own.ended = true), resolve())));
      return own;
    };
    const until = async (ready: () => boolean) => {
      while (!ready()) await new Promise((resolve) => setTimeout(resolve, 50));
    };
    const [one, two] = [session(), session()];
    one.child.stdin.write(`BEGIN; ${first};\n\\echo open\n`);
    await until(() => one.ended || one.said.includes("open"));
    two.child.stdin.end(`SET application_name = '${name}'; ${second};\n`);
    await until(
      () =>
        two.ended ||
        queryCatalog(container, `SELECT 1 FROM pg_stat_activity WHERE application_name = '${name}' AND wait_event_type = 'Lock'`).length > 0
    );
    one.child.stdin.end("COMMIT;\n");
    await Promise.all([one.done, two.done]);
    return [one.said.replace("open", "").trim(), two.said.trim()];
  }

  /** A link by id alone, a foreign key, one a check constraint also covers, and one whose workspace is its parent's. */
  const RACES: Array<[link: string, make: () => Promise<string>, insert: (id: string) => string, move: (id: string) => string]> = [
    [
      "program_links.linked_id",
      () => add(service, "plans", { workspace_id: a.workspace, title: "Synthetic", plan_type: "other" }),
      (id) => `INSERT INTO public.program_links (program_id, link_type, linked_id) VALUES ('${a.program}', 'plan', '${id}')`,
      (id) => `UPDATE public.plans SET workspace_id = '${b.workspace}' WHERE id = '${id}'`,
    ],
    [
      "report_runs.run_id",
      () => add(service, "runs", { workspace_id: a.workspace, query_text: "Synthetic" }),
      (id) => `INSERT INTO public.report_runs (report_id, run_id) VALUES ('${a.report}', '${id}')`,
      (id) => `UPDATE public.runs SET workspace_id = '${b.workspace}' WHERE id = '${id}'`,
    ],
    [
      "stage_gate_decisions.run_id",
      () => add(service, "runs", { workspace_id: a.workspace, query_text: "Synthetic" }),
      (id) =>
        `INSERT INTO public.stage_gate_decisions (workspace_id, run_id, gate_id, decision, rationale, decided_by)
         VALUES ('${a.workspace}', '${id}', 'G01', 'PASS', 'Synthetic', '${personId}')`,
      (id) => `UPDATE public.runs SET workspace_id = '${b.workspace}' WHERE id = '${id}'`,
    ],
    [
      "model_runs.scenario_entry_id",
      () => add(service, "scenario_entries", entryRow(a)),
      (id) =>
        `INSERT INTO public.model_runs (workspace_id, model_id, scenario_entry_id, run_title)
         VALUES ('${a.workspace}', '${a.model}', '${id}', 'Synthetic')`,
      (id) => `UPDATE public.scenario_entries SET scenario_set_id = '${b.scenarioSet}' WHERE id = '${id}'`,
    ],
  ];

  it.each(RACES)("lets only the first of a link and a move at the same moment through: %s", async (_link, make, insert, move) => {
    const linkedFirst = await make();
    const lateMove = await race(insert(linkedFirst), move(linkedFirst));
    expect(lateMove).toEqual(["", expect.stringContaining(REFUSED_MOVE.message)]);

    const movedFirst = await make();
    const lateLink = await race(move(movedFirst), insert(movedFirst));
    expect(lateLink).toEqual(["", expect.stringContaining(REFUSED.message)]);
  }, 60_000);

  it("serializes two members adding to 499 program links and rolls back the losing save", async () => {
    const program = await add(service, "programs", programRow(a));
    const colleague = await service.auth.admin.createUser({ email: `links-${randomUUID()}@example.test`, password: randomUUID(), email_confirm: true });
    if (colleague.error) throw colleague.error;
    const other = colleague.data.user.id;
    const link = (id: string) => ({ link_type: "plan", linked_id: id });
    const change = (additions: Row[], removals: Row[]) => person.rpc("change_program_links", {
      p_program_id: program, p_add: additions, p_remove: removals,
    });
    const first = await add(service, "plans", { workspace_id: a.workspace, title: "First", plan_type: "other" });
    const second = await add(service, "plans", { workspace_id: a.workspace, title: "Second", plan_type: "other" });
    try {
      executeSql(container, `
        INSERT INTO public.workspace_members (workspace_id, user_id, role) VALUES ('${a.workspace}', '${other}', 'member');
        WITH seeded AS (
          INSERT INTO public.plans (workspace_id, title, plan_type)
          SELECT '${a.workspace}', 'Synthetic', 'other' FROM generate_series(1,499) RETURNING id
        ) INSERT INTO public.program_links (program_id, link_type, linked_id) SELECT '${program}', 'plan', id FROM seeded`);
      const save = (actor: string, id: string) => `SET ROLE authenticated; SET request.jwt.claim.sub = '${actor}';
        SELECT public.change_program_links('${program}', '${JSON.stringify([link(id)])}', '[]')->>'added'`;
      const outcomes = await race(save(personId, first), save(other, second));
      expect(outcomes).toEqual(["1", expect.stringContaining("Program link limit exceeded")]);
      const counts = () => queryCatalog(container, `SELECT count(*), count(*) FILTER (WHERE linked_id = '${first}' AND created_by = '${personId}'),
        count(*) FILTER (WHERE linked_id = '${second}') FROM public.program_links WHERE program_id = '${program}'`);
      expect(counts()).toEqual(["500|1|0"]);
      expect((await change([link(second), link(a.plan)], [link(first)])).error).toMatchObject({ code: "23514" });
      expect((await change([link(b.plan)], [link(first)])).error).toMatchObject(REFUSED);
      expect(counts()).toEqual(["500|1|0"]);
      expect((await change([link(second)], [link(first)])).data).toEqual({ added: 1, removed: 1 });
      expect((await change([link(second)], [link(first)])).data).toEqual({ added: 0, removed: 0 });
      expect(counts()).toEqual(["500|0|1"]);
      executeSql(container, `INSERT INTO public.program_links (program_id, link_type, linked_id) VALUES ('${program}', 'plan', '${first}')`);
      expect((await change([link(a.plan)], [])).error).toMatchObject({ code: "23514" });
      expect((await change([], [link(first)])).data).toEqual({ added: 0, removed: 1 });
      expect(counts()).toEqual(["500|0|1"]);
    } finally {
      expect((await service.from("programs").delete().eq("id", program).select("id")).data).toHaveLength(1);
      expect((await removeAccount(other)).error).toBeNull();
    }
  }, 60_000);

  it("reads an approved budget clear written by the old app", async () => {
    const project = await add(service, "projects", { workspace_id: a.workspace, name: "Legacy" });
    expect(await readBudgetClear(person, project)).toBe(false);
    const id = await add(person, "project_decisions", {
      project_id: project, title: "Project budget of $0.00 cleared", status: "approved",
      rationale: "Synthetic", impact_summary: "No project budget is entered. Approved December 1, 2026.",
    });
    expect(await readBudgetClear(person, project)).toBe(true);
    expect((await service.from("project_budget_clears").select("decision_id").eq("decision_id", id)).data).toEqual([]);
  });

  it("clears the exact budget only if its approved decision also saves", async () => {
    const workspace = await add(service, "workspaces", { name: "Synthetic", slug: `budget-${randomUUID()}` });
    workspaces.push(workspace);
    const project = await add(service, "projects", { workspace_id: workspace, name: "Synthetic", budget_amount: "100.01" });
    const program = await add(service, "programs", programRow({ workspace }));
    const decision = { id: randomUUID(), title: "Approved removal", rationale: "Synthetic reason",
      impact_summary: "Synthetic", decided_at: "2026-12-01T20:00:00Z", created_by: randomUUID(), project_id: b.project, status: "rejected" };
    const clear = (from = "100.01", id: string = decision.id) => person.rpc("clear_project_budget", {
      p_project_id: project, p_workspace_id: workspace, p_from: from, p_decision: { ...decision, id },
    });
    const budget = () => queryCatalog(container, `SELECT coalesce(budget_amount::text,'cleared') FROM public.projects WHERE id = '${project}'`);
    const outside = await clear();
    expect(missingWriteRpc(outside.error, "clear_project_budget")).toBe(false);
    expect(outside).toMatchObject({ error: null, data: null });
    const member = await service.from("workspace_members").insert({ workspace_id: workspace, user_id: personId, role: "viewer" });
    expect(member.error).toBeNull();
    expect(await clear()).toMatchObject({ error: null, data: null });
    expect((await person.rpc("change_program_links", { p_program_id: program, p_add: [], p_remove: [] })).error)
      .toMatchObject({ code: "P0002" });
    expect(budget()).toEqual(["100.01"]);
    expect((await service.from("workspace_members").update({ role: "member" }).eq("workspace_id", workspace)).error).toBeNull();
    expect(await clear("100.02")).toMatchObject({ data: null, error: null });
    const duplicate = await add(person, "project_decisions", { project_id: project, title: "Unrelated", rationale: "Synthetic" });
    expect((await clear("100.01", duplicate)).error).toMatchObject({ code: "23505" });
    expect(budget()).toEqual(["100.01"]);
    expect(await readBudgetClear(person, project)).toBe(false);

    // The table of clears takes no claim about a project that still has its budget, or about someone else's decision.
    const claim = (id: string) => person.from("project_budget_clears").insert({ decision_id: id });
    const approved = { project_id: project, title: "Unrelated", rationale: "Synthetic", status: "approved" };
    expect((await claim(await add(person, "project_decisions", { ...approved, created_by: personId }))).error).toMatchObject({ code: "42501" });

    const saved = await clear();
    expect(saved.error).toBeNull();
    expect(saved.data).toMatchObject({ id: project, budget_amount: null, updated_at: expect.any(String) });
    expect(budget()).toEqual(["cleared"]);
    // Stored checksums and the decision link API cover this whole row, so it may not gain a key.
    const stored = (await person.from("project_decisions").select().eq("id", decision.id).single()).data;
    expect(projectDecisionSchema.parse(stored)).toMatchObject({
      project_id: project, created_by: personId, status: "approved", rationale: decision.rationale,
    });
    const recorded = () => person.from("project_budget_clears").select("decision_id");
    expect((await recorded().eq("decision_id", decision.id)).data).toEqual([{ decision_id: decision.id }]);
    expect((await claim(await add(service, "project_decisions", approved))).error).toMatchObject({ code: "42501" });
    expect((await person.from("project_budget_clears").delete().eq("decision_id", decision.id)).error).toMatchObject({ code: "42501" });
    const role = (value: string) => service.from("workspace_members").update({ role: value }).eq("workspace_id", workspace);
    const own = await add(person, "project_decisions", { ...approved, created_by: personId });
    await role("viewer");
    expect((await claim(own)).error).toMatchObject({ code: "42501" });
    expect((await recorded().eq("decision_id", decision.id)).data).toHaveLength(1);
    await role("member");
    expect((await person.from("project_decisions").update({ title: "Edited" }).eq("id", decision.id).select("id")).data).toHaveLength(1);
    expect(await readBudgetClear(person, project)).toBe(true);
    expect(await clear()).toMatchObject({ data: null, error: null });
    expect((await service.from("workspace_members").delete().eq("workspace_id", workspace)).error).toBeNull();
    expect((await recorded().eq("decision_id", decision.id)).data).toEqual([]);
    expect((await service.from("workspaces").delete().eq("id", workspace).select("id")).data).toHaveLength(1);
  }, 30_000);

  it("leaves an old crossing row editable and lets its parents be deleted", async () => {
    const otherSet = await add(service, "scenario_sets", { workspace_id: b.workspace, project_id: b.project, title: "Synthetic" });
    const run = randomUUID();
    storeOldRow(
      `INSERT INTO public.model_runs (id, workspace_id, model_id, scenario_set_id, run_title)
       VALUES ('${run}', '${a.workspace}', '${a.model}', '${otherSet}', 'Synthetic')`
    );
    const edited = await person
      .from("model_runs")
      .update({ run_title: "Renamed", workspace_id: a.workspace, scenario_set_id: otherSet })
      .eq("id", run)
      .select();
    expect(edited.error).toBeNull();
    expect(edited.data).toHaveLength(1);

    const parent = await service.from("scenario_sets").delete().eq("id", otherSet).select();
    expect(parent.error).toBeNull();
    const left = await service.from("model_runs").select("scenario_set_id").eq("id", run).single();
    expect(left.data).toEqual({ scenario_set_id: null });
  });

  it("deletes linked parents, a whole workspace and an account", async () => {
    // Links to a model run and to what it names, cleared as each parent goes.
    const extra = await seed();
    const run = await add(service, "model_runs", {
      workspace_id: extra.workspace, model_id: extra.model, scenario_set_id: extra.scenarioSet,
      scenario_entry_id: extra.scenarioEntry, source_analysis_run_id: extra.run, run_title: "Synthetic",
    });
    for (const [table, id] of [["runs", extra.run], ["scenario_sets", extra.scenarioSet]]) {
      const gone = await service.from(table).delete().eq("id", id).select("id");
      expect(gone.error, table).toBeNull();
      expect(gone.data, table).toHaveLength(1);
    }
    const cleared = await service
      .from("model_runs").select("scenario_set_id, scenario_entry_id, source_analysis_run_id").eq("id", run).single();
    expect(cleared.data).toEqual({ scenario_set_id: null, scenario_entry_id: null, source_analysis_run_id: null });

    // A workspace that holds a campaign or a model run keeps it, and could not be deleted before these migrations either.
    const own = await seed({ retained: false });
    await add(service, "scenario_entries", { ...entryRow(own), attached_run_id: own.run });
    await add(service, "report_runs", { report_id: own.report, run_id: own.run });
    await add(service, "model_links", { model_id: own.model, link_type: "plan", linked_id: own.plan });
    await add(service, "funding_awards", { ...awardRow(own), program_id: own.program, funding_opportunity_id: own.opportunity });
    await add(service, "land_use_plan_content_nodes", {
      ...landUseRow(own), node_kind: "section", title: "Synthetic", evidence_document_id: own.document,
    });
    for (const [table, id] of [
      ["plans", own.plan], ["kb_documents", own.document], ["programs", own.program],
    ]) {
      const gone = await service.from(table).delete().eq("id", id).select("id");
      expect(gone.error, table).toBeNull();
      expect(gone.data, table).toHaveLength(1);
    }
    const workspace = await service.from("workspaces").delete().eq("id", own.workspace).select("id");
    expect(workspace.error).toBeNull();
    expect(workspace.data).toHaveLength(1);

    const email = `links-${randomUUID()}@example.test`;
    const leaver = await service.auth.admin.createUser({ email, password: randomUUID(), email_confirm: true });
    if (leaver.error) throw leaver.error;
    const plan = await add(service, "plans", {
      workspace_id: a.workspace, project_id: a.project, title: "Synthetic", plan_type: "other", created_by: leaver.data.user.id,
    });
    const deleted = await removeAccount(leaver.data.user.id);
    expect(deleted.error).toBeNull();
    const kept = await service.from("plans").select("created_by, project_id").eq("id", plan).single();
    expect(kept.data).toEqual({ created_by: null, project_id: a.project });
  });

  it("pairs every checked link with a move check and watches every column it names", () => {
    // Read from the installed triggers, so a link added to one side alone fails here.
    const rows = queryCatalog(
      container,
      `WITH t AS (
         SELECT tgrelid::regclass::text AS tab, tgname, tgattr::int2[] AS attrs, tgrelid,
                string_to_array(encode(tgargs, 'escape'), '\\000') AS args
           FROM pg_trigger WHERE tgname IN ('A_same_workspace_links', 'linked_record_keeps_workspace')
       ), links AS (
         SELECT tab, split_part(a, '=', 1) AS col, split_part(a, '=', 2) AS target, attrs, tgrelid
           FROM t, unnest(args[1:array_length(args, 1) - 1]) a WHERE tgname = 'A_same_workspace_links'
       ), moves AS (
         SELECT tab, a AS child, attrs, tgrelid FROM t, unnest(args[1:array_length(args, 1) - 1]) a
          WHERE tgname = 'linked_record_keeps_workspace'
       )
       SELECT 'unwatched ' || tab || '.' || col FROM links l
        WHERE NOT EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = l.tgrelid AND x.attname = l.col AND x.attnum = ANY (l.attrs))
       UNION ALL
       SELECT 'no move check ' || target || ' for ' || tab || '.' || col FROM links
        WHERE target <> '' AND target NOT LIKE '@%'
          AND NOT EXISTS (SELECT 1 FROM moves m WHERE m.tab = target AND m.child = links.tab || '.' || links.col)
       UNION ALL
       SELECT DISTINCT 'id not watched on ' || tab FROM moves m
        WHERE NOT EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = m.tgrelid AND x.attname = 'id' AND x.attnum = ANY (m.attrs))
       UNION ALL
       SELECT 'no kind for ' || tab || ' in ' || child FROM moves
        WHERE split_part(child, '.', 2) = 'linked_id' AND split_part(child, '.', 3) = ''
       UNION ALL
       SELECT 'links checked: ' || count(*) FROM links WHERE target <> ''`
    );
    expect(rows).toEqual([expect.stringMatching(/^links checked: [4-9]\d$/)]);
  });
});
