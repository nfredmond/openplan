import { openAward } from "./helpers/funding-rows";
import { cleanup, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";
import { chapterPacket } from "./helpers/rtp-chapter-packet";

/** The plan list over the real packet comparison, with both reading one fake database. */
vi.mock("server-only", () => ({}));

const WORKSPACE = "workspace-1";
const SAVED = "2026-04-14T06:30:00.000Z";
let client: unknown;

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  redirect: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client }));
vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: async () => ({
    membership: { workspace_id: WORKSPACE, role: "owner" },
    workspace: { id: WORKSPACE, name: "Example Agency" },
  }),
}));

import RtpPage from "@/app/(app)/rtp/page";

const plan = (id: string, extra: Record<string, unknown> = {}) => ({
  id, workspace_id: WORKSPACE, title: `Plan ${id}`, status: "draft", geography_label: "Example County",
  horizon_start_year: 2025, horizon_end_year: 2050, adoption_target_date: "2027-06-01",
  public_review_open_at: null, public_review_close_at: null, summary: null, created_at: SAVED, updated_at: SAVED, ...extra,
});
const link = (planId: string, projectId: string) => ({
  id: `link-${planId}-${projectId}`, rtp_cycle_id: planId, project_id: projectId, portfolio_role: "constrained",
  created_at: SAVED, updated_at: SAVED,
});

let db: Db;

/** Render the list. The server answers with no more than `cap` rows at a time and reports no error for the rest. */
async function renderList({ cap = 1000, intercept }: {
  cap?: number;
  intercept?: Parameters<typeof createFakeSupabase>[2];
} = {}) {
  const fake = createFakeSupabase(db, {}, (result, query) => {
    const seen = intercept ? intercept(result, query) : result;
    return Array.isArray(seen.data) ? { ...seen, data: seen.data.slice(0, cap) } : seen;
  });
  client = { ...fake.client, auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) } };
  render(await RtpPage({ searchParams: Promise.resolve({}) }));
  return fake;
}

beforeEach(() => {
  db = {
    workspaces: [{ id: WORKSPACE, time_zone: "America/Los_Angeles", home_country_code: "US" }],
    rtp_cycles: [],
    projects: ["project-1", "project-2", "project-3"].map((id) => ({ id, workspace_id: WORKSPACE, name: id, updated_at: SAVED })),
    project_rtp_cycle_links: [],
    reports: [],
    report_artifacts: [],
  };
});

describe("every plan in the workspace is read", () => {
  beforeEach(() => {
    // Saved at the same moment, so only the id settles their order between two pages.
    db.rtp_cycles = [plan("a"), plan("b"), plan("c")];
    db.project_rtp_cycle_links = [link("a", "project-1"), link("b", "project-1"), link("c", "project-3")];
    db.funding_awards = [{
      ...openAward, id: "award-3", match_posture: "not_required", project_id: "project-3", awarded_amount: 90000, match_amount: 0, risk_flag: "none",
      obligation_due_at: null, updated_at: SAVED, created_at: SAVED,
    }];
    db.billing_invoice_records = [{
      award_handoff_revision_id: null, handoff_applicable_revision_id: null, currency_code: null, request_receipt_history: [],
      id: "invoice-3", project_id: "project-3", funding_award_id: "award-3", status: "submitted", amount: 64321,
      retention_percent: 0, retention_amount: 0, net_amount: 64321, due_date: null, invoice_date: "2026-04-02", created_at: SAVED,
    }];
  });

  it("counts a project funded only on the third plan when the server returns two rows at a time", async () => {
    await renderList({ cap: 2 });

    expect(screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent)).toEqual(["Plan a", "Plan b", "Plan c"]);
    const figures = within(screen.getByLabelText("Regional plan figures"));
    expect(figures.getByText("$64,321")).toBeInTheDocument();
    expect(screen.queryByText("Plans could not be loaded")).toBeNull();
  });

  it("says the list could not be read, and lists nothing, when a later page fails", async () => {
    await renderList({ cap: 2, intercept: (result, { table, range }) =>
      table === "rtp_cycles" && range && range.from > 0 ? { data: null, error: { message: "connection lost" } } : result });

    expect(screen.getByText("Plans could not be loaded")).toBeInTheDocument();
    expect(screen.getByText(/No plans are listed, but that does not mean there are none/)).toBeInTheDocument();
    expect(screen.queryByText("Plan a")).toBeNull();
    expect(screen.queryByText("No regional plans yet")).toBeNull();
  });
});

describe("the plan list and its packet comparison use the same rows", () => {
  const campaign = (planId: string, status = "active") => ({
    id: `campaign-${planId}`, workspace_id: WORKSPACE, rtp_cycle_id: planId, title: "Open house", status, share_token: "token",
    allow_public_submissions: true, submissions_closed_at: null, participation_starts_at: null, participation_ends_at: null,
    engagement_type: "comment_collection", summary: null, rtp_cycle_chapter_id: null, created_at: SAVED, updated_at: SAVED,
  });

  beforeEach(() => {
    const review = { public_review_open_at: "2026-01-01T08:00:00Z", public_review_close_at: "2099-01-01T08:00:00Z" };
    db.rtp_cycles = [plan("reviewed", { ...review, status: "public_review" }), plan("drafted", review)];
    db.project_rtp_cycle_links = [link("reviewed", "project-1"), link("drafted", "project-2")];
    db.engagement_campaigns = [campaign("reviewed"), campaign("drafted")];
    const report = {
      id: "report-1", workspace_id: WORKSPACE, rtp_cycle_id: "reviewed", project_id: null, title: "Board packet", report_type: "board_packet",
      status: "generated", generated_at: SAVED, latest_artifact_kind: "html", created_at: SAVED, updated_at: SAVED,
    };
    db.reports = [report];
    db.report_artifacts = [{ id: "file-1", report_id: "report-1", generated_at: SAVED, metadata_json: {
      generationWriteback: { schema: "openplan.report-generation-writeback.v1", reportUpdatedAt: SAVED },
      sourceContext: { reportOrigin: "rtp_cycle_packet", rtpCycleId: "reviewed", rtpCycleUpdatedAt: SAVED, ...chapterPacket(db, report) },
    } }];
  });

  it("asks for the projects and the campaigns once each when a plan has a packet", async () => {
    const { queries } = await renderList();

    const asked = (table: string) => queries.filter((query) => query.table === table).length;
    expect(screen.getByText(/Made Apr 13, 2026/)).toBeInTheDocument();
    // The comparison did run: only it reads chapters.
    expect(asked("rtp_cycle_chapters")).toBeGreaterThan(0);
    expect([asked("project_rtp_cycle_links"), asked("engagement_campaigns")]).toEqual([1, 1]);
  });

  it("does not tell a draft plan with a campaign to set one up", async () => {
    await renderList();
    expect(screen.getByText("Ready to start")).toBeInTheDocument();
    expect(screen.queryByText(/Start public review when you are ready/)).toBeNull();
    cleanup();

    db.engagement_campaigns = [campaign("reviewed")];
    await renderList();
    expect(screen.getByText(/Start public review when you are ready/)).toBeInTheDocument();
  });
});
