import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ModelDetailControls } from "@/components/models/model-detail-controls";
import { ModelRunManager } from "@/components/models/model-run-manager";
import { ModelSavedDetails } from "@/components/models/model-saved-details";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(), rpc: vi.fn(), reap: vi.fn(), from: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect: () => { throw new Error("SIGN_IN"); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: mocks.auth }, from: mocks.from }),
  createServiceRoleClient: () => ({ rpc: mocks.rpc }),
}));
vi.mock("@/lib/models/run-reconcile", () => ({ reconcileStaleModelRuns: mocks.reap }));
vi.mock("@/lib/models/worker-health-server", () => ({ loadModelingWorkerHealth: async () => null }));
vi.mock("@/lib/models/evidence-backbone", async (load) => ({
  ...await load<typeof import("@/lib/models/evidence-backbone")>(),
  loadModelRunClaimStatuses: async () => new Map(),
}));
import Page from "@/app/(app)/models/[modelId]/page";

const workspace = "10000000-0000-4000-8000-000000000001";
const model = "20000000-0000-4000-8000-000000000001";
const run = "30000000-0000-4000-8000-000000000001";
const stamp = "2026-10-08T10:00:00Z";
type Result = { data: unknown; error: { message: string } | null; count?: number | null };
const results = new Map<string, Result>();
const queries: Array<{ table: string; method: string; args: unknown[] }> = [];
function builder(table: string) {
  const query: Record<string, unknown> = {};
  let start = 0;
  query.range = (from: number, to: number) => {
    start = from;
    queries.push({ table, method: "range", args: [from, to] });
    return query;
  };
  for (const method of ["select", "eq", "order", "limit", "in", "neq", "is", "not", "gt", "maybeSingle", "single"]) {
    query[method] = (...args: unknown[]) => { queries.push({ table, method, args }); return query; };
  }
  query.then = (resolve: (result: Result) => unknown, reject: (reason: unknown) => unknown) =>
    Promise.resolve(results.get(table) ?? { data: [], error: null }).then(result => {
      if (table !== "scenario_entries" || !Array.isArray(result.data)) return resolve(result);
      return resolve({ ...result, data: result.data.slice(start, start + 2), count: result.data.length });
    }, reject);
  return query;
}
function elementOf(node: ReactNode, type: unknown): ReactElement | undefined {
  if (Array.isArray(node)) {
    for (const child of node) { const found = elementOf(child, type); if (found) return found; }
    return undefined;
  }
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  if (node.type === type) return node;
  return elementOf(node.props.children, type);
}
const managerProps = (node: ReactNode) => elementOf(node, ModelRunManager)?.props as ComponentProps<typeof ModelRunManager> | undefined;
const load = () => Page({ params: Promise.resolve({ modelId: model }), searchParams: Promise.resolve({}) });
const response = { workspace_id: workspace, run_id: run, provenance: "historical_unassessed", enrolled_at: stamp, observed_starts: 0, last_start_observed_at: null };

beforeEach(() => {
  vi.clearAllMocks(); results.clear(); queries.length = 0;
  mocks.auth.mockResolvedValue({ data: { user: { id: "40000000-0000-4000-8000-000000000001" } } });
  mocks.from.mockImplementation(builder);
  mocks.reap.mockResolvedValue(new Map());
  mocks.rpc.mockResolvedValue({ data: response, error: null });
  results.set("models", { data: { id: model, workspace_id: workspace, title: "Scoped model", model_family: "travel_demand", status: "draft", project_id: null, scenario_set_id: null, config_json: {} }, error: null });
  results.set("model_runs", { data: [{ id: run, model_id: model, engine_key: "aequilibrae", status: "running", run_title: "Saved run", stages: [], artifacts: [], result_summary_json: null }], error: null });
});

describe("authorized model recovery page join", () => {
  it("does not inspect recovery before sign-in", async () => {
    mocks.auth.mockResolvedValue({ data: { user: null } });
    await expect(load()).rejects.toThrow("SIGN_IN");
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it("does not inspect recovery when the user-scoped model is absent", async () => {
    results.set("models", { data: null, error: null });
    await expect(load()).rejects.toThrow("NOT_FOUND");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("does not inspect recovery after a failed model read", async () => {
    results.set("models", { data: null, error: { message: "read failed" } });
    await expect(load()).rejects.toThrow("Could not read this model");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("carries scoped historical status into the real manager props and excludes it from reaping", async () => {
    const props = managerProps(await load());
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
    expect(mocks.rpc).toHaveBeenNthCalledWith(1, "inspect_model_recovery_status", { p_workspace: workspace, p_run: run });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2, "inspect_model_relaunch_custody", { p_workspace: workspace, p_run: run });
    expect(props?.modelRuns[0]).toMatchObject({ id: run, status: "running", recovery: { state: "historical_unassessed" } });
    expect(mocks.reap).toHaveBeenCalledExactlyOnceWith([]);
    expect(queries).toContainEqual({ table: "models", method: "eq", args: ["id", model] });
    expect(queries).toContainEqual({ table: "model_runs", method: "eq", args: ["model_id", model] });
    const projection = queries.find((query) => query.table === "model_runs" && query.method === "select")?.args[0];
    expect(projection).toEqual(expect.stringContaining("id, attempt_managed, model_id"));
    expect(projection).toEqual(expect.stringContaining("engine_key, status"));
    expect(projection).toEqual(expect.stringContaining("artifacts:model_run_artifacts(id, run_id, attempt_id, stage_id, artifact_type, file_url, file_size_bytes, content_hash, metadata_json)"));
  });
  it.each(["kept_as_record", "closed_for_fresh_run"])("keeps a historical run with a %s decision out of reaping", async (outcome) => {
    const decision = { request_id: "50000000-0000-4000-8000-000000000001", outcome, actor_id: "40000000-0000-4000-8000-000000000001", reason: "Synthetic review", recorded_at: stamp };
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "inspect_model_recovery_status" ? { ...response, historical_decision: decision } : { workspace_id: workspace, run_id: run, state: "unassessed" }, error: null }));
    const props = managerProps(await load());
    expect(props?.modelRuns[0].recovery).toMatchObject({ state: "historical_unassessed", historicalDecision: { outcome, reason: "Synthetic review" } });
    expect(mocks.reap).toHaveBeenCalledExactlyOnceWith([]);
  });
  it.each([["member", true], ["viewer", false], [null, false]])("lets %s launch: %s", async (role, offered) => {
    results.set("workspace_members", role ? { data: { role }, error: null } : { data: null, error: { message: "read failed" } });
    expect(managerProps(await load())?.canWrite).toBe(offered);
  });
  it.each([["member", true], ["viewer", false], [null, false]])("gives %s the edit form (%s), or the saved fields as text", async (role, offered) => {
    results.set("workspace_members", role ? { data: { role }, error: null } : { data: null, error: { message: "read failed" } });
    const saved = {
      assumptions_summary: "Growth follows the adopted forecast", input_summary: "2024 counts", output_summary: "Daily volumes",
      config_version: "v3", owner_label: "Modeling staff", horizon_label: "2045", last_validated_at: stamp, config_json: { zones: 412 },
    };
    results.set("models", { data: { ...(results.get("models")!.data as object), ...saved }, error: null });
    const page = await load();
    expect(Boolean(elementOf(page, ModelDetailControls))).toBe(offered);
    const details = elementOf(page, ModelSavedDetails);
    expect(Boolean(details)).toBe(!offered);
    if (!details) return;
    const html = renderToStaticMarkup(details);
    for (const text of ["Growth follows the adopted forecast", "2024 counts", "Daily volumes", "v3", "Modeling staff", "2045", "Oct 8, 2026, 10:00 AM UTC", "412"]) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/<(form|input|textarea|select|button)/);
  });
  it("keeps an unavailable recovery read visible and out of reaping", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "unavailable" } });
    const props = managerProps(await load());
    expect(props?.modelRuns[0].recovery).toEqual({ state: "unavailable" });
    expect(mocks.reap).toHaveBeenCalledExactlyOnceWith([]);
  });
  it("does not use a different workspace's recovery record", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...response, workspace_id: "10000000-0000-4000-8000-000000000002" }, error: null });
    expect(managerProps(await load())?.modelRuns[0].recovery).toEqual({ state: "unavailable" });
    expect(mocks.reap).toHaveBeenCalledExactlyOnceWith([]);
  });
  it("validates saved programs and carries the observed attachment to the launch form", async () => {
    results.set("models", { data: { ...(results.get("models")!.data as object), scenario_set_id: "set" }, error: null });
    const valid = { lineItems: [{ rateKey: "hotel", quantity: 3 }], avgTripLengthMiles: 5, comparisonBasis: "no_build_zero" };
    results.set("scenario_entries", { error: null, data: [{}, { ...valid, lineItems: [] },
      { ...valid, lineItems: [{ rateKey: "bad", quantity: 2 }] }, valid].map((tripGenProgram, index) => ({
        id: String(index), assumptions_json: { tripGenProgram }, attached_model_run_id: run,
      })) });
    const entries = managerProps(await load())?.scenarioEntries;
    expect(queries).toContainEqual({ table: "scenario_entries", method: "range", args: [2, 501] });
    expect(queries).toContainEqual({ table: "scenario_entries", method: "select", args: [expect.any(String), { count: "exact" }] });
    expect(entries?.map(entry => entry.hasTripGeneration)).toEqual([false, false, false, true]);
    expect(entries?.[0]).toMatchObject({ attachment: { kind: "model", id: run } });
    const projection = queries.find(query => query.table === "scenario_entries" && query.method === "select")?.args[0];
    for (const column of ["assumptions_json", "attached_run_id", "attached_model_run_id"]) expect(projection).toContain(column);
  });

  it.each(["succeeded", "failed"])("keeps a recent %s citation in the scoped history without a second read", async (status) => {
    results.set("model_runs", { data: [{ id: run, model_id: model, run_title: "Recent", status, stages: [], artifacts: [] }], error: null });
    const props = managerProps(await Page({ params: Promise.resolve({ modelId: model }), searchParams: Promise.resolve({ citedRunId: run }) }));
    expect(props?.modelRuns).toMatchObject([{ id: run, status }]);
    expect(props?.linkedRun).toBeUndefined();
    const runs = queries.filter(query => query.table === "model_runs");
    expect(runs.filter(query => query.method === "select")).toHaveLength(1);
    expect(runs.filter(query => query.method === "eq").map(query => query.args)).toContainEqual(["workspace_id", workspace]);
  });

  it.each(["succeeded", "failed"])("loads an older %s citation separately within the signed-in workspace and model", async (status) => {
    const older = "30000000-0000-4000-8000-000000000002";
    const oldRun = { id: older, model_id: model, status, run_title: "Older check", stages: [], artifacts: [] };
    results.set("model_runs", { ...results.get("model_runs")!, count: 15 });
    let runReads = 0;
    mocks.from.mockImplementation((table: string) => {
      const query = builder(table);
      if (table === "model_runs" && ++runReads === 2) {
        query.then = (done: (result: Result) => unknown) => done({ data: oldRun, error: null });
      }
      return query;
    });
    const page = await Page({ params: Promise.resolve({ modelId: model }), searchParams: Promise.resolve({ citedRunId: older }) });
    const props = managerProps(page);
    expect(props?.linkedRun).toMatchObject({ id: older, run_title: "Older check" });
    expect(props?.modelRuns.map(row => row.id)).toEqual([run]);
    expect(props?.runTotal).toBe(15);
    const reads = queries.filter(query => query.table === "model_runs");
    const select = reads.filter(query => query.method === "select");
    expect(select[1].args[0]).toEqual(select[0].args[0]);
    const filters = reads.slice(reads.indexOf(select[1])).filter(query => query.method === "eq").map(query => query.args);
    expect(filters).toEqual(expect.arrayContaining([["workspace_id", workspace], ["model_id", model], ["id", older]]));
    expect(filters.some(([column]) => column === "status")).toBe(false);
    expect(props?.linkedRun?.status).toBe(status);
    expect(mocks.reap).toHaveBeenCalledExactlyOnceWith([]);
  });

  it.each([null, { message: "permission denied" }])("withholds an unavailable older citation (%j)", async (error) => {
    const older = "30000000-0000-4000-8000-000000000002";
    let runReads = 0;
    mocks.from.mockImplementation((table: string) => {
      const query = builder(table);
      if (table === "model_runs" && ++runReads === 2) {
        query.then = (done: (result: Result) => unknown) => done({ data: null, error });
      }
      return query;
    });
    const page = await Page({ params: Promise.resolve({ modelId: model }), searchParams: Promise.resolve({ citedRunId: older }) });
    expect(runReads).toBe(2);
    expect(managerProps(page)?.linkedRun).toBeUndefined();
    expect(managerProps(page)?.modelRuns.map(row => row.id)).toEqual([run]);
    expect(mocks.rpc.mock.calls.some(([, args]) => args.p_run === older)).toBe(false);
  });

  it("hands over the exact number of runs, not the number it loaded", async () => {
    results.set("model_runs", { ...results.get("model_runs")!, count: 15 });
    expect(managerProps(await load())?.runTotal).toBe(15);
    expect(queries.find((query) => query.table === "model_runs" && query.method === "select")?.args[1]).toEqual({ count: "exact" });
  });
  it("hands over no run count when the runs could not be read", async () => {
    results.set("model_runs", { data: null, error: { message: "read failed" }, count: null });
    expect(managerProps(await load())?.runTotal).toBeNull();
  });
  it("retains ordinary reaping for an assessed new run", async () => {
    mocks.rpc.mockResolvedValue({ data: { ...response, provenance: "new_run" }, error: null });
    const props = managerProps(await load());
    expect(props?.modelRuns[0].recovery?.state).toBe("new_run");
    expect(mocks.reap).toHaveBeenCalledWith([expect.objectContaining({ id: run })]);
  });
});


describe("recovery decision permission props", () => {
  const user = "40000000-0000-4000-8000-000000000001";
  it.each(["owner", "admin", "member"])("binds %s membership to the signed-in user and workspace", async (role) => {
    results.set("workspace_members", { data: { workspace_id: workspace, user_id: user, role }, error: null });
    const props = managerProps(await load());
    expect(props?.recoveryUserId).toBe(user);
    expect(props?.recoveryPermission).toBe(role === "member" ? "denied" : "allowed");
    expect(queries).toContainEqual({ table: "workspace_members", method: "select", args: ["workspace_id, user_id, role"] });
    expect(queries).toContainEqual({ table: "workspace_members", method: "eq", args: ["workspace_id", workspace] });
    expect(queries).toContainEqual({ table: "workspace_members", method: "eq", args: ["user_id", user] });
  });
  it.each(["workspace_id", "user_id"])("refuses a membership with different %s", async (field) => {
    results.set("workspace_members", { data: { workspace_id: workspace, user_id: user, role: "owner", [field]: model }, error: null });
    expect(managerProps(await load())?.recoveryPermission).toBe("denied");
  });
  it("keeps failed permission reads unavailable", async () => {
    results.set("workspace_members", { data: null, error: { message: "Synthetic read failure" } });
    expect(managerProps(await load())?.recoveryPermission).toBe("unavailable");
  });
});

it.each(["retained_inactive", "legacy_unknown", "current_in_progress"])("keeps %s file identity and its distinct ownership outside current result panels", async ownership => {
  const artifact = { id: "60000000-0000-4000-8000-000000000001", run_id: run, attempt_id: ownership === "legacy_unknown" ? null : "70000000-0000-4000-8000-000000000001", stage_id: model,
    artifact_type: "evidence_packet", file_url: "local:///synthetic/original.json", file_size_bytes: 1, content_hash: "a".repeat(64), metadata_json: {} };
  results.set("model_runs", { data: [{ id: run, model_id: model, attempt_managed: true, engine_key: "aequilibrae", status: "running", run_title: "Synthetic retained files", stages: [], artifacts: [artifact] }], error: null });
  mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "read_model_attempt_outputs"
    ? { run_id: run, run_status: "running", outputs: [{ kind: "artifact", ownership_state: ownership, record: artifact }] }
    : response, error: null }));
  const props = managerProps(await load());
  expect(props?.modelRuns[0].artifacts).toEqual([]);
  expect(props?.modelRuns[0].retainedArtifacts).toEqual([{ ...artifact, outputOwnership: ownership }]);
});
