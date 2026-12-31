import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { packetFixture } from "./helpers/owp-reimbursement-fixture";
import { carryoverAllocations, closeoutRefundBalance, closeoutClaimBalance, closeoutCommandSchema, initialCloseoutAssessment, type CloseoutData, type CloseoutSource } from "@/lib/programs/work-program/closeout";
import { refusedForm } from "@/lib/programs/work-program/refusals";
import { SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { CloseoutPanel } from "@/components/programs/work-program/closeout-panel";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";

function example(): CloseoutData {
  const { report, actual, draft } = packetFixture();
  const sourceReport = structuredClone(report); delete sourceReport.snapshot.reimbursement;
  const source: CloseoutSource = { report: sourceReport, actuals: [{ ...actual, currency: "USD" }, ...["USD", "EUR"].map(currency => ({ ...actual, id: randomUUID(), entry_id: randomUUID(), currency, source_key: `synthetic-${currency}-receipt`, kind: "payment" as const, amount: "7.00", hours: null, detail: { ...actual.detail, description: `Synthetic ${currency} receipt`, kind: "payment" as const, amount: "7.00", hours: null } }))], successors: [], reimbursement: { claims: [{ id: report.snapshot.reimbursement!.claimId, version: 2, state: "reviewed", current_report_id: report.id, draft }], reports: [report], events: [] } };
  return { source, sourceHash: "a".repeat(64), records: [] };
}
function savedRecord(data: CloseoutData, assessment = initialCloseoutAssessment(data.source)) {
  return { id: randomUUID(), version: 1, state: "draft" as const, report_id: data.source.report.id, source_hash: data.sourceHash, content_hash: "b".repeat(64), actor_id: randomUUID(), created_at: "2026-09-09T00:00:00Z", content: { source: data.source, assessment, note: "" } };
}
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); });
describe("saved closeout evidence and recovery", () => {
  it("restores unsent reconciliation after losing reporting access and keeps the note out of a draft save", async () => {
    const data = example(), report = data.source.report;
    let reads = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (init.method === "POST") return Response.json({ version: 1 });
      if (url.includes("/closeout")) return Response.json(data);
      if (url.endsWith("/reimbursement")) return Response.json(data.source.reimbursement);
      if (++reads === 2) return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
      return Response.json({ canManage: true, staff: [], revisions: [report.snapshot.baseline], periods: [], events: [], reports: [report] });
    }));
    render(<ReportingPanel programId={randomUUID()} workspaceId="team" userId={randomUUID()} canWrite/>);
    const selector = await screen.findByLabelText("Reconciliation source report");
    await waitFor(() => expect(selector).toBeEnabled());
    fireEvent.change(selector, { target: { value: report.id } });
    const field = "Register completeness and reconciliation evidence", note = "Reconciliation approval or reopening evidence";
    fireEvent.change(await screen.findByLabelText(field), { target: { value: "Evidence" } });
    fireEvent.change(screen.getByLabelText(note), { target: { value: "Unsent note" } });
    const reload = () => fireEvent.click(screen.getByRole("button", { name: "Reload entries" }));
    reload();
    await screen.findByText(/Reporting unavailable/);
    expect(screen.queryByLabelText(field)).toBeNull();
    reload();
    expect(await screen.findByLabelText(field)).toHaveValue("Evidence");
    expect(screen.getByLabelText(note)).toHaveValue("Unsent note");
    fireEvent.click(screen.getByRole("button", { name: "Save reconciliation draft" }));
    await screen.findByText(/Saved reconciliation version 1/);
    expect(screen.getByLabelText(note)).toHaveValue("Unsent note");
  });
  it("starts amounts and work unassessed and never converts accepted claims to cash", () => {
    const { source } = example(); source.reimbursement.claims[0].state = "accepted";
    const assessment = initialCloseoutAssessment(source);
    expect(assessment.claims[0]).toMatchObject({ receipts: [], refundDue: null, evidence: "" });
    expect(assessment.work[0]).toMatchObject({ disposition: "unassessed", successorRevisionId: null, amount: null });
    expect(closeoutClaimBalance(source, source.reimbursement.claims[0].id, assessment)).toBeNull();
    assessment.claims[0].evidence = "Synthetic bank reconciliation";
    assessment.claims[0].receipts = [{ actualVersionId: randomUUID(), amount: "7.03" }];
    expect(closeoutClaimBalance(source, source.reimbursement.claims[0].id, assessment)).toBe("2.97");
    assessment.claims[0].receipts[0].amount = "11.00";
    expect(closeoutClaimBalance(source, source.reimbursement.claims[0].id, assessment)).toBe("-1.00");
  });
  it("multi carryover reads legacy mappings without changing retry identity and validates allocation amounts", () => {
    const data = example(), assessment = initialCloseoutAssessment(data.source), row = assessment.work[0];
    expect(carryoverAllocations(row)).toEqual([]);
    Object.assign(row, { disposition: "carryover", successorRevisionId: randomUUID(), successorElementId: randomUUID(), sourceFundId: randomUUID(), successorFundId: randomUUID(), amount: "12.30" });
    const before = JSON.stringify(row), allocations = carryoverAllocations(row);
    expect(allocations).toEqual([{ successorRevisionId: row.successorRevisionId, successorElementId: row.successorElementId, sourceFundId: row.sourceFundId, successorFundId: row.successorFundId, amount: "12.30" }]);
    expect(JSON.stringify(row)).toBe(before);
    const command = { kind: "save", requestId: randomUUID(), reportId: data.source.report.id, expectedVersion: 0, sourceHash: data.sourceHash, assessment };
    expect(closeoutCommandSchema.parse(command)).toEqual(command);
    row.allocations = [{ ...allocations[0], amount: "0.001" }];
    expect(closeoutCommandSchema.safeParse(command).success).toBe(false);
    row.allocations[0].amount = "0.00";
    expect(closeoutCommandSchema.parse(command)).toEqual(command);
    expect(carryoverAllocations(row)).toEqual(row.allocations);
    row.allocations = Array.from({ length: 101 }, () => ({ ...allocations[0] }));
    expect(closeoutCommandSchema.safeParse(command).success).toBe(false);
    row.allocations = [];
    expect(carryoverAllocations(row)).toEqual([]);
  });
  it("multi carryover form saves distinct rows, clears dependent choices and supports removal", async () => {
    const data = example(), bodies: unknown[] = [], baseline = data.source.report.snapshot.baseline;
    data.source.successors = [1, 2].map(revision => ({ ...baseline, id: randomUUID(), program_id: randomUUID(), revision, title: `Successor ${revision}`, content_json: { ...baseline.content_json, preparation: { ...baseline.content_json.preparation!, funds: baseline.content_json.preparation!.funds.map(f => ({ ...f, kind: "carryover" as const })) } } }));
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === "POST") { bodies.push(JSON.parse(String(options.body))); return Response.json({ error: "Synthetic retained uncertain save" }, { status: 503 }); }
      return Response.json(data);
    }));
    render(<CloseoutPanel programId={randomUUID()} userId={randomUUID()} reports={[data.source.report]}/>);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: data.source.report.id } });
    await screen.findByLabelText("Work 1 disposition");
    fireEvent.change(screen.getByLabelText("Work 1 disposition"), { target: { value: "carryover" } });
    const set = (n: number, label: string, value: string) => fireEvent.change(screen.getByLabelText(`Work 1 allocation ${n} ${label}`), { target: { value } });
    const target = data.source.successors[0], fund = target.content_json.preparation!.funds[0], element = target.content_json.elements[0];
    set(1, "next cycle version", target.id); set(1, "next cycle element", element.id); set(1, "source fund", fund.id); set(1, "next cycle fund", fund.id); set(1, "carryover amount", "12.30");
    fireEvent.click(screen.getByRole("button", { name: "Add carryover allocation to work 1" }));
    set(2, "next cycle version", target.id); set(2, "next cycle element", element.id); set(2, "source fund", fund.id); set(2, "next cycle fund", fund.id); set(2, "carryover amount", "7.70");
    set(2, "next cycle version", data.source.successors[1].id);
    expect(screen.getByLabelText("Work 1 allocation 2 next cycle element")).toHaveValue("");
    expect(screen.getByLabelText("Work 1 allocation 2 next cycle fund")).toHaveValue("");
    set(2, "next cycle element", element.id); set(2, "next cycle fund", fund.id);
    expect(screen.getAllByText(`Source funding: ${fund.name} · ${fund.vintage}.`)).toHaveLength(2);
    expect(screen.getAllByText((_content, node) => node?.tagName === "P" && node.textContent?.includes(`Fund: ${fund.name} · ${fund.vintage}.`) === true)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Add carryover allocation to work 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove allocation 3 from work 1" }));
    expect(screen.queryByLabelText("Work 1 allocation 3 next cycle version")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save reconciliation draft" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ assessment: { work: [{ successorRevisionId: null, successorElementId: null, sourceFundId: null, successorFundId: null, amount: null, allocations: [{ successorRevisionId: target.id, successorElementId: element.id, sourceFundId: fund.id, successorFundId: fund.id, amount: "12.30" }, { successorRevisionId: data.source.successors[1].id, successorElementId: element.id, sourceFundId: fund.id, successorFundId: fund.id, amount: "7.70" }] }] } });
  });
  it("refund matching preserves unknown, partial and excess disbursements separately from receipts", () => {
    const { source } = example(), assessment = initialCloseoutAssessment(source), row = assessment.claims[0];
    expect(closeoutRefundBalance(row)).toBeNull();
    row.refundDue = "6.00"; expect(closeoutRefundBalance(row)).toBeNull();
    row.evidence = "Synthetic outgoing payment reference";
    expect(closeoutRefundBalance(row)).toBe("6.00");
    row.refundPayments = [{ actualVersionId: randomUUID(), amount: "4.01" }];
    expect(closeoutRefundBalance(row)).toBe("1.99");
    expect(closeoutClaimBalance(source, row.claimId, assessment)).toBe("10.00");
    row.refundPayments[0].amount = "7.00";
    expect(closeoutRefundBalance(row)).toBe("-1.00");
    row.refundDue = null; expect(closeoutRefundBalance(row)).toBeNull();
  });
  it("refund matching retains legacy retry payloads and validates exact amounts", () => {
    const data = example(), command = { kind: "save", requestId: randomUUID(), reportId: data.source.report.id, expectedVersion: 0, sourceHash: data.sourceHash, assessment: initialCloseoutAssessment(data.source) };
    expect(closeoutCommandSchema.parse(command)).toEqual(command);
    command.assessment.claims[0].refundPayments = [{ actualVersionId: randomUUID(), amount: "0.001" }];
    expect(closeoutCommandSchema.safeParse(command).success).toBe(false);
    command.assessment.claims[0].refundPayments[0].amount = "4.01";
    expect(closeoutCommandSchema.parse(command)).toEqual(command);
  });
  it("refund matching sends the selected payment and amount and can remove a match", async () => {
    const data = example(), bodies: Record<string, unknown>[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === "POST") { bodies.push(JSON.parse(String(options.body))); return Response.json({ version: 1 }); }
      return Response.json(data);
    }));
    render(<CloseoutPanel programId={randomUUID()} userId={randomUUID()} reports={[data.source.report]}/>);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: data.source.report.id } });
    await screen.findByRole("button", { name: "Match refund payment to claim 1" });
    fireEvent.click(screen.getByRole("button", { name: "Match refund payment to claim 1" }));
    expect(screen.queryByRole("option", { name: /Synthetic EUR receipt/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Claim 1 refund payment 1"), { target: { value: data.source.actuals[1].id } });
    expect(screen.getByText(`Payment reference: ${data.source.actuals[1].detail.sourceReference}`)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Claim 1 refund payment 1 amount"), { target: { value: "4.00" } });
    fireEvent.change(screen.getByLabelText("Claim 1 refund due (blank means unknown)"), { target: { value: "6.00" } });
    fireEvent.change(screen.getByLabelText("Claim 1 reconciliation evidence"), { target: { value: "Synthetic outgoing reference" } });
    expect(screen.getByText(/Refund due less payments made: \$2\.00/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save reconciliation draft" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toMatchObject({ kind: "save", assessment: { claims: [{ refundPayments: [{ actualVersionId: data.source.actuals[1].id, amount: "4.00" }], refundDue: "6.00", evidence: "Synthetic outgoing reference" }] } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Match refund payment to claim 1" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Match refund payment to claim 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove refund payment 1 from claim 1" }));
    expect(screen.queryByLabelText("Claim 1 refund payment 1")).not.toBeInTheDocument();
  });
  it("names the box of a refused reconciliation and moves there", async () => {
    const data = example();
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options?: RequestInit) => options?.method === "POST"
      ? Response.json(refusedForm(closeoutCommandSchema.safeParse(JSON.parse(String(options.body))).error!.issues), { status: 400 })
      : Response.json(data)));
    render(<CloseoutPanel programId={randomUUID()} userId={randomUUID()} reports={[data.source.report]}/>);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: data.source.report.id } });
    const due = await screen.findByLabelText("Claim 1 refund due (blank means unknown)");
    fireEvent.change(due, { target: { value: "6 dollars" } });
    fireEvent.click(screen.getByRole("button", { name: "Save reconciliation draft" }));
    expect(await screen.findByText(/^Claim 1 refund due \(blank means unknown\): Enter a number such as/)).toHaveAttribute("role", "alert");
    expect(due).toHaveFocus();
    expect(due).toHaveValue("6 dollars");
  });
  it("rejects malformed money and unapproved command fields", () => {
    const data = example(); const command = { kind: "save", requestId: randomUUID(), reportId: data.source.report.id, expectedVersion: 0, sourceHash: data.sourceHash, assessment: initialCloseoutAssessment(data.source) };
    expect(closeoutCommandSchema.safeParse(command).success).toBe(true);
    command.assessment.claims[0].refundDue = "0.001";
    expect(closeoutCommandSchema.safeParse(command).success).toBe(false);
    expect(closeoutCommandSchema.safeParse({ ...command, kind: "approve", assessment: undefined, note: "", actorId: randomUUID() }).success).toBe(false);
  });
  it("retains the original closeout after an account switch and a failed read", async () => {
    const data = example(), userId = randomUUID(), programId = randomUUID();
    const key = `owp-closeout-pending:${userId}:${programId}`, requests: RequestInit[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      requests.push(init);
      if (init.method === "POST") return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
      return [1, 4].includes(requests.length) ? Response.json(data) : Response.json({ error: "Read failed" }, { status: 503 });
    }));
    const form = (editor: string) => <CloseoutPanel programId={programId} userId={editor} reports={[data.source.report]}/>;
    const view = render(form(userId));
    await waitFor(() => expect(screen.getByLabelText("Reconciliation source report")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: data.source.report.id } });
    fireEvent.click(await screen.findByRole("button", { name: "Save reconciliation draft" }));
    await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByLabelText("Reconciliation source report")).toBeNull();
    expect(localStorage.getItem(key)).toBe(requests[1].body);
    view.rerender(form("other"));
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    view.rerender(form(userId));
    await screen.findByText("Read failed");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload reconciliation" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
    expect(requests.map(r => new Headers(r.headers).get("x-openplan-expected-user"))).toEqual(Array(5).fill(userId));
    expect(JSON.parse(String(requests[4].body))).toEqual(JSON.parse(String(requests[1].body)));
    expect(localStorage.getItem(key)).toBe(requests[1].body);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByLabelText("Reconciliation source report")).toBeNull();
  });
  it("keeps typed reconciliation and evidence when another save is confirmed", async () => {
    const data = example(), userId = randomUUID(), programId = randomUUID(), reportId = data.source.report.id;
    const other = { kind: "save", requestId: randomUUID(), reportId, expectedVersion: 0, sourceHash: data.sourceHash, assessment: initialCloseoutAssessment(data.source) };
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") return Response.json(data);
      posts.push(JSON.parse(String(init.body)));
      return Response.json({ version: 1 });
    }));
    render(<CloseoutPanel programId={programId} userId={userId} reports={[data.source.report]}/>);
    await waitFor(() => expect(screen.getByLabelText("Reconciliation source report")).toBeEnabled());
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: reportId } });
    const field = "Register completeness and reconciliation evidence", note = "Reconciliation approval or reopening evidence";
    fireEvent.change(await screen.findByLabelText(field), { target: { value: "Local Y" } });
    fireEvent.change(screen.getByLabelText(note), { target: { value: "Local note" } });
    localStorage.setItem(`owp-closeout-pending:${userId}:${programId}`, JSON.stringify(other));
    fireEvent.click(screen.getByRole("button", { name: "Save reconciliation draft" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByLabelText(field)).toBeEnabled());
    expect(posts).toEqual([other]);
    expect(screen.getByLabelText(field)).toHaveValue("Local Y");
    expect(screen.getByLabelText(note)).toHaveValue("Local note");
    expect(screen.getByText(/earlier.*saved.*still unsaved/i)).toBeInTheDocument();
  });
  it("opens an older tab's displaced reconciliation only after reading that report", async () => {
    const data = example(), report = data.source.report, other = example();
    const programId = randomUUID(), userId = randomUUID();
    const assessment = { ...initialCloseoutAssessment(data.source), registerEvidence: "Earlier register" };
    sessionStorage.setItem(`owp-decisions:team:${programId}:${userId}`, JSON.stringify({
      reconciliation: { reportId: report.id, sourceHash: data.sourceHash, version: 0, assessment },
    }));
    data.records.push(savedRecord(data));
    let denied = true;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("/closeout")) return denied ? Response.json({ error: "Access withdrawn" }, { status: 403 })
        : Response.json(url.includes(report.id) ? data : other);
      if (url.endsWith("/reimbursement")) return Response.json(data.source.reimbursement);
      return Response.json({ canManage: true, staff: [], revisions: [report.snapshot.baseline], periods: [], events: [], reports: [report, other.source.report] });
    });
    render(<ReportingPanel programId={programId} workspaceId="team" userId={userId} canWrite/>);
    await screen.findByText(/Access withdrawn/);
    expect(screen.queryByLabelText("Earlier reconciliation draft")).toBeNull();
    denied = false;
    expect(screen.queryByLabelText("Hours")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload entries" }));
    const copy = await screen.findByLabelText<HTMLTextAreaElement>("Earlier reconciliation draft");
    expect(JSON.parse(copy.value)).toEqual(assessment);
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: other.source.report.id } });
    await screen.findByLabelText("Register completeness and reconciliation evidence");
    expect(screen.queryByLabelText("Earlier reconciliation draft")).toBeNull();
  });
  it.each(["unchanged", "version", "source", "full tab", "partial tab", "confirmed"])("recovers the exact reconciliation after retry (%s)", async scenario => {
    const data = example(), report = data.source.report, posts: string[] = [];
    const props = { programId: randomUUID(), workspaceId: "team", userId: randomUUID(), canWrite: true };
    const editor = <ReportingPanel {...props}/>;
    const unchanged = scenario === "unchanged" || scenario === "partial tab";
    const tab = sessionStorage;
    const fillTab = () => vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => tab.getItem(key), removeItem: (key: string) => tab.removeItem(key),
      setItem: () => { throw new DOMException("Full", "QuotaExceededError"); },
    });
    if (scenario === "full tab") fillTab();
    const field = "Register completeness and reconciliation evidence", amount = "Claim 1 receipt 1 amount";
    const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (init.method === "POST") {
        posts.push(String(init.body));
        if (posts.length === 1) return Response.json({}, { status: 503 });
        if (posts.length === 2 && scenario !== "confirmed") return unchanged
          ? Response.json({ error: "Receipt allocations exceed payment" }, { status: 400 })
          : Response.json({ error: "Closeout changed" }, { status: 409 });
        return Response.json({ version: data.records.length + 1 });
      }
      if (url.includes("/closeout")) return Response.json(data);
      if (url.endsWith("/reimbursement")) return Response.json(data.source.reimbursement);
      return Response.json({ canManage: true, staff: [], revisions: [report.snapshot.baseline], periods: [], events: [], reports: [report] });
    });
    const view = render(editor);
    const selector = await screen.findByLabelText("Reconciliation source report");
    await waitFor(() => expect(selector).toBeEnabled());
    change("Reconciliation source report", report.id);
    await screen.findByLabelText(field);
    change(field, "  Checked  ");
    if (scenario === "partial tab") fillTab();
    click("Match receipt to claim 1");
    const payment = data.source.actuals.find(a => a.kind === "payment" && a.currency === "USD")!;
    change("Claim 1 receipt 1", payment.id);
    change(amount, unchanged ? "8.00" : "7.00");
    change("Claim 1 reconciliation evidence", "  Original bank reference  ");
    click("Save reconciliation draft");
    await screen.findByRole("button", { name: "Retry" });
    view.unmount();
    const original = JSON.parse(posts[0]);
    expect(closeoutCommandSchema.safeParse(original).success).toBe(true);
    if (scenario === "version" || scenario === "confirmed") {
      data.records.push(savedRecord(data, { ...initialCloseoutAssessment(data.source), registerEvidence: "Current register" }));
    } else if (!unchanged) {
      data.source.actuals = data.source.actuals.filter(row => row.id !== payment.id);
      data.sourceHash = "d".repeat(64);
    }
    const reopened = render(editor);
    await screen.findByLabelText(field);
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled());
    click("Retry");
    await screen.findByText(scenario === "confirmed" ? /Saved reconciliation version/ : /retry was refused/i);
    expect(posts).toEqual([posts[0], posts[0]]);
    const earlier = "Earlier reconciliation draft";
    if (scenario === "confirmed") {
      expect(screen.queryByLabelText(earlier)).toBeNull();
      expect(JSON.stringify(sessionStorage)).not.toContain("Original bank reference");
      return;
    }
    const checkCopy = () => {
      const copy = screen.getByLabelText<HTMLTextAreaElement>(earlier);
      expect(copy).toHaveAttribute("readonly");
      expect(JSON.parse(copy.value)).toEqual(original.assessment);
    };
    if (scenario === "partial tab") {
      expect(screen.getByLabelText(field)).toHaveValue("  Checked  ");
      checkCopy();
      vi.stubGlobal("sessionStorage", tab);
      change(field, "Review in progress");
      click("Save reconciliation draft");
      await screen.findByText(/Saved reconciliation version/);
      checkCopy();
      expect(screen.queryByLabelText(amount)).toBeNull();
      return;
    }
    if (!unchanged) {
      expect(screen.getByLabelText(field)).toHaveValue(scenario === "version" ? "Current register" : "");
      expect(screen.queryByLabelText(amount)).toBeNull();
      checkCopy();
      if (scenario === "full tab") {
        expect(screen.getByText(/could not update the review notes/)).toBeInTheDocument();
        vi.stubGlobal("sessionStorage", tab);
      }
      change(field, "Later edit");
      checkCopy();
      reopened.unmount();
      const other = render(<ReportingPanel {...props} userId={randomUUID()}/>);
      const selector = await screen.findByLabelText("Reconciliation source report");
      await waitFor(() => expect(selector).toBeEnabled());
      change("Reconciliation source report", report.id);
      await screen.findByLabelText(field);
      expect(screen.queryByLabelText(earlier)).toBeNull();
      other.unmount();
      const again = render(editor);
      expect(await screen.findByLabelText(field)).toHaveValue("Later edit");
      checkCopy();
      click("Save reconciliation draft");
      await screen.findByText(/Saved reconciliation version/);
      expect(JSON.parse(posts[2])).toMatchObject({
        expectedVersion: data.records.length, sourceHash: data.sourceHash,
        assessment: { ...initialCloseoutAssessment(data.source), registerEvidence: "Later edit" },
      });
      checkCopy();
      again.unmount();
      render(editor);
      await screen.findByLabelText(earlier);
      checkCopy();
      expect(screen.getByLabelText(field)).not.toHaveValue("Later edit");
      return;
    }
    expect(screen.queryByLabelText(earlier)).toBeNull();
    expect(screen.getByLabelText(field)).toHaveValue("  Checked  ");
    expect(screen.getByLabelText("Claim 1 receipt 1")).toHaveValue(payment.id);
    expect(screen.getByLabelText(amount)).toHaveValue("8.00");
    change(amount, payment.amount!);
    click("Save reconciliation draft");
    await screen.findByText(/Saved reconciliation version 1/);
    expect(JSON.parse(posts[2]).requestId).not.toBe(JSON.parse(posts[0]).requestId);
    reopened.unmount();
    render(editor);
    const selected = await screen.findByLabelText("Reconciliation source report");
    await waitFor(() => expect(selected).toBeEnabled());
    change("Reconciliation source report", report.id);
    expect(await screen.findByLabelText(field)).toHaveValue("");
    expect(screen.queryByLabelText(amount)).toBeNull();
  });
  it("retains an uncertain save across remount and retries exactly once without allowing a second command", async () => {
    const data = example(), programId = randomUUID(), userId = randomUUID(), bodies: string[] = [];
    const fetcher = vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === "POST") { bodies.push(String(options.body)); return Response.json({ error: "Synthetic interrupted response" }, { status: 503 }); }
      return Response.json(data);
    }); vi.stubGlobal("fetch", fetcher);
    const view = render(<CloseoutPanel programId={programId} userId={userId} reports={[data.source.report]}/>);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: data.source.report.id } });
    fireEvent.change(await screen.findByLabelText("Register completeness and reconciliation evidence"), { target: { value: "  Reviewed  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save reconciliation draft" }));
    await screen.findByText(/Your last save may have gone through/);
    expect(screen.getByRole("button", { name: "Save reconciliation draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save reconciliation approval" })).toBeDisabled();
    view.unmount();
    render(<CloseoutPanel programId={programId} userId={userId} reports={[data.source.report]}/>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(bodies).toHaveLength(2));
    expect(bodies[0]).toContain("  Reviewed  ");
    expect(bodies[1]).toBe(bodies[0]);
    expect(JSON.parse(localStorage.getItem(`owp-closeout-pending:${userId}:${programId}`)!)).toEqual(JSON.parse(bodies[0]));
  });
  it("keeps refused closing evidence out of reopening and a later closure", async () => {
    const data = example(), report = data.source.report;
    data.records = [{ ...savedRecord(data), state: "approved" }];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => init.method === "POST"
      ? Response.json({}, { status: 409 }) : Response.json(data));
    render(<CloseoutPanel programId={randomUUID()} userId={randomUUID()} reports={[report]}/>);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: report.id } });
    const label = "Reconciliation approval or reopening evidence";
    fireEvent.change(await screen.findByLabelText(label), { target: { value: "Close only" } });
    const close = screen.getByRole("button", { name: "Close accounting period" });
    fireEvent.click(close);
    await waitFor(() => expect(close).toBeEnabled());
    expect(screen.getByRole("button", { name: "Reopen approved reconciliation" })).toBeDisabled();
    data.closures = [{ id: randomUUID(), period_id: report.period_id, version: 1, kind: "close_period",
      starts_on: "2026-07-01", ends_on: "2026-08-31", reconciliation_id: data.records[0].id,
      content: { note: "Other approval" }, content_hash: "c".repeat(64), actor_id: randomUUID(), created_at: report.issued_at }];
    fireEvent.click(screen.getByRole("button", { name: "Reload reconciliation" }));
    expect(await screen.findByRole("button", { name: "Reopen accounting period" })).toBeDisabled();
    expect(screen.getByText("Close only")).toBeInTheDocument();
  });
  it.each(["saved report", "new draft", "changed source", "changed version"])("isolates approval evidence for a %s", async scenario => {
    const first = example(), second = example();
    first.records = [savedRecord(first)];
    const sameReport = scenario === "changed source" || scenario === "changed version";
    if (sameReport) {
      second.source.report = first.source.report;
      if (scenario === "changed source") second.sourceHash = "c".repeat(64);
      else second.source = first.source;
    }
    if (scenario !== "new draft") second.records = [savedRecord(second)];
    if (scenario === "changed version") second.records[0].version = 2;
    const posts: unknown[] = [];
    let selected = first;
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") return Response.json(selected);
      const command = closeoutCommandSchema.parse(JSON.parse(String(init.body)));
      posts.push(command);
      if (command.kind === "save") selected.records = [savedRecord(selected, command.assessment)];
      return Response.json({ version: command.expectedVersion + 1 });
    });
    const reports = sameReport ? [first.source.report] : [first.source.report, second.source.report];
    render(<CloseoutPanel programId={randomUUID()} userId={randomUUID()} reports={reports}/>);
    const label = "Reconciliation approval or reopening evidence";
    const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    async function open(data: CloseoutData) {
      selected = data;
      const selector = screen.getByLabelText("Reconciliation source report");
      await waitFor(() => expect(selector).toBeEnabled());
      if (sameReport && screen.queryByLabelText(label)) click("Reload reconciliation");
      else fireEvent.change(selector, { target: { value: data.source.report.id } });
      await screen.findByLabelText(label);
    }
    await open(first);
    fireEvent.change(screen.getByLabelText(label), { target: { value: "August only" } });
    await open(second);
    if (sameReport) expect(screen.getByText("August only")).toBeInTheDocument();
    else expect(screen.queryByText("August only")).toBeNull();
    if (scenario === "new draft") {
      fireEvent.change(screen.getByLabelText("Register completeness and reconciliation evidence"), { target: { value: "September register" } });
      click("Save reconciliation draft");
      await screen.findByText(/Saved reconciliation version 1/);
    }
    expect(screen.getByLabelText(label)).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save reconciliation approval" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(label), { target: { value: "Current evidence" } });
    click("Save reconciliation approval");
    await screen.findByText(scenario === "changed version" ? /Saved reconciliation version 3/ : /Saved reconciliation version 2/);
    expect(posts.at(-1)).toMatchObject({ kind: "approve", reportId: second.source.report.id, sourceHash: second.sourceHash, note: "Current evidence" });
    expect(screen.getByLabelText(label)).toHaveValue("");
    await open(first);
    expect(screen.getByLabelText(label)).toHaveValue("August only");
  });

  it("requires a saved current assessment for approval and hides private exports after a failed reload", async () => {
    const data = example();
    data.records = [savedRecord(data)];
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json(data)).mockResolvedValueOnce(Response.json({ error: "Synthetic history unavailable" }, { status: 503 })).mockImplementation(async () => Response.json(data)); vi.stubGlobal("fetch", fetcher);
    render(<CloseoutPanel programId={randomUUID()} userId={randomUUID()} reports={[data.source.report]}/>);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: data.source.report.id } });
    await screen.findByRole("button", { name: "Save reconciliation version 1 JSON" });
    fireEvent.change(screen.getByLabelText("Reconciliation approval or reopening evidence"), { target: { value: "Synthetic authority" } });
    expect(screen.getByRole("button", { name: "Save reconciliation approval" })).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Match receipt to claim 1" }));
    expect(screen.getByRole("option", { name: /Synthetic USD receipt · \$7\.00/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Synthetic EUR receipt/ })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Register completeness and reconciliation evidence"), { target: { value: "Unsaved edits" } });
    expect(screen.getByRole("button", { name: "Save reconciliation approval" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reload reconciliation" }));
    await screen.findByText("Synthetic history unavailable");
    expect(screen.queryByRole("button", { name: "Save reconciliation version 1 JSON" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save reconciliation approval" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reload reconciliation" }));
    await screen.findByRole("button", { name: "Save reconciliation version 1 JSON" });
    expect(screen.queryByText("Synthetic history unavailable")).not.toBeInTheDocument();
    const evidence = "Register completeness and reconciliation evidence";
    expect(screen.getByLabelText(evidence)).toHaveValue("Unsaved edits");
    data.sourceHash = "f".repeat(64);
    fireEvent.click(screen.getByRole("button", { name: "Reload reconciliation" }));
    expect(await screen.findByLabelText(evidence)).not.toHaveValue("Unsaved edits");
    expect(screen.getByRole("button", { name: "Save reconciliation approval" })).toBeDisabled();
  });
  it("closes separately from approval, retains uncertain decisions and requires period reopening before correction", async () => {
    const data = example(), programId = randomUUID(), userId = randomUUID(), bodies: Record<string, unknown>[] = [];
    const record = { id: randomUUID(), version: 2, state: "approved" as const, report_id: data.source.report.id, source_hash: data.sourceHash, content_hash: "b".repeat(64), actor_id: userId, created_at: "2026-09-09T00:00:00Z", content: { source: data.source, assessment: initialCloseoutAssessment(data.source), note: "Synthetic approval" } };
    data.records = [record]; data.closures = [];
    let loseResponse = true;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === "POST") {
        const command = JSON.parse(String(options.body)); bodies.push(command);
        if (loseResponse) { loseResponse = false; return Response.json({ error: "Synthetic lost closure response" }, { status: 503 }); }
        data.closures = [{ id: randomUUID(), period_id: data.source.report.period_id, version: 1, kind: "close_period", starts_on: "2026-07-01", ends_on: "2026-08-31", reconciliation_id: record.id, content: { note: "Synthetic closure authority" }, content_hash: "c".repeat(64), actor_id: userId, created_at: "2026-09-09T00:00:00Z" }];
        return Response.json({ version: 1 });
      }
      return Response.json(data);
    }));
    const view = render(<CloseoutPanel programId={programId} userId={userId} reports={[data.source.report]}/>);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText("Reconciliation source report"), { target: { value: data.source.report.id } });
    await screen.findByRole("button", { name: "Close accounting period" });
    expect(screen.getByRole("button", { name: "Close accounting period" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Reconciliation approval or reopening evidence"), { target: { value: "Synthetic closure authority" } });
    fireEvent.click(screen.getByRole("button", { name: "Close accounting period" }));
    await screen.findByText(/Your last save may have gone through/);
    expect(screen.getByRole("button", { name: "Close accounting period" })).toBeDisabled();
    expect(bodies[0]).toMatchObject({ kind: "close_period", expectedClosureVersion: 0, expectedVersion: 2, sourceHash: data.sourceHash, reportId: record.report_id });
    view.unmount();
    render(<CloseoutPanel programId={programId} userId={userId} reports={[data.source.report]}/>);
    await waitFor(() => expect(screen.getByRole("button", { name: "Retry" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: "Reopen accounting period" });
    expect(bodies[1]).toEqual(bodies[0]);
    expect(screen.getByRole("button", { name: "Reopen approved reconciliation" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save reconciliation draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save period decision 1 JSON" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Reconciliation approval or reopening evidence"), { target: { value: "Synthetic authorized correction" } });
    expect(screen.getByRole("button", { name: "Reopen approved reconciliation" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reopen accounting period" }));
    await waitFor(() => expect(bodies[2]).toMatchObject({ kind: "reopen_period", expectedClosureVersion: 1, note: "Synthetic authorized correction" }));
  });
});

it("keeps unsent reconciliation when access recovery discovers a different request for the same report", async () => {
  const data = example(), report = data.source.report, programId = randomUUID(), userId = randomUUID();
  const other = { kind: "save", requestId: randomUUID(), reportId: report.id, expectedVersion: 0, sourceHash: data.sourceHash,
    assessment: { ...initialCloseoutAssessment(data.source), registerEvidence: "Earlier evidence" } };
  const key = `owp-closeout-pending:${userId}:${programId}`, posts: unknown[] = [];
  let reads = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      data.records.push({ id: randomUUID(), version: 1, state: "draft", report_id: report.id, source_hash: data.sourceHash, content_hash: "b".repeat(64), actor_id: userId, created_at: report.issued_at, content: { source: data.source, assessment: other.assessment, note: "" } });
      return Response.json({ version: 1 });
    }
    if (url.includes("/closeout")) return Response.json(data);
    if (url.endsWith("/reimbursement")) return Response.json(data.source.reimbursement);
    if (++reads === 2) return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
    return Response.json({ canManage: true, staff: [], revisions: [report.snapshot.baseline], periods: [], events: [], reports: [report] });
  });
  render(<ReportingPanel programId={programId} workspaceId="team" userId={userId} canWrite/>);
  const selector = await screen.findByLabelText("Reconciliation source report");
  await waitFor(() => expect(selector).toBeEnabled());
  fireEvent.change(selector, { target: { value: report.id } });
  const field = "Register completeness and reconciliation evidence";
  fireEvent.change(await screen.findByLabelText(field), { target: { value: "Unsent evidence" } });
  localStorage.setItem(key, JSON.stringify(other));
  const reload = () => fireEvent.click(screen.getByRole("button", { name: "Reload entries" }));
  reload();
  await screen.findByText(/Reporting unavailable/);
  expect(screen.queryByLabelText(field)).toBeNull();
  reload();
  const retry = await screen.findByRole("button", { name: "Retry" });
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  await waitFor(() => expect(screen.getByLabelText(field)).toBeEnabled());
  expect(posts).toEqual([other]);
  expect(localStorage.getItem(key)).toBeNull();
  expect(screen.getByLabelText(field)).toHaveValue("Unsent evidence");
  expect(screen.getByText(/earlier.*saved.*still unsaved/i)).toBeInTheDocument();
});
