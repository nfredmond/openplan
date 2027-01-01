import "./helpers/work-program-session";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { BudgetPosition } from "@/components/programs/work-program/period-reporting";
import { WorkProgramEditor } from "@/components/programs/work-program/editor";
import type { WorkProgramDraft } from "@/lib/programs/work-program/schema";
import type { WorkProgramPreparation, WorkProgramRevision } from "@/lib/programs/work-program/types";
import type { ReportSnapshot } from "@/lib/programs/work-program/reporting";
import { emptyWorkflow } from "@/lib/programs/work-program/workflow";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const INTERNAL = /\bretain(ed|s)?\b|legacy|unassessed|unvalued|unresolved|\brevisions?\b|\bactor\b|source key/i;
const line = (n: number, kind: "revenue" | "cost", amount: number) => ({ id: id(n), kind, label: "Staff", amount, fundingYear: "", basis: "proposed", note: "" });
const draft = (currency = "USD") => ({
  schemaVersion: 1, documentKind: "owp", agency: "Valley agency", responsibleAuthority: "Board", authorityBasis: "", periodStart: "2026-07-01", periodEnd: "2027-06-30",
  introduction: "", staffing: "", financialNotes: "", currency, priorBalance: null, priorBalanceBasis: "",
  elements: [{ id: id(1), source: null, code: "100", title: "Network", disposition: "new", decisionNote: "New", objective: "Count traffic", discussion: "", responsible: "", schedule: "", personMonths: null, budgetTreatment: "included", budgetTreatmentNote: "", tasks: [{ id: id(2), description: "Field counts", responsible: "", schedule: "" }], products: [], budget: [line(3, "revenue", 570000), line(13, "cost", 569250.5)], projectId: null }],
}) as WorkProgramDraft;
const revision = (currency?: string) => ({ id: id(4), revision: 1, created_by: id(5), created_at: "2026-07-01T00:00:00Z", content_sha256: "a".repeat(64), content_json: draft(currency) }) as WorkProgramRevision;
const entry = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(n), entry_id: id(n + 100), version: 1, status: "approved", kind: "labor", source_key: `time:${id(n)}`, entry_date: "2026-08-10", staff_id: id(30), amount: "125.50", hours: "2",
  time_entry_id: null, spend_entry_id: null, allocations: [{ element_id: id(1), task_id: null, deliverable_id: null, share: 10000, amount: "125.50", hours: "2" }],
  detail: { description: "Intersection counts", projectId: null, contractId: null, allocations: [{ elementId: id(1), taskId: null, deliverableId: null, shareBps: 10000 }] }, ...over,
});
const staff = [{ id: id(30), name: "Dana Field", active: true, user_id: null }];
const reporting = {
  canManage: true, staff, periods: [], reports: [], events: [], rates: [], projects: [], contracts: [], deliverables: [], timeSources: [], spendSources: [], cutoff: "2026-09-03T00:00:00Z",
  revisions: [{ id: id(4), revision: 1, content_json: draft() }], actuals: [entry(20), entry(21, { staff_id: null, detail: { ...entry(21).detail, description: "" } })],
};
const answer = (workflow: object = {}) => vi.stubGlobal("fetch", vi.fn(async (url: string) =>
  Response.json(url.includes("/workflow") ? { state: emptyWorkflow, events: [], assignments: [], members: [], ...workflow } : url.includes("/reimbursement") ? { claims: [], reports: [], events: [] } : reporting)));
/** What a planner reads, without the folded technical details. */
const read = (node: Element) => { const copy = node.cloneNode(true) as Element; copy.querySelectorAll("details").forEach((d) => { if (d.querySelector("summary")?.textContent === "Technical details") d.remove(); }); return copy.textContent ?? ""; };

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the work program names things plainly", () => {
  it("names each entry by person, date and description, never by its ID", async () => {
    answer();
    render(<ReportingPanel canWrite programId={id(9)} workspaceId={id(8)} userId={id(7)} />);
    const correct = await screen.findByRole("button", { name: "Correct Dana Field · 2026-08-10 · Intersection counts" });
    const ledger = correct.closest("#actual-work")!;
    expect(within(ledger as HTMLElement).getAllByText(/\$125\.50/)).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Correct 2026-08-10 · Labor" })).toBeInTheDocument();
    expect(read(document.body)).not.toMatch(/time:0000|00000000-0000/);
    expect(read(document.body)).not.toMatch(INTERNAL);
  });

  it("shows the proposal and adopted totals as money", async () => {
    answer({ state: { ...emptyWorkflow, effective_revision_id: id(4) }, effective: { revision: 1, revenue: 570000, cost: 569250.5, currency: "USD" } });
    const latest = revision();
    render(<WorkProgramEditor canWrite programId={id(9)} workspaceId={id(8)} userId={id(7)} agency="Valley agency" initial={{ latest, revisions: [latest], sources: [] } as WorkProgramPreparation} documents={[]} projects={[]} />);
    expect(await screen.findByText(/Adopted revenue: \$570,000\. Cost: \$569,250\.50\./)).toBeInTheDocument();
    expect(screen.getByText("Revenue: $570,000. Cost: $569,250.50. Difference: $749.50.")).toBeInTheDocument();
    expect(read(document.body)).not.toMatch(INTERNAL);
  });

  it("keeps the program's own currency", async () => {
    answer();
    const latest = revision("CAD");
    render(<WorkProgramEditor canWrite programId={id(9)} workspaceId={id(8)} userId={id(7)} agency="Valley agency" initial={{ latest, revisions: [latest], sources: [] } as WorkProgramPreparation} documents={[]} projects={[]} />);
    await screen.findByText(/Review status/);
    expect(screen.getByText(/^Revenue: CA\$570,000\./)).toBeInTheDocument();
  });

  it("shows the budget position in cents and names its rows", () => {
    const snapshot = { schemaVersion: 1, period: { id: id(40), name: "August", starts_on: "2026-08-01", ends_on: "2026-08-31", source_cutoff: "2026-09-01T00:00:00Z", progress: [], note: "" }, baseline: revision(), actuals: [entry(20)], reviewNote: "" } as unknown as ReportSnapshot;
    const { container } = render(<BudgetPosition snapshot={snapshot} staff={staff} />);
    expect(screen.getAllByText("$125.50").length).toBeGreaterThan(0);
    expect(screen.getByText(/^Dana Field · 2026-08-10 · Intersection counts: cost \$125\.50/)).toBeInTheDocument();
    expect(screen.getByText(/^Dana Field: cost/)).toBeInTheDocument();
    expect(read(container)).not.toMatch(/00000000-0000/);
    expect(read(container)).not.toMatch(INTERNAL);
  });
});
