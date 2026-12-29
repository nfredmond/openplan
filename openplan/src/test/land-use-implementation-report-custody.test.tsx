import { createHash } from "node:crypto";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LandUsePlanReportPage } from "@/components/reports/land-use-plan-report-page";
import { loadImplementationReportSnapshot } from "@/lib/land-use-plans/implementation-report-snapshot";
import { hashFrozenRecord } from "@/lib/land-use-plans/versioning";
import { syntheticPlanContext } from "./fixtures/land-use-plans/plan-context";

const mocks = vi.hoisted(() => ({ create: vi.fn(), service: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.create, createServiceRoleClient: mocks.service }));
const planId = "23000000-0000-4000-8000-000000000001";
const versionId = "23000000-0000-4000-8000-000000000002";
const reportId = "23000000-0000-4000-8000-000000000003";
const workspaceId = "23000000-0000-4000-8000-000000000004";
const otherId = "23000000-0000-4000-8000-000000000005";
const report = { id: reportId, workspace_id: workspaceId, land_use_plan_id: planId, title: "SYNTHETIC implementation report", report_type: "land_use_plan_implementation_report", summary: "SYNTHETIC later report summary", generated_at: "2026-10-07" };
let frozen: Record<string, unknown>;
let snapshot: Record<string, unknown>;
let metadata: Record<string, unknown>;
let rows: Record<string, Record<string, unknown> | null>;
const priorId = "23000000-0000-4000-8000-000000000006";
let prior: typeof rows;
let errors: Record<string, { message: string } | null>;
let queries: Array<{ table: string; projection?: string; filters: Array<[string, unknown]> }>;
const action = () => (snapshot.actions as Array<Record<string, unknown>>)[0];
const native = () => rows.land_use_plan_implementation_reports!;
const version = () => rows.land_use_plan_versions!;
function anchor() {
  metadata.contentHash = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  native().content_hash = metadata.contentHash;
  native().action_status_snapshot = structuredClone(snapshot.actions);
}

beforeEach(() => {
  vi.clearAllMocks();
  frozen = { plan: { id: planId, descriptorId: "local-unconfigured", planKindKey: "community", title: "SYNTHETIC adopted title", authorityLabel: "SYNTHETIC adopted authority", geographyLabel: "SYNTHETIC adopted geography" },
    version: { id: versionId, versionNumber: 2 }, planContext: syntheticPlanContext(), nodes: [], relationships: [], designations: [], implementationActions: [{ title: "OLD frozen action", status: "not_started" }] };
  snapshot = { planId, adoptedVersionId: versionId, adoptedVersionContentHash: hashFrozenRecord(frozen), reportingPeriodStart: "2026-01-01", reportingPeriodEnd: "2026-09-30",
    actions: [{ id: otherId, title: "SYNTHETIC saved action", description: "Retained implementation detail", responsible_party: "SYNTHETIC responsible team", due_on: "2026-12-01", status: "completed", project_id: null, program_id: null, evidence_document_id: null, updated_at: "2026-09-29T12:34:56+00:00" }] };
  metadata = { kind: "land_use_plan_implementation_report", landUsePlanId: planId, contentHash: "", snapshot, summary: "SYNTHETIC retained summary" };
  rows = {
    land_use_plans: { id: planId, title: "SYNTHETIC later title", authority_label: "SYNTHETIC later authority", geography_label: "SYNTHETIC later geography" },
    report_artifacts: { id: "artifact", generated_at: "2026-10-07", metadata_json: metadata },
    land_use_plan_implementation_reports: { id: otherId, workspace_id: workspaceId, plan_id: planId, adopted_version_id: versionId, reporting_period_start: "2026-01-01", reporting_period_end: "2026-09-30", summary: metadata.summary, content_hash: "", report_id: reportId },
    land_use_plan_versions: { id: versionId, workspace_id: workspaceId, plan_id: planId, version_number: 2, state: "adopted", content_hash: hashFrozenRecord(frozen), frozen_snapshot: frozen },
  };
  anchor(); errors = {}; queries = []; prior = {};
  mocks.create.mockResolvedValue({ from(table: string) {
    const query: (typeof queries)[number] = { table, filters: [] }; queries.push(query);
    const chain = {
      select(value: string) { query.projection = value; return chain; },
      eq(key: string, value: unknown) { query.filters.push([key, value]); return chain; },
      order() { return chain; }, limit() { return chain; },
      async maybeSingle() {
        const earlier = query.filters.some(([key, id]) => (key === "report_id" && id === priorId)
          || (key === "id" && (id === priorId || id === prior.land_use_plan_versions?.id && id !== versionId)));
        const row = (earlier ? prior : rows)[table];
        return { data: row ?? null, error: errors[table] ?? null };
      },
    }; return chain;
  } });
});
const show = async () => render(await LandUsePlanReportPage({ report }));

describe("implementation report retains verified history", () => {
  it.each(["wrong report kind", "missing plan"])("refuses %s before native reads", async kind => {
    const input = kind === "wrong report kind" ? { ...report, report_type: "land_use_plan_packet" } : { ...report, land_use_plan_id: null };
    expect(await loadImplementationReportSnapshot(await mocks.create(), input, metadata)).toBeNull();
    expect(queries).toEqual([]);
  });
  it.each(["adopted", "superseded", "repealed"])("reads the %s edition and exact saved statuses", async state => {
    version().state = state; rows.workspaces = { time_zone: "America/Chicago", home_country_code: "US" }; await show();
    for (const text of ["SYNTHETIC adopted title", "SYNTHETIC adopted authority · SYNTHETIC adopted geography", "SYNTHETIC saved action", "Retained implementation detail", "SYNTHETIC retained summary", "SYNTHETIC responsible team", "September 29, 2026 at 07:34 (America/Chicago)", "Jan 1, 2026 through Sep 30, 2026", syntheticPlanContext().place.label]) expect(screen.getByText(text)).toBeVisible();
    expect(screen.getByText(/Status: Completed/)).toHaveTextContent("due Dec 1, 2026");
    expect(screen.getByText(/^Area source:/)).toHaveTextContent(`Area source: ${syntheticPlanContext().place.source.replaceAll("_", " ")}.`);
    expect(document.body).not.toHaveTextContent(String(snapshot.adoptedVersionContentHash));
    expect(screen.queryByText(/SYNTHETIC later/)).toBeNull();
    expect(screen.queryByText("OLD frozen action")).toBeNull();
    expect(screen.getByRole("link", { name: "Download source JSON" })).toHaveAttribute("href", `/api/reports/${reportId}/provenance`);
    expect(queries.find(q => q.table === "land_use_plan_implementation_reports")).toEqual({ table: "land_use_plan_implementation_reports", projection: "id, workspace_id, plan_id, adopted_version_id, reporting_period_start, reporting_period_end, summary, action_status_snapshot, content_hash, report_id", filters: [["report_id", reportId], ["plan_id", planId], ["workspace_id", workspaceId]] });
    expect(queries.find(q => q.table === "land_use_plan_versions")).toEqual({ table: "land_use_plan_versions", projection: "id, workspace_id, plan_id, version_number, state, content_hash, frozen_snapshot", filters: [["id", versionId], ["plan_id", planId], ["workspace_id", workspaceId]] });
    expect(queries.map(q => q.table)).toEqual(["land_use_plans", "report_artifacts", "land_use_plan_implementation_reports", "land_use_plan_versions", "workspaces"]);
  });
  it("accepts jsonb key reordering without inventing a new historical hash", async () => {
    metadata.snapshot = Object.fromEntries(Object.entries(snapshot).reverse());
    native().action_status_snapshot = [Object.fromEntries(Object.entries(action()).reverse())];
    await show(); expect(screen.getByText("SYNTHETIC saved action")).toBeVisible();
  });
  it("discloses absent legacy context without using current context", async () => {
    delete frozen.planContext; version().content_hash = hashFrozenRecord(frozen); snapshot.adoptedVersionContentHash = version().content_hash; anchor();
    await show(); expect(screen.getByRole("region", { name: "Version context not retained" })).toBeVisible();
    expect(screen.queryByText(syntheticPlanContext().place.label)).toBeNull();
  });
  it("uses saved reporting dates for an absent summary and distinguishes no actions", async () => {
    metadata.summary = null; native().summary = null; snapshot.actions = []; anchor(); await show();
    expect(screen.getByText("Implementation status for 2026-01-01 through 2026-09-30.")).toBeVisible();
    expect(screen.getByText("No implementation actions were present in this frozen report.")).toBeVisible();
  });
  it("labels an unspecified responsible party without supplying one", async () => {
    action().responsible_party = null; anchor(); await show(); expect(screen.getByText("Not specified")).toBeVisible();
  });
  it.each([
    ["wrong kind", () => { metadata.kind = "land_use_plan_packet"; }],
    ["wrong artifact plan", () => { metadata.landUsePlanId = otherId; }],
    ["missing snapshot", () => { delete metadata.snapshot; }],
    ["invalid content hash", () => { metadata.contentHash = "invalid"; native().content_hash = "invalid"; }],
    ["changed artifact hash", () => { metadata.contentHash = "a".repeat(64); }],
    ["wrong snapshot plan", () => { snapshot.planId = otherId; }],
    ["wrong snapshot version", () => { snapshot.adoptedVersionId = otherId; }],
    ["wrong adopted hash", () => { snapshot.adoptedVersionContentHash = "b".repeat(64); }],
    ["changed artifact action", () => { action().status = "deferred"; }],
    ["changed artifact owner", () => { action().responsible_party = "ALTERED"; }],
    ["changed artifact summary", () => { metadata.summary = "ALTERED"; }],
    ["changed reporting start", () => { snapshot.reportingPeriodStart = "2026-01-02"; }],
    ["changed reporting end", () => { snapshot.reportingPeriodEnd = "2026-10-01"; }],
    ["inverted reporting dates", () => { snapshot.reportingPeriodStart = "2026-10-01"; native().reporting_period_start = "2026-10-01"; anchor(); }],
    ["invalid status", () => { action().status = "unsupported"; anchor(); }],
    ["invalid update time", () => { action().updated_at = "unknown"; anchor(); }],
    ["missing actions", () => { delete snapshot.actions; anchor(); }],
    ["private extra field", () => { action().confidential_notes = "PRIVATE"; anchor(); }],
    ["unreadable register", () => { errors.land_use_plan_implementation_reports = { message: "unavailable" }; }],
    ["missing register", () => { rows.land_use_plan_implementation_reports = null; }],
    ["wrong registered report", () => { native().report_id = otherId; }],
    ["wrong registered plan", () => { native().plan_id = otherId; }],
    ["wrong registered workspace", () => { native().workspace_id = otherId; }],
    ["wrong native version", () => { version().id = otherId; }],
    ["wrong native plan", () => { version().plan_id = otherId; }],
    ["wrong native workspace", () => { version().workspace_id = otherId; }],
    ["unadopted version", () => { version().state = "working"; }],
    ["unreadable version", () => { errors.land_use_plan_versions = { message: "unavailable" }; }],
    ["missing version", () => { rows.land_use_plan_versions = null; }],
    ["changed native snapshot", () => { (frozen.plan as Record<string, unknown>).title = "ALTERED"; }],
    ["wrong native version number", () => { version().version_number = 3; }],
    ["invalid frozen context", () => { frozen.planContext = { ...syntheticPlanContext(), savedBy: "invalid" }; version().content_hash = hashFrozenRecord(frozen); snapshot.adoptedVersionContentHash = version().content_hash; anchor(); }],
  ] as const)("withholds %s without substituting live values", async (_name, change) => {
    change(); await show();
    expect(screen.getByRole("alert")).toHaveTextContent("does not match its implementation history and adopted plan version");
    expect(screen.getByRole("alert")).toHaveTextContent("This does not establish whether the agency completed any action.");
    for (const value of ["SYNTHETIC saved action", "SYNTHETIC adopted title", "SYNTHETIC later title", "ALTERED", "PRIVATE"]) expect(screen.queryByText(value)).toBeNull();
    expect(screen.queryByRole("link", { name: "Download source JSON" })).toBeNull();
  });
});


describe("annual implementation comparison", () => {
  const compare = async (compareActions: string | string[] = priorId) => render(await LandUsePlanReportPage({ report, compareActions }));
  const priorSnapshot = () => (prior.report_artifacts!.metadata_json as typeof metadata).snapshot as typeof snapshot;
  function anchorEarlier() {
    const meta = prior.report_artifacts!.metadata_json as typeof metadata;
    const register = prior.land_use_plan_implementation_reports!;
    register.content_hash = meta.contentHash = createHash("sha256").update(JSON.stringify(meta.snapshot)).digest("hex");
    register.action_status_snapshot = structuredClone(priorSnapshot().actions);
  }
  const id = (n: number) => "24000000-0000-4000-8000-" + String(n).padStart(12, "0");
  const period = (start: string, end: string, register = native(), saved = snapshot) => {
    saved.reportingPeriodStart = register.reporting_period_start = start;
    saved.reportingPeriodEnd = register.reporting_period_end = end;
  };
  // Adoption freezes everything about an action except its status and evidence link.
  beforeEach(() => {
    rows.workspaces = { time_zone: "America/Denver", home_country_code: "US" };
    const a = { ...action(), status: "in_progress", evidence_document_id: id(31) };
    const [replace, add, remove, same] = [{ ...a, id: id(2), title: "Replace the evidence" },
      { ...a, id: id(3), title: "Add the evidence", evidence_document_id: null },
      { ...a, id: id(4), title: "Remove the evidence" }, { ...a, id: id(5), title: "Unchanged action" }];
    snapshot.actions = [a, replace, add, remove, same];
    period("2025-01-01", "2025-12-31");
    // The evening of March 4 in the workspace, already March 5 in UTC.
    rows.report_artifacts!.generated_at = "2026-03-05T02:30:00+00:00";
    anchor();
    prior = structuredClone(rows);
    prior.reports = { ...report, id: priorId };
    prior.land_use_plan_implementation_reports!.report_id = priorId;
    period("2026-01-01", "2026-09-30");
    rows.report_artifacts!.generated_at = "2027-02-02T18:15:00+00:00";
    snapshot.actions = [{ ...same, updated_at: "2026-09-30T00:00:00Z" }, { ...remove, evidence_document_id: null },
      { ...add, evidence_document_id: id(33) }, { ...replace, evidence_document_id: id(32) }, { ...a, status: "deferred" }];
    anchor();
  });

  it("names both reports and shows status and evidence link changes from the saved lists alone", async () => {
    const first = await compare();
    const output = first.container.textContent!;
    expect(screen.getByText(/^Earlier report ·/)).toHaveTextContent("Earlier report · Jan 1, 2025 through Dec 31, 2025, statuses as of March 4, 2026 at 19:30 (America/Denver)");
    expect(screen.getByText(/^Later report ·/)).toHaveTextContent("Later report · Jan 1, 2026 through Sep 30, 2026, statuses as of February 2, 2027 at 11:15 (America/Denver)");
    expect(screen.getByRole("link", { name: "Jan 1, 2025 through Dec 31, 2025" })).toHaveAttribute("href", `/reports/${priorId}`);
    expect(screen.getByRole("link", { name: "Jan 1, 2026 through Sep 30, 2026" })).toHaveAttribute("href", `/reports/${reportId}`);
    expect(screen.getAllByRole("article").map(row => row.textContent)).toEqual(["Remove the evidenceEvidence link removed",
      "Add the evidenceEvidence link added", "Replace the evidenceEvidence link replaced",
      "SYNTHETIC saved actionStatus changed from in progress to deferred"]);
    expect(output).not.toMatch(/Unchanged action|Only in|does not establish|Due date|Responsible party/);
    for (const document of [31, 32, 33]) expect(output).not.toContain(id(document));
    expect(screen.getByRole("button", { name: "Print" })).toBeVisible();
    expect(screen.getByText("Earlier report ID " + priorId)).toBeVisible();
    expect(screen.getByText("Later report ID " + reportId)).toBeVisible();
    expect(queries.find(q => q.table === "reports")).toEqual({ table: "reports",
      projection: "id, workspace_id, land_use_plan_id, report_type", filters: [["id", priorId], ["workspace_id", workspaceId],
        ["land_use_plan_id", planId], ["report_type", report.report_type]] });
    expect(queries.filter(q => q.table === "report_artifacts").every(q => q.projection === "id, generated_at, metadata_json")).toBe(true);
    expect(queries.filter(q => q.table === "report_artifacts").map(q => q.filters)).toEqual([[["report_id", reportId]], [["report_id", priorId]]]);
    expect(queries.find(q => q.table === "workspaces")!.filters).toEqual([["id", workspaceId]]);
    first.unmount();
    rows.land_use_plans!.title = "Changed live title";
    rows.land_use_plan_implementation_actions = { title: "Edited live action" };
    expect((await compare()).container.textContent).toEqual(output);
    expect(queries.some(q => q.table === "land_use_plan_implementation_actions" || q.table === "kb_documents")).toBe(false);
  });

  it("tells two reports for one period apart and reads changes in the order the reports were issued", async () => {
    period("2026-01-01", "2026-09-30", prior.land_use_plan_implementation_reports!, priorSnapshot());
    anchorEarlier();
    const samePeriod = await compare();
    expect(screen.getByText(/^Earlier report ·/)).toHaveTextContent("Jan 1, 2026 through Sep 30, 2026, statuses as of March 4, 2026 at 19:30 (America/Denver)");
    expect(screen.getByText(/^Later report ·/)).toHaveTextContent("Jan 1, 2026 through Sep 30, 2026, statuses as of February 2, 2027 at 11:15 (America/Denver)");
    expect(screen.getByText("Status changed from in progress to deferred")).toBeVisible();
    samePeriod.unmount();
    // Opened from the report issued first: the direction of each change stays true.
    prior.report_artifacts!.generated_at = "2027-03-01T09:00:00+00:00";
    rows.workspaces = null;
    await compare();
    expect(screen.getByText("Status changed from deferred to in progress")).toBeVisible();
    expect(screen.getByText("Earlier report ID " + reportId)).toBeVisible();
    expect(screen.getByText(/^Later report ·/)).toHaveTextContent("statuses as of March 1, 2027 at 09:00 (UTC, workspace calendar unavailable)");
  });

  it("ignores update times and row order alone, even beyond 1,000 actions", async () => {
    const actions = Array.from({ length: 1002 }, (_, index) => ({ ...action(), id: id(index) }));
    priorSnapshot().actions = actions;
    anchorEarlier();
    snapshot.actions = actions.map(row => ({ ...row, updated_at: "2026-09-30T00:00:00Z" })).reverse();
    anchor();
    const unchanged = await compare();
    expect(screen.getByText("No status or evidence link changes between these reports.")).toBeVisible();
    unchanged.unmount();
    action().status = "completed";
    anchor();
    await compare();
    expect(screen.getByRole("article")).toHaveTextContent("Unchanged actionStatus changed from in progress to completed");
  });

  it.each(["an action only in the later report", "an action only in the earlier report", "one action in place of another"])(
    "withholds the comparison when the lists differ by %s", async cause => {
      const later = snapshot.actions as Array<Record<string, unknown>>;
      if (cause === "an action only in the later report") { priorSnapshot().actions = (priorSnapshot().actions as unknown[]).slice(1); anchorEarlier(); }
      if (cause === "an action only in the earlier report") { snapshot.actions = later.slice(1); anchor(); }
      if (cause === "one action in place of another") { later[0] = { ...later[0], id: id(9) }; anchor(); }
      const view = await compare();
      expect(screen.getByRole("alert")).toHaveTextContent("The action lists in these reports do not match, so one may be incomplete. OpenPlan did not compare them.");
      expect(view.container.textContent).not.toMatch(/Only in|No status|Replace the evidence|SYNTHETIC saved action/);
      expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
    });

  it("requires separate review of a different adopted version", async () => {
    const amended = prior.land_use_plan_versions!;
    const body = amended.frozen_snapshot as typeof frozen;
    body.version = { id: id(20), versionNumber: 1 };
    amended.version_number = 1;
    amended.id = prior.land_use_plan_implementation_reports!.adopted_version_id = priorSnapshot().adoptedVersionId = id(20);
    amended.content_hash = priorSnapshot().adoptedVersionContentHash = hashFrozenRecord(body);
    anchorEarlier();
    await compare();
    expect(screen.getByRole("alert")).toHaveTextContent("These reports are for different adopted versions. Review each version separately.");
    expect(screen.queryByText("Replace the evidence")).toBeNull();
  });

  const notFound = "One report was not found in this plan. Choose two of this plan's reports.";
  const reload = "OpenPlan could not load the reports. Reload and try again.";
  const unverified = "OpenPlan could not verify one report. Reload to try again, or choose another report.";
  const mismatch = "The action lists in these reports do not match";
  it.each([["other workspace", notFound], ["other plan", notFound], ["missing report", notFound], ["repeated parameter", notFound],
    ["invalid id", notFound], ["failed read", reload], ["failed artifact", reload], ["altered earlier report", unverified],
    ["altered current report", unverified], ["duplicate action", mismatch], ["same report", "Choose two different reports."],
  ])("withholds both sides for %s and says what to do", async (cause, message) => {
    if (cause === "other workspace") prior.reports!.workspace_id = id(40);
    if (cause === "other plan") prior.reports!.land_use_plan_id = id(41);
    if (cause === "missing report") prior.reports = null;
    if (cause === "failed artifact") errors.report_artifacts = { message: "PRIVATE" };
    if (cause === "altered current report") native().action_status_snapshot = [];
    if (cause === "failed read") errors.reports = { message: "PRIVATE" };
    if (cause === "altered earlier report") priorSnapshot().actions = [];
    if (cause === "duplicate action") { snapshot.actions = [action(), action()]; anchor(); }
    const view = await compare(cause === "same report" ? reportId : cause === "repeated parameter" ? [priorId, priorId] : cause === "invalid id" ? "bad" : priorId);
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(view.container.textContent).not.toMatch(/PRIVATE|Replace the evidence|SYNTHETIC saved action/);
    // Only a report that failed its own check is named, so the planner knows which one to replace.
    const named = screen.queryByRole("link", { name: "Open the report that could not be verified" });
    if (message === unverified) expect(named).toHaveAttribute("href", `/reports/${cause === "altered earlier report" ? priorId : reportId}`);
    else expect(named).toBeNull();
    if (["other workspace", "other plan", "missing report", "failed read"].includes(cause)) {
      expect(queries.filter(q => q.table === "report_artifacts").map(q => q.filters)).toEqual([[["report_id", reportId]]]);
    }
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
  });
});

describe("atomic implementation report snapshot bytes", () => {
  let retained: Record<string, unknown> | null;
  let serviceError: { message: string } | null;
  let selected: string;
  let filters: Array<[string, unknown]>;
  beforeEach(() => {
    const text = JSON.stringify(snapshot, null, 1);
    metadata.contentHashEncoding = "postgresql-jsonb-text-sha256";
    metadata.contentHash = createHash("sha256").update(text).digest("hex");
    native().content_hash = metadata.contentHash;
    retained = { plan_id: planId, workspace_id: workspaceId, version_id: versionId, report_id: reportId, snapshot_text: text, content_hash: metadata.contentHash };
    selected = ""; filters = []; serviceError = null;
    mocks.service.mockReturnValue({ from(table: string) {
      expect(table).toBe("land_use_plan_implementation_report_commands");
      const chain = {
        select(value: string) { selected = value; return chain; },
        eq(key: string, value: unknown) { filters.push([key, value]); return chain; },
        async maybeSingle() { return { data: retained && Object.fromEntries(Object.entries(retained).filter(([key]) => selected.split(",").map(v => v.trim()).includes(key))), error: serviceError }; },
      }; return chain;
    } });
  });
  it("verifies exact retained bytes and uses only scoped public snapshot fields", async () => {
    await show(); expect(screen.getByText("SYNTHETIC saved action")).toBeVisible();
    expect(selected).toBe("plan_id, workspace_id, version_id, report_id, snapshot_text, content_hash");
    expect(filters).toEqual([["plan_id", planId], ["workspace_id", workspaceId], ["report_id", reportId]]);
    expect(mocks.service).toHaveBeenCalledOnce();
  });
  it("keeps key order immaterial while preserving the original text hash", async () => {
    metadata.snapshot = Object.fromEntries(Object.entries(snapshot).reverse());
    await show(); expect(screen.getByText("SYNTHETIC saved action")).toBeVisible();
  });
  it.each(["plan_id", "workspace_id", "version_id", "report_id"])("withholds a different native %s", async key => {
    retained![key] = "23000000-0000-4000-8000-000000000009";
    await show(); expect(screen.getByRole("alert")).toHaveTextContent("does not match");
    expect(screen.queryByText("SYNTHETIC saved action")).toBeNull();
  });
  it.each(["missing", "query failure", "different native hash", "changed bytes", "invalid JSON", "different parsed value", "not text"])("withholds %s", async kind => {
    if (kind === "missing") retained = null;
    if (kind === "query failure") serviceError = { message: "private internal error" };
    if (kind === "different native hash") retained!.content_hash = "a".repeat(64);
    if (kind === "changed bytes") retained!.snapshot_text += " ";
    if (kind === "not text") retained!.snapshot_text = snapshot;
    if (kind === "invalid JSON" || kind === "different parsed value") {
      retained!.snapshot_text = kind === "invalid JSON" ? "{" : JSON.stringify({ ...snapshot, reportingPeriodStart: "2026-01-02" });
      retained!.content_hash = createHash("sha256").update(String(retained!.snapshot_text)).digest("hex");
      metadata.contentHash = retained!.content_hash; native().content_hash = retained!.content_hash;
    }
    await show(); expect(screen.getByRole("alert")).toHaveTextContent("does not match");
    expect(screen.queryByText("SYNTHETIC saved action")).toBeNull();
    expect(screen.queryByRole("link", { name: "Download source JSON" })).toBeNull();
  });
  it.each([null, "unknown", 1])("refuses unknown encoding %s before privileged reads", async encoding => {
    metadata.contentHashEncoding = encoding; await show(); expect(screen.getByRole("alert")).toBeVisible();
    expect(mocks.service).not.toHaveBeenCalled();
  });
  it("never reads privileged records if current RLS-backed register access fails", async () => {
    errors.land_use_plan_implementation_reports = { message: "not allowed" }; await show();
    expect(mocks.service).not.toHaveBeenCalled(); expect(screen.queryByText("SYNTHETIC saved action")).toBeNull();
  });
  it("withholds unexpected service read failure", async () => {
    mocks.service.mockImplementation(() => { throw new Error("private configuration"); });
    await show(); expect(screen.getByRole("alert")).toBeVisible(); expect(screen.queryByText("private configuration")).toBeNull();
  });
});
