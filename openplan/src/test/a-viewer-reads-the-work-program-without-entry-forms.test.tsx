import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { WorkProgramEditor } from "@/components/programs/work-program/editor";
import type { WorkProgramDraft } from "@/lib/programs/work-program/schema";
import type { WorkProgramPreparation, WorkProgramRevision } from "@/lib/programs/work-program/types";
import { emptyWorkflow } from "@/lib/programs/work-program/workflow";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const draft = {
  schemaVersion: 1, documentKind: "owp", agency: "Valley agency", responsibleAuthority: "Board", authorityBasis: "", periodStart: "2026-07-01", periodEnd: "2027-06-30",
  introduction: "Keep the network working.", staffing: "", financialNotes: "", currency: "USD", priorBalance: null, priorBalanceBasis: "",
  elements: [{ id: id(1), source: null, code: "100", title: "Network", disposition: "new", decisionNote: "New", objective: "Count traffic", discussion: "", responsible: "", schedule: "", personMonths: null, budgetTreatment: "included", budgetTreatmentNote: "", tasks: [{ id: id(2), description: "Field counts", responsible: "", schedule: "" }], products: [], budget: [{ id: id(3), kind: "cost", label: "Staff", amount: 570000, fundingYear: "", basis: "proposed", note: "" }], projectId: null }],
} as WorkProgramDraft;
const revision = { id: id(4), revision: 1, created_by: id(5), created_at: "2026-07-01T00:00:00Z", content_sha256: "a".repeat(64), content_json: draft } as WorkProgramRevision;
const initial = { latest: revision, revisions: [revision], sources: [] } as WorkProgramPreparation;
const reporting = { canManage: false, staff: [], revisions: [{ id: id(4), revision: 1, content_json: draft }], ownTime: [] };
const page = (canWrite: boolean) => render(<>
  <ReportingPanel canWrite={canWrite} programId={id(9)} workspaceId={id(8)} userId={id(7)} />
  <WorkProgramEditor canWrite={canWrite} programId={id(9)} workspaceId={id(8)} userId={id(7)} agency="Valley agency" initial={initial} documents={[]} projects={[]} />
</>);
const SAVES = /^(Save|Add|New entry|Remove|Prepare structured|Discard|Retry)/;
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.includes("/workflow") ? { state: emptyWorkflow, events: [], assignments: [], members: [] } : reporting)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the work program", () => {
  it("gives a viewer the saved text and no entry form", async () => {
    const { container } = page(false);
    await screen.findByText(/Review status/);
    expect(screen.getAllByText("Your role has read-only access.").length).toBeGreaterThan(0);
    expect(container.querySelectorAll("form, textarea, input")).toHaveLength(0);
    expect(screen.queryAllByRole("button", { name: SAVES })).toEqual([]);
    expect(screen.getByText("Keep the network working.")).toBeInTheDocument();
    expect(screen.getByText("Field counts")).toBeInTheDocument();
    expect(screen.getByText("Cost, Staff: $570,000")).toBeInTheDocument();
  });

  it("gives someone who can edit the forms", async () => {
    page(true);
    await screen.findByText(/Review status/);
    expect(await screen.findByLabelText("Hours")).toBeEnabled();
    expect(screen.getByLabelText("Proposed program narrative")).toHaveValue("Keep the network working.");
    expect(screen.getByLabelText("Review note or requested changes")).toBeEnabled();
    expect(screen.queryByText("Your role has read-only access.")).toBeNull();
  });
});
