import * as deliveryControls from "@/components/reports/report-deliveries";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportCompositionAudit } from "@/app/(app)/reports/[reportId]/_components/report-composition-audit";

const files = ["new", "html", "old"].map(id => ({
  id, deliveryDigest: "a".repeat(64), artifact_kind: id === "html" ? "html" : "pdf", generated_at: `2025-01-01T${id === "old" ? 13 : 14}:00:00Z`, storage_path: null, metadata_json: null,
}));
function audit(canWrite = true, all = false, reportId = "report", deliveryDigest = files[0].deliveryDigest) {
  return <ReportCompositionAudit reportId={reportId} calendar={null} canWrite={canWrite}
    sectionList={[]} enabledSectionsCount={0} runs={[]} artifactList={all ? files : [{ ...files[0], deliveryDigest }]} />;
}
const panel = (...args: Parameters<typeof audit>) => render(audit(...args));
const fileIdentity = { kind: "pdf", generatedAt: "2025-01-01T14:00:00.000+00:00", digest: "a".repeat(64) };
const storageKey = `report-delivery:editor:workspace:report:new:pdf:2025-01-01T14:00:00:${fileIdentity.digest}`;
const verified = () => Response.json({ workspaceId: "workspace", fileIdentity });
const row = (id: string, artifact_id: string, organization: string, day = "2025-03-02") => ({
  id, artifact_id, file_identity: { ...fileIdentity, ...(artifact_id === "old" ? { generatedAt: files[2].generated_at } : {}),
    ...(artifact_id === "html" ? { kind: "html" } : {}) }, organization, day, recorded_at: "2025-03-15T12:00:00Z",
});
const board = row("one", "new", "Transit Board");
const loaded = (...rows: object[]) => Response.json({ userId: "editor", workspaceId: "workspace", rows });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe("delivery records in Generated files", () => {
  it("keeps the preview and storage path out of the client editor", async () => {
    const editor = vi.spyOn(deliveryControls, "FileDeliveries");
    const history = vi.spyOn(deliveryControls, "DeliveryHistory");
    try {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(loaded()));
      panel();
      await screen.findByText("Record delivery");
      const { id, artifact_kind, generated_at, deliveryDigest } = files[0];
      expect(editor.mock.calls[0][0]).toEqual({ artifactId: id });
      expect(history.mock.calls[0][0].files).toEqual([{ id, artifact_kind, generated_at, deliveryDigest }]);
    } finally { editor.mockRestore(); history.mockRestore(); }
  });

  it("never requests private history for a viewer", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    panel(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByText(/delivery/i)).toBeNull();
  });

  it("keeps downloads on a failed read without claiming an empty history", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 503 })));
    panel();
    expect(await screen.findByRole("alert")).toHaveTextContent("Delivery history could not be loaded");
    expect(screen.queryByText("No delivery recorded")).toBeNull();
    expect(screen.getByRole("link", { name: "Download PDF" })).toBeInTheDocument();
  });

  it.each([[".000000", false], [".000001", true]] as const)(
    "requires a strictly newer edition before flagging delivery (fraction %s)", async (fraction, earlier) => {
      const copies = [
        { ...files[0], generated_at: "2025-01-01T14:00:00" + fraction + "+00:00" },
        { ...files[0], id: "second", deliveryDigest: "b".repeat(64) },
      ];
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(loaded({
        ...board, artifact_id: "second", file_identity: { ...fileIdentity, digest: copies[1].deliveryDigest },
      })));
      render(<deliveryControls.DeliveryHistory reportId="report" files={copies} calendar={null}>
        <deliveryControls.FileDeliveries artifactId="second" />
      </deliveryControls.DeliveryHistory>);
      await screen.findByText(board.organization, { selector: "strong" });
      expect(Boolean(screen.queryByText("Has an earlier version"))).toBe(earlier);
    }
  );

  it("marks only the latest active receipt per organization and format, ignoring only case and spaces", async () => {
    const fetch = vi.fn().mockResolvedValue(loaded(
      row("a", "old", "Other Board", "2025-03-04"),
      row("b", "new", "Other Board", "2025-03-03"),
      board, row("c", "old", " transit  BOARD "), row("d", "old", "Transit-Board"),
      row("e", "html", "Transit-Board"), row("f", "old", "Transit-Board", "2025-03-01"),
      row("g", "old", "Withdrawn Group"), { ...row("h", "old", "Withdrawn Group"), withdrawn: true, corrects: "g", reason: "Duplicate" },
      row("i", "old", "Wrong Group"), { ...row("j", "old", "Transit Board"), corrects: "i", reason: "Spelling" },
    ));
    vi.stubGlobal("fetch", fetch);
    panel(true, true);
    const flags = await screen.findAllByText("Has an earlier version");
    expect(flags.map(flag => flag.parentElement?.querySelector("strong")?.textContent)).toEqual(["Other Board", "Transit-Board"]);
    expect(flags.every(flag => flag.closest("[id]")?.id === "artifact-old")).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const names = screen.getAllByRole("button").map(button => button.getAttribute("aria-label"));
    expect(names).toContain("Record delivery of HTML generated Jan 1, 2025, 2:00 PM UTC");
    expect(names).toContain("Correct delivery for Transit-Board · March 2, 2025, HTML generated Jan 1, 2025, 2:00 PM UTC");
    expect(names).toContain("Withdraw delivery for Transit-Board · March 2, 2025, HTML generated Jan 1, 2025, 2:00 PM UTC");
    expect(new Set(names).size).toBe(names.length);
    expect(screen.getAllByText("Record delivery")).toHaveLength(3);
    expect(screen.getByText("Delivery history").parentElement).toHaveTextContent("Withdrawn · Duplicate");
  });

  it.each([
    ["other", "workspace", fileIdentity.digest], ["report", "other", fileIdentity.digest],
    ["other", "other", fileIdentity.digest], ["report", "workspace", "b".repeat(64)],
  ])(
    "never offers a lost request after reassignment or replacement (%s, %s, %s)", async (reportId, workspaceId, digest) => {
      const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified()).mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce(Response.json({ userId: "editor", workspaceId, rows: [] }))
        .mockResolvedValueOnce(loaded());
      vi.stubGlobal("fetch", fetch);
      const first = panel();
      fireEvent.click(await screen.findByText("Record delivery"));
      await screen.findByLabelText("Organization");
      type("Organization", board.organization);
      type("Date received", board.day);
      press("Save record");
      await screen.findByText("Retry");
      first.unmount();
      const next = panel(true, false, reportId, digest);
      await screen.findByText("No delivery recorded");
      expect(screen.queryByText("Retry")).toBeNull();
      expect(screen.getByText("Record delivery")).toBeInTheDocument();
      next.unmount();
      panel();
      expect(await screen.findByText("Retry")).toBeInTheDocument();
    }
  );

  it.each([{ kind: "html" }, { generatedAt: "2025-01-01T14:00:00.000001Z" }, { digest: "b".repeat(64) }])(
    "hides receipts and changes for a replacement file (%j)", async change => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(loaded({ ...board, file_identity: { ...fileIdentity, ...change } })));
      panel();
      await waitFor(() => expect(screen.queryByText(/Loading delivery/)).toBeNull());
      expect(screen.queryByText(board.organization)).toBeNull();
      expect(screen.queryByText("Correct")).toBeNull();
      expect(screen.queryByText("Withdraw")).toBeNull();
      expect(screen.queryByText("Record delivery")).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent(/could not be loaded/);
    }
  );

  it.each([{ generatedAt: "2025-01-01T14:00:00.000001+00:00" }, { digest: "b".repeat(64) }])(
    "refuses to open a new entry on a file regenerated since page load (%j)", async change => {
      const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(Response.json({
        workspaceId: "workspace", fileIdentity: { ...fileIdentity, ...change },
      }));
      vi.stubGlobal("fetch", fetch);
      panel();
      fireEvent.click(await screen.findByText("Record delivery"));
      expect(await screen.findByText(/file could not be verified/i)).toBeInTheDocument();
      expect(screen.queryByLabelText("Organization")).toBeNull();
    }
  );

  it("orders history by when a backdated correction and withdrawal were recorded", async () => {
    const change = { ...board, id: "two", day: "2025-02-01", corrects: board.id, reason: "Earlier date", recorded_at: "2025-03-15T12:00:00.000001Z" };
    const end = { ...change, id: "three", corrects: change.id, withdrawn: true, reason: "Duplicate", recorded_at: "2025-03-15T12:00:00.000002Z" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(loaded(board, end, change)));
    panel();
    const history = (await screen.findByText("Delivery history")).parentElement!;
    expect(history).toHaveTextContent(/March 2, 2025.*Corrected · Earlier date.*Withdrawn · Duplicate/);
  });

  it.each([409, 422])("preserves an initial %i refusal and retries an uncertain save unchanged after reload", async status => {
    const error = status === 409 ? "The report file changed" : "Check the date";
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified())
      .mockResolvedValueOnce(Response.json({ error }, { status }))
      .mockRejectedValueOnce(new Error("lost response")).mockResolvedValueOnce(loaded(board))
      .mockResolvedValueOnce(Response.json({ id: "one" })).mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    const page = panel();
    fireEvent.click(await screen.findByText("Record delivery"));
    await screen.findByLabelText("Organization");
    expect(screen.getByRole("group", { name: "Record delivery of PDF generated Jan 1, 2025, 2:00 PM UTC" })).toBeInTheDocument();
    type("Organization", board.organization);
    type("Date received", board.day);
    type("Note (optional)", "Office copy");
    press("Save record");
    expect(await screen.findByRole("alert")).toHaveTextContent(error);
    expect(screen.getByLabelText("Organization")).toHaveValue(board.organization);
    press("Save record");
    await screen.findByText("Retry");
    page.unmount();
    panel();
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved.");
    expect(fetch.mock.calls[1][0]).toBe("/api/reports/report/deliveries?artifactId=new");
    const sent = fetch.mock.calls[3][1];
    expect(fetch.mock.calls[5][1]).toEqual(sent);
    expect(sent.headers["x-openplan-expected-user"]).toBe("editor");
    expect(JSON.parse(sent.body)).toMatchObject({ artifactId: "new", workspaceId: "workspace", fileIdentity, day: board.day, organization: board.organization, note: "Office copy" });
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it.each(["record", "correct", "withdraw"])("restores a refused %s draft after reloading an uncertain save", async action => {
    const change = action !== "record";
    const withdraw = action === "withdraw";
    const open = () => change ? loaded(board) : loaded();
    const posts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes("?artifactId=")) return verified();
      if (init.method !== "POST") return open();
      posts.push(String(init.body));
      return Response.json({ error: "Check the entry" }, { status: posts.length === 1 ? 503 : 422 });
    }));
    const page = panel();
    fireEvent.click(await screen.findByText(withdraw ? "Withdraw" : change ? "Correct" : "Record delivery"));
    if (!withdraw) {
      await screen.findByLabelText("Organization");
      type("Organization", "Review committee");
      type("Date received", "2024-12-01");
      type("Note (optional)", "Keep this note");
    }
    if (change) type("Reason", "Keep this reason");
    const submit = async () => {
      press(withdraw ? "Withdraw record" : "Save record");
      if (withdraw) fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Withdraw record" }));
    };
    await submit();
    await screen.findByText("Retry");
    page.unmount();
    panel();
    const retry = await screen.findByText("Retry");
    const write = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (this === sessionStorage) throw new DOMException("full", "QuotaExceededError");
      write.call(this, key, value);
    });
    fireEvent.click(retry);
    await screen.findByText(/retry was refused/i);
    full.mockRestore();
    expect(posts).toEqual([posts[0], posts[0]]);
    if (!withdraw) {
      expect(screen.getByLabelText("Organization")).toHaveValue("Review committee");
      expect(screen.getByLabelText("Date received")).toHaveValue("2024-12-01");
      expect(screen.getByLabelText("Note (optional)")).toHaveValue("Keep this note");
    }
    if (change) expect(screen.getByLabelText("Reason")).toHaveValue("Keep this reason");
    await submit();
    await screen.findByRole("alert");
    expect(posts[2]).toBe(posts[0]);
    type(change ? "Reason" : "Note (optional)", "Amended");
    await submit();
    await waitFor(() => expect(posts).toHaveLength(4));
    expect(JSON.parse(posts[3]).requestId).not.toBe(JSON.parse(posts[0]).requestId);
  });

  it("keeps a refused delivery from another tab separate from the current draft", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified())
      .mockResolvedValueOnce(Response.json({ error: "Check the date" }, { status: 422 }));
    vi.stubGlobal("fetch", fetch);
    panel();
    fireEvent.click(await screen.findByText("Record delivery"));
    await screen.findByLabelText("Organization");
    type("Organization", "New draft");
    type("Date received", board.day);
    localStorage.setItem(storageKey, JSON.stringify({
      requestId: "elsewhere", artifactId: "new", workspaceId: "workspace", fileIdentity,
      organization: board.organization, day: "2024-12-01", note: "Other draft",
    }));
    press("Save record");
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText(/retry was refused/i);
    expect(screen.getByLabelText("Organization")).toHaveValue("New draft");
    press("Cancel");
    press("Review refused draft for Transit Board");
    expect(screen.getByLabelText("Note (optional)")).toHaveValue("Other draft");
    expect(screen.getByLabelText("Date received")).toHaveValue("2024-12-01");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  async function retryInOtherTab(status: number, loseReply = false) {
    let refuse!: (response: Response) => void;
    const first = new Promise<Response>(resolve => { refuse = resolve; });
    const posts: string[] = [];
    // Like the RPC, only a repeated request ID returns the same receipt.
    const receipts = new Map<string, typeof board>();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes("?artifactId=")) return verified();
      if (init.method !== "POST") return loaded(...receipts.values());
      const body = String(init.body);
      posts.push(body);
      if (posts.length === 1) return first;
      const { requestId } = JSON.parse(body);
      receipts.set(requestId, { ...board, id: requestId });
      if (loseReply && posts.length === 2) throw new Error("Lost confirmation");
      return Response.json({ id: requestId });
    }));
    const page = panel();
    const a = within(page.container);
    fireEvent.click(await a.findByText("Record delivery"));
    await a.findByLabelText("Organization");
    type("Organization", board.organization);
    type("Date received", board.day);
    press("Save record");
    await waitFor(() => expect(posts).toHaveLength(1));

    // B sees only shared storage. Put A's private copy back before its response.
    const privateCopy = sessionStorage.getItem(storageKey)!;
    sessionStorage.removeItem(storageKey);
    const b = within(panel().container);
    const retry = await b.findByText("Retry");
    sessionStorage.setItem(storageKey, privateCopy);
    await act(async () => refuse(Response.json({ error: "Try again" }, { status })));
    expect(await a.findByRole("alert")).toHaveTextContent("Try again");
    expect(sessionStorage.getItem(storageKey)).toBeNull();
    expect(localStorage.getItem(storageKey)).toBeNull();
    fireEvent.click(retry);
    if (loseReply) {
      await waitFor(() => expect(posts).toHaveLength(2));
      await waitFor(() => expect(b.getByText("Retry")).toBeEnabled());
      sessionStorage.removeItem(storageKey); // B's private copy is not visible in A.
    } else {
      await b.findByText(board.organization, { selector: "strong" });
    }
    return { page, a, posts };
  }

  it.each([409, 429])("does not duplicate a receipt when another tab retries after an initial %i", async status => {
    const { a, posts } = await retryInOtherTab(status);
    expect(a.getByText("No delivery recorded")).toBeInTheDocument();
    expect(a.getByLabelText("Organization")).toHaveValue(board.organization);
    fireEvent.click(a.getByText("Save record"));
    await a.findByText("Record delivery", { selector: "button" });
    expect(a.getAllByText(board.organization, { selector: "strong" })).toHaveLength(1);
    expect(posts).toEqual([posts[0], posts[0], posts[0]]);

    // An explicitly opened new entry can record a second, identical delivery.
    fireEvent.click(a.getByText("Record delivery"));
    await a.findByLabelText("Organization");
    type("Organization", board.organization);
    type("Date received", board.day);
    fireEvent.click(a.getByText("Save record"));
    await a.findByText("Record delivery", { selector: "button" });
    expect(a.getAllByText(board.organization, { selector: "strong" })).toHaveLength(2);
    expect(JSON.parse(posts[3]).requestId).not.toBe(JSON.parse(posts[0]).requestId);
  });

  it.each([
    [409, "submit", false], [429, "refresh", false],
    [409, "refresh", true], [429, "submit", true],
  ] as const)("reconciles a replay after %i via %s, preserving edits=%s", async (status, via, edited) => {
    const { page, a, posts } = await retryInOtherTab(status, true);
    const note = edited ? "Additional delivery" : "  ";
    fireEvent.change(a.getByLabelText("Note (optional)"), { target: { value: note } });
    if (via === "refresh") page.rerender(audit());
    else fireEvent.click(a.getByText("Save record"));
    fireEvent.click(await a.findByText("Retry"));
    await a.findByText(edited ? "Earlier save confirmed. Save your entry below." : "Saved.");
    expect(posts).toEqual([posts[0], posts[0], posts[0]]);
    expect(await a.findAllByText(board.organization, { selector: "strong" })).toHaveLength(1);
    if (edited) expect(a.getByLabelText("Note (optional)")).toHaveValue(note);
    else expect(a.queryByLabelText("Organization")).toBeNull();
  });

  it("keeps separate request IDs for edited and cancelled drafts after a refusal", async () => {
    const refused = () => Response.json({ error: "Try again" }, { status: 429 });
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified())
      .mockResolvedValueOnce(refused()).mockResolvedValueOnce(refused()).mockResolvedValueOnce(refused())
      .mockResolvedValueOnce(verified()).mockResolvedValueOnce(Response.json({ id: "one" })).mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    panel();
    async function open() {
      fireEvent.click(await screen.findByText("Record delivery"));
      await screen.findByLabelText("Organization");
      type("Organization", board.organization);
      type("Date received", board.day);
    }
    await open();
    for (const note of ["", "Office copy", "  "]) {
      type("Note (optional)", note);
      press("Save record");
      await screen.findByRole("alert");
    }
    press("Cancel");
    await open();
    press("Save record");
    await screen.findByText("Saved.");
    const ids = fetch.mock.calls.filter(([, init]) => init.method === "POST").map(([, init]) => JSON.parse(init.body).requestId);
    expect(ids).toHaveLength(4);
    expect(ids[2]).toBe(ids[0]);
    expect(new Set(ids).size).toBe(3);
  });

  it.each(["submit", "refresh"])("keeps this draft when another tab has a pending save on %s", async via => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified());
    if (via === "refresh") fetch.mockResolvedValueOnce(loaded());
    fetch.mockResolvedValueOnce(Response.json({ id: "one" }))
      .mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    const page = panel();
    fireEvent.click(await screen.findByText("Record delivery"));
    await screen.findByLabelText("Organization");
    type("Organization", "New entry");
    type("Date received", board.day);
    localStorage.setItem(storageKey, JSON.stringify({
      artifactId: "new", workspaceId: "workspace", fileIdentity, requestId: "earlier", organization: board.organization, day: board.day,
    }));
    if (via === "refresh") page.rerender(audit());
    else press("Save record");
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText(board.organization, { selector: "strong" });
    expect(screen.getByLabelText("Organization")).toHaveValue("New entry");
    expect(screen.getByText("Earlier save confirmed. Save your entry below.")).toBeInTheDocument();
    expect(screen.getByText("Save record")).toBeEnabled();
    const posts = fetch.mock.calls.filter(([, init]) => init.method === "POST");
    expect(posts.map(([, init]) => JSON.parse(init.body).requestId)).toEqual(["earlier"]);
  });

  it("refreshes the latest file list after a late save and ignores the superseded read", async () => {
    let finish!: (response: Response) => void;
    let stale!: (response: Response) => void;
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified())
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockReturnValueOnce(new Promise(resolve => { stale = resolve; }))
      .mockResolvedValueOnce(loaded()).mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    const page = panel();
    fireEvent.click(await screen.findByText("Record delivery"));
    await screen.findByLabelText("Organization");
    type("Organization", board.organization);
    type("Date received", board.day);
    press("Save record");
    await waitFor(() => expect(fetch).toHaveBeenNthCalledWith(3, "/api/reports/report/deliveries",
      expect.objectContaining({ method: "POST", body: expect.stringContaining(board.organization) })));
    page.rerender(audit());
    page.rerender(audit(true, true));
    await waitFor(() => expect(screen.getAllByText("No delivery recorded")).toHaveLength(3));
    await act(async () => finish(Response.json({ id: "one" })));
    await screen.findByText(board.organization, { selector: "strong" });
    await act(async () => stale(Response.json({}, { status: 403 })));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("button", { name: /^Record delivery/ })).toHaveLength(3);
    expect(screen.getByText(board.organization)).toBeInTheDocument();
  });

  it("does not refresh private records for a viewer when an earlier save completes", async () => {
    let finish!: (response: Response) => void;
    const fetch = vi.fn().mockResolvedValueOnce(loaded(board)).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    vi.stubGlobal("fetch", fetch);
    const page = panel();
    fireEvent.click(await screen.findByText("Correct"));
    type("Reason", "Spelling");
    press("Save record");
    page.rerender(audit(false));
    await act(async () => finish(Response.json({ id: "two" })));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/delivery/i)).toBeNull();
  });

  it.each(["response lost", "signed in as another", "failed refresh and reload", "reload before retry"])("keeps a displaced retry's original request id (%s)", async outcome => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified());
    if (outcome === "signed in as another") fetch.mockResolvedValueOnce(Response.json({ code: "signed_in_as_another", error: "Sign back in" }, { status: 403 })).mockResolvedValueOnce(loaded());
    else fetch.mockRejectedValueOnce(new Error("response lost"));
    if (outcome === "reload before retry") fetch.mockResolvedValueOnce(loaded());
    fetch.mockResolvedValueOnce(Response.json({ id: "two" }));
    if (outcome === "failed refresh and reload") fetch.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    fetch.mockResolvedValueOnce(loaded(board)).mockResolvedValueOnce(Response.json({ id: "one" }))
      .mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    const page = panel();
    fireEvent.click(await screen.findByText("Record delivery"));
    await screen.findByLabelText("Organization");
    type("Organization", board.organization);
    type("Date received", board.day);
    press("Save record");
    if (outcome === "signed in as another") {
      await screen.findByText("Retry history");
      expect(screen.queryByLabelText("Organization")).toBeNull();
      expect(screen.queryByText("Retry")).toBeNull();
      press("Retry history");
    }
    await screen.findByText("Retry");
    const first = fetch.mock.calls[2][1];
    // The second tab already retried the first request and is now waiting on its own.
    localStorage.setItem(storageKey, JSON.stringify({ ...JSON.parse(first.body), requestId: "second", organization: "Other" }));
    if (outcome === "reload before retry") {
      page.unmount();
      panel();
    } else press("Retry");
    await screen.findByText("Other");
    press("Retry");
    if (outcome === "failed refresh and reload") {
      await screen.findByText("Retry history");
      page.unmount();
      panel();
    }
    await screen.findByText(board.organization, { selector: "strong" });
    if (outcome === "response lost") expect(screen.getByText("Save record")).toBeDisabled();
    else expect(screen.queryByText("Save record")).toBeNull();
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved.");
    const posts = fetch.mock.calls.filter(([, init]) => init.method === "POST");
    expect(JSON.parse(posts[1][1].body).requestId).toBe("second");
    expect(posts[2][1]).toEqual(first);
    expect(screen.queryByText("Save record")).toBeNull();
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });

  it("reconciles a lost receipt with its original request after a file revision conflict", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified())
      .mockRejectedValueOnce(new Error("receipt saved but response lost"))
      .mockResolvedValueOnce(Response.json({ error: "The report file changed. Reload and try again" }, { status: 409 }))
      .mockResolvedValueOnce(loaded(board)).mockResolvedValueOnce(loaded(board))
      .mockResolvedValueOnce(Response.json({ id: board.id })).mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    const page = panel();
    fireEvent.click(await screen.findByText("Record delivery"));
    await screen.findByLabelText("Organization");
    type("Organization", board.organization);
    type("Date received", board.day);
    press("Save record");
    await screen.findByText("Retry");
    const original = fetch.mock.calls[2][1];
    const remove = vi.spyOn(Storage.prototype, "removeItem");
    await act(async () => { press("Retry"); });
    // Even a momentarily empty slot could let another tab start a second receipt.
    expect(remove).not.toHaveBeenCalledWith(storageKey);
    remove.mockRestore();
    expect(screen.getByText("Save record")).toBeDisabled();
    expect(screen.getByText(board.organization, { selector: "strong" })).toBeInTheDocument();
    expect(localStorage.getItem(storageKey)).toBe(original.body);
    expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([JSON.parse(original.body)]);
    page.unmount();
    panel();
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved.");
    expect(fetch.mock.calls.filter(([, init]) => init.method === "POST").map(([, init]) => init))
      .toEqual([original, original, original]);
    expect(screen.getAllByText(board.organization, { selector: "strong" })).toHaveLength(1);
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });

  it("keeps another tab's save when the original retry returns a conflict", async () => {
    const command = { artifactId: "new", workspaceId: "workspace", fileIdentity, requestId: "first", organization: board.organization, day: board.day };
    const other = JSON.stringify({ ...command, requestId: "other", organization: "Other" });
    localStorage.setItem(storageKey, JSON.stringify(command));
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockImplementationOnce(async () => {
      localStorage.setItem(storageKey, other);
      return Response.json({}, { status: 409 });
    }).mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    panel();
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText(board.organization, { selector: "strong" });
    expect(localStorage.getItem(storageKey)).toBe(other);
    expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([command]);
    expect(screen.queryByText("Record delivery")).toBeNull();
  });

  it("releases a refused correction once history shows the target was already replaced", async () => {
    const updated = { ...board, id: "two", corrects: board.id, organization: "Revised" };
    const conflict = () => Response.json({ error: "That delivery was already changed" }, { status: 409 });
    const fetch = vi.fn().mockResolvedValueOnce(loaded(board)).mockRejectedValueOnce(new Error("lost"))
      .mockResolvedValueOnce(conflict()).mockResolvedValueOnce(loaded(updated, board))
      .mockResolvedValueOnce(conflict());
    vi.stubGlobal("fetch", fetch);
    panel();
    fireEvent.click(await screen.findByText("Correct"));
    type("Reason", "Private draft");
    press("Save record");
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Revised");
    expect(screen.getByText("Save record")).toBeDisabled();
    await act(async () => { press("Retry"); });
    expect(fetch.mock.calls[4][1]).toEqual(fetch.mock.calls[1][1]);
    expect(screen.queryByText("Retry")).toBeNull();
    expect(screen.getByText("Cancel")).toBeEnabled();
    expect(screen.getByLabelText("Reason")).toHaveValue("Private draft");
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });

  it.each([401, 403, 404])("keeps an uncertain receipt private and retries the same request after a %i", async status => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified())
      .mockRejectedValueOnce(new Error("receipt saved but response lost"))
      .mockResolvedValueOnce(Response.json({}, { status }))
      .mockResolvedValueOnce(loaded(board)).mockResolvedValueOnce(Response.json({ id: board.id }))
      .mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    const page = panel();
    fireEvent.click(await screen.findByText("Record delivery"));
    await screen.findByLabelText("Organization");
    type("Organization", board.organization);
    type("Date received", board.day);
    press("Save record");
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Retry history");
    expect(screen.queryByText("No delivery recorded")).toBeNull();
    expect(screen.queryByText("Retry")).toBeNull();
    expect(screen.queryByLabelText("Organization")).toBeNull();
    const original = fetch.mock.calls[2][1];
    expect(localStorage.getItem(storageKey)).toBe(original.body);
    expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([JSON.parse(original.body)]);
    page.unmount();
    panel();
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved.");
    expect(fetch.mock.calls[3][1]).toEqual(original);
    expect(fetch.mock.calls[5][1]).toEqual(original);
    expect(screen.queryByText("Save record")).toBeNull();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });

  it.each(["history", "file", "correction"])("hides all files' private history and drafts after denied %s access", async operation => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded(board, row("two", "html", "Other agency")))
      .mockResolvedValueOnce(Response.json({}, { status: operation === "history" ? 401 : operation === "file" ? 403 : 404 }))
      .mockResolvedValueOnce(loaded());
    vi.stubGlobal("fetch", fetch);
    const page = panel(true, true);
    await screen.findByText(board.organization);
    const pdf = within(document.getElementById("artifact-new")!);
    fireEvent.click(pdf.getByText("Correct"));
    type("Reason", "Private reason");
    if (operation === "history") page.rerender(audit(true, true));
    else if (operation === "file") fireEvent.click(within(document.getElementById("artifact-html")!).getByText("Record delivery"));
    else press("Save record");
    await screen.findByText("Retry history");
    expect(screen.queryByText(board.organization)).toBeNull();
    expect(screen.queryByText("Other agency")).toBeNull();
    expect(screen.queryByLabelText("Reason")).toBeNull();
    expect(screen.queryByText("Record delivery")).toBeNull();
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
    press("Retry history");
    expect(await screen.findAllByText("Record delivery")).toHaveLength(3);
    expect(screen.queryByText("Retry")).toBeNull();
  });

  it("settles only the submitted request when the tab has kept another request during the save", async () => {
    let finish!: (response: Response) => void;
    const fetch = vi.fn().mockResolvedValueOnce(loaded(board))
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    panel();
    fireEvent.click(await screen.findByText("Correct"));
    type("Reason", "Spelling");
    press("Save record");
    const [sent] = JSON.parse(sessionStorage.getItem(storageKey)!);
    const later = { ...sent, requestId: "later", organization: "Other" };
    sessionStorage.setItem(storageKey, JSON.stringify([sent, later]));
    await act(async () => finish(Response.json({ id: "two" })));
    expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([later]);
    expect(screen.getByText("Other")).toBeInTheDocument();
    expect(screen.getByText("Retry")).toBeEnabled();
  });

  it("keeps a displaced retry through a late response from a previous mount", async () => {
    let finish!: (response: Response) => void;
    const fetch = vi.fn().mockResolvedValueOnce(loaded(board))
      .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(loaded(board)).mockResolvedValueOnce(Response.json({ id: "a" }))
      .mockResolvedValueOnce(loaded(board)).mockRejectedValueOnce(new Error("lost B"))
      .mockResolvedValueOnce(Response.json({ id: "c" })).mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(loaded(board)).mockResolvedValueOnce(Response.json({ id: "b" })).mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    const first = panel();
    fireEvent.click(await screen.findByText("Correct"));
    type("Reason", "Change A");
    press("Save record");
    await waitFor(() => expect(fetch).toHaveBeenNthCalledWith(2, "/api/reports/report/deliveries",
      expect.objectContaining({ method: "POST", body: expect.stringContaining("Change A") })));
    first.unmount();
    const second = panel();
    fireEvent.click(await screen.findByText("Retry"));
    fireEvent.click(await screen.findByText("Correct"));
    type("Reason", "Change B");
    press("Save record");
    await screen.findByText("Retry");
    const b = fetch.mock.calls[5][1];
    localStorage.setItem(storageKey, JSON.stringify({ ...JSON.parse(b.body), requestId: "c", organization: "Other" }));
    press("Retry");
    await screen.findByText("Other");
    press("Retry");
    await screen.findByText("Retry history");
    expect(localStorage.getItem(storageKey)).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([JSON.parse(b.body)]);
    const write = vi.spyOn(Storage.prototype, "setItem");
    const remove = vi.spyOn(Storage.prototype, "removeItem");
    await act(async () => finish(Response.json({ id: "a" })));
    expect(write.mock.contexts).not.toContain(sessionStorage);
    expect(remove.mock.contexts).not.toContain(sessionStorage);
    expect(JSON.parse(sessionStorage.getItem(storageKey)!)).toEqual([JSON.parse(b.body)]);
    second.unmount();
    panel();
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved.");
    expect(fetch.mock.calls[9][1]).toEqual(b);
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });

  it.each(["shared", "tab"])("keeps both requests when %s storage cannot be read during a retry", async store => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded(board)).mockRejectedValueOnce(new Error("lost"))
      .mockResolvedValueOnce(loaded(board)).mockResolvedValueOnce(Response.json({ id: "two" }))
      .mockResolvedValueOnce(loaded(board)).mockResolvedValueOnce(Response.json({ id: "three" })).mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    const page = panel();
    fireEvent.click(await screen.findByText("Correct"));
    type("Reason", "Spelling");
    press("Save record");
    await screen.findByText("Retry");
    const original = fetch.mock.calls[1][1];
    const other = JSON.stringify({ ...JSON.parse(original.body), requestId: "second", organization: "Other" });
    localStorage.setItem(storageKey, other);
    const read = Storage.prototype.getItem;
    const blocked = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      if (this === (store === "shared" ? localStorage : sessionStorage) && key === storageKey) throw new Error("unavailable");
      return read.call(this, key);
    });
    await act(async () => { press("Retry"); });
    blocked.mockRestore();
    expect(screen.getByText(/could not check your saves/i)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(storageKey)).toBe(other);
    expect(screen.getByText("Save record")).toBeDisabled();
    page.unmount();
    panel();
    await screen.findByText("Other");
    press("Retry");
    await screen.findByText("Other save confirmed. Retry your save below.");
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved.");
    expect(fetch.mock.calls[3][1].body).toEqual(other);
    expect(fetch.mock.calls[5][1]).toEqual(original);
  });

  it("keeps the draft unsent if the tab cannot retain its request, then safely retries failed cleanup", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded(board)).mockResolvedValueOnce(Response.json({ id: "two" }))
      .mockResolvedValueOnce(Response.json({ id: "two" })).mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    panel();
    fireEvent.click(await screen.findByText("Correct"));
    type("Reason", "Spelling");
    const write = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (this === sessionStorage) throw new DOMException("full", "QuotaExceededError");
      write.call(this, key, value);
    });
    await act(async () => { press("Save record"); });
    full.mockRestore();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("Reason")).toHaveValue("Spelling");
    expect(screen.getByText("Save record")).toBeEnabled();
    vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => { throw new Error("blocked"); });
    press("Save record");
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Saved.");
    expect(fetch.mock.calls[2][1]).toEqual(fetch.mock.calls[1][1]);
    expect(screen.queryByLabelText("Reason")).toBeNull();
  });

  it.each([{ userId: "another" }, { workspaceId: "another" }])(
    "clears the previous editor's draft when history fails after a scope change (%j)", async change => {
      let finish!: (response: Response) => void;
      const other = row("two", "html", "Other agency");
      const fetch = vi.fn().mockResolvedValueOnce(loaded(board, other))
        .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce(Response.json({ userId: "editor", workspaceId: "workspace", ...change,
          rows: [row("three", "new-file", "New agency")] }))
        .mockResolvedValueOnce(loaded(board, other));
      vi.stubGlobal("fetch", fetch);
      panel(true, true);
      await screen.findByText(board.organization);
      const pdf = within(document.getElementById("artifact-new")!);
      const html = within(document.getElementById("artifact-html")!);
      fireEvent.click(pdf.getByText("Correct"));
      type("Reason", "Submitted correction");
      fireEvent.click(html.getByText("Correct"));
      fireEvent.change(html.getByLabelText("Reason"), { target: { value: "Private draft" } });
      fireEvent.click(pdf.getByText("Save record"));
      await act(async () => finish(Response.json({ id: "saved" })));
      await screen.findByText("Retry history");
      expect(screen.queryByLabelText("Reason")).toBeNull();
      press("Retry history");
      await screen.findByText(board.organization);
      expect(screen.queryByLabelText("Reason")).toBeNull();
    }
  );

  it("keeps a separate draft disabled through a failed refresh and restores it on retry", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified())
      .mockResolvedValueOnce(Response.json({ workspaceId: "workspace", fileIdentity: { ...fileIdentity, kind: "html" } }))
      .mockResolvedValueOnce(Response.json({ id: "one" })).mockResolvedValueOnce(Response.json({}, { status: 503 }))
      .mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    panel(true, true);
    await screen.findAllByText("Record delivery");
    const pdf = within(document.getElementById("artifact-new")!);
    const html = within(document.getElementById("artifact-html")!);
    fireEvent.click(pdf.getByText("Record delivery"));
    await pdf.findByLabelText("Organization");
    type("Organization", board.organization);
    type("Date received", board.day);
    fireEvent.click(html.getByText("Record delivery"));
    fireEvent.change(await html.findByLabelText("Organization"), { target: { value: "Unsent draft" } });
    fireEvent.click(pdf.getByText("Save record"));
    await screen.findByRole("alert");
    expect(html.getByLabelText("Organization")).toHaveValue("Unsent draft");
    expect(html.getByText("Save record")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /^Record delivery/ })).toBeNull();
    expect(screen.queryByText("No delivery recorded")).toBeNull();
    press("Retry history");
    await screen.findByText(board.organization);
    expect(html.getByLabelText("Organization")).toHaveValue("Unsent draft");
    expect(html.getByText("Save record")).toBeEnabled();
  });

  it("names the record on corrections and confirms a withdrawal", async () => {
    const updated = { ...board, organization: "Transit District", id: "two", corrects: board.id, reason: "Spelling" };
    const fetch = vi.fn().mockResolvedValueOnce(loaded(board)).mockResolvedValueOnce(Response.json({ id: "two" }))
      .mockResolvedValueOnce(loaded(updated, board)).mockResolvedValueOnce(Response.json({ id: "three" }))
      .mockResolvedValueOnce(loaded({ ...updated, id: "three", corrects: "two", withdrawn: true, reason: "Duplicate" }, updated, board));
    vi.stubGlobal("fetch", fetch);
    panel();
    fireEvent.click(await screen.findByText("Correct"));
    expect(screen.getByLabelText("Organization")).toHaveValue(board.organization);
    type("Organization", updated.organization);
    type("Reason", "Spelling");
    press("Save record");
    await screen.findByText("Transit District");
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ corrects: board.id, reason: "Spelling", organization: updated.organization });
    fireEvent.click(screen.getByText("Withdraw"));
    type("Reason", "Duplicate");
    press("Withdraw record");
    const dialog = await screen.findByRole("alertdialog");
    expect(fetch).toHaveBeenCalledTimes(3);
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw record" }));
    await waitFor(() => expect(screen.getByText("No delivery recorded")).toBeInTheDocument());
    expect(JSON.parse(fetch.mock.calls[3][1].body)).toEqual({
      requestId: expect.any(String), artifactId: "new", workspaceId: "workspace", fileIdentity, corrects: "two", reason: "Duplicate", withdrawn: true,
    });
    expect(screen.queryByText("Correct")).toBeNull();
  });
});
