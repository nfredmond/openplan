import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ProjectRtpLinker } from "@/components/projects/project-rtp-linker";
import { RtpPriorityScoreEditor } from "@/components/projects/rtp-priority-score-editor";
import { resolveRtpPriorityCriteria } from "@/lib/rtp/priority-frameworks";
import { US_CA_RTP_PRIORITY_FRAMEWORK } from "@/lib/rtp/frameworks/us-ca";

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

type LinkerProps = Parameters<typeof ProjectRtpLinker>[0];
type EditorProps = Parameters<typeof RtpPriorityScoreEditor>[0];
const CRITERIA = resolveRtpPriorityCriteria(US_CA_RTP_PRIORITY_FRAMEWORK);
const CYCLE: LinkerProps["availableCycles"][number] = {
  id: "cycle-1",
  title: "2050 Regional Transportation Plan",
  status: "draft",
  geographyLabel: "Sacramento region",
  horizonStartYear: 2026,
  horizonEndYear: 2050,
};
const AVAILABLE_CYCLE = { ...CYCLE, id: "cycle-2", title: "2055 Regional Transportation Plan" };
const LINK: LinkerProps["existingLinks"][number] = {
  ...CYCLE,
  id: "link-1",
  rtpCycleId: CYCLE.id,
  portfolioRole: "constrained",
  priorityRationale: "Closes the gap between the school and transit stop.",
  priorityScores: { safety: 2 },
  evidenceModelRunId: "run-1",
  modelingEvidence: {
    runId: "run-1",
    runTitle: "Corridor screening run",
    residentVmtPerCapita: 12.5,
    vmtPerCapita: null,
    ghgTonsPerYear: 240,
    ghgKgPerCapitaDay: null,
    hasVmt: true,
    hasGhg: true,
    kpiReadFailed: false,
  },
  evidenceRunDisclosure: {
    engineKey: "aequilibrae",
    status: "failed",
    claimStatus: "screening_grade",
    claimReadFailed: false,
    runReadFailed: false,
  },
  estimatedCost: 1200000,
  costBasisYear: 2026,
  horizonBandId: "band-1",
  horizonBands: [{ id: "band-1", label: "Near term", startYear: 2026, endYear: 2030 }],
};
const PROPS: LinkerProps = {
  projectId: "project-1",
  availableCycles: [CYCLE, AVAILABLE_CYCLE],
  existingLinks: [LINK],
  availableRuns: [{
    id: "run-2",
    title: "Alternative screening run",
    engineKey: "aequilibrae",
    status: "succeeded",
    claimStatus: "screening_grade",
    claimReadFailed: false,
  }],
  safetyEvidence: {
    ingestId: "ingest-1",
    sourceLabel: "State crash records",
    years: [2024, 2025],
    fatalCount: 1,
    severeInjuryCount: 2,
    ksi: 3,
    seriousInjuryAbsence: null,
    unclassifiedCount: 0,
    countedTotal: 10,
    reportedTotal: 12,
    vulnerableRoadUsers: 4,
    citationText: "State crash records, 2024–2025. Source ingest ingest-1.",
    warnings: ["Two reported crashes could not be mapped."],
    narrativeCaveat: "Observed collisions are not a forecast of project benefits.",
  },
  criteria: CRITERIA,
  canWrite: false,
};
const EDITOR_PROPS: EditorProps = {
  projectId: PROPS.projectId,
  linkId: LINK.id,
  initialScores: LINK.priorityScores,
  availableRuns: PROPS.availableRuns,
  initialEvidenceRunId: LINK.evidenceModelRunId,
  modelingEvidence: LINK.modelingEvidence,
  evidenceRunDisclosure: LINK.evidenceRunDisclosure,
  safetyEvidence: PROPS.safetyEvidence,
  criteria: CRITERIA,
  canWrite: false,
};
const fetchMock = vi.fn();

beforeEach(() => {
  refresh.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function openScoring() {
  const toggle = screen.getByRole("button", { name: /Priority scoring/ });
  expect(toggle).toHaveAttribute("type", "button");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
}

function expectNoWriteControls(container: HTMLElement) {
  expect(screen.queryByRole("button", { name: /Attach RTP cycle|Remove|Save priority scores|Edit cost|Add cost|Save cost/ })).not.toBeInTheDocument();
  expect(container.querySelector("form, select, input, textarea")).toBeNull();
}

describe("ProjectRtpLinker plan editing access", () => {
  it.each([false, true])("shows an empty project without write controls for a reader with available cycles: %s", (hasCycles) => {
    const { container } = render(<ProjectRtpLinker {...PROPS} availableCycles={hasCycles ? [CYCLE] : []} existingLinks={[]} />);
    expect(screen.getByText("No RTP cycles linked yet.")).toBeInTheDocument();
    // The project page says once that access is read-only.
    expect(screen.queryByText(/editing access/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "RTP cycles" })).toHaveAttribute("href", "/rtp");
    expect(screen.queryByText(/already linked to this project/)).not.toBeInTheDocument();
    if (!hasCycles) expect(screen.getByText(/This workspace has no RTP cycles yet/)).toBeInTheDocument();
    expectNoWriteControls(container);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps saved roles, scores, policy bases, evidence, caveats and costs visible to readers", () => {
    const { container } = render(<ProjectRtpLinker {...PROPS} />);
    expect(screen.getByRole("heading", { name: "RTP cycle assignments" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: CYCLE.title })).toBeInTheDocument();
    expect(screen.getByText("Constrained")).toBeInTheDocument();
    expect(screen.getByText("11/100 · Partial score")).toHaveAttribute("data-tone", "neutral");
    expect(screen.getByText(/Recorded ratings cover 1 of 8/)).toHaveTextContent("Unrated criteria remain unassessed and contribute no points.");
    expect(screen.queryByText(/lower.priority project/i)).toBeNull();
    expect(screen.getByText(LINK.priorityRationale!)).not.toHaveClass("line-clamp-3");
    expect(screen.getByText("Sacramento region")).toBeInTheDocument();
    expect(screen.getByText("2026–2050")).toBeInTheDocument();
    expect(screen.getByText("$1,200,000")).toBeInTheDocument();
    expect(screen.getByText(/in 2026 dollars.*Near term/)).toBeInTheDocument();
    openScoring();
    expect(screen.getByText(/Representative model run.*Corridor screening run/)).toBeInTheDocument();
    expect(screen.queryByText(/You can keep this citation/)).not.toBeInTheDocument();
    expect(screen.getAllByText("Unrated")).toHaveLength(3);
    expect(screen.getByText(/resident VMT\/capita 12.5.*GHG 240.*screening-grade/)).toBeInTheDocument();
    expect(screen.getByText(/Fast Screening · Failed · Screening-grade/)).toBeInTheDocument();
    expect(screen.getByText(/This cited run failed/)).toBeInTheDocument();
    expect(screen.getByText(/3 fatal or serious-injury crashes.*10 collisions mapped/)).toBeInTheDocument();
    expect(screen.getByText(PROPS.safetyEvidence!.citationText)).toBeInTheDocument();
    expect(screen.getByText("Two reported crashes could not be mapped.")).toBeInTheDocument();
    expect(screen.getByText(/inform this rating\. They do not set it/)).toBeInTheDocument();
    const safetyRow = screen.getByText("Improves safety").closest("li")!;
    expect(within(safetyRow).getByText("Saved rating · Moderate")).toBeInTheDocument();
    expect(within(safetyRow).getByText(/23 CFR/)).toBeInTheDocument();
    expectNoWriteControls(container);
    fireEvent.click(screen.getByRole("button", { name: /Priority scoring/ }));
    expect(screen.getByRole("button", { name: /Priority scoring/ })).toHaveAttribute("aria-expanded", "false");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps missing evidence and unpriced cost distinct from zero for a reader", () => {
    const link = { ...LINK, priorityScores: {}, estimatedCost: null, costBasisYear: null, horizonBandId: null, evidenceModelRunId: null, modelingEvidence: null, evidenceRunDisclosure: null };
    const { container } = render(<ProjectRtpLinker {...PROPS} existingLinks={[link]} safetyEvidence={null} />);
    expect(screen.getByText(/No cost recorded for this plan/)).toBeInTheDocument();
    expect(screen.queryByText("$0")).not.toBeInTheDocument();
    openScoring();
    expect(screen.getByText(/No run cited/)).toBeInTheDocument();
    expect(screen.getByText("Unscored")).toBeInTheDocument();
    expect(screen.queryByText(/0\/100/)).not.toBeInTheDocument();
    expect(screen.getAllByText("Unrated")).toHaveLength(4);
    expect(screen.getByText(/No crash records are linked to this project/)).toBeInTheDocument();
    expect(screen.getAllByText("No saved rating")).toHaveLength(CRITERIA.length);
    expectNoWriteControls(container);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("preserves the project on the safety link and separates an unreadable request from an empty history", () => {
    const { container } = render(
      <ProjectRtpLinker {...PROPS} projectId="p1 / two" safetyEvidence={null} safetyNotice="Crash records could not be verified." />
    );
    openScoring();
    expect(screen.getByText(/Crash records could not be verified/)).toBeVisible();
    expect(screen.queryByText(/No crash records are linked/)).toBeNull();
    expect(screen.getByText(/with this project’s workspace selected/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Open Safety" })).toHaveAttribute("href", "/safety?projectId=p1%20%2F%20two");
    expectNoWriteControls(container);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("identifies older evidence beside the citation and retains its warnings", () => {
    render(<ProjectRtpLinker {...PROPS} safetyNotice="These records come from the last completed request." />);
    openScoring();
    const row = within(screen.getByText("Improves safety").closest("li")!);
    expect(row.getByText(/last completed request/)).toBeVisible();
    expect(row.getByText(PROPS.safetyEvidence!.citationText)).toBeVisible();
    expect(row.getByText("Two reported crashes could not be mapped.")).toBeVisible();
    expect(row.queryByText(/No crash records are linked/)).toBeNull();
  });

  it("keeps a saved citation with an unreadable title distinct from a missing citation", () => {
    const link = { ...LINK, modelingEvidence: null };
    const { container } = render(<ProjectRtpLinker {...PROPS} existingLinks={[link]} />);
    openScoring();
    expect(screen.getByText(/Cited run title unavailable/)).toBeInTheDocument();
    expect(screen.queryByText(/No run cited|run-1/)).not.toBeInTheDocument();
    expect(screen.getByText(/This cited run failed/)).toBeInTheDocument();
    expectNoWriteControls(container);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows a writer to attach a cycle with the selected role and rationale", async () => {
    render(<ProjectRtpLinker {...PROPS} existingLinks={[]} canWrite />);
    const attach = screen.getByRole("button", { name: "Attach RTP cycle" });
    expect(attach).toBeDisabled();
    fireEvent.change(screen.getByLabelText("RTP cycle"), { target: { value: CYCLE.id } });
    fireEvent.change(screen.getByLabelText("Portfolio role"), { target: { value: "illustrative" } });
    fireEvent.change(screen.getByLabelText(/Prioritization rationale/), { target: { value: "Pending a funding source." } });
    expect(attach).toBeEnabled();
    fireEvent.click(attach);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/projects/project-1/rtp-links", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rtpCycleId: CYCLE.id, portfolioRole: "illustrative", priorityRationale: "Pending a funding source." }),
    });
  });

  it("allows a writer to remove an existing link", async () => {
    render(<ProjectRtpLinker {...PROPS} canWrite />);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/projects/project-1/rtp-links", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ linkId: LINK.id }),
    });
  });

  it("allows a writer to save priority ratings and change the cited run", async () => {
    render(<ProjectRtpLinker {...PROPS} canWrite />);
    openScoring();
    const save = screen.getByRole("button", { name: "Save priority scores" });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Rate: Improves safety"), { target: { value: "3" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/projects/project-1/rtp-links", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ linkId: LINK.id, priorityScores: { safety: 3 } }),
    });
    fireEvent.change(screen.getByLabelText(/Representative model run/), { target: { value: "run-2" } });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2));
    expect(fetchMock).toHaveBeenNthCalledWith(2, "/api/projects/project-1/rtp-links", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ linkId: LINK.id, evidenceModelRunId: "run-2" }),
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("sends only the rating that was changed, and shows a colleague's once saved", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ link: { priority_scores: { vmt_reduction: 3 } } }), { status: 200 }));
    render(<ProjectRtpLinker {...PROPS} existingLinks={[{ ...LINK, priorityScores: { safety: 2, vmt_reduction: 1 } }]} canWrite />);
    openScoring();
    fireEvent.change(screen.getByLabelText("Rate: Improves safety"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save priority scores" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ linkId: LINK.id, priorityScores: { safety: 0 } });
    expect(screen.getByLabelText("Rate: Reduces VMT")).toHaveValue("3");
    expect(screen.getByRole("button", { name: "Save priority scores" })).toBeDisabled();
  });

  it("allows a writer to save cost, basis year and plan period", async () => {
    render(<ProjectRtpLinker {...PROPS} canWrite />);
    fireEvent.click(screen.getByRole("button", { name: "Edit cost" }));
    fireEvent.change(screen.getByLabelText("Programmed cost in this plan"), { target: { value: "1500000" } });
    fireEvent.change(screen.getByLabelText("Cost is in dollars of year"), { target: { value: "2027" } });
    expect(screen.getByLabelText("Period of the plan that pays for it")).toHaveValue("band-1");
    fireEvent.click(screen.getByRole("button", { name: "Save cost" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/api/projects/project-1/rtp-links", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ linkId: LINK.id, estimatedCost: 1500000, costBasisYear: 2027 }),
    });
  });

  it("removes every write control when a writer becomes a reader with editors open", () => {
    const { container, rerender } = render(<ProjectRtpLinker {...PROPS} canWrite />);
    openScoring();
    fireEvent.change(screen.getByLabelText("Rate: Improves safety"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit cost" }));
    fireEvent.change(screen.getByLabelText("Programmed cost in this plan"), { target: { value: "999" } });
    fireEvent.change(screen.getByLabelText("RTP cycle"), { target: { value: AVAILABLE_CYCLE.id } });
    rerender(<ProjectRtpLinker {...PROPS} canWrite={false} />);
    expectNoWriteControls(container);
    const safetyRow = screen.getByText("Improves safety").closest("li")!;
    expect(within(safetyRow).getByText("Saved rating · Moderate")).toBeInTheDocument();
    expect(screen.getByText("$1,200,000")).toBeInTheDocument();
    expect(screen.getByText(/Representative model run.*Corridor screening run/)).toBeInTheDocument();
    expect(screen.getByText(/This cited run failed/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Priority scoring/ }));
    fireEvent.click(screen.getByRole("button", { name: /Priority scoring/ }));
    expectNoWriteControls(container);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("puts the plan's cost control at the address the plan page links to", () => {
    const { container } = render(<ProjectRtpLinker {...PROPS} canWrite />);
    const target = container.querySelector<HTMLElement>("#project-rtp-cost-link-1")!;
    expect(within(target).getByRole("button", { name: "Edit cost" })).toBeInTheDocument();
  });

  it("restores writer controls when a reader receives plan editing access", () => {
    const { rerender } = render(<ProjectRtpLinker {...PROPS} />);
    openScoring();
    rerender(<ProjectRtpLinker {...PROPS} canWrite />);
    expect(screen.getByRole("button", { name: "Attach RTP cycle" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
    expect(screen.getByLabelText("Rate: Improves safety")).toHaveValue("2");
    expect(screen.getByLabelText(/Representative model run/)).toHaveValue("run-1");
    expect(screen.getByRole("button", { name: "Save priority scores" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Edit cost" })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("RtpPriorityScoreEditor access when reused", () => {
  it("shows saved scores and citation after direct editor permission changes without making calls", () => {
    const { container, rerender } = render(<RtpPriorityScoreEditor {...EDITOR_PROPS} canWrite />);
    openScoring();
    const savedSummary = screen.getByText(/\/100 ·/).textContent;
    fireEvent.change(screen.getByLabelText("Rate: Improves safety"), { target: { value: "3" } });
    expect(screen.getByText(/\/100 ·/).textContent).not.toBe(savedSummary);
    rerender(<RtpPriorityScoreEditor {...EDITOR_PROPS} canWrite={false} />);
    expect(screen.getByText(/\/100 ·/)).toHaveTextContent(savedSummary!);
    expect(screen.getByText(/Representative model run.*Corridor screening run/)).toBeInTheDocument();
    expect(screen.getByText("Saved rating · Moderate")).toBeInTheDocument();
    expectNoWriteControls(container);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
