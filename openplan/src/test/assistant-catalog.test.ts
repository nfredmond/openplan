import { describe, expect, it } from "vitest";
import {
  getAssistantActions,
  resolveAssistantTarget,
  resolveAssistantWorkflowId,
} from "@/lib/assistant/catalog";

/**
 * "OVERDUE" IS A WORD THIS CODEBASE HAS ALREADY SPENT.
 *
 * `lib/work/deadlines.ts` is the one deadline convention, and it is explicit
 * that overdue means past a RECORDED date — an undated record is never overdue.
 * Funding decisions and work notifications are overdue in exactly that sense,
 * and a planner learns the word there. An RTP board packet has no deadline
 * column at all: what the registry brief actually counts is packets that need
 * regenerating and cycles that never had one. Borrowing the word for that
 * teaches a planner that a deadline exists and was missed.
 */
describe("RTP packet copy does not borrow the deadline vocabulary", () => {
  it("says what it measures instead of calling a packet overdue", () => {
    const rtpCopy = [...getAssistantActions("rtp_registry"), ...getAssistantActions("rtp_cycle")]
      .flatMap((action) => [action.label, action.description, action.prompt])
      .join(" ");

    expect(rtpCopy).not.toMatch(/overdue/i);
    // Negative control: the copy this scans is really there, and really is
    // about packets, so an empty catalog cannot pass the assertion above.
    expect(rtpCopy).toMatch(/board packet/i);
    expect(rtpCopy).toMatch(/need making again or have never been made/i);
  });
});

describe("assistant catalog helpers", () => {
  it("resolves a project detail path into project grounding", () => {
    const searchParams = new URLSearchParams();
    searchParams.set("workspaceId", "11111111-1111-4111-8111-111111111111");

    const target = resolveAssistantTarget(
      "/projects/22222222-2222-4222-8222-222222222222",
      searchParams
    );

    expect(target).toEqual({
      kind: "project",
      id: "22222222-2222-4222-8222-222222222222",
      workspaceId: "11111111-1111-4111-8111-111111111111",
      runId: null,
      baselineRunId: null,
    });
  });

  it("resolves Analysis Studio deep links into run grounding", () => {
    const searchParams = new URLSearchParams();
    searchParams.set("runId", "33333333-3333-4333-8333-333333333333");
    searchParams.set("baselineRunId", "44444444-4444-4444-8444-444444444444");

    const target = resolveAssistantTarget("/explore", searchParams);

    expect(target).toEqual({
      kind: "run",
      id: "33333333-3333-4333-8333-333333333333",
      workspaceId: null,
      runId: "33333333-3333-4333-8333-333333333333",
      baselineRunId: "44444444-4444-4444-8444-444444444444",
    });
  });

  it("maps project blocker language to the blocker workflow", () => {
    expect(resolveAssistantWorkflowId("project", null, "What is blocking this project right now?")).toBe(
      "project-blockers"
    );
  });

  it("maps report sharing language to the release workflow", () => {
    // "stakeholders" holds "holds", "households" holds "hold", "already" holds "ready".
    expect(resolveAssistantWorkflowId("project", null, "Which stakeholders should we call?")).toBe("project-brief");
    expect(resolveAssistantWorkflowId("project", null, "How many households are nearby?")).toBe("project-brief");
    expect(resolveAssistantWorkflowId("report", null, "Is this already drafted?")).not.toBe("report-release");
    expect(resolveAssistantWorkflowId("project", null, "Is a stage gate on hold?")).toBe("project-blockers");
    expect(resolveAssistantWorkflowId("project", null, "What funding do we have?")).toBe("project-funding");
    expect(resolveAssistantWorkflowId("workspace", null, "Where are the funding gaps?")).toBe("workspace-funding");
    // "Match" and "grant" are also everyday verbs.
    expect(resolveAssistantWorkflowId("project", null, "Does this project match the general plan?")).toBe("project-brief");
    expect(resolveAssistantWorkflowId("workspace", null, "Can you grant a teammate access?")).toBe("workspace-overview");
    for (const question of ["When is the grant due?", "Which grants close soon?", "How much local match do we need?", "What is the match requirement?"]) {
      expect(resolveAssistantWorkflowId("project", null, question), question).toBe("project-funding");
    }
    expect(resolveAssistantWorkflowId("report", null, "Is this ready to share with the client?")).toBe(
      "report-release"
    );
  });
});
