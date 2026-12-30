import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProjectStageGateBoard } from "@/components/projects/project-stage-gate-board";
import type { CitedRuns } from "@/lib/stage-gates/project-runs";
import { buildProjectStageGateSummary, type StageGateDecisionRow } from "@/lib/stage-gates/summary";

vi.mock("next/link", () => ({
  default: ({ href, prefetch, children }: { href: string; prefetch?: boolean; children: React.ReactNode }) =>
    <a href={href} data-prefetch={String(prefetch)}>{children}</a>,
}));

const refreshMock = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock }) }));

const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "44444444-4444-4444-8444-444444444444";

function renderBoard(
  options: Partial<Parameters<typeof buildProjectStageGateSummary>[1]> & { canRecordDecision?: boolean; decisions?: StageGateDecisionRow[]; citedRuns?: CitedRuns } = {}
) {
  const { canRecordDecision = true, decisions = [], citedRuns, ...summaryOptions } = options;
  // Pinned to the CA template: these assertions count its nine gates, and the
  // builder no longer has a registry-default fallback to lean on.
  return render(
    <ProjectStageGateBoard timeZone="UTC"
      stageGateSummary={buildProjectStageGateSummary(decisions, { templateId: "ca_stage_gates_v0_1", projectId: PROJECT_ID, ...summaryOptions })}
      workspaceId={WORKSPACE_ID}
      projectId={PROJECT_ID}
      runOptions={{ modelRunId: [{ id: "run", title: "Test run" }] }}
      canRecordDecision={canRecordDecision}
      citedRuns={citedRuns}
    />
  );
}

describe("the project review tells an unread log apart from an empty one", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("prints counts when the decision log loaded", () => {
    renderBoard();

    expect(screen.getAllByText("No decision recorded").length).toBeGreaterThan(0);
    // Nine template gates, none decided — a real finding, so a real number.
    expect(screen.getAllByText("9").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Gate decisions unavailable/i)).not.toBeInTheDocument();
    expect(screen.queryByText("—")).not.toBeInTheDocument();
  });

  it("waits for a click before visiting a model page that reconciles runs", () => {
    renderBoard({
      decisions: [{ gate_id: "G01_INITIATION_AUTHORIZATION", decision: "HOLD", rationale: "Review.",
        decided_at: "2026-12-29T00:00:00Z", project_id: PROJECT_ID, model_run_id: "run" }],
      citedRuns: { "modelRunId:run": { title: "Saved run", href: "/models/model?citedRunId=run" } },
    });
    for (const link of screen.getAllByText("Saved run")) expect(link).toHaveAttribute("data-prefetch", "false");
  });

  it("names and links the run the latest decision cites, on the card and in its evidence", () => {
    const decision = {
      gate_id: "G01_INITIATION_AUTHORIZATION", decision: "PASS", rationale: "Counts agree.",
      decided_at: "2026-12-29T00:00:00Z", project_id: PROJECT_ID, county_run_id: "county-1",
    };
    const older = { ...decision, decided_at: "2026-12-01T00:00:00Z", county_run_id: "county-0" };
    renderBoard({
      decisions: [decision, older],
      citedRuns: {
        "countyRunId:county-1": { title: "County check", href: "/county-runs/county-1" },
        "countyRunId:county-0": { title: "Older check", href: "/county-runs/county-0" },
      },
    });
    const links = screen.getAllByText("County check");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/county-runs/county-1", "/county-runs/county-1"]);
    expect(links[1].closest("details")).toHaveTextContent("Gate 1 evidence");
    expect(screen.queryByText("Older check")).not.toBeInTheDocument();
  });

  it("says a cited run is unavailable without showing its id, and nothing when none is cited", () => {
    const decision = {
      gate_id: "G01_INITIATION_AUTHORIZATION", decision: "HOLD", rationale: "Waiting.",
      decided_at: "2026-12-29T00:00:00Z", project_id: PROJECT_ID, model_run_id: "secret-run",
    };
    const { container, unmount } = renderBoard({
      decisions: [decision],
      citedRuns: { "runId:secret-run": { title: "Other run with the same id", href: "/explore" } },
    });
    expect(screen.getAllByText("Cited run unavailable")).toHaveLength(2);
    expect(container.innerHTML).not.toContain("secret-run");
    unmount();
    renderBoard({ decisions: [{ ...decision, model_run_id: null }] });
    expect(screen.queryByText(/Cited run/)).not.toBeInTheDocument();
  });

  it("refuses to print a count when the decision log did not load", () => {
    renderBoard({ decisionsUnavailable: { reason: 'relation "stage_gate_decisions" does not exist' } });

    // "0 pass gates" is a claim about a planner's compliance posture that a
    // failed query has not earned. The em dash is the refusal.
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/Gate decisions unavailable/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/does not exist/)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Current decisions and holds are unknown.");
    // Every gate row says "Not readable", never "No decision recorded".
    expect(screen.getAllByText("Not readable").length).toBe(9);
    expect(screen.queryByText("No decision recorded")).not.toBeInTheDocument();
  });

  it("does not claim nothing is on hold when it could not look", () => {
    renderBoard({ decisionsUnavailable: { reason: "permission denied" } });

    expect(screen.getByRole("alert")).toHaveTextContent("Current decisions and holds are unknown.");
  });

  it("does not name a next gate when the decision log is unavailable", () => {
    renderBoard({ decisionsUnavailable: { reason: "permission denied" } });

    expect(screen.getByText("Next gate unknown.")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByText(/permission denied/)).not.toBeInTheDocument();
  });

  it("links the next gate by its review name when the decision log loaded", () => {
    const { container } = renderBoard();
    const firstGate = container.querySelector("section[id]")!;

    expect(screen.getByRole("link")).toHaveAttribute("href", `#${firstGate.id}`);
    expect(screen.getByRole("link")).toHaveTextContent(firstGate.querySelector("h3")!.textContent!);
    expect(screen.queryByText(/G01_INITIATION_AUTHORIZATION/)).not.toBeInTheDocument();
  });

  it("never names a jurisdiction that is not the bound template's", () => {
    // The summary card used to read "the active California gate scaffold" — a
    // literal that told an agency anywhere else it was on California's gates.
    const { container } = renderBoard();

    const jurisdictionMentions = (container.textContent ?? "").match(/California/g) ?? [];
    // The California pack IS the bound template here, so its label may appear —
    // but only because the summary carried it, never as board copy. Swapping the
    // registered template would change this text with no edit to the component.
    expect(jurisdictionMentions.length).toBeGreaterThan(0);
    expect(screen.getByText(/California, United States/)).toBeInTheDocument();
  });

  it("names the selected checklist without the internal template title", () => {
    const ca = renderBoard();
    expect(screen.getByText("California review checklist · California, United States")).toBeInTheDocument();
    expect(ca.container.textContent).not.toMatch(/Scaffold/);
    ca.unmount();
    const federal = renderBoard({ templateId: "us_federal_aid_stage_gates_v0_1" });
    expect(screen.getByText("Federal-aid review checklist · United States")).toBeInTheDocument();
    expect(federal.container.textContent).not.toMatch(/Delivery Floor|federal-aid floor/i);
    // The federal checklist uses California's E-76 as an example of state naming.
    // The example belongs in the evidence list, outside the jurisdiction label.
    const authorization = screen.getByText(/California calls it the E-76/);
    expect(authorization.closest("details")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Project review" }).parentElement).not.toHaveTextContent(/California/i);
  });

  it("keeps the review and every gate targetable with unique heading IDs", () => {
    const { container } = renderBoard();
    const review = screen.getByRole("article", { name: "Project review" });
    const gates = [...container.querySelectorAll("section[id]")];
    const ids = [...container.querySelectorAll("[id]")].map((element) => element.id);

    // DOM structure only. Native hash focus and keyboard disclosure need a browser.
    expect({
      reviewId: review.id,
      reviewFocus: review.getAttribute("tabindex"),
      gateCount: gates.length,
      gatesTargetable: gates.every((gate) => gate.getAttribute("tabindex") === "-1"),
      headingsMatch: gates.every((gate) => gate.getAttribute("aria-labelledby") === gate.querySelector("h3")?.id),
      uniqueIds: new Set(ids).size === ids.length,
    }).toEqual({
      reviewId: "project-governance",
      reviewFocus: "-1",
      gateCount: 9,
      gatesTargetable: true,
      headingsMatch: true,
      uniqueIds: true,
    });
  });

  it("keeps evidence previews in closed disclosures with distinct gate labels and caveats", () => {
    const { container } = renderBoard();
    const details = [...container.querySelectorAll("details")];
    const labels = details.map((detail) => detail.querySelector("summary")?.textContent);

    // No layout or native keyboard behavior is simulated in this test.
    expect({
      count: details.length,
      closed: details.every((detail) => !detail.open),
      distinctLabels: new Set(labels).size,
      contextLabels: labels.every((label, index) => label === `Gate ${index + 1} evidence · ${index === 8 ? 5 : 4} required`),
      caveats: details.every((detail) => detail.textContent?.includes("This preview does not establish that evidence has been submitted or accepted.")),
      previews: details.every((detail) => detail.querySelector("ul li")?.textContent?.trim()),
      packetLimit: screen.getByText("Exact exhibit and form packets are not generated automatically.").closest("details") === null,
    }).toEqual({ count: 9, closed: true, distinctLabels: 9, contextLabels: true, caveats: true, previews: true, packetLimit: true });
  });

  it("shows a recorded pass without calling an unavailable date an undecided gate", () => {
    const { container } = renderBoard({ decisions: [{
      project_id: PROJECT_ID,
      gate_id: "G01_INITIATION_AUTHORIZATION",
      decision: "PASS",
      rationale: "Charter approved and filed.",
      decided_at: null,
    }] });
    const scoped = within(container.querySelector("section[id]") as HTMLElement);

    expect({
      state: scoped.getByText("Pass").textContent,
      rationale: scoped.getByText("Charter approved and filed.").textContent,
      date: scoped.getByText(/Latest decision/).textContent,
      noDecision: scoped.queryByText("No decision recorded"),
      nextGate: screen.getByRole("link").textContent?.trim(),
    }).toEqual({
      state: "Pass",
      rationale: "Charter approved and filed.",
      date: "Latest decision · Date unavailable",
      noDecision: null,
      nextGate: "2. Agreements, Procurement, and Civil Rights Setup",
    });
  });

  it("keeps the latest hold reason and outstanding evidence visible beside the recording action", () => {
    const { container } = renderBoard({ decisions: [
      {
        project_id: PROJECT_ID,
        gate_id: "G01_INITIATION_AUTHORIZATION",
        decision: "HOLD",
        rationale: "Signed charter is still required.",
        missing_artifacts: ["Signed charter"],
        decided_at: "2026-12-15T16:00:00Z",
      },
      {
        project_id: PROJECT_ID,
        gate_id: "G01_INITIATION_AUTHORIZATION",
        decision: "PASS",
        rationale: "Superseded approval.",
        decided_at: "2026-12-14T16:00:00Z",
      },
    ] });
    const gate = container.querySelector("section[id]")!;
    const scoped = within(gate as HTMLElement);
    const reason = scoped.getByText("Signed charter is still required.");
    const outstanding = scoped.getByText("Missing Signed charter");

    expect({
      state: scoped.getByText("Hold").textContent,
      reasonDisclosed: reason.closest("details") !== null,
      outstandingDisclosed: outstanding.closest("details") !== null,
      actionDisclosed: scoped.getByRole("button", { name: "Record decision" }).closest("details") !== null,
      supersededReason: scoped.queryByText("Superseded approval."),
      date: scoped.getByText(/Latest decision/).textContent,
    }).toEqual({
      state: "Hold",
      reasonDisclosed: false,
      outstandingDisclosed: false,
      actionDisclosed: false,
      supersededReason: null,
      date: "Latest decision · Dec 15, 2026, 4:00 PM UTC",
    });
  });
});

describe("the project review supports recording decisions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ decision: { id: "d1" } }), {
        status: 201,
        headers: { "content-type": "application/json" },
      })
    );
  });

  it("posts a recorded decision for the gate it was opened on", async () => {
    renderBoard();

    fireEvent.click(screen.getAllByRole("button", { name: "Record decision" })[0]);
    const first = buildProjectStageGateSummary([], { templateId: "ca_stage_gates_v0_1", projectId: PROJECT_ID }).gates[0];
    expect(screen.getByLabelText(/Outstanding evidence/)).toHaveAttribute("placeholder", first.evidencePreview[0].title);
    fireEvent.change(screen.getByPlaceholderText(/Why this gate passes/), {
      target: { value: "Charter approved and on file." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save decision" }));

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

    const [url, init] = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe("/api/stage-gates/decisions");
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      gateId: "G01_INITIATION_AUTHORIZATION",
      decision: "PASS",
      rationale: "Charter approved and on file.",
    });
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
  });

  it("hides the control from the read-only viewer tier", () => {
    renderBoard({ canRecordDecision: false });

    expect(screen.queryByRole("button", { name: "Record decision" })).not.toBeInTheDocument();
  });

  it("keeps recording available even when the log could not be read", () => {
    // A read outage is not a write outage. Hiding the control would turn one
    // into the other and leave a planner unable to record a decision at all.
    renderBoard({ decisionsUnavailable: { reason: "permission denied" } });

    expect(screen.getAllByRole("button", { name: "Record decision" }).length).toBe(9);
  });

  it("shows the server's own refusal rather than a generic failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Unknown stage gate",
          details: '"nope" is not a gate in the ca_stage_gates_v0_1 stage-gate template.',
        }),
        { status: 400, headers: { "content-type": "application/json" } }
      )
    );

    renderBoard();

    fireEvent.click(screen.getAllByRole("button", { name: "Record decision" })[0]);
    fireEvent.change(screen.getByPlaceholderText(/Why this gate passes/), {
      target: { value: "Attempted." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save decision" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "is not a gate in the ca_stage_gates_v0_1 stage-gate template"
    );
  });

  it("does not drop a run citation the planner selected and left blank", async () => {
    // The payload builder omits the citation when the id is empty, so a planner
    // who chose "Model run" and typed nothing would have saved a decision with
    // no evidence attached and been told nothing at all.
    renderBoard();

    fireEvent.click(screen.getAllByRole("button", { name: "Record decision" })[0]);
    fireEvent.change(screen.getByPlaceholderText(/Why this gate passes/), {
      target: { value: "Model run supports this." },
    });
    fireEvent.change(screen.getByDisplayValue("No run cited"), {
      target: { value: "modelRunId" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save decision" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "would be recorded as no citation at all"
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});
