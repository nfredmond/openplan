import { describe, expect, it } from "vitest";
import { buildProjectStageGateSnapshot, buildProjectStageGateSummary } from "@/lib/stage-gates/summary";
import { buildStageGateDriftItem, describeStageGateReadFailure } from "@/app/(app)/reports/[reportId]/_components/_stage-gate-drift";

const options = { templateId: "ca_stage_gates_v0_1", projectId: "project-1" };

function readableBoard() {
  return buildProjectStageGateSummary([], options);
}

describe("report stage-gate drift boundary", () => {
  it("compares a readable empty board while keeping an unreadable board out of drift", () => {
    const current = readableBoard();
    const snapshot = buildProjectStageGateSnapshot(current);
    expect(buildStageGateDriftItem(snapshot, current, false)).toMatchObject({ status: "unchanged" });
    const unreadable = buildProjectStageGateSummary([], { ...options,
      decisionsUnavailable: { reason: "private decision reader diagnostic" } });
    expect(buildStageGateDriftItem(snapshot, unreadable, false)).toBeNull();
    expect(buildStageGateDriftItem(snapshot, current, true)).toBeNull();
    expect(buildStageGateDriftItem(null, current, false)).toBeNull();
    expect(buildStageGateDriftItem(snapshot, null, false)).toBeNull();
  });

  it("sanitizes an unreadable decision reason and treats a missing live board as unavailable", () => {
    const current = readableBoard();
    const snapshot = buildProjectStageGateSnapshot(current);
    const unreadable = buildProjectStageGateSummary([], { ...options,
      decisionsUnavailable: { reason: "private decision reader diagnostic" } });
    const reason = "The complete project stage-gate decision history could not be read. Try again later.";
    expect(describeStageGateReadFailure(snapshot, "project-1", null, unreadable)).toBe(reason);
    expect(describeStageGateReadFailure(snapshot, "project-1", null, null)).toBe(reason);
    expect(describeStageGateReadFailure(snapshot, "project-1", null, current)).toBeNull();
  });

  it("names the unresolved binding before the decision history without inventing a project comparison", () => {
    const current = readableBoard();
    const snapshot = buildProjectStageGateSnapshot(current);
    const reason = "the workspace review template could not be read";
    expect(describeStageGateReadFailure(snapshot, "project-1", reason, null)).toBe(reason);
    expect(describeStageGateReadFailure(null, "project-1", reason, null)).toBeNull();
    expect(describeStageGateReadFailure(snapshot, null, reason, null)).toBeNull();
  });
});
