// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkProgramAccess } from "@/components/programs/work-program/access";
import { ReportingPanel } from "@/components/programs/work-program/reporting-panel";
import { WorkProgramEditor } from "@/components/programs/work-program/editor";
import { WorkProgramWorkflow } from "@/components/programs/work-program/workflow";
import { workProgramDraftSchema } from "@/lib/programs/work-program/schema";
import type { WorkProgramPreparation } from "@/lib/programs/work-program/types";
import { SIGNED_IN_AS_ANOTHER } from "@/lib/http/expected-user";
import { packetFixture } from "./helpers/owp-reimbursement-fixture";
import { reimbursementCommandSchema } from "@/lib/programs/work-program/reimbursement";
import { emptyWorkflow } from "@/lib/programs/work-program/workflow";

vi.mock("@/components/programs/work-program/exports", () => ({ WorkProgramExports: () => null }));
vi.mock("@/components/programs/work-program/sources", () => ({
  WorkProgramSources: ({ onAttached }: { onAttached: () => Promise<void> }) => <button type="button" onClick={() => void onAttached()}>Attach</button>,
}));

const unsubscribe = vi.fn();
let auth: (event: string, session: { user: { id: string } } | null) => void;
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({
  auth: { onAuthStateChange(listener: typeof auth) {
    auth = listener;
    return { data: { subscription: { unsubscribe } } };
  } },
}) }));

const KEY = "openplan-work-program:workspace:planner:program", BACK = /Your unsaved changes are back/, NEWER = "A newer version was saved. Load it before you save a review action.";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const saved = (revision: number, introduction: string) => ({
  id: id(revision), revision, created_by: id(90), content_sha256: String(revision).repeat(64), created_at: "2026-12-01T00:00:00Z",
  content_json: { schemaVersion: 1, documentKind: "owp", agency: "Agency", responsibleAuthority: "Board", authorityBasis: "Bylaws", periodStart: "2026-07-01", periodEnd: "2027-06-30",
    introduction, staffing: "", financialNotes: "", currency: "USD", priorBalance: null, priorBalanceBasis: "", elements: [] },
});
const v3 = saved(3, "Version three"), v4 = saved(4, "A colleague's version four");
const preparation = (...revisions: (typeof v3)[]) => ({ latest: revisions[0], revisions, sources: [] }) as unknown as WorkProgramPreparation;
const open = (current: WorkProgramPreparation) => render(<WorkProgramEditor programId="program" workspaceId="workspace" userId="planner" agency="Agency" initial={current} documents={[{ id: id(18), title: "Board minutes" }]} projects={[]} canWrite />);
const narrative = () => screen.getByLabelText("Proposed program narrative");
let server: (init?: RequestInit) => Response;
beforeEach(() => {
  sessionStorage.clear();
  server = () => Response.json(preparation(v4, v3));
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => String(url).includes("/workflow") ? Response.json({ state: emptyWorkflow, events: [], assignments: [], members: [] }) : server(init)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

describe("the work program editor", () => {
  it.each(["account", "sign-out", "read-only", "review refusal", "packet refusal"])("withdraws the whole page on %s and rechecks the original account", async loss => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic");
    const scope = { programId: "program", workspaceId: "workspace", userId: "planner", canWrite: true };
    const late = Promise.withResolvers<Response>();
    const reporting = { canManage: true, staff: [], periods: [], reports: [], events: [], revisions: [v3] };
    const headers: (string | null)[] = [], posts: string[] = [];
    let check = "ready";
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      headers.push(new Headers(init.headers).get("x-openplan-expected-user"));
      if (init.method === "POST") {
        posts.push(String(init.body));
        return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
      }
      if (url.endsWith("/reimbursement")) return Response.json({ claims: [], reports: [], events: [] });
      if (url.includes("/workflow")) return Response.json({ state: emptyWorkflow, events: [], assignments: [], members: [] });
      if (url.endsWith("/work-program")) return Response.json(preparation(v3));
      if (check === "late") return late.promise;
      if (check === "denied") return Response.json({ ...reporting, canManage: false, canWrite: false, ownTime: [] });
      return Response.json(reporting);
    });
    const view = render(<WorkProgramAccess section="page" {...scope}>
      <ReportingPanel {...scope}/>
      <WorkProgramEditor {...scope} agency="Agency" initial={preparation(v3)} documents={[]} projects={[]}/>
    </WorkProgramAccess>);
    const click = (text: string) => fireEvent.click(screen.getByText(text, { selector: "button" }));
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const session = (id: string) => ({ user: { id } });
    const review = "Review note or requested changes";
    await screen.findByLabelText("Packet title");
    await screen.findByLabelText(review);
    type("Description", "Private entry");
    type("Packet title", "Private packet");
    type("Review action", "comment");
    type(review, "Private review");
    act(() => auth("TOKEN_REFRESHED", session("planner")));
    fireEvent(window, new StorageEvent("storage", { key: "other-tab", newValue: "changed" }));
    expect(screen.getByLabelText(review)).toHaveValue("Private review");
    await act(async () => {
      if (loss === "read-only") { check = "denied"; click("Reload entries"); }
      else if (loss === "packet refusal") click("Save packet draft");
      else if (loss === "review refusal") click("Save selected action");
      else if (loss === "account") auth("SIGNED_IN", session("other"));
      else auth("SIGNED_OUT", null);
    });
    const reload = "Reload work program";
    const withdrawn = () => {
      for (const label of [review, "Proposed program narrative", "Hours", "Packet title", "Reconciliation source report"]) {
        expect(screen.queryByLabelText(label)).toBeNull();
      }
      expect(screen.queryByText("Retry", { selector: "button" })).toBeNull();
      expect(screen.queryByText(/Discard changes/)).toBeNull();
    };
    withdrawn();
    check = "late";
    click(reload);
    act(() => auth("SIGNED_OUT", null));
    await act(async () => late.resolve(Response.json(reporting)));
    withdrawn();
    check = "denied";
    const before = headers.length;
    await act(async () => { click(reload); });
    expect(headers).toHaveLength(before + 1);
    withdrawn();
    act(() => auth("SIGNED_IN", session("planner")));
    withdrawn();
    check = "ready";
    click(reload);
    expect(await screen.findByLabelText(review)).toHaveValue("Private review");
    expect(await screen.findByLabelText("Description")).toHaveValue("Private entry");
    expect(await screen.findByLabelText("Packet title")).toHaveValue("Private packet");
    expect(headers.every(id => id === "planner")).toBe(true);
    expect(posts).toHaveLength(loss.endsWith("refusal") ? 1 : 0);
    view.unmount();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it.each(["sign-out", "packet denial", "newer version", "interrupted read", "failed read", "outdated read", "mismatched read", "incomplete read", "superseded read", "denied read"])("reopens the current proposal and the exact reviewed version after %s", async loss => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.invalid");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "synthetic");
    const scope = { programId: "program", workspaceId: "workspace", userId: "planner", canWrite: true };
    const { report, draft } = packetFixture();
    draft.reportId = report.id;
    const packet = { id: id(70), version: 2, state: "draft", draft };
    const v5 = saved(5, "Colleague's latest");
    const latest = loss === "newer version" ? v5 : v4;
    const reporting = { canManage: true, staff: [], periods: [], reports: [report], events: [], revisions: [v3, v4] };
    const delayed = Promise.withResolvers<Response>();
    const reads: string[] = [], posts: string[] = [];
    let readCount = 0, packetPost = "";
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.includes("/workflow")) {
        if (init.method === "POST") posts.push(String(init.body));
        else reads.push(url);
        return Response.json({ state: { ...emptyWorkflow, sequence: readCount + 1 }, events: [], assignments: [], members: [] });
      }
      if (url.endsWith("/reporting")) return Response.json(reporting);
      if (url.endsWith("/reimbursement")) {
        if (init.method !== "POST") return Response.json({ claims: [packet], reports: [], events: [] });
        packetPost = String(init.body);
        return Response.json({ error: "Private reimbursement requires an owner or administrator" }, { status: 403 });
      }
      if (init.method === "POST") return Response.json({ revision: v4 });
      expect(new Headers(init.headers).get("x-openplan-expected-user")).toBe("planner");
      expect(init.cache).toBe("no-store");
      if (++readCount === 1 && loss.endsWith("read")) return delayed.promise;
      return Response.json(latest === v5 ? preparation(v5, v4, v3) : preparation(v4, v3));
    });
    render(<WorkProgramAccess section="page" {...scope}>
      <ReportingPanel {...scope}/>
      <WorkProgramEditor {...scope} agency="Agency" initial={preparation(v3)} documents={[]} projects={[]}/>
    </WorkProgramAccess>);
    const click = (text: string) => fireEvent.click(screen.getByText(text, { selector: "button" }));
    const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const note = "Review note or requested changes";
    await screen.findByLabelText(note);
    type("Proposed program narrative", v4.content_json.introduction);
    click("Save work program");
    await screen.findByText("Saved as version 4.");
    type("Review action", "comment");
    type(note, "Private comment on four");
    if (loss === "packet denial") {
      fireEvent.click(await screen.findByText(/^Synthetic packet/, { selector: "button" }));
      await act(async () => { click("Save packet draft"); });
      reimbursementCommandSchema.parse(JSON.parse(packetPost));
    } else act(() => auth("SIGNED_OUT", null));
    const reload = "Reload work program";
    await screen.findByText(reload);
    reads.length = 0;
    await act(async () => { click(reload); });
    if (loss.endsWith("read")) {
      expect(screen.queryByLabelText(note)).toBeNull();
      if (loss === "interrupted read") act(() => auth("SIGNED_OUT", null));
      const interrupted: Record<string, Response> = {
        "failed read": new Response(null, { status: 503 }),
        "denied read": Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 }),
        "outdated read": Response.json(preparation(v3)),
        "mismatched read": Response.json(preparation({ ...v4, content_sha256: v3.content_sha256 }, v3)),
        "incomplete read": Response.json({ ...preparation(v4, v3), revisions: [v3] }),
        "superseded read": Response.json(preparation(v3, v4)),
      };
      await act(async () => delayed.resolve(interrupted[loss] ?? Response.json(preparation(v4, v3))));
      expect(screen.queryByLabelText("Proposed program narrative")).toBeNull();
      expect(reads).toEqual([]);
      click(reload);
    }
    await screen.findByLabelText(note);
    expect(narrative()).toHaveValue(latest.content_json.introduction);
    expect(document.body).toHaveTextContent(`You are editing version ${latest.revision}. The latest saved version is ${latest.revision}.`);
    expect(screen.getByLabelText("Version to review")).toHaveValue(v4.id);
    expect(screen.getByLabelText("Review action")).toHaveValue("comment");
    expect(screen.getByLabelText(note)).toHaveValue("Private comment on four");
    expect(screen.queryByText("Unsaved review text")).toBeNull();
    expect(reads).toEqual([`/api/programs/program/work-program/workflow?revisionId=${v4.id}`]);
    click("Save selected action");
    await waitFor(() => expect(screen.getByLabelText(note)).toHaveValue(""));
    expect(JSON.parse(posts[0])).toMatchObject({ kind: "comment", revisionId: v4.id, revisionHash: v4.content_sha256,
      expectedRevision: latest.revision, expectedSequence: readCount + 1, note: "Private comment on four" });
  });

  it.each(["proposal", "review"])("keeps the %s request with its author across account changes", async kind => {
    const review = kind === "review", key = review ? "owp-review:planner:program" : KEY;
    const requests: RequestInit[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method !== "POST") return Response.json({ state: emptyWorkflow, events: [], assignments: [], members: [] });
      requests.push(init);
      return Response.json(SIGNED_IN_AS_ANOTHER, { status: 403 });
    }));
    const form = (editor: string) => <WorkProgramEditor programId="program" workspaceId="workspace" userId={editor} agency="Agency" initial={preparation(v3)} documents={[]} projects={[]} canWrite/>;
    const view = render(form("planner"));
    await screen.findByText(/Review status: Draft/);
    const field = () => review ? screen.getByLabelText("Review note or requested changes") : narrative();
    fireEvent.change(field(), { target: { value: "Original work" } });
    const save = review ? "Save selected action" : "Save work program";
    fireEvent.click(screen.getByRole("button", { name: save }));
    await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
    const stored = JSON.parse(sessionStorage.getItem(key)!);
    expect(review ? stored : stored.pending).toEqual(JSON.parse(String(requests[0].body)));
    expect(screen.queryByDisplayValue("Original work")).toBeNull();
    expect(screen.queryByText("Retry", { selector: "button" })).toBeNull();
    view.rerender(form("other"));
    await screen.findByText(/Review status: Draft/);
    expect(field()).not.toHaveValue("Original work");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    view.rerender(form("planner"));
    await screen.findByText(/Review status: Draft/);
    fireEvent.click(screen.getByRole("button", { name: review ? "Retry" : save }));
    await screen.findByText(SIGNED_IN_AS_ANOTHER.error);
    expect(requests.map(r => new Headers(r.headers).get("x-openplan-expected-user"))).toEqual(["planner", "planner"]);
    expect(JSON.parse(String(requests[1].body))).toEqual(JSON.parse(String(requests[0].body)));
  });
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

  it("keeps a newer verified proposal current when an interrupted save returns an older receipt", async () => {
    const view = open(preparation(v3));
    const saves: string[] = [];
    server = init => {
      saves.push(String(init!.body));
      return saves.length === 1 ? Response.json({ error: "Unknown" }, { status: 503 }) : Response.json({ revision: v4 });
    };
    const save = () => fireEvent.click(screen.getByText("Save work program"));
    fireEvent.change(narrative(), { target: { value: v4.content_json.introduction } });
    await act(async () => { save(); });
    view.unmount();
    open(preparation(saved(5, "Newer version"), v4, v3));
    await screen.findByText(BACK);
    await act(async () => { save(); });
    expect(saves).toEqual([saves[0], saves[0]]);
    expect(document.body).toHaveTextContent("You are editing version 4. The latest saved version is 5.");
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(screen.getByText(NEWER)).toBeInTheDocument();
    expect(screen.getByLabelText("Review note or requested changes")).toBeDisabled();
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

describe("starting an amendment", () => {
  const amendment = saved(4, v3.content_json.introduction);
  const note = "Review note or requested changes";
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const click = (text: string) => fireEvent.click(screen.getByText(text, { selector: "button" }));
  const unavailable = () => Response.json({ error: "Unknown" }, { status: 503 });

  async function start() {
    const action = Promise.withResolvers<Response>(), history = Promise.withResolvers<Response>(), receipt = Promise.withResolvers<Response>();
    const actions: string[] = [], saves: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.includes("/workflow")) {
        if (init.method !== "POST") return Response.json({ state: { ...emptyWorkflow, effective_revision_id: v3.id }, events: [], assignments: [], members: [] });
        actions.push(String(init.body));
        return actions.length === 1 ? action.promise : Response.json({});
      }
      if (init.method !== "POST") return (await history.promise).clone();
      saves.push(String(init.body));
      if (saves.length === 1) return receipt.promise;
      return saves[1] === saves[0] ? Response.json({ revision: { ...saved(5, ""), content_json: JSON.parse(saves[0]).draft } })
        : Response.json({ error: "Version changed" }, { status: 409 });
    });
    const view = open(preparation(v3));
    await screen.findByLabelText(note);
    type("Review action", "start_amendment");
    type(note, "Open the amendment");
    click("Save selected action");
    expect(JSON.parse(actions[0])).toMatchObject({ kind: "start_amendment", revisionId: v3.id });
    return { view, action, history, receipt, actions, saves };
  }

  it.each(["delayed receipt", "retry", "delayed history"])("keeps local proposal changes through a %s and reopening", async timing => {
    const { view, action, history, actions } = await start();
    if (timing === "retry") {
      await act(async () => action.resolve(unavailable()));
      type("Review action", "comment");
      type(note, "Check version three");
    }
    if (timing === "delayed history") await act(async () => action.resolve(Response.json({})));
    expect(narrative()).toBeEnabled();
    fireEvent.change(narrative(), { target: { value: "Later proposal" } });
    await act(async () => {
      if (timing === "retry") click("Retry");
      else if (timing === "delayed receipt") action.resolve(Response.json({}));
      history.resolve(Response.json(preparation(amendment, v3)));
    });
    expect(narrative()).toHaveValue("Later proposal");
    expect(document.body).toHaveTextContent("editing version 3. The latest saved version is 4.");
    expect(screen.getByLabelText(note)).toBeDisabled();
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toMatchObject({ baseRevision: 3, draft: { introduction: "Later proposal" } });
    view.unmount();
    open(preparation(amendment, v3));
    await screen.findByText(BACK);
    expect(narrative()).toHaveValue("Later proposal");
    if (timing === "retry") {
      expect(actions).toEqual([actions[0], actions[0]]);
      expect(await screen.findByLabelText(note)).toHaveValue("Check version three");
      expect(screen.getByLabelText("Version to review")).toHaveValue(v3.id);
    }
  });

  const reviewKey = "owp-review:planner:program:draft";
  const version = "Version to review";
  const choice = "Review action";

  it.each(["external_acceptance", "approve", "submit", "document", "disclosure", "reselected amendment"])("keeps a later %s on its version before its own note is entered", async change => {
    const { view, action, actions, history } = await start();
    await act(async () => action.resolve(unavailable()));
    if (change === "document") fireEvent.click(screen.getByLabelText("Board minutes"));
    else if (change === "disclosure") type("Disclosure in review copies", "public");
    else if (change === "reselected amendment") {
      type(choice, "comment");
      type(choice, "start_amendment");
    } else type(choice, change);
    if (change === "external_acceptance") {
      type("Who decided", " Funding agency ");
      type("Decision or authorization date", "2026-10-01");
      type("What it covers, and any conditions", "Only the adopted work");
      fireEvent.click(screen.getByLabelText("Board minutes"));
    }
    const original = JSON.parse(sessionStorage.getItem(reviewKey)!);
    expect(original).toMatchObject({ revisionId: v3.id, revisionHash: v3.content_sha256, form: { note: "Open the amendment" } });
    if (change === "external_acceptance") {
      // A tab opened before whole-form tracking has only the note link.
      delete original.formRequest;
      sessionStorage.setItem(reviewKey, JSON.stringify(original));
    }
    view.unmount();
    const retry = open(preparation(v3));
    await screen.findByText("Retry", { selector: "button" });
    await act(async () => { click("Retry"); history.resolve(Response.json(preparation(amendment, v3))); });
    expect(actions).toEqual([actions[0], actions[0]]);
    expect(screen.getByLabelText(version)).toHaveValue(v3.id);
    expect(screen.getByText(/still unsaved/)).toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem(reviewKey)!)).toMatchObject({
      revisionId: v3.id, revisionHash: v3.content_sha256, form: { ...original.form, note: "" },
    });
    retry.unmount();
    open(preparation(amendment, v3));
    expect(await screen.findByLabelText(note)).toHaveValue("");
    expect(screen.getByLabelText(choice)).toHaveValue(original.form.kind);
    expect(screen.getByLabelText(version)).toHaveValue(v3.id);
    if (change === "external_acceptance") {
      type(note, "Acceptance of version three");
      await act(async () => { click("Save selected action"); });
      expect(JSON.parse(actions[2])).toMatchObject({ kind: change, revisionId: v3.id, revisionHash: v3.content_sha256, expectedRevision: 4,
        authority: " Funding agency ", scope: "Only the adopted work", evidenceDate: "2026-10-01", documentIds: [id(18)], note: "Acceptance of version three" });
      expect(sessionStorage.getItem(reviewKey)).toBeNull();
    }
  });

  it("keeps a deliberate version choice during the delayed amendment read", async () => {
    const { view, action, history } = await start();
    await act(async () => action.resolve(unavailable()));
    view.unmount();
    open(preparation(amendment, v3));
    await screen.findByLabelText(note);
    await act(async () => { click("Retry"); });
    type(version, amendment.id);
    type(version, v3.id);
    await act(async () => history.resolve(Response.json(preparation(saved(5, "Later"), amendment, v3))));
    expect(screen.getByLabelText(version)).toHaveValue(v3.id);
  });

  it.each(["unchanged", "amount", "staffing", "structured", "invalid then corrected"])("compares the whole proposal on automatic budget retry after reopening (%s)", async edit => {
    const { view, action, history, receipt, saves } = await start();
    await act(async () => action.resolve(unavailable()));
    view.unmount();
    const proposal = open(preparation(amendment, v3));
    await screen.findByLabelText(note);
    click("Add work element manually");
    type("Work element title", "Transit study");
    const amount = "Line 1 amount, blank if not known";
    click("Add budget line");
    type("Line 1 funding source or cost category", "Study grant");
    type(amount, "125");
    click("Add budget line");
    type("Line 2 kind", "cost");
    type("Line 2 amount, blank if not known", "75");
    click("Save work program");
    const sent = JSON.parse(saves[0]);
    expect(sent).toMatchObject({ expectedRevision: 4, draft: { preparation: {
      funds: [{ amount: 125 }], allocations: [{ fundId: sent.draft.preparation.funds[0].id, amount: 125 }], costs: [{ amount: 75 }],
    } } });
    await act(async () => { click("Retry"); receipt.resolve(unavailable()); });
    const five = { ...saved(5, ""), content_json: sent.draft };
    if (edit === "invalid then corrected") type("Work element title", "");
    if (edit === "amount") type(amount, "126");
    if (edit === "staffing") type("Proposed agency staffing and organization", "Later edit");
    if (edit === "structured") click("Prepare structured funding and staffing tables");
    const latest = preparation(saved(6, "A later proposal"), five, amendment, v3);
    await act(async () => history.resolve(Response.json(latest)));
    proposal.unmount();
    open(latest);
    await screen.findByText(BACK);
    expect(JSON.parse(sessionStorage.getItem(KEY)!).pending).toEqual(sent);
    if (edit === "invalid then corrected") {
      await act(async () => { click("Save work program"); });
      expect(saves).toHaveLength(1);
      expect(JSON.parse(sessionStorage.getItem(KEY)!).pending).toEqual(sent);
      type("Work element title", "Transit study");
    }
    await act(async () => { click("Save work program"); });
    if (edit === "unchanged" || edit === "invalid then corrected") {
      expect(saves[1]).toBe(saves[0]);
      expect(sessionStorage.getItem(KEY)).toBeNull();
      expect(document.body).toHaveTextContent("editing version 5. The latest saved version is 6.");
      expect(screen.getByLabelText(note)).toBeDisabled();
    } else {
      const next = JSON.parse(saves[1]);
      expect(next.requestId).not.toBe(sent.requestId);
      expect(next.draft.preparation.funds[0].amount).toBe(edit === "amount" ? 126 : 125);
      expect(next.draft.staffing).toBe(edit === "staffing" ? "Later edit" : "");
      expect(next.draft.preparation.funds[0].id).not.toBe(sent.draft.preparation.funds[0].id);
      expect(JSON.parse(sessionStorage.getItem(KEY)!)).toMatchObject({ baseRevision: 4, pending: next });
      expect(screen.getByText(/Version changed/)).toBeInTheDocument();
    }
  });

  it("loads the new amendment without claiming the writer discarded anything", async () => {
    const { action, history } = await start();
    await act(async () => {
      action.resolve(Response.json({}));
      history.resolve(Response.json(preparation(amendment, v3)));
    });
    expect(document.body).toHaveTextContent("editing version 4. The latest saved version is 4.");
    expect(screen.getByLabelText("Version to review")).toHaveValue(amendment.id);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(screen.queryByText(/unsaved changes are gone/)).toBeNull();
  });

  it("preserves an incomplete amount in the open form", async () => {
    const { action, history } = await start();
    const label = "Prior-year balance for reference, blank if not known";
    type(label, "1,");
    await act(async () => {
      action.resolve(Response.json({}));
      history.resolve(Response.json(preparation(amendment, v3)));
    });
    expect(screen.getByLabelText(label)).toHaveValue("1,");
    expect(screen.getByLabelText(note)).toBeDisabled();
    await act(async () => { click("Discard changes and load the saved version"); });
    expect(screen.getByLabelText(label)).toHaveValue("");
  });

  it.each(["pending", "uncertain"])("keeps the %s proposal request even when the proposal text is unchanged", async timing => {
    const { view, action, history, receipt, saves } = await start();
    click("Save work program");
    if (timing === "uncertain") await act(async () => receipt.resolve(unavailable()));
    await act(async () => {
      action.resolve(Response.json({}));
      history.resolve(Response.json(preparation(amendment, v3)));
    });
    expect(document.body).toHaveTextContent("editing version 3. The latest saved version is 4.");
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toMatchObject({ baseRevision: 3, pending: JSON.parse(saves[0]) });
    if (timing === "pending") {
      expect(narrative()).toBeDisabled();
      await act(async () => receipt.resolve(unavailable()));
    }
    view.unmount();
    open(preparation(amendment, v3));
    await screen.findByText(BACK);
    await act(async () => { click("Save work program"); });
    expect(saves).toEqual([saves[0], saves[0]]);
  });

  it.each(["history first", "receipt first", "newer history after receipt"])("keeps the newest saved revision when an amendment retry overlaps a save, %s", async order => {
    const { view, action, history, receipt, saves } = await start();
    await act(async () => action.resolve(unavailable()));
    view.unmount();
    open(preparation(amendment, v3));
    await screen.findByText("Retry", { selector: "button" });
    const v5 = saved(5, "After the amendment");
    fireEvent.change(narrative(), { target: { value: v5.content_json.introduction } });
    click("Save work program");
    expect(JSON.parse(saves[0])).toMatchObject({ expectedRevision: 4 });
    await act(async () => { click("Retry"); });
    const confirm = () => receipt.resolve(Response.json({ revision: v5 }));
    const newer = order === "newer history after receipt";
    const v6 = saved(6, "Another proposal");
    const refresh = () => history.resolve(Response.json(newer ? preparation(v6, v5, amendment, v3) : preparation(amendment, v3)));
    if (order !== "history first") await act(async () => confirm());
    await act(async () => refresh());
    if (order === "history first") {
      expect(narrative()).toBeDisabled();
      expect(narrative()).toHaveValue(v5.content_json.introduction);
      await act(async () => confirm());
    }
    expect(narrative()).toHaveValue(v5.content_json.introduction);
    expect(document.body).toHaveTextContent(`editing version 5. The latest saved version is ${newer ? 6 : 5}.`);
    expect(screen.getByLabelText("Version to review")).toHaveValue(newer ? v6.id : v5.id);
    if (newer) expect(screen.getByLabelText(note)).toBeDisabled();
    expect(sessionStorage.getItem(KEY)).toBeNull();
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
