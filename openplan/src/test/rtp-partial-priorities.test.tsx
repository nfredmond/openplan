import { pagingFake } from "./helpers/paging-fake";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RTP_PRIORITY_CRITERIA } from "@/lib/rtp/priority-criteria";
import type { WorkspaceRole } from "@/lib/auth/role-matrix";

// Exercise the real public and cycle pages with the same saved scores. The fake
// records projections and filters, since returned fixtures cannot prove either.
type Read = { table: string; columns: string; filters: Array<[string, unknown]> };
const reads: Read[] = [];
let rows: Record<string, unknown>;
let shareEnabled: boolean;
let role: WorkspaceRole;
const CYCLE_ID = "76000000-0000-4000-8000-000000000001";
const TOKEN = "partial-priority-fixture";
const WORKSPACE = "workspace-priority";
const cycle = {
  id: CYCLE_ID, workspace_id: WORKSPACE, title: "Assessment fixture plan", status: "draft",
  geography_label: null, horizon_start_year: 2027, horizon_end_year: 2050,
  adoption_target_date: null, public_review_open_at: null, public_review_close_at: null,
  summary: null, created_at: "2026-12-15T00:00:00Z", updated_at: "2026-12-15T00:00:00Z",
};

function query(table: string) {
  const record: Read = { table, columns: "", filters: [] };
  reads.push(record);
  const result = () => {
    const token = record.filters.find(([key]) => key === "public_share_token");
    const enabled = record.filters.find(([key]) => key === "public_share_enabled");
    const denied = table === "rtp_cycles" && ((token && token[1] !== TOKEN) || (enabled && !shareEnabled));
    const data = denied ? null : rows[table] ?? [];
    return { data, error: null, count: Array.isArray(data) ? data.length : null };
  };
  const q: Record<string, unknown> = {};
  q.select = (columns: string) => { record.columns = columns; return q; };
  q.eq = (column: string, value: unknown) => { record.filters.push([column, value]); return q; };
  for (const method of ["in", "not", "is", "order", "limit", "gte", "lte", "neq", "or"]) q[method] = () => q;
  q.maybeSingle = async () => result();
  q.single = async () => result();
  q.range = pagingFake(result, { serverCap: 1000, exactCount: true }).range;
  q.then = (resolve: (value: ReturnType<typeof result>) => unknown) => Promise.resolve(result()).then(resolve);
  return q;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: query }),
  createServiceRoleClient: () => ({ from: query }),
}));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("notFound"); },
  redirect: () => { throw new Error("redirect"); },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/app/(app)/rtp/[rtpCycleId]/_components/rtp-cycle-record-for-request", () => ({
  loadRtpCycleRecordForRequest: async () => ({
    user: { id: "fixture-reader" }, membership: { workspace_id: WORKSPACE, role },
    workspace: { id: WORKSPACE, name: "Fixture workspace" }, cycleResult: { data: cycle, error: null },
  }),
}));
vi.mock("@/components/ui/page-tab-panel", () => import("@/test/helpers/open-tab-only"));
vi.mock("@/components/cartographic/cartographic-surface-wide", () => ({ CartographicSurfaceWide: () => null }));
vi.mock("@/components/rtp/rtp-cycle-project-map", () => ({ RtpCycleProjectMap: () => null }));
vi.mock("@/components/rtp/rtp-chapter-controls", () => ({ RtpChapterControls: () => null }));
vi.mock("@/components/rtp/rtp-cycle-details-editor", () => ({ RtpCycleDetailsEditor: () => null }));
vi.mock("@/components/rtp/rtp-cycle-phase-controls", () => ({ RtpCyclePhaseControls: () => null }));
vi.mock("@/components/rtp/rtp-engagement-campaign-creator", () => ({ RtpEngagementCampaignCreator: () => null }));
vi.mock("@/components/rtp/rtp-report-creator", () => ({ RtpReportCreator: () => null }));
vi.mock("@/components/rtp/rtp-public-share-controls", () => ({ RtpPublicShareControls: () => null }));
vi.mock("@/app/(app)/rtp/[rtpCycleId]/_components/rtp-financial-element-section", () => ({ RtpFinancialElementSection: () => null }));
vi.mock("@/app/(app)/rtp/[rtpCycleId]/_components/rtp-comment-response-section", () => ({ RtpCommentResponseSection: () => null }));

import PublicPage from "@/app/(published)/plan/[shareToken]/page";
import CyclePage from "@/app/(app)/rtp/[rtpCycleId]/page";

function link(name: string, scores: Record<string, number>, workspace = WORKSPACE) {
  const id = name.replaceAll(" ", "-");
  return {
    id: `link-${id}`, project_id: id, portfolio_role: "candidate", priority_scores: scores,
    priority_rationale: `Saved rationale for ${id}`, evidence_model_run_id: null,
    horizon_band_id: null, estimated_cost: null, cost_basis_year: null,
    created_at: "2026-12-15T00:00:00Z", updated_at: "2026-12-15T00:00:00Z",
    projects: { id, workspace_id: workspace, name, status: "draft", summary: null, geometry: null },
  };
}
const full = Object.fromEntries(RTP_PRIORITY_CRITERIA.map((criterion) => [criterion.key, 3]));
const partial = { safety: 2 };
const biggerPartial = { safety: 3, vmt_reduction: 3, equity: 3 };
async function renderPublic() { render(await PublicPage({ params: Promise.resolve({ shareToken: TOKEN }) })); }
async function renderCycle() {
  render(await CyclePage({ params: Promise.resolve({ rtpCycleId: CYCLE_ID }), searchParams: Promise.resolve({ tab: "projects" }) }));
}

beforeEach(() => {
  reads.length = 0;
  role = "viewer";
  shareEnabled = true;
  rows = { rtp_cycles: cycle, project_rtp_cycle_links: [link("partial", partial)], workspaces: null };
});
afterEach(cleanup);

describe("partial ratings on the public portfolio", () => {
  it("publishes a partial score without a priority tier or incomplete ranking claim", async () => {
    await renderPublic();
    expect(screen.getByText(/Partial score 11\/100 · 1 of 8 criteria rated/)).toBeInTheDocument();
    expect(screen.getByText(/Scores 11\/100 \(partial score, no priority tier\)/)).toBeInTheDocument();
    expect(screen.getByText(/No complete assessments are available/)).toBeInTheDocument();
    expect(screen.queryByText(/lower.priority/i)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Projects, ranked by priority" })).toBeNull();
    expect(screen.getByText(/without a priority ranking/)).toBeInTheDocument();
    // A resident is told what the plan does not state, not about a workspace.
    expect(screen.getByText(/This plan does not state which statute or regulation each priority answers to\./)).toBeInTheDocument();
    expect(screen.queryByText(/workspace has not recorded|OpenPlan cannot tell/)).toBeNull();
    const linkRead = reads.find((read) => read.table === "project_rtp_cycle_links" && read.columns.includes("priority_scores"));
    expect(linkRead?.columns.split(", ")).toContain("priority_scores");
    expect(linkRead?.filters).toEqual(expect.arrayContaining([["rtp_cycle_id", CYCLE_ID], ["workspace_id", WORKSPACE]]));
  });

  it("ranks complete projects first and preserves the source order of incomplete projects", async () => {
    rows.project_rtp_cycle_links = [link("unrated", {}), link("partial", partial), link("complete", full), link("bigger partial", biggerPartial)];
    await renderPublic();
    expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["complete", "unrated", "partial", "bigger partial"]);
    expect(screen.getByText(/The average score for complete assessments \(1 of 4\) is 100\/100/)).toBeInTheDocument();
    expect(screen.getByText(/Priority 100\/100 \(High priority\) · 8 of 8 criteria rated/)).toBeInTheDocument();
    expect(screen.getByText(/Unscored · 0 of 8 criteria rated/)).toBeInTheDocument();
  });

  it("keeps an entirely unrated public portfolio visible without an average", async () => {
    rows.project_rtp_cycle_links = [link("unrated", { safety: 0 })];
    await renderPublic();
    expect(screen.getByText(/1 linked project \(0 complete, 0 partial and 1 unrated\)/)).toBeInTheDocument();
    expect(screen.getByText(/No priority tiers or average are available/)).toBeInTheDocument();
    expect(screen.getByText("Saved rationale for unrated")).toBeInTheDocument();
    expect(screen.queryByText(/average score/i)).toBeNull();
  });

  it.each([
    ["before", "2099-03-02T01:00:00Z", "2099-04-01T01:00:00Z", "Public review has not opened yet", /Comments open Mar 1, 2099, 5:00 PM PST and close Mar 31, 2099, 6:00 PM PDT\./],
    ["during", "2026-01-02T01:00:00Z", "2099-04-01T01:00:00Z", "Public review is open", /and close Mar 31, 2099, 6:00 PM PDT\./],
    ["after", "2026-01-02T01:00:00Z", "2026-02-02T01:00:00Z", "Public review has closed", /closed Feb 1, 2026, 5:00 PM PST\./],
  ])("says where public review stands %s the dates, on the agency's clock", async (_when, openAt, closeAt, headline, detail) => {
    rows.rtp_cycles = { ...cycle, status: "public_review", public_review_open_at: openAt, public_review_close_at: closeAt };
    rows.workspaces = { time_zone: "America/Los_Angeles", home_country_code: "US" };
    await renderPublic();
    expect(reads.find((read) => read.table === "rtp_cycles")?.columns).toContain("public_review_open_at, public_review_close_at");
    expect(reads.find((read) => read.table === "workspaces" && read.columns.includes("time_zone"))?.filters).toContainEqual(["id", WORKSPACE]);
    expect(screen.getByRole("heading", { name: headline })).toBeInTheDocument();
    expect(screen.getByText(detail)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "How to comment" })?.getAttribute("href") ?? null)
      .toBe(headline === "Public review is open" ? `/plan/${TOKEN}/document#public-review` : null);
    expect(document.body).not.toHaveTextContent(/adopted/i);
  });

  it.each(["adopted", "archived"])("keeps the %s stage and the recorded close on the landing page", async (status) => {
    rows.rtp_cycles = { ...cycle, status, public_review_open_at: "2020-01-01T00:00:00Z", public_review_close_at: "2026-02-02T01:00:00Z" };
    rows.workspaces = { time_zone: "America/Los_Angeles", home_country_code: "US" };
    await renderPublic();
    expect(document.body).toHaveTextContent(status === "adopted" ? "Recorded stage: Adopted" : "Recorded stage: Archived");
    expect(screen.getByText("Public review closed Feb 1, 2026, 5:00 PM PST")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "How to comment" })).toBeNull();
    expect(screen.queryByText(/These two facts disagree/)).toBeNull();
  });

  it.each(["public_review", "adopted", "archived"])("warns when the %s stage conflicts with review dates", async (status) => {
    rows.rtp_cycles = { ...cycle, status, public_review_open_at: "2020-01-01T00:00:00Z",
      public_review_close_at: status === "public_review" ? "2021-01-01T00:00:00Z" : "2099-01-01T00:00:00Z" };
    await renderPublic();
    expect(document.body).toHaveTextContent("These two facts disagree.");
    if (status !== "public_review") {
      expect(document.body).toHaveTextContent(status === "adopted" ? "Recorded stage: Adopted" : "Recorded stage: Archived");
      expect(screen.queryByText(/^Public review closed /)).toBeNull();
    }
    expect(screen.queryByRole("link", { name: "How to comment" })).toBeNull();
    expect(screen.queryByText("Public review is open")).toBeNull();
  });

  it("links the plan document without calling an adopted plan a draft", async () => {
    rows.rtp_cycles = { ...cycle, status: "adopted" };
    await renderPublic();
    expect(screen.getByRole("link", { name: "Read the full plan" }).getAttribute("href")).toBe(`/plan/${TOKEN}/document`);
    expect(screen.queryByText(/full draft plan/i)).toBeNull();
    expect(screen.queryByText(/public review/i)).toBeNull();
  });

  it("keeps the share gate and workspace scope when partial scores are present", async () => {
    rows.project_rtp_cycle_links = [link("partial", partial), link("private foreign project", full, "other-workspace")];
    await renderPublic();
    expect(screen.queryByText("private foreign project")).toBeNull();
    const gate = reads.find((read) => read.table === "rtp_cycles");
    expect(gate?.filters).toEqual(expect.arrayContaining([["public_share_token", TOKEN], ["public_share_enabled", true]]));
    cleanup();
    shareEnabled = false;
    reads.length = 0;
    await expect(renderPublic()).rejects.toThrow("notFound");
    expect(reads.map((read) => read.table)).toEqual(["rtp_cycles"]);
  });
});

describe("cycle assessment claims", () => {
  it.each(["viewer", "member", "owner"] as const)("shows partial coverage to %s without claiming a tier", async (readerRole) => {
    role = readerRole;
    await renderCycle();
    expect(screen.getByText("Partial score 11/100 · 1 of 8 criteria rated")).toBeInTheDocument();
    expect(screen.getByText(/No complete assessments are available/)).toBeInTheDocument();
    expect(screen.queryByText(/lower.priority/i)).toBeNull();
    expect(reads.find((read) => read.table === "project_rtp_cycle_links")?.columns.split(", ")).toContain("priority_scores");
  });

  it("shows cycle coverage when all linked projects are unrated", async () => {
    rows.project_rtp_cycle_links = [link("unrated", { safety: 0 })];
    await renderCycle();
    expect(screen.getByText(/1 linked project \(0 complete, 0 partial and 1 unrated\)/)).toBeInTheDocument();
    expect(screen.getByText(/No priority tiers or average are available/)).toBeInTheDocument();
    expect(screen.getByText("Unscored · 0 of 8 criteria rated")).toBeInTheDocument();
    expect(screen.getByText("Saved rationale for unrated")).toBeInTheDocument();
  });

  it("uses complete-only ranking in the cycle lists and retains unrated source order", async () => {
    rows.project_rtp_cycle_links = [link("unrated", {}), link("partial", partial), link("complete", full), link("bigger partial", biggerPartial)];
    await renderCycle();
    const names = screen.getAllByRole("link").map((node) => node.textContent).filter((name) => ["complete", "unrated", "partial", "bigger partial"].includes(name ?? ""));
    expect(names).toEqual(["complete", "unrated", "partial", "bigger partial"]);
    expect(screen.getByText(/The average score for complete assessments \(1 of 4\) is 100\/100/)).toBeInTheDocument();
  });
});
