import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushMock = vi.fn();
const refreshMock = vi.fn();
const createRtpPacketRecordMock = vi.fn();
const generateReportArtifactMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: pushMock,
    refresh: refreshMock,
  }),
}));

vi.mock("@/lib/reports/client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/reports/client")>("@/lib/reports/client");

  return {
    ...actual,
    createRtpPacketRecord: (...args: unknown[]) => createRtpPacketRecordMock(...args),
    generateReportArtifact: (...args: unknown[]) => generateReportArtifactMock(...args),
  };
});

import { RtpReportCreator } from "@/components/rtp/rtp-report-creator";
import { RtpBoardPacketsUpdate } from "@/components/rtp/rtp-board-packets-update";
import { RtpRegistryPacketRowAction } from "@/components/rtp/rtp-registry-packet-row-action";
import { RTP_PACKET_NEEDS_SECTION } from "@/lib/reports/catalog";
import { buildAssistantOperations } from "@/lib/assistant/operations";
import type { RtpAssistantContext, RtpRegistryAssistantContext } from "@/lib/assistant/context";

const EMPTY_OPERATIONS_SUMMARY = {
  posture: "stable",
  headline: "No active command",
  detail: "No active command",
  counts: {
    projects: 0,
    activeProjects: 0,
    plans: 0,
    plansNeedingSetup: 0,
    programs: 0,
    activePrograms: 0,
    reports: 0,
    reportRefreshRecommended: 0,
    reportNoPacket: 0,
    reportPacketCurrent: 0,
    rtpFundingReviewPackets: 0,
    comparisonBackedReports: 0,
    fundingOpportunities: 0,
    openFundingOpportunities: 0,
    closingSoonFundingOpportunities: 0,
    overdueDecisionFundingOpportunities: 0,
    projectFundingNeedAnchorProjects: 0,
    projectFundingSourcingProjects: 0,
    projectFundingDecisionProjects: 0,
    projectFundingAwardRecordProjects: 0,
    projectFundingReimbursementStartProjects: 0,
    projectFundingReimbursementActiveProjects: 0,
    projectFundingGapProjects: 0,
    queueDepth: 0,
    aerialMissions: 0,
    aerialActiveMissions: 0,
    aerialReadyPackages: 0,
  },
  nextCommand: null,
  commandQueue: [],
  fullCommandQueue: [],
} satisfies RtpAssistantContext["operationsSummary"];

describe("RTP quick-create modeling evidence binding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createRtpPacketRecordMock.mockResolvedValue({
      reportId: "report-1",
      warningCount: 0,
    });
    generateReportArtifactMock.mockResolvedValue({ warningCount: 0 });
    refreshMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lets the public review action grow to a second line", () => {
    render(<RtpReportCreator rtpCycleId="cycle" defaultTitle="Packet" cycleStatus="public_review" />);
    expect(screen.getByRole("button", { name: /public review packet/i })).toHaveClass("max-w-full", "whitespace-normal", "h-auto");
  });

  it("binds the RTP detail quick-create button to the default modeling county run", async () => {
    render(
      <RtpReportCreator
        rtpCycleId="rtp-1"
        defaultTitle="Nevada County RTP 2050 Board / Binder"
        cycleStatus="draft"
        modelingCountyRunId="county-run-1"
      />
    );

    expect(screen.getByText(/It includes the county modeling results/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Create and generate draft packet/i }));

    await waitFor(() => {
      expect(createRtpPacketRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          rtpCycleId: "rtp-1",
          title: "Nevada County RTP 2050 Board / Binder",
          modelingCountyRunId: "county-run-1",
          generateAfterCreate: true,
        })
      );
    });
    expect(pushMock).toHaveBeenCalledWith("/reports/report-1");
    expect(refreshMock).toHaveBeenCalled();
  });

  it("makes missing packets with modeling evidence, updates old ones, and says what it did", async () => {
    render(
      <RtpBoardPacketsUpdate
        missingCycleIds={["rtp-1"]}
        resetCycleIds={[]}
        makeReportIds={["report-2"]}
        updateReportIds={["report-3"]}
        modelingCountyRunId="county-run-1"
      />
    );
    expect(screen.getByText("2 board packets not made yet. 1 board packet out of date.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /\d+ board packets?$/ }));

    expect(await screen.findByText("Made 2 board packets. Updated 1 board packet.")).toBeInTheDocument();
    expect(createRtpPacketRecordMock).toHaveBeenCalledExactlyOnceWith({
      rtpCycleId: "rtp-1",
      modelingCountyRunId: "county-run-1",
    });
    expect(generateReportArtifactMock.mock.calls.map(([id]) => id)).toEqual(["report-2", "report-1", "report-3"]);
  });

  it("says how far it got when one fails, and refreshes so a second try does not repeat the finished ones", async () => {
    generateReportArtifactMock
      .mockResolvedValueOnce({ warningCount: 0 })
      .mockRejectedValueOnce(new Error("Failed to generate report artifact"));
    // The refreshed list has not arrived yet.
    let finishRefresh = () => {};
    refreshMock.mockReturnValue(new Promise<void>((resolve) => { finishRefresh = resolve; }));
    render(
      <RtpBoardPacketsUpdate
        missingCycleIds={[]}
        resetCycleIds={[]}
        makeReportIds={[]}
        updateReportIds={["report-1", "report-2"]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /\d+ board packets?$/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Stopped after 1 of 2. Try again to finish the rest."
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("artifact");
    expect(refreshMock).toHaveBeenCalled();
    expect(screen.getByRole("button")).toBeDisabled();
    finishRefresh();
    await waitFor(() => expect(screen.getByRole("button", { name: /board packets?$/ })).toBeEnabled());
  });

  it("resets changed layouts once, before it makes any file", async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <RtpBoardPacketsUpdate
        missingCycleIds={[]}
        resetCycleIds={["rtp-1", "rtp-2"]}
        makeReportIds={[]}
        updateReportIds={["report-1", "report-2"]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /\d+ board packets?$/ }));
    expect(await screen.findByText("Updated 2 board packets.")).toBeInTheDocument();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect([url, init.method, JSON.parse(String(init.body))]).toEqual([
      "/api/rtp-cycles/packet-presets", "POST", { cycleIds: ["rtp-1", "rtp-2"] },
    ]);
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(generateReportArtifactMock.mock.invocationCallOrder[0]);
  });

  it("makes no file when a layout could not be reset", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
    render(
      <RtpBoardPacketsUpdate missingCycleIds={[]} resetCycleIds={["rtp-1"]} makeReportIds={[]} updateReportIds={["report-1", "report-2"]} />
    );

    fireEvent.click(screen.getByRole("button", { name: /\d+ board packets?$/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Stopped after 0 of 2.");
    expect(generateReportArtifactMock).not.toHaveBeenCalled();
  });

  it("reloads the row when its packet was started but not finished, so a second try cannot start another", async () => {
    createRtpPacketRecordMock.mockRejectedValueOnce(new Error("Failed to generate report artifact"));
    let finishRefresh = () => {};
    refreshMock.mockReturnValue(new Promise<void>((resolve) => { finishRefresh = resolve; }));
    render(<RtpRegistryPacketRowAction cycleId="rtp-1" reportId={null} packetAttention="missing" />);

    fireEvent.click(screen.getByRole("button", { name: "Make board packet" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The board packet was not finished. Try again.");
    expect(refreshMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button")).toBeDisabled();
    finishRefresh();
    await waitFor(() => expect(screen.getByRole("button")).toBeEnabled());
  });

  it("asks for a section on the row when the packet has none turned on", async () => {
    generateReportArtifactMock.mockRejectedValueOnce(new Error(RTP_PACKET_NEEDS_SECTION));
    render(<RtpRegistryPacketRowAction cycleId="rtp-1" reportId="report-1" packetAttention="generate" />);
    fireEvent.click(screen.getByRole("button", { name: "Make board packet" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Turn on at least one section to make this packet\.$/);
  });

  it("goes on past a packet with no section turned on, and says how many need one", async () => {
    generateReportArtifactMock.mockRejectedValueOnce(new Error(RTP_PACKET_NEEDS_SECTION));
    render(<RtpBoardPacketsUpdate missingCycleIds={[]} resetCycleIds={[]} makeReportIds={["report-1", "report-2"]} updateReportIds={["report-3"]} />);
    fireEvent.click(screen.getByRole("button", { name: /\d+ board packets?$/ }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("1 board packet not made. Open it and turn on at least one section.");
    expect(alert).toHaveTextContent("Made 1 board packet. Updated 1 board packet.");
    expect(generateReportArtifactMock.mock.calls.map(([id]) => id)).toEqual(["report-1", "report-2", "report-3"]);
  });

  it("warns before a changed layout goes back to the standard one, and stays away for a single packet", () => {
    const { rerender, container } = render(
      <RtpBoardPacketsUpdate
        missingCycleIds={[]}
        resetCycleIds={["rtp-1"]}
        makeReportIds={[]}
        updateReportIds={["report-1", "report-2"]}
      />
    );
    expect(screen.getByText(/1 will go back to the standard layout/)).toBeInTheDocument();

    rerender(
      <RtpBoardPacketsUpdate missingCycleIds={["rtp-1"]} resetCycleIds={[]} makeReportIds={[]} updateReportIds={[]} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("passes modeling evidence through row-level missing-packet creation", async () => {
    render(
      <RtpRegistryPacketRowAction
        cycleId="rtp-1"
        reportId={null}
        packetAttention="missing"
        modelingCountyRunId="county-run-1"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Make board packet" }));

    await waitFor(() => {
      expect(createRtpPacketRecordMock).toHaveBeenCalledWith(
        expect.objectContaining({
          rtpCycleId: "rtp-1",
          modelingCountyRunId: "county-run-1",
          generateAfterCreate: true,
        })
      );
    });
  });

  it("passes modeling evidence through the RTP cycle assistant create action", () => {
    const links = buildAssistantOperations({
      kind: "rtp_cycle",
      workspace: { id: "workspace-1", name: "OpenPlan QA", plan: "pilot", role: "owner" },
      defaultModelingCountyRunId: "county-run-1",
      rtpCycle: {
        id: "rtp-1",
        title: "Nevada County RTP 2050",
        summary: null,
        status: "draft",
        geographyLabel: "Nevada County",
        horizonStartYear: 2025,
        horizonEndYear: 2050,
        adoptionTargetDate: null,
        publicReviewOpenAt: null,
        publicReviewCloseAt: null,
        updatedAt: "2026-04-24T00:00:00.000Z",
      },
      readiness: { label: "In progress", reason: "", tone: "warning", ready: false, readyCheckCount: 0, totalCheckCount: 0, missingCheckLabels: [], nextSteps: [], checks: [] },
      workflow: { label: "Setup", stageLabel: "Setup", detail: "", tone: "warning", actionItems: [] },
      counts: {
        chapters: 0,
        readyForReviewChapters: 0,
        completeChapters: 0,
        linkedProjects: 0,
        engagementCampaigns: 0,
        packetReports: 0,
      },
      packetSummary: {
        linkedReportCount: 0,
        noPacketCount: 1,
        refreshRecommendedCount: 0,
        recommendedReport: null,
      },
      operationsSummary: EMPTY_OPERATIONS_SUMMARY,
    } as RtpAssistantContext);

    expect(links.find((link) => link.id === "rtp-create-first-packet")?.executeAction).toMatchObject({
      kind: "create_rtp_packet_record",
      rtpCycleId: "rtp-1",
      modelingCountyRunId: "county-run-1",
      generateAfterCreate: true,
    });
  });

  it("passes modeling evidence through the RTP registry assistant create action", () => {
    const links = buildAssistantOperations({
      kind: "rtp_registry",
      workspace: { id: "workspace-1", name: "OpenPlan QA", plan: "pilot", role: "owner" },
      defaultModelingCountyRunId: "county-run-1",
      counts: {
        cycles: 1,
        draftCycles: 1,
        publicReviewCycles: 0,
        adoptedCycles: 0,
        archivedCycles: 0,
        packetReports: 0,
        noPacketCount: 1,
        refreshRecommendedCount: 0,
      },
      recommendedCycle: {
        id: "rtp-1",
        title: "Nevada County RTP 2050",
        status: "draft",
        packetFreshnessLabel: "No packet",
        packetReportCount: 0,
        updatedAt: "2026-04-24T00:00:00.000Z",
      },
      operationsSummary: EMPTY_OPERATIONS_SUMMARY,
    } as RtpRegistryAssistantContext);

    expect(links.find((link) => link.id === "rtp-registry-create-first-packet")?.executeAction).toMatchObject({
      kind: "create_rtp_packet_record",
      rtpCycleId: "rtp-1",
      modelingCountyRunId: "county-run-1",
      generateAfterCreate: true,
    });
  });
});
