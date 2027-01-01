import "./helpers/work-program-session";
import { randomUUID } from "node:crypto";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import type { PeriodReport } from "@/lib/programs/work-program/reporting";
import { ReimbursementPanel } from "@/components/programs/work-program/reimbursement-panel";
import { CloseoutReview } from "@/components/programs/work-program/closeout-review";
import { reviewWorkProgramCloseout, type CloseoutHistory } from "@/lib/programs/work-program/closeout-review";
import { packetFixture } from "./helpers/owp-reimbursement-fixture";
import { refusedForm } from "@/lib/programs/work-program/refusals";
import { reimbursementCommandSchema } from "@/lib/programs/work-program/reimbursement";
import { downloadText } from "@/lib/export/download";
vi.mock("@/lib/export/download", () => ({ downloadText: vi.fn() }));
function closeoutFixture() {
  const { report: original, draft } = packetFixture();
  const corrected: PeriodReport = structuredClone(original);
  corrected.id = randomUUID(); corrected.snapshot_hash = "d".repeat(64);
  corrected.corrects_report_id = original.id;
  corrected.snapshot.reimbursement!.packetVersion = 2;
  corrected.snapshot.reimbursement!.reimbursementTotal = "9.00";
  const source: PeriodReport = structuredClone(original);
  source.id = draft.reportId;
  delete source.snapshot.reimbursement;
  const history: CloseoutHistory = {
    claims: [{ id: original.snapshot.reimbursement!.claimId, version: 8, state: "accepted", draft, current_report_id: corrected.id }],
    reports: [original, corrected],
    events: [{ id: randomUUID(), claim_id: original.snapshot.reimbursement!.claimId, sequence: 8, kind: "accept", report_id: corrected.id, note: "Synthetic acceptance evidence, no payment", actor_id: randomUUID(), created_at: "2026-09-09T00:00:00Z" }],
  };
  return { source, original, corrected, history };
}
describe("OWP closeout review boundaries", () => {
  it("uses one corrected request and leaves acceptance, commitments and refunds unreconciled", () => {
    const { source, history } = closeoutFixture();
    const before = JSON.stringify({ source, history });
    const review = reviewWorkProgramCloseout(source, history);
    expect(review.claims.map(claim => claim.retainedRequest)).toEqual(["9.00"]);
    expect(review.claims[0].balanceDue).toBeNull();
    expect(review.claims[0].evidence[0].note).toContain("no payment");
    expect(review.recorded.incurred).toBe("12.35");
    expect(review.outstandingCommitments).toBeNull();
    expect(review.refundsDue).toBeNull();
    expect(review.approvedCarryover).toBeNull();
    expect(review.status).toBe("unapproved_closeout_review");
    expect(review.fullCycleThrough).toBe(false);
    expect(review.baselineHash).toBe(source.snapshot.baseline.content_sha256);
    expect(JSON.stringify({ source, history })).toBe(before);
  });
  it.each(["id", "hash", "currency", "claim", "missing"])("keeps a %s mismatch unresolved instead of mixing another baseline or claim", fault => {
    const { source, corrected, history } = closeoutFixture();
    if (fault === "id") corrected.snapshot.baseline.id = randomUUID();
    if (fault === "hash") corrected.snapshot.baseline.content_sha256 = "e".repeat(64);
    if (fault === "currency") corrected.snapshot.baseline.content_json.currency = "EUR";
    if (fault === "claim") corrected.snapshot.reimbursement!.claimId = randomUUID();
    if (fault === "missing") history.reports = [];
    const review = reviewWorkProgramCloseout(source, history);
    expect(review.claims[0].baselineMatches).toBe(false);
    expect(review.claims[0].retainedRequest).toBeNull();
    expect(review.claims[0].balanceDue).toBeNull();
  });
  it("refuses cumulative duplicate sources and unissued or reimbursement snapshots", () => {
    const { source, original, history } = closeoutFixture();
    expect(() => reviewWorkProgramCloseout(original, history)).toThrow("issued management report");
    source.snapshot.workingPreview = true;
    expect(() => reviewWorkProgramCloseout(source, history)).toThrow("issued management report");
    delete source.snapshot.workingPreview;
    source.snapshot.actuals.push(structuredClone(source.snapshot.actuals[0]));
    expect(() => reviewWorkProgramCloseout(source, history)).toThrow("lists an entry twice");
  });
  it("retains unknown unfinished estimates and exact amounts without promoting carryover", () => {
    const { source, history } = closeoutFixture();
    const actual = source.snapshot.actuals[0];
    actual.kind = "commitment"; actual.amount = "999999999999.99";
    actual.allocations[0].amount = actual.amount;
    source.snapshot.period.progress[0].remainingCost = null;
    const review = reviewWorkProgramCloseout(source, history);
    expect(review.recorded.commitments).toBe("999999999999.99");
    expect(review.recorded.incurred).toBe("0.00");
    expect(review.unfinishedWork[0].remainingEstimate).toBeNull();
    expect(review.unfinishedWork[0].successorElementId).toBeNull();
    expect(review.unfinishedWork[0].carryoverApproval).toBeNull();
  });
  it("withholds an export when history is unavailable and exports exact retained inputs after recovery", () => {
    const { source, history } = closeoutFixture();
    const view = render(<CloseoutReview reports={[source]} history={null}/>);
    fireEvent.change(screen.getByLabelText("Closeout source report"), { target: { value: source.id } });
    expect(screen.getByText(/history is unavailable or loading/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save closeout review (JSON)" })).not.toBeInTheDocument();
    view.rerender(<CloseoutReview reports={[source]} history={history}/>);
    expect(screen.getByText(/Outstanding balance: not known/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save closeout review (JSON)" }));
    const exported = JSON.parse(vi.mocked(downloadText).mock.calls.at(-1)![0] as string);
    expect(exported.sourceReport).toEqual(source);
    expect(exported.reimbursementHistory).toEqual(history);
    expect(exported.review.claims[0].retainedRequest).toBe("9.00");
    view.rerender(<CloseoutReview reports={[source]} history={null}/>);
    expect(screen.queryByText(/Outstanding balance: not known/)).not.toBeInTheDocument();
  });
  it("withdraws a displayed review if reloading reimbursement history fails", async () => {
    const { source, history } = closeoutFixture();
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => history })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Synthetic interrupted history read" }) });
    vi.stubGlobal("fetch", fetcher);
    try {
      render(<ReimbursementPanel programId={randomUUID()} userId={randomUUID()} reports={[source]}/>);
      await screen.findByRole("button", { name: "Synthetic packet · Accepted" });
      fireEvent.change(screen.getByLabelText("Closeout source report"), { target: { value: source.id } });
      expect(screen.getByRole("button", { name: "Save closeout review (JSON)" })).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Reload packet history" }));
      await screen.findByText("Synthetic interrupted history read");
      expect(screen.queryByRole("button", { name: "Save closeout review (JSON)" })).not.toBeInTheDocument();
    } finally { vi.unstubAllGlobals(); }
  });

  it("warns about saved changes only when a lost reply could have saved some", async () => {
    const { source, history } = closeoutFixture();
    const claim = history.claims[0];
    const packet = { ...source, id: randomUUID(), snapshot: { ...source.snapshot, reimbursement: { claimId: claim.id, packetVersion: 1, reimbursementTotal: "9.00" } } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ ...history, reports: [packet] }) }).mockRejectedValue(new TypeError("Failed to fetch")));
    try {
      render(<ReimbursementPanel programId={randomUUID()} userId={randomUUID()} reports={[source]}/>);
      fireEvent.click(await screen.findByRole("button", { name: "Synthetic packet · Accepted" }));
      fireEvent.click(await screen.findByRole("button", { name: "Check packet PDF" }));
      expect(await screen.findByText(/Could not check the packet file\. Check your connection and try again\./)).not.toHaveTextContent("saved changes");
      fireEvent.click(screen.getByRole("button", { name: "Prepare packet PDF" }));
      expect(await screen.findByText(/while trying to prepare the packet file\. The action may have completed and saved changes\./)).toBeInTheDocument();
    } finally { vi.unstubAllGlobals(); }
  });

  it("names the box of a refused packet, moves there and keeps what was typed", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => init?.method === "POST"
      ? Response.json(refusedForm(reimbursementCommandSchema.safeParse(JSON.parse(String(init.body))).error!.issues), { status: 400 })
      : Response.json({ claims: [], events: [], reports: [] })));
    try {
      const { source } = closeoutFixture();
      render(<ReimbursementPanel programId={randomUUID()} userId={randomUUID()} reports={[source]}/>);
      fireEvent.change(await screen.findByLabelText("Issued source report"), { target: { value: source.id } });
      for (const [label, value] of [["Packet title", "First quarter"], ["Funding agreement and approved amount", "Agreement 7"], ["Forms the funder requires", "Form A"], ["Eligible cost 1", "about 1,000"]]) fireEvent.change(screen.getByLabelText(label), { target: { value } });
      fireEvent.click(screen.getByRole("button", { name: "Save packet draft" }));
      expect(await screen.findByText(/^Eligible cost 1: Enter a number such as/)).toHaveAttribute("role", "alert");
      expect(screen.getByLabelText("Eligible cost 1")).toHaveFocus();
      expect(screen.getByLabelText("Eligible cost 1")).toHaveValue("about 1,000");
      fireEvent.click(screen.getByRole("button", { name: "New reimbursement packet" }));
      expect(screen.queryByText(/^Eligible cost 1:/)).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  // Before a version is saved there is no section to go to, for anyone.
  it.each([[false, true], [true, true], [true, false]])("links the sections only when they are on the page: manager %s, version saved %s", async (canManage, saved) => {
    const body = { canManage, revisions: saved ? [{ id: randomUUID(), revision: 1, content_json: { elements: [] } }] : [], staff: [], actuals: [], periods: [], reports: [], events: [], rates: [], projects: [], contracts: [], deliverables: [], timeSources: [], spendSources: [], claims: [], records: [] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => body }));
    try {
      const { container } = render(<ReportingPanel canWrite programId={randomUUID()} workspaceId={randomUUID()} userId={randomUUID()}/>);
      await (saved ? screen.findByRole("heading", { name: "Actual work" }) : screen.findByText(/Save the work program before you enter time or costs/));
      for (const name of ["Period reports", "Budget position", "Reimbursement packets", "Closeout review", "Saved reconciliation"]) {
        const link = screen.queryByRole<HTMLAnchorElement>("link", { name });
        expect([name, link !== null]).toEqual([name, canManage && saved]);
        if (link) expect([name, container.querySelector(link.hash) !== null]).toEqual([name, true]);
      }
    } finally { vi.unstubAllGlobals(); }
  });

});
