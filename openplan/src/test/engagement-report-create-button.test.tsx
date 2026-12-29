import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.fn();
const refreshMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    refresh: refreshMock,
  }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { EngagementReportCreateButton } from "@/components/engagement/engagement-report-create-button";

const sharedCampaignProps = {
  campaign: { id: "shared-campaign", title: "Shared listening", summary: null, status: "active", engagement_type: "comment_collection", project_id: "lead", created_at: "2026-09-01", updated_at: "2026-09-06" },
  counts: { moderationQueue: { actionableCount: 0, readyForHandoffCount: 1 }, uncategorizedItems: 0, uncategorizedItemsNeedingCategory: 0, totalItems: 1 },
  coveredProjects: [{ id: "lead", name: "Lead project" }, { id: "covered", name: "Covered project" }],
};

describe("EngagementReportCreateButton", () => {
  beforeEach(() => {
    pushMock.mockReset();
    refreshMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("creates the report on the selected covered project while retaining the campaign's lead provenance", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ reportId: "report-covered" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<EngagementReportCreateButton {...sharedCampaignProps} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Project receiving this report" }), { target: { value: "covered" } });
    fireEvent.click(screen.getByRole("button", { name: "Create handoff report" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.projectId).toBe("covered");
    expect(body.sections.find((section: { sectionKey: string }) => section.sectionKey === "engagement_summary").configJson).toMatchObject({
      campaignId: "shared-campaign", provenance: { campaign: { id: "shared-campaign", projectId: "lead" } },
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/reports/report-covered"));
  });

  it("does not tell the packet a withheld comment still needs a category", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ reportId: "report-withheld" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    // One uncategorized item exists, and it was rejected (withheld from every report).
    render(<EngagementReportCreateButton {...sharedCampaignProps} surveyWaitingCount={1} counts={{ ...sharedCampaignProps.counts, uncategorizedItems: 1, uncategorizedItemsNeedingCategory: 0, totalItems: 2 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Create handoff report" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.summary).not.toMatch(/still needs? a category/);
    expect(body.summary).toContain("1 approved and categorized comment is ready");
    expect(body.summary).toContain("No comments are waiting for review. 1 survey response is waiting for review.");
    expect(body.summary).toContain("Every comment a report can include has a category.");
  });

  it("names only the reportable uncategorized items in the packet summary", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ reportId: "report-open" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<EngagementReportCreateButton {...sharedCampaignProps} counts={{ ...sharedCampaignProps.counts, uncategorizedItems: 3, uncategorizedItemsNeedingCategory: 2, totalItems: 4 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Create handoff report" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.summary).toContain("survey responses waiting for review was unavailable");
    expect(body.summary).toContain("2 comments still need a category.");
  });

  it("withholds creation when the selected project leaves the refreshed coverage set", () => {
    const { rerender } = render(<EngagementReportCreateButton {...sharedCampaignProps} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Project receiving this report" }), { target: { value: "covered" } });
    rerender(<EngagementReportCreateButton {...sharedCampaignProps} coveredProjects={[sharedCampaignProps.coveredProjects[0]]} />);
    expect(screen.getByRole("button", { name: "Create handoff report" })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("no longer covered");
  });

  it("uses a newly linked project after a standalone campaign refresh", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ reportId: "newly-linked" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<EngagementReportCreateButton {...sharedCampaignProps} campaign={{ ...sharedCampaignProps.campaign, project_id: null }} coveredProjects={[]} />);
    expect(screen.getByText(/This campaign has no linked project/)).toBeInTheDocument();
    rerender(<EngagementReportCreateButton {...sharedCampaignProps} coveredProjects={[sharedCampaignProps.coveredProjects[0]]} />);
    expect(screen.queryByText(/This campaign has no linked project/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create handoff report" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const body = JSON.parse(String(fetchMock.mock.calls[0][1].body));
    expect(body.projectId).toBe("lead");
    expect(body.engagementCampaignId).toBeUndefined();
    expect(body.sections.map((section: { sectionKey: string }) => section.sectionKey)).toContain("project_overview");
  });

  it("preserves an explicit covered-project choice when the lead changes", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ reportId: "chosen" }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<EngagementReportCreateButton {...sharedCampaignProps} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Project receiving this report" }), { target: { value: "covered" } });
    rerender(<EngagementReportCreateButton {...sharedCampaignProps} campaign={{ ...sharedCampaignProps.campaign, project_id: "new-lead" }} coveredProjects={[{ id: "new-lead", name: "New lead" }, ...sharedCampaignProps.coveredProjects]} />);
    expect(screen.getByRole("combobox", { name: "Project receiving this report" })).toHaveValue("covered");
    fireEvent.click(screen.getByRole("button", { name: "Create handoff report" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).projectId).toBe("covered");
  });

  it("shows the frozen handoff snapshot that will be captured", () => {
    render(
      <EngagementReportCreateButton
        campaign={{
          id: "campaign-1",
          title: "Downtown listening campaign",
          summary: "Collect downtown safety feedback.",
          status: "active",
          engagement_type: "comment_collection",
          project_id: "project-1",
          created_at: "2026-03-01T00:00:00.000Z",
          updated_at: "2026-03-28T18:30:00.000Z",
        }}
        counts={{
          moderationQueue: {
            actionableCount: 3,
            readyForHandoffCount: 11,
          },
          uncategorizedItems: 2,
          uncategorizedItemsNeedingCategory: 2,
          totalItems: 18,
        }}
      />
    );

    expect(screen.getByText("What this creates")).toBeInTheDocument();
    expect(
      screen.getByText("A project status report that keeps a copy of this campaign's counts as they are now.")
    ).toBeInTheDocument();
    expect(
      screen.getByText("11 ready for a report • 18 total comments • 3 to review • 2 uncategorized")
    ).toBeInTheDocument();
  });

  it("shows existing report guidance when a linked packet already needs attention", () => {
    render(
      <EngagementReportCreateButton
        campaign={{
          id: "campaign-1",
          title: "Downtown listening campaign",
          summary: "Collect downtown safety feedback.",
          status: "active",
          engagement_type: "comment_collection",
          project_id: "project-1",
          created_at: "2026-03-01T00:00:00.000Z",
          updated_at: "2026-03-28T18:30:00.000Z",
        }}
        counts={{
          moderationQueue: {
            actionableCount: 3,
            readyForHandoffCount: 11,
          },
          uncategorizedItems: 2,
          uncategorizedItemsNeedingCategory: 2,
          totalItems: 18,
        }}
        existingReportGuidance={{
          reportCount: 2,
          packetAttentionCount: 1,
          recommendedReportId: "report-77",
          recommendedReportTitle: "Downtown Safety Packet",
          recommendedAction: "Next action: open this report and regenerate the packet.",
          recommendedDetail: "The packet predates the latest campaign changes.",
        }}
      />
    );

    expect(screen.getByText(/This project already has 2 report records\./i)).toBeInTheDocument();
    expect(screen.getByText(/The packet predates the latest campaign changes\./i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Downtown Safety Packet/i })).toHaveAttribute(
      "href",
      "/reports/report-77"
    );
  });

  it("targets the campaign itself when no project is linked", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ reportId: "report-456" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <EngagementReportCreateButton
        campaign={{
          id: "campaign-standalone",
          title: "Countywide listening tour",
          summary: "Standalone campaign without a project.",
          status: "active",
          engagement_type: "comment_collection",
          project_id: null,
          created_at: "2026-03-01T00:00:00.000Z",
          updated_at: "2026-03-28T18:30:00.000Z",
        }}
        counts={{
          moderationQueue: {
            actionableCount: 1,
            readyForHandoffCount: 5,
          },
          uncategorizedItems: 0,
          uncategorizedItemsNeedingCategory: 0,
          totalItems: 9,
        }}
      />
    );

    expect(
      screen.getByText(/An engagement report.*This campaign has no linked project\./i)
    ).toBeInTheDocument();

    const button = screen.getByRole("button", { name: /create handoff report/i });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const request = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(request[1]?.body)) as {
      projectId?: string;
      engagementCampaignId?: string;
      reportType?: string;
      sections: Array<{ sectionKey: string }>;
    };

    expect(body.engagementCampaignId).toBe("campaign-standalone");
    expect(body.projectId).toBeUndefined();
    expect(body.reportType).toBe("project_status");
    expect(body.sections.map((section) => section.sectionKey)).not.toContain("project_overview");

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/reports/report-456");
    });
  });

  it("submits seeded provenance when creating the handoff report", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ reportId: "report-123" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <EngagementReportCreateButton
        campaign={{
          id: "campaign-1",
          title: "Downtown listening campaign",
          summary: "Collect downtown safety feedback.",
          status: "active",
          engagement_type: "comment_collection",
          project_id: "project-1",
          created_at: "2026-03-01T00:00:00.000Z",
          updated_at: "2026-03-28T18:30:00.000Z",
        }}
        counts={{
          moderationQueue: {
            actionableCount: 3,
            readyForHandoffCount: 11,
          },
          uncategorizedItems: 2,
          uncategorizedItemsNeedingCategory: 2,
          totalItems: 18,
        }}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /create handoff report/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const request = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(request[0]).toBe("/api/reports");
    expect(request[1]?.method).toBe("POST");

    const body = JSON.parse(String(request[1]?.body)) as {
      sections: Array<{ sectionKey: string; configJson?: { provenance?: { origin?: string; counts?: { readyForHandoffCount?: number } } } }>;
    };

    expect(body.sections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sectionKey: "status_snapshot",
          configJson: expect.objectContaining({
            provenance: expect.objectContaining({
              origin: "engagement_campaign_handoff",
              counts: expect.objectContaining({
                readyForHandoffCount: 11,
              }),
            }),
          }),
        }),
      ])
    );

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/reports/report-123");
      expect(refreshMock).toHaveBeenCalled();
    });
  });
});
