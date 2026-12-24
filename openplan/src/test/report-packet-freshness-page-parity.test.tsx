vi.mock("server-only", () => ({}));
import { render } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { loadReportPacketFreshness } from "@/lib/reports/packet-freshness-loader";
import { createFakeSupabase, type Db } from "./helpers/fake-my-work-tables";
import { buildFreshnessDb, trackRtpCycle, FRESH_WS, FRESH_P1, EARLIER, LATER } from "./helpers/report-freshness-fixtures";

/** Render consumer output through the same projection-aware fake used by the loader. */

const createClientMock = vi.fn();
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("redirect"); } }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: (...args: unknown[]) => createClientMock(...args) }));
vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: async () => ({
    membership: { workspace_id: "aaaaaaaa-0000-4000-8000-000000000001" },
    workspace: { id: "aaaaaaaa-0000-4000-8000-000000000001", name: "Parity workspace" },
  }),
}));
vi.mock("@/components/reports/report-creator", () => ({ ReportCreator: () => <div data-testid="report-creator" /> }));

vi.mock("@/components/cartographic/cartographic-selection-link", () => ({
  CartographicSelectionLink: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/components/projects/project-workspace-creator", () => ({ ProjectWorkspaceCreator: () => null }));
vi.mock("@/components/projects/project-portfolio-importer", () => ({ ProjectPortfolioImporter: () => null }));
vi.mock("@/components/projects/project-portfolio-table", () => ({ ProjectPortfolioTable: () => null }));
vi.mock("@/components/projects/work-plan-template-applier", () => ({ WorkPlanTemplateApplier: () => null }));
import ProjectsPage from "@/app/(app)/projects/page";
import ReportsPage from "@/app/(app)/reports/page";

async function renderReportsPage(db: Db, failures: Record<string, string> = {}, filters: { freshness?: string } = {}) {
  const fake = createFakeSupabase(db, failures);
  createClientMock.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) },
    from: fake.client.from,
  });
  const view = render(await ReportsPage({ searchParams: Promise.resolve(filters) }));
  const cards = new Map<string, { label: string; detail: string; text: string }>();
  for (const heading of view.container.querySelectorAll("h3.module-record-title")) {
    const card = heading.closest(".module-record-row")!;
    const badges = [...card.querySelectorAll(".module-record-kicker > *")].map((node) => node.textContent ?? "");
    const detail = card.querySelector("p.text-sm.text-muted-foreground")?.textContent ?? "";
    cards.set(heading.textContent ?? "", { label: badges[1] ?? "", detail, text: card.textContent ?? "" });
  }
  view.unmount();
  return cards;
}

describe("Reports page and the shared loader agree", () => {
  it("finds an older stale report beyond the initial registry cap", async () => {
    const db = buildFreshnessDb();
    const older = db.reports.find((row) => row.id === "r-edited")!;
    db.reports = [...Array.from({ length: 1001 }, (_, index) => ({ ...db.reports[0],
      id: `recent-${index}`, title: `Recent draft ${index}`, updated_at: "2026-11-01T00:00:00Z",
      generated_at: null, latest_artifact_kind: null, status: "draft",
    })), older];
    const cards = await renderReportsPage(db, {}, { freshness: "refresh" });
    expect([...cards.keys()]).toEqual(["Edited corridor packet"]);
    expect(cards.get("Edited corridor packet")?.label).toBe("Refresh recommended");
  });

  it.each(["cycle-unavailable", "basis"])("renders final RTP source posture: %s", async (mode) => {
    const db = buildFreshnessDb();
    db.reports = [db.reports.find((row) => row.id === (mode === "basis" ? "r-basis" : "r-current"))!];
    const id = db.reports[0].id;
    const artifact = db.report_artifacts.find((row) => row.report_id === id)!;
    const metadata = artifact.metadata_json as { sourceContext: Record<string, unknown> };
    metadata.sourceContext.evidenceChainSummary = { linkedRunCount: 1 };
    if (mode === "cycle-unavailable") {
      trackRtpCycle(db);
      db.rtp_cycles = [];
      Object.assign((artifact.metadata_json as { sourceContext: object }).sourceContext, { evidenceChainSummary: { linkedRunCount: 1 } });
    }
    const cards = await renderReportsPage(db);
    const card = cards.get(String(db.reports[0].title))!;
    expect(card.text).not.toContain("Evidence chain current");
    expect(card.text).toContain(mode === "basis" ? "Packet freshness needs review" : "Source comparison is incomplete");
    expect(card.label).toBe(mode === "basis" ? "Refresh recommended" : "Source evidence unassessed");
  });

  it("keeps the displayed list unassessed after a failed packet read", async () => {
    let reportReads = 0;
    const failures = {};
    Object.defineProperty(failures, "reports", { get: () => ++reportReads > 2 ? "packet evidence denied" : undefined });
    const cards = await renderReportsPage(buildFreshnessDb(), failures);
    expect(cards.size).toBe(6);
    for (const card of cards.values()) {
      expect(card.label).toBe("Source evidence unassessed");
      expect(card.detail).toContain("The retained packet and its sources could not be checked");
      expect(card.text).toContain("Retained packet evidence is unavailable");
      expect(card.text).not.toContain("No evidence chain captured");
      expect(card.text).not.toContain("Regenerate it");
    }
  });

  it.each([
    ["every source readable", {}],
    ["crash evidence unreadable", { safety_crash_ingests: "permission denied for table safety_crash_ingests" }],
  ])("shows the loader's verdict on every card: %s", async (_label, failures: Record<string, string>) => {
    const db = buildFreshnessDb();
    const cards = await renderReportsPage(db, failures);
    const loaded = await loadReportPacketFreshness(createFakeSupabase(db, failures).client, { workspaceId: FRESH_WS });

    expect(loaded.entries.length).toBeGreaterThan(0);
    expect([...cards.keys()].sort()).toEqual(loaded.entries.map((entry) => entry.title).sort());
    for (const entry of loaded.entries) {
      expect(cards.get(entry.title), entry.title).toMatchObject({ label: entry.freshness.label, detail: entry.freshness.detail });
    }
  });
});


it("keeps a stored public review out of release readiness when the linked RTP cycle is missing", async () => {
  const db = buildFreshnessDb();
  db.reports = [db.reports[0]];
  const context = trackRtpCycle(db);
  db.rtp_cycles = [];
  Object.assign(context, {
    publicReviewSummary: { label: "Comment-response foundation ready", detail: "Responses approved.", tone: "success" },
    rtpFundingSnapshot: { linkedProjectCount: 2, gapProjectCount: 1 },
  });
  const fake = createFakeSupabase(db);
  createClientMock.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) }, from: fake.client.from });
  const view = render(await ReportsPage({ searchParams: Promise.resolve({}) }));
  expect(view.container.textContent).toContain("Source evidence unassessed");
  expect(view.container.textContent).toMatch(/review source evidence for Current corridor packet/i);
  expect(view.container.textContent).toContain("Funding gap review");
  expect(view.container.textContent).not.toMatch(/The packet is current and|Release review ready|run (funding-backed )?release review on Current corridor packet/i);
  view.unmount();
});

describe("Project list uses the shared packet decision", () => {
  it("counts and recommends an older unassessed packet ahead of a recent current one", async () => {
    const db = buildFreshnessDb();
    db.projects = [db.projects[0]];
    db.reports = [db.reports[0], {
      ...db.reports[0], id: "older", title: "Older planning packet", generated_at: EARLIER,
      updated_at: EARLIER,
    }];
    db.report_artifacts.push({ id: "older-file", report_id: "older", generated_at: EARLIER,
      metadata_json: { sourceContext: {} } });
    const fake = createFakeSupabase(db);
    createClientMock.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) }, from: fake.client.from });
    const view = render(await ProjectsPage({ searchParams: Promise.resolve({}) }));
    expect(view.container.textContent).toContain("Need attention1");
    expect(view.container.textContent).toContain("First action: review Older planning packet");
    expect(view.container.textContent).not.toContain("run release review on the current packet");
    view.unmount();
  });

  it("includes an older stale packet in portfolio advice beyond the initial report cap", async () => {
    const db = buildFreshnessDb();
    const older = db.reports.find((row) => row.id === "r-edited")!;
    db.projects = [db.projects[0]];
    db.reports = [...Array.from({ length: 1001 }, (_, index) => ({ ...db.reports[0],
      id: `recent-${index}`, title: `Recent draft ${index}`, updated_at: "2026-11-01T00:00:00Z",
      generated_at: "2026-11-01T00:00:00Z", latest_artifact_kind: "html", status: "generated",
    })), older];
    const fake = createFakeSupabase(db);
    createClientMock.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) }, from: fake.client.from });
    const view = render(await ProjectsPage({ searchParams: Promise.resolve({}) }));
    expect(view.container.textContent).toContain("First action: refresh Edited corridor packet");
    const reportPages = fake.queries.filter((query) => query.table === "reports").flatMap((query) => query.ops.filter((op) => op.verb === "range"));
    expect(reportPages).toContainEqual({ verb: "range", args: [1000, 1499] });
    view.unmount();
  });

  it.each(["jurisdiction", "crash", "unrelated", "failed"])("renders the source-aware command after %s evidence", async (change) => {
    const db = buildFreshnessDb();
    db.reports = [db.reports[0]];
    db.projects = [db.projects[0]];
    if (change === "jurisdiction") db.projects[0].place_country_code = "US";
    if (change === "crash") db.safety_crash_ingests.push({ id: "new", project_id: FRESH_P1, workspace_id: FRESH_WS, created_at: LATER });
    if (change === "unrelated") db.projects[0].updated_at = LATER;
    const failures: Record<string, string> = change === "failed" ? { safety_crash_ingests: "permission denied" } : {};
    const fake = createFakeSupabase(db, failures);
    createClientMock.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) }, from: fake.client.from });
    const entry = (await loadReportPacketFreshness(createFakeSupabase(db, failures).client, { workspaceId: FRESH_WS })).entries[0];
    const view = render(await ProjectsPage({ searchParams: Promise.resolve({}) }));
    // A card carries one next-action line. The reason is printed only where it
    // is a warning: in the review queue when the packet needs work, and on the
    // card when a read failed. A current packet's reason is on the project page.
    if (change === "jurisdiction" || change === "failed") expect(view.container.textContent).toContain(entry.freshness.detail);
    else expect(view.container.textContent).not.toContain(entry.freshness.detail);
    expect(view.container.textContent).toContain(change === "jurisdiction" ? "First action: refresh Current corridor packet" : "First action: review Current corridor packet");
    expect(fake.selects.reports).toContain("report_artifacts!report_id(id, generated_at, metadata_json)");
    view.unmount();
  });
});
