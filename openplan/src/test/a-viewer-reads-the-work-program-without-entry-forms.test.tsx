import "./helpers/work-program-session";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { WorkProgramEditor } from "@/components/programs/work-program/editor";
import { upgradeWorkProgramDraft } from "@/lib/programs/work-program/draft-recovery";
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
const page = (canWrite: boolean, saved = initial) => render(<>
  <ReportingPanel canWrite={canWrite} programId={id(9)} workspaceId={id(8)} userId={id(7)} />
  <WorkProgramEditor canWrite={canWrite} programId={id(9)} workspaceId={id(8)} userId={id(7)} agency="Valley agency" staff={[{ value: id(6), label: "Ana Ruiz" }]} initial={saved} documents={[]} projects={[]} />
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
    expect(screen.getByText("Time and costs are shown only to people who enter or manage them.")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/This is a draft/);
  });

  it("says when there is nothing to compare or cover, in place of an empty table or box", async () => {
    const { container } = page(false);
    await screen.findByText(/Review status/);
    for (const name of [/^Predecessor/, "Source coverage"]) expect(screen.getByRole("heading", { name }).parentElement).toHaveTextContent(/No documents added yet\.$/);
    expect(container.querySelector("tbody:empty")).toBeNull();
  });

  function structured() {
    const upgraded = upgradeWorkProgramDraft(draft), row = upgraded.preparation!.costs[0];
    upgraded.preparation!.staffing = (["calculate", "capacity_only"] as const).map((costTreatment, n) => ({
      id: id(30 + n), sourceRefs: [{ sourceId: id(40), elementKey: null, pageFrom: 1, pageTo: 1, tableLabel: "" }], elementId: id(1), taskId: null, staffId: n ? null : id(6), role: n ? "Planner" : "", quantity: 100, unit: "hours", capacityHours: 1800, hoursPerUnit: null, capacityBasis: "Payroll", costTreatment,
      rate: 50, rateBasis: "labor_cost", rateStart: draft.periodStart, rateEnd: draft.periodEnd, rateNote: "Payroll", includesIndirect: false, periodStart: draft.periodStart, periodEnd: draft.periodEnd,
    }));
    const latest = { ...revision, content_json: upgraded };
    return { row, saved: { ...initial, latest, revisions: [latest] } as WorkProgramPreparation };
  }

  it("shows a viewer each line once, so the lines add up to the totals", async () => {
    const { container } = page(false, structured().saved);
    await screen.findByText(/Review status/);
    const lines = [...container.querySelectorAll(`#owp-row-${id(1)} li[id]`)].map((line) => line.textContent);
    expect(lines).toEqual(["Cost, Staff: $570,000", "Staffing, Ana Ruiz: $5,000", "Staffing, Planner: 100 hours, not in the cost"]);
    expect(screen.getByText(/^Revenue:/)).toHaveTextContent("Cost: $575,000.");
  });

  it("gives a viewer only links that lead to a row on the page, and does not say they are editing", async () => {
    const { row, saved } = structured();
    saved.latest!.content_json.preparation!.funds = [{ id: id(50), sourceRefs: [], name: "State grant", vintage: "2026", periodStart: draft.periodStart, periodEnd: draft.periodEnd, kind: "proposed", amount: null, basis: "proposed", note: "" }];
    const { container } = page(false, saved);
    await screen.findByText(/Review status/);
    const links = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="#owp-row-"]')];
    expect(links.map((link) => link.hash)).toContain(`#owp-row-${row.id}`);
    expect(links.filter((link) => !container.querySelector(link.hash))).toEqual([]);
    const target = container.querySelector(`#owp-row-${row.id}`)!;
    expect(target.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(links.find((link) => link.hash === `#owp-row-${row.id}`)!);
    expect(target.closest("details")).toHaveAttribute("open");
    expect(screen.getByText(/^You are reading version 1\./)).toBeInTheDocument();
    expect(screen.queryByText(/You are editing/)).toBeNull();
  });

  it("gives a member only links that lead somewhere, and says whose entries are missing", async () => {
    const { container } = page(true);
    expect(await screen.findByText("You have no draft entries. Only owners and administrators see the rest.")).toBeInTheDocument();
    const links = [...container.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Work program sections"] a[href^="#"]')].map((link) => link.hash);
    // Preparation is a section of the page around these panels.
    expect(links).toEqual(["#actual-work", "#preparation"]);
    expect(container.querySelector("#actual-work")).not.toBeNull();
    expect(screen.queryByText("No entries yet.")).toBeNull();
  });

  it("gives someone who can edit the forms", async () => {
    page(true);
    await screen.findByText(/Review status/);
    expect(await screen.findByLabelText("Hours")).toBeEnabled();
    expect(screen.getByLabelText("Proposed program narrative")).toHaveValue("Keep the network working.");
    expect(screen.getByLabelText("Review note or requested changes")).toBeEnabled();
    expect(screen.queryByText("Your role has read-only access.")).toBeNull();
    // An adopted version can be open here, so the page does not call it a draft.
    expect(screen.getByText("Saving here does not adopt a program, approve spending, assign work or record costs.")).toBeInTheDocument();
  });
});
