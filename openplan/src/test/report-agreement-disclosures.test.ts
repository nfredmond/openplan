import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadReportDualDemandAgreementPanel } from "@/lib/reports/dual-demand-agreement";

const loadRegistered = vi.hoisted(() => vi.fn());

vi.mock("@/lib/models/verified-dual-demand-agreement-server", () => ({
  loadRegisteredDualDemandAgreement: loadRegistered,
}));

const selections = [{ modelRunId: "a", corridor: "Cedar Road" }];
const input = {
  supabase: {}, modelRunIds: ["a", "b"], workspaceId: "report-workspace", projectId: "project",
  reportMetadata: { agreementCorridorSelections: selections },
};

describe("saved report agreement disclosures", () => {
  beforeEach(() => { loadRegistered.mockReset(); });

  it.each([
    ["absent", "No comparison results are available for this run."],
    ["invalid", "The saved comparison did not pass verification. Check the source run before using these results."],
    ["unreadable", "OpenPlan could not read the comparison. Try again before using these results."],
    ["thrown", "OpenPlan could not read the comparison. Try again before using these results."],
  ])("keeps the saved selection and other verified result when one source is %s", async (status, reason) => {
    const diagnostic = "private file path or database diagnostic";
    const agreement = { modelRunId: "b", methods: { first: "AequilibraE", second: "ActivitySim" } };
    if (status === "thrown") loadRegistered.mockRejectedValueOnce(new Error(diagnostic));
    else loadRegistered.mockResolvedValueOnce({ status, reason: diagnostic });
    loadRegistered.mockResolvedValueOnce({ status: "verified", agreement, fileUrl: diagnostic, bytes: [1, 2, 3] });

    const panel = await loadReportDualDemandAgreementPanel(input);
    expect(loadRegistered.mock.calls).toEqual(["a", "b"].map((modelRunId) => [input.supabase, {
      modelRunId, artifactType: "demand_model_agreement", expectedWorkspaceId: input.workspaceId, expectedProjectId: input.projectId,
    }]));
    expect(panel).toEqual({
      evidence: [
        { modelRunId: "a", state: { status: status === "thrown" ? "unreadable" : status, reason } },
        { modelRunId: "b", state: { status: "verified", agreement } },
      ],
      selections,
    });
    expect(JSON.stringify(panel)).not.toContain(diagnostic);
  });

  it("does not invent corridor choices when an uncited report has no saved comparisons", async () => {
    const panel = await loadReportDualDemandAgreementPanel({ ...input, modelRunIds: [], reportMetadata: {} });
    expect(panel).toEqual({ evidence: [], selections: [] });
    expect(loadRegistered).not.toHaveBeenCalled();
  });

  it("retains saved choices without loading comparisons until the project is known", async () => {
    const panel = await loadReportDualDemandAgreementPanel({ ...input, projectId: null });
    expect(loadRegistered).not.toHaveBeenCalled();
    expect(panel.selections).toEqual([{ modelRunId: "a", corridor: "Cedar Road" }]);
    expect(panel.evidence).toEqual(["a", "b"].map((modelRunId) => ({
      modelRunId, state: { status: "unreadable", reason: "OpenPlan could not read the comparison. Try again before using these results." },
    })));
  });
});
