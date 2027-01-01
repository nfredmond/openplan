// @vitest-environment jsdom
import "./helpers/work-program-session";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActualEntry } from "@/components/programs/work-program/actual-entry";
import { reimbursementEventWord, WorkProgramCalendar, workProgramWord } from "@/components/programs/work-program/display";
import { WorkProgramExports } from "@/components/programs/work-program/exports";
import { WorkProgramSources } from "@/components/programs/work-program/sources";
import { WorkProgramWorkflow } from "@/components/programs/work-program/workflow";
import type { WorkProgramPreparation, WorkProgramRevision, WorkProgramSource } from "@/lib/programs/work-program/types";
import { emptyWorkflow } from "@/lib/programs/work-program/workflow";

const hash = "a".repeat(64);
const revision = { id: "11111111-1111-4111-8111-111111111111", revision: 1, created_by: "user", content_sha256: hash } as WorkProgramRevision;
const answer = (body: unknown) => ({ ok: true, json: async () => body });

/** The words on the page, leaving out what a closed "Technical details" keeps folded away. */
function visibleWords(container: HTMLElement) {
  const copy = container.cloneNode(true) as HTMLElement;
  copy.querySelectorAll("details:not([open]) > :not(summary)").forEach(node => node.remove());
  return copy.textContent ?? "";
}

function renderWorkflow(state: Record<string, unknown>, rest: Record<string, unknown> = {}) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => answer(url.includes("/workflow")
    ? { state: { ...emptyWorkflow, ...state }, events: [], assignments: [], members: [], ...rest }
    : { status: "not_prepared" })));
  return render(<WorkProgramCalendar calendar={{ timeZone: "America/Los_Angeles", source: "workspace_setting" }}>
    <WorkProgramWorkflow programId="program" workspaceId="workspace" userId="user" dirty={false} canWrite documents={[]} onAmendment={vi.fn()}
      preparation={{ latest: revision, revisions: [revision], sources: [] } as unknown as WorkProgramPreparation} />
  </WorkProgramCalendar>);
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); sessionStorage.clear(); });

describe("the work program says stored values in plain words", () => {
  it("says a review file is not made yet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer({ status: "not_prepared" })));
    const { container } = render(<WorkProgramExports programId="program" revision={1} />);
    expect(await screen.findByText("HTML: Not made yet")).toBeInTheDocument();
    expect(container.textContent).not.toContain("not_prepared");
  });

  it("does not call a file finished when it cannot be downloaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer({ status: "succeeded", artifact: { checksum: null } })));
    render(<WorkProgramExports programId="program" revision={1} />);
    expect(await screen.findByText("PDF: Finished, but the file is not available yet")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
  });

  it("says no version is adopted, and folds the checksum away", async () => {
    const { container } = renderWorkflow({ status: "draft" });
    expect(await screen.findByText("Review status: Draft. No version adopted yet.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("HTML: Not made yet")).toBeInTheDocument());
    expect(visibleWords(container)).not.toMatch(/(revision|version|Adopted version:) none|not_prepared|SHA/);
    expect(visibleWords(container)).not.toContain(hash);
    const details = screen.getAllByText("Technical details")[0].closest("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(within(details).getByText(new RegExp(hash))).toBeInTheDocument();
  });

  it("names the adopted revision even when it is not among the loaded revisions", async () => {
    renderWorkflow({ status: "review", effective_revision_id: "99999999-9999-4999-8999-999999999999" },
      { effective: { revision: 7, revenue: "10", cost: "10", currency: "USD" } });
    expect(await screen.findByText("Review status: In review. Adopted version: 7.")).toBeInTheDocument();
  });

  it("shows history times on the workspace calendar", async () => {
    renderWorkflow({ status: "review", sequence: 1 }, { events: [{ id: "event", sequence: 1, kind: "submit", revision_id: revision.id, actor_id: "user",
      created_at: "2026-09-09T02:00:00Z", payload: { note: "Ready", visibility: "internal" }, evidence: [] }] });
    const recorded = await screen.findByText(/recorded/);
    expect(recorded.textContent).toMatch(/Sep 8, 2026/);
    expect(recorded.textContent).not.toContain("2026-09-09T02:00:00Z");
  });

  it("words source roles and folds the original's checksum away", () => {
    const { container } = render(<WorkProgramSources userId="user" programId="program" workspaceId="workspace" documents={[]} canWrite onAttached={vi.fn()} onPropose={vi.fn()} onSelectVersion={vi.fn()}
      sources={[{ id: "source", title: "Last year's program", source_role: "predecessor", page_count: 4, document_id: "document", document_checksum: hash, versions: [], extraction_json: { elements: [], warnings: [] } } as unknown as WorkProgramSource]} />);
    expect(screen.getByText(/Last year's program · Predecessor · 4 PDF pages/)).toBeInTheDocument();
    container.querySelectorAll("details").forEach(node => { if (!node.textContent?.startsWith("Technical details")) node.setAttribute("open", ""); });
    expect(visibleWords(container)).not.toContain(hash);
  });

  it("offers entry kinds in words and still saves the stored value", () => {
    render(<ActualEntry programId="program" disabled={false} save={vi.fn()} data={{ canManage: true, staff: [], revisions: [] }} />);
    const kinds = within(screen.getByLabelText("Entry kind")).getAllByRole("option") as HTMLOptionElement[];
    expect(kinds.map(kind => kind.textContent)).toEqual(["Labor", "Expense", "Opening balance", "Commitment", "Billed", "Payment"]);
    expect(kinds.map(kind => kind.value)).toEqual(["labor", "expense", "opening", "commitment", "billed", "payment"]);
  });

  it.each([["not_prepared", "Not made yet"], ["queued", "Waiting to start"], ["pending", "Waiting for review"], ["accepted", "Accepted"], [null, "Unknown"]])("words %s", (value, words) => {
    expect(workProgramWord(value)).toBe(words);
  });
  it("words what happened to a reimbursement packet", () => {
    expect(["save", "review", "submit", "return", "accept"].map(reimbursementEventWord)).toEqual(["Draft saved", "Reviewed", "Submitted", "Returned for changes", "Accepted"]);
  });
});
