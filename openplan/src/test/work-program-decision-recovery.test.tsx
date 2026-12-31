// @vitest-environment jsdom
import { randomUUID } from "node:crypto";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { closeoutCommandSchema, initialCloseoutAssessment, type CloseoutData } from "@/lib/programs/work-program/closeout";
import { reimbursementCommandSchema } from "@/lib/programs/work-program/reimbursement";
import { managementCommandSchema } from "@/lib/programs/work-program/reporting";
import { packetFixture } from "./helpers/owp-reimbursement-fixture";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); });

const decisions = [
  ["period", "draft", "review", "Freeze report for review", "saved fragment"],
  ["packet", "draft", "review", "Freeze packet for review", "saved partial"],
  ["period", "draft", "review", "Freeze report for review", "saved later"],
  ["period", "draft", "review", "Freeze report for review", "empty"],
  ["period", "review", "return", "Return for changes", "partial"],
  ["period", "review", "issue", "Issue reviewed report", "stale"],
  ["period", "issued", "correct", "Start corrected version", "later"],
  ["packet", "draft", "review", "Freeze packet for review", "empty"],
  ["packet", "reviewed", "return", "Record return for correction", "partial"],
  ["packet", "reviewed", "submit", "Record that it was sent", "stale"],
  ["packet", "submitted", "accept", "Record that it was accepted", "later"],
  ["closeout", "draft", "approve", "Save reconciliation approval", "empty"],
  ["closeout", "approved", "reopen", "Reopen approved reconciliation", "partial"],
  ["closeout", "approved", "close_period", "Close accounting period", "partial"],
  ["closeout", "closed", "reopen_period", "Reopen accounting period", "stale"],
  ["closeout", "approved", "close_period", "Close accounting period", "source"],
  ["closeout", "approved", "close_period", "Close accounting period", "full"],
  ["closeout", "approved", "close_period", "Close accounting period", "later"],
  ["closeout", "approved", "close_period", "Close accounting period", "during retry"],
  ["period", "review", "return", "Return for changes", "access withdrawn"],
] as const;

it.each(decisions)("keeps %s %s %s evidence for %s (%s)", async (section, state, kind, action, scenario) => {
  const { report, actual, draft } = packetFixture();
  const props = { programId: randomUUID(), userId: randomUUID(), workspaceId: "team", canWrite: true };
  const period = { ...report.snapshot.period, version: 2, state };
  const claim = { id: randomUUID(), version: 2, state, draft };
  const packets = { claims: [claim], reports: [], events: [] };
  const source = { report, actuals: [{ ...actual, currency: "USD" }], successors: [], reimbursement: { ...packets, claims: [] } };
  const record = {
    id: randomUUID(), version: 2, state: state === "draft" ? "draft" as const : "approved" as const,
    report_id: report.id, source_hash: "a".repeat(64), content_hash: "b".repeat(64),
    actor_id: randomUUID(), created_at: report.issued_at, content: { source, assessment: initialCloseoutAssessment(source), note: "" },
  };
  const data: CloseoutData = { source, sourceHash: record.source_hash, records: [record], closures: [{
    id: randomUUID(), period_id: report.period_id, version: 7, kind: state === "closed" ? "close_period" : "reopen_period",
    starts_on: period.starts_on, ends_on: period.ends_on, reconciliation_id: record.id,
    content: { note: "Prior decision" }, content_hash: "c".repeat(64), actor_id: randomUUID(), created_at: report.issued_at,
  }] };
  const saved = scenario.startsWith("saved");
  const posts: string[] = [];
  const pending = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "POST") {
      posts.push(String(init.body));
      if (posts.length === 2 && saved) {
        period.state = "review";
        claim.state = "reviewed";
        return Response.json({ periodId: period.id, claimId: claim.id, version: 3, state: claim.state });
      }
      if (posts.length === 2 && (scenario === "during retry" || scenario === "access withdrawn")) return pending.promise;
      return Response.json({ error: "Version changed" }, { status: posts.length === 1 ? 503 : 409 });
    }
    if (url.includes("/closeout")) return Response.json(data);
    if (url.endsWith("/reimbursement")) return Response.json(packets);
    return Response.json({ canManage: true, staff: [], revisions: [report.snapshot.baseline], periods: [period], events: [], reports: [report] });
  });
  const closeout = section === "closeout", packet = section === "packet";
  const schema = closeout ? closeoutCommandSchema : packet ? reimbursementCommandSchema : managementCommandSchema;
  const label = closeout ? "Reconciliation approval or reopening evidence" :
    packet ? "Review note, or the receipt from the funder" : "Review, return, issue or correction note";
  const change = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  const button = (name: string) => screen.getByRole("button", { name });
  async function open() {
    if (closeout) {
      const picker = "Reconciliation source report";
      await waitFor(() => expect(screen.getByLabelText(picker)).toBeEnabled());
      change(picker, report.id);
    } else fireEvent.click(await screen.findByRole("button", { name: packet ? /^Synthetic packet/ : /^Synthetic August/ }));
    await screen.findByLabelText(label);
  }
  const tab = sessionStorage;
  const exhaust = () => vi.stubGlobal("sessionStorage", {
    getItem: tab.getItem.bind(tab), removeItem: tab.removeItem.bind(tab),
    setItem: () => { throw new DOMException("Full", "QuotaExceededError"); },
  });
  const editor = <ReportingPanel {...props}/>;
  const first = render(editor);
  await open();
  const note = "  Original evidence  ";
  if (scenario === "stale" || scenario === "saved fragment") change(label, "Older text");
  if (scenario !== "partial" && scenario !== "saved partial" && scenario !== "later") exhaust();
  change(label, note);
  if (scenario === "partial" || scenario === "saved partial") { expect(JSON.stringify(tab)).toContain(note); exhaust(); }
  expect(button(action)).toBeEnabled();
  fireEvent.click(button(action));
  await waitFor(() => expect(button("Retry")).toBeEnabled());
  if (scenario === "later") {
    change(label, "Later edit");
    // Older backups tagged a later edit with the still-pending request.
    if (section === "period") {
      const key = `owp-decisions:team:${props.programId}:${props.userId}`;
      const backup = JSON.parse(tab.getItem(key)!);
      backup.actionNotes[`period:${period.id}`].editedAfter = JSON.parse(posts[0]).requestId;
      tab.setItem(key, JSON.stringify(backup));
    }
  } else expect(screen.getByText(/could not update the review notes/)).toBeInTheDocument();
  first.unmount();
  if (scenario !== "full" && scenario !== "saved fragment") vi.stubGlobal("sessionStorage", tab);
  if (scenario === "source") data.sourceHash = "d".repeat(64);
  if (!closeout && scenario !== "later") { period.version++; claim.version++; }
  const second = render(editor);
  await waitFor(() => expect(button("Retry")).toBeEnabled());
  if (scenario === "saved later") {
    await open();
    change(label, "Later edit");
  }
  fireEvent.click(button("Retry"));
  if (scenario === "access withdrawn") {
    await waitFor(() => expect(posts).toHaveLength(2));
    second.rerender(<ReportingPanel {...props} canWrite={false}/>);
    await act(async () => pending.resolve(Response.json({}, { status: 409 })));
    expect(screen.queryByText(note.trim())).toBeNull();
    second.rerender(editor);
  } else {
    if (scenario === "during retry") {
      await screen.findByLabelText(label);
      change(label, "Later edit");
      await act(async () => pending.resolve(Response.json({}, { status: 409 })));
    }
    await screen.findByText(saved ? /earlier request was saved/i : /retry was refused/i);
  }
  expect(posts).toEqual([posts[0], posts[0]]);
  expect(schema.parse(JSON.parse(posts[0]))).toMatchObject({ kind, expectedVersion: 2, note: note.trim() });
  if (!closeout) await open();
  else await screen.findByLabelText(label);

  if (saved) {
    const next = packet ? "Record that it was sent" : "Issue reviewed report";
    if (scenario === "saved later") {
      expect(screen.getByLabelText(label)).toHaveValue("Later edit");
      expect(button(next)).toBeEnabled();
    } else {
      expect(button(next)).toBeDisabled();
      expect(screen.getByLabelText(label)).toHaveValue(scenario === "saved partial" ? note : "Older text");
      second.unmount();
      vi.stubGlobal("sessionStorage", tab);
      render(editor);
      await open();
      expect(button(next)).toBeDisabled();
      change(label, "New authority");
      expect(button(next)).toBeEnabled();
    }
    expect(posts).toHaveLength(2);
    return;
  }
  const version = kind === "close_period" || kind === "reopen_period" ? "2, period decision 7" : "2";
  function checkEvidence() {
    const summary = screen.getByText(`Earlier note for “${action}” · version ${version}`);
    expect(summary.parentElement!.querySelector("p")!.textContent).toBe(note);
  }
  if (scenario === "later" || scenario === "during retry") {
    expect(screen.getByLabelText(label)).toHaveValue("Later edit");
    if (scenario === "later") {
      expect(button(action)).toBeDisabled();
      change(label, "Edited after restore");
    }
    expect(button(action)).toBeEnabled();
  } else {
    const alternate = kind === "return" ? (packet ? "Record that it was sent" : "Issue reviewed report") :
      kind === "close_period" ? "Reopen approved reconciliation" : kind === "reopen" ? "Close accounting period" : action;
    expect(button(alternate)).toBeDisabled();
    if (scenario === "stale") expect(screen.getByLabelText(label)).toHaveValue("Older text");
    if (scenario === "full") {
      expect(screen.getByText(/could not update the review notes/)).toBeInTheDocument();
      vi.stubGlobal("sessionStorage", tab);
    }
    change(label, "Later edit");
    if (scenario !== "source") expect(button(alternate)).toBeEnabled();
  }
  checkEvidence();
  second.unmount();
  const other = render(<ReportingPanel {...props} userId={randomUUID()}/>);
  await open();
  expect(screen.queryByText(note.trim())).toBeNull();
  expect(screen.getByLabelText(label)).toHaveValue("");
  other.unmount();
  render(editor);
  await open();
  checkEvidence();
  expect(screen.getByLabelText(label)).toHaveValue(scenario === "later" ? "Edited after restore" : "Later edit");
});
