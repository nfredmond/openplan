// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkProgramEditor } from "@/components/programs/work-program/editor";
import { WorkProgramWorkflow } from "@/components/programs/work-program/workflow";
import { workProgramDraftSchema } from "@/lib/programs/work-program/schema";
import type { WorkProgramPreparation } from "@/lib/programs/work-program/types";
import { emptyWorkflow } from "@/lib/programs/work-program/workflow";

vi.mock("@/components/programs/work-program/exports", () => ({ WorkProgramExports: () => null }));
vi.mock("@/components/programs/work-program/sources", () => ({
  WorkProgramSources: ({ onAttached }: { onAttached: () => Promise<void> }) => <button type="button" onClick={() => void onAttached()}>Attach</button>,
}));

const KEY = "openplan-work-program:workspace:planner:program", BACK = /Your unsaved changes are back/, NEWER = "A newer version was saved. Load it before you save a review action.";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const saved = (revision: number, introduction: string) => ({
  id: id(revision), revision, created_by: id(90), content_sha256: String(revision).repeat(64), created_at: "2026-12-01T00:00:00Z",
  content_json: { schemaVersion: 1, documentKind: "owp", agency: "Agency", responsibleAuthority: "Board", authorityBasis: "Bylaws", periodStart: "2026-07-01", periodEnd: "2027-06-30",
    introduction, staffing: "", financialNotes: "", currency: "USD", priorBalance: null, priorBalanceBasis: "", elements: [] },
});
const v3 = saved(3, "Version three"), v4 = saved(4, "A colleague's version four");
const preparation = (...revisions: (typeof v3)[]) => ({ latest: revisions[0], revisions, sources: [] }) as unknown as WorkProgramPreparation;
const open = (current: WorkProgramPreparation) => render(<WorkProgramEditor programId="program" workspaceId="workspace" userId="planner" agency="Agency" initial={current} documents={[]} projects={[]} canWrite />);
const narrative = () => screen.getByLabelText("Proposed program narrative");
let server: (init?: RequestInit) => Response;
beforeEach(() => {
  sessionStorage.clear();
  server = () => Response.json(preparation(v4, v3));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => String(url).includes("/workflow") ? Response.json({ state: emptyWorkflow, events: [], assignments: [], members: [] }) : server(init)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the work program editor", () => {
  it("opens on a colleague's newer version when nothing here was unsaved", async () => {
    expect(workProgramDraftSchema.safeParse(v3.content_json).success).toBe(true);
    const first = open(preparation(v3));
    await waitFor(() => expect(narrative()).toBeEnabled());
    first.unmount();
    expect(sessionStorage.getItem(KEY)).toBeNull();
    open(preparation(v4, v3));
    await waitFor(() => expect(narrative()).toHaveValue("A colleague's version four"));
    expect(screen.queryByText(BACK)).toBeNull();
  });

  it("does not call an unchanged version unsaved when a newer one arrives with a new source", async () => {
    const first = open(preparation(v3));
    fireEvent.click(screen.getByRole("button", { name: "Attach" }));
    await screen.findByText(/The latest saved version is 4/);
    expect(document.body.textContent).not.toContain("You have unsaved changes.");
    first.unmount();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("takes no review action on a newer version until that version is loaded", async () => {
    open(preparation(v3));
    await screen.findByText(/Review status: Draft/);
    const note = () => screen.getByLabelText("Review note or requested changes"), action = () => screen.getByRole("button", { name: "Save selected action" });
    fireEvent.change(note(), { target: { value: "Adopted by the board" } });
    expect(action()).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Attach" }));
    await screen.findByText(NEWER);
    expect(action()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes and load the saved version" }));
    await waitFor(() => expect(narrative()).toHaveValue("A colleague's version four"));
    expect(screen.queryByText(NEWER)).toBeNull();
    expect(note()).toHaveValue("Adopted by the board");
    await waitFor(() => expect(action()).toBeEnabled());
  });

  it("says nothing about a copy that matches the saved version", async () => {
    sessionStorage.setItem(KEY, JSON.stringify({ draft: v3.content_json, baseRevision: 3, pending: null }));
    open(preparation(v3));
    await waitFor(() => expect(sessionStorage.getItem(KEY)).toBeNull());
    expect(screen.queryByText(BACK)).toBeNull();
  });

  it("brings back typed changes, and lets the copy go once they are saved or discarded", async () => {
    let view = open(preparation(v3));
    fireEvent.change(narrative(), { target: { value: "Typed and not saved" } });
    view.unmount();
    view = open(preparation(v4, v3));
    await screen.findByText(BACK);
    expect(narrative()).toHaveValue("Typed and not saved");
    fireEvent.click(screen.getByRole("button", { name: "Discard changes and load the saved version" }));
    await waitFor(() => expect(narrative()).toHaveValue("A colleague's version four"));
    expect(sessionStorage.getItem(KEY)).toBeNull();

    fireEvent.change(narrative(), { target: { value: "Typed again" } });
    server = (init) => Response.json({ revision: saved(5, JSON.parse(String(init!.body)).draft.introduction) });
    fireEvent.click(screen.getByRole("button", { name: "Save work program" }));
    await screen.findByText("Saved as version 5.");
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it("keeps a save whose answer never came", async () => {
    const view = open(preparation(v3));
    fireEvent.change(narrative(), { target: { value: "Sent, no answer" } });
    server = () => { throw new TypeError("Failed to fetch"); };
    fireEvent.click(screen.getByRole("button", { name: "Save work program" }));
    await screen.findByText(/did not receive a response/);
    view.unmount();
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toMatchObject({ baseRevision: 3, pending: { expectedRevision: 3, draft: { introduction: "Sent, no answer" } } });
  });
});

describe("the review form", () => {
  it("does not stay on an older version when nothing was typed in it", async () => {
    const form = (current: WorkProgramPreparation) => render(<WorkProgramWorkflow programId="program" workspaceId="workspace" userId="planner" preparation={current} dirty={false} canWrite documents={[]} onAmendment={vi.fn()} />);
    const first = form(preparation(v3));
    await screen.findByText(/Review status: Draft/);
    first.unmount();
    form(preparation(v4, v3));
    await screen.findByText(/Review status: Draft/);
    expect(screen.getByLabelText("Version to review")).toHaveValue(v4.id);
  });
});
