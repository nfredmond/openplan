import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ProjectSpineBoard } from "@/app/(app)/projects/[projectId]/_components/project-spine-board";
import { buildProjectSpineCrosslinkSummary, type ProjectSpineCrosslinkInput } from "@/lib/projects/project-spine-crosslinks";
import { buildProjectSpineReadinessRollup } from "@/lib/projects/spine-readiness";

const emptyInput: ProjectSpineCrosslinkInput = {
  projectId: "project-1",
  geography: {
    label: null,
    isDrawn: false,
    hasResolvableIdentity: false,
    workspaceFallbackLabel: null,
  },
  linkedRtpCycleCount: 0,
  reportRecordCount: 0,
  reportAttentionCount: 0,
  evidenceBackedReportCount: 0,
  comparisonBackedReportCount: 0,
  rtpLinks: {
    constrainedCount: 0,
    illustrativeCount: 0,
    candidateCount: 0,
  },
  scenarios: {
    scenarioSetCount: 0,
    activeScenarioSetCount: 0,
    baselineCount: 0,
    readyAlternativeCount: 0,
    attachedRunCount: 0,
  },
  funding: {
    hasTargetNeed: false,
    label: "Funding target missing",
    reason: "Add a funding need before treating the project as grant-ready.",
    awardCount: 0,
    opportunityCount: 0,
    reimbursementPacketCount: 0,
    unfundedAfterLikelyAmount: 0,
    awardRiskCount: 0,
  },
  engagement: {
    campaignCount: 0,
    label: "Not linked",
    itemCount: 0,
    handoffReadyCount: 0,
  },
  analysis: {
    recentRunCount: 0,
    comparisonBackedReportCount: 0,
  },
  safety: {
    ingestCount: 0,
    crashCount: 0,
    geocodedCount: 0,
    coverageLabel: null,
    sourceLabel: null,
  },
  aerial: {
    missionCount: 0,
    activeMissionCount: 0,
    readyPackageCount: 0,
    verificationReadiness: "none",
  },
};

const requiredCaveats = [
  "not adopted policy or board-ready evidence",
  "do not treat it as a validated forecast, legal finding, or autonomous prioritization decision",
  "not an award commitment, eligibility opinion, or reimbursement approval",
  "not a substitute for adopted outreach findings or public agency response records",
  "does not certify travel behavior forecasts or prioritization outcomes",
  "an adopted safety plan or an engineering study",
  "not a stamped survey, final engineering record, or autonomous verification",
] as const;

const selfServeSaasPattern = /\b(?:fully\s+)?self[- ]serve\b[^.\n;]*\bSaaS\b|\bSaaS\b[^.\n;]*\bself[- ]serve\b/i;
const autonomousPattern = /\b(?:autonomous|autonomously)\b/i;
const caveatContextPattern = /\b(?:not|no|non-autonomous|do not|does not|without|caveat|supervised|operator|human review|before reuse)\b/i;

function renderedText() {
  return document.body.textContent?.replace(/\s+/g, " ") ?? "";
}

function splitRenderedStatements(text: string) {
  return text
    .split(/[.;]/)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

function expectNoUnsupportedClaims(text: string) {
  expect(text, "Do not imply software entitlement").not.toMatch(selfServeSaasPattern);

  const autonomousStatements = splitRenderedStatements(text).filter((statement) => autonomousPattern.test(statement));
  for (const statement of autonomousStatements) {
    expect(
      caveatContextPattern.test(statement),
      `autonomous wording must stay in caveat/negation context: ${statement}`,
    ).toBe(true);
  }
}

function renderBoard(changes: Partial<ProjectSpineCrosslinkInput> = {}, governanceHoldCount = 0) {
  const input = { ...emptyInput, ...changes };
  const rollup = buildProjectSpineReadinessRollup({
    rtp: { count: input.linkedRtpCycleCount },
    reports: {
      count: input.reportRecordCount,
      refreshRecommendedCount: 0,
      noPacketCount: 0,
      governanceHoldCount,
      unassessedCount: input.unassessedReportCount,
      evidenceBackedCount: 0,
      comparisonBackedCount: 0,
    },
    grants: { count: 0 },
    engagement: { count: 0 },
    analysis: { count: 0, evidenceBackedReportCount: 0 },
    aerial: { count: 0, missionCount: 0, packageCount: 0, readyPackageCount: 0 },
    pendingSchema: { aerial: input.pendingSchema?.aerial_evidence },
    unreadable: { aerial: input.unreadable?.aerial_evidence },
  });
  render(<ProjectSpineBoard timeZone="UTC" summary={buildProjectSpineCrosslinkSummary(input)} rollup={rollup} />);
}

describe("Project Overview linked outputs", () => {
  it("shows the next action for empty links and points first to the missing RTP cycle", () => {
    renderBoard();
    expect(screen.getByText("Nothing linked yet")).toBeInTheDocument();
    expect(screen.getByText(/No project outputs are linked yet/i)).toBeInTheDocument();
    expect(screen.getByText(/Each row names the first step to prepare/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Attach this project to the right RTP cycle/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText("No evidence yet").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not linked").length).toBeGreaterThan(0);
    expect(screen.queryByText(/^(Unavailable|Could not be read|Could not load|failed)$/)).toBeNull();
    const first = screen.getByText("First review").parentElement;
    expect(first).toHaveTextContent("RTP portfolio");
    expect(first).toHaveTextContent("Attach this project to the relevant RTP cycle");
    expect(document.querySelector("#project-spine-crosslinks #project-spine-readiness")).toContainElement(first);
    expect(screen.getByText("No aerial mission or evidence package is linked.")).toBeInTheDocument();
  });

  it("lets a long status wrap before the evidence explanation", () => {
    renderBoard();
    const status = screen.getByText("No aerial mission or evidence package is linked.")
      .parentElement!.previousElementSibling!.querySelector('[data-slot="badge"]');
    expect(status).toHaveTextContent("Missing/not linked");
    expect(status).toHaveClass("max-w-full", "whitespace-normal", "[overflow-wrap:anywhere]");
    expect(status).not.toHaveClass("whitespace-nowrap");
  });

  it("preserves the limits on using each output", () => {
    renderBoard();
    expect(screen.getAllByText(/^Limits\.$/i).length).toBeGreaterThanOrEqual(6);
    const text = renderedText();
    for (const caveat of requiredCaveats) {
      expect(text).toContain(caveat);
      const warnings = Array.from(document.querySelectorAll("#project-spine-crosslinks article p"));
      const visible = warnings.find((p) => p.textContent?.includes(caveat));
      expect(visible).toBeDefined();
      expect(visible?.closest("details, a, [hidden]")).toBeNull();
    }
    const sources = document.querySelectorAll("#project-spine-crosslinks article details");
    expect(sources.length).toBeGreaterThanOrEqual(7);
    for (const source of sources) {
      expect(source.closest("a")).toBeNull();
      expect(source.querySelector("summary")).toHaveTextContent(/for ./);
      expect(source).not.toHaveAttribute("open");
    }
    expectNoUnsupportedClaims(text);
  });

  it("shows setup instructions and the count for only the affected links", () => {
    renderBoard({ pendingSchema: { scenario_sets: true, aerial_evidence: true } });
    expect(screen.getByText("Not set up yet")).toBeInTheDocument();
    expect(screen.getByText("Some project records need setup")).toBeInTheDocument();
    expect(screen.getAllByText("Setup pending", { selector: ".module-record-stamp" })).toHaveLength(2);
    const summary = within(document.getElementById("project-spine-readiness")!);
    expect(summary.getByText(/Aerial evidence setup is pending/)).toBeInTheDocument();
    expect(screen.getAllByText("Setup needed", { selector: "summary" })).toHaveLength(2);
    expect(screen.getAllByText(/did not treat this as missing evidence/i)).toHaveLength(2);
    expect(screen.getAllByText(/Ask an administrator to finish scenario setup/i).length).toBeGreaterThan(0);
    expect(screen.getByText("Pending setup").parentElement).toHaveTextContent("2");
  });

  it("keeps the setup warning on each affected row and refuses unsupported claims", () => {
    renderBoard({ pendingSchema: {
      rtp_packets: true, scenario_sets: true, funding_profile: true,
      engagement_evidence: true, analysis_modeling: true, aerial_evidence: true,
    } });
    expect(screen.getAllByText("Setup pending", { selector: ".module-record-stamp" })).toHaveLength(6);
    expect(screen.getAllByText("Setup needed", { selector: "summary" })).toHaveLength(6);
    expect(screen.getAllByText(/Do not describe these records as empty or complete/i)).toHaveLength(6);
    expect(renderedText()).toContain("Setup is needed before these records can be described as empty");
    expectNoUnsupportedClaims(renderedText());
  });

  it("puts the report hold before missing links and asks for review", () => {
    renderBoard({ reportRecordCount: 1, reportAttentionCount: 1 }, 1);
    expect(screen.getByText("Packet review needed")).toBeInTheDocument();
    expect(screen.queryByText("Regeneration needed")).toBeNull();
    expect(renderedText()).toMatch(/1 packet needs refresh, generation, or governance review before reuse/i);
    expect(renderedText()).toMatch(/Refresh, generate, or clear the governance hold on the lead project report before citing it/i);
    expect(screen.getByText("At least one report packet has a governance hold to review.")).toBeInTheDocument();
    const first = screen.getByText("First review").parentElement;
    expect(first).toHaveTextContent("Report packets");
    expect(first).toHaveTextContent("1 governance hold.");
  });

  it("asks for evidence review before advising regeneration on an unassessed report", () => {
    renderBoard({ linkedRtpCycleCount: 1, reportRecordCount: 1, reportAttentionCount: 1, unassessedReportCount: 1 });
    expect(screen.getByText("Evidence needs review")).toBeInTheDocument();
    expect(renderedText()).toContain("1 report has unassessed evidence");
    expect(renderedText()).not.toMatch(/Regeneration needed|clear the governance hold on the lead project report/i);
  });

  it("keeps a failed aerial read ahead of a setup warning in the link and the freshness summary", () => {
    renderBoard({ unreadable: { aerial_evidence: true }, pendingSchema: { aerial_evidence: true } });
    expect(screen.getByRole("link", { name: /Aerial evidence.*Could not be read/i }).closest("article")).toHaveTextContent("Counts unavailable");
    const summary = within(document.getElementById("project-spine-readiness")!);
    expect(summary.getByText(/Aerial evidence could not be read, so whether it is linked remains unknown/)).toBeInTheDocument();
    expect(summary.getByText("Count unavailable")).toBeInTheDocument();
    expect(summary.queryByText(/No aerial mission|0 missions|setup is pending/)).toBeNull();
  });

  it("distinguishes a failed safety read from a confirmed empty scenario list", () => {
    renderBoard({ unreadable: { safety_evidence: true } });
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    expect(screen.getByText("Some project records could not be read")).toBeInTheDocument();
    const safety = within(screen.getByText("Could not be read").closest("article")!);
    expect(safety.getByText("Unavailable")).toBeInTheDocument();
    expect(safety.getByText("Read failed")).toBeInTheDocument();
    const detail = safety.getByText("These records could not be read, so nothing shown here is a count of what exists.");
    expect(detail.closest("details")).toBe(safety.getByText("Read failed").closest("details"));
    expect(detail.closest("details")).not.toBeNull();
    expect(safety.getByText(/Unreadable records are not evidence of an empty result/i)).toBeInTheDocument();
    expect(safety.queryByText(/Not linked|0 acquisitions|0 ingested/)).toBeNull();
    expect(safety.getByText(/Counts unavailable/i)).toBeInTheDocument();
    expect(screen.getByText("No scenario set").closest("article")).toHaveTextContent("0 scenario sets");
    expect(within(screen.getByRole("complementary")).getByText("Unreadable").parentElement).toHaveTextContent("1");
  });
});
