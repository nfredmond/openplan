import * as deliveryControls from "@/components/reports/report-deliveries";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReportCompositionAudit } from "@/app/(app)/reports/[reportId]/_components/report-composition-audit";

const files = ["new", "html", "old"].map(id => ({
  id, artifact_kind: id === "html" ? "html" : "pdf", generated_at: `2025-01-01T${id === "old" ? 13 : 14}:00:00Z`, storage_path: null, metadata_json: null,
}));
function panel(canWrite = true, all = false, reportId = "report") {
  return render(<ReportCompositionAudit reportId={reportId} calendar={null} canWrite={canWrite}
    sectionList={[]} enabledSectionsCount={0} runs={[]} artifactList={all ? files : files.slice(0, 1)} />);
}
const fileIdentity = { kind: "pdf", generatedAt: "2025-01-01T14:00:00.000+00:00", digest: "a".repeat(64) };
const verified = () => Response.json({ workspaceId: "workspace", fileIdentity });
const row = (id: string, artifact_id: string, organization: string, day = "2025-03-02") => ({
  id, artifact_id, file_identity: fileIdentity, organization, day, recorded_at: "2025-03-15T12:00:00Z",
});
const board = row("one", "new", "Transit Board");
const loaded = (...rows: object[]) => Response.json({ userId: "editor", workspaceId: "workspace", rows });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("delivery records in Generated files", () => {
  it("keeps the preview and storage path out of the client editor", async () => {
    const editor = vi.spyOn(deliveryControls, "FileDeliveries");
    try {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(loaded()));
      panel();
      await screen.findByText("Record delivery");
      const { id, artifact_kind, generated_at } = files[0];
      expect(editor.mock.calls[0][0]).toEqual({ artifact: { id, artifact_kind, generated_at } });
    } finally { editor.mockRestore(); }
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
    expect(await screen.findByRole("alert")).toHaveTextContent("Delivery records could not be loaded");
    expect(screen.queryByText("No delivery recorded")).toBeNull();
    expect(screen.getByRole("link", { name: "Download PDF" })).toBeInTheDocument();
  });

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

  it.each([["other", "workspace"], ["report", "other"], ["other", "other"]])(
    "never offers a lost request after reassignment to report %s in workspace %s", async (reportId, workspaceId) => {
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
      const next = panel(true, false, reportId);
      await screen.findByText("No delivery recorded");
      expect(screen.queryByText("Retry")).toBeNull();
      expect(screen.getByText("Record delivery")).toBeInTheDocument();
      next.unmount();
      panel();
      expect(await screen.findByText("Retry")).toBeInTheDocument();
    }
  );

  it("refuses to open a new entry on a file regenerated since page load", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(Response.json({
      workspaceId: "workspace", fileIdentity: { ...fileIdentity, generatedAt: "2025-01-01T14:00:00.000001+00:00" },
    }));
    vi.stubGlobal("fetch", fetch);
    panel();
    fireEvent.click(await screen.findByText("Record delivery"));
    expect(await screen.findByText(/file could not be verified/i)).toBeInTheDocument();
    expect(screen.queryByLabelText("Organization")).toBeNull();
  });

  it("orders history by when a backdated correction and withdrawal were recorded", async () => {
    const change = { ...board, id: "two", day: "2025-02-01", corrects: board.id, reason: "Earlier date", recorded_at: "2025-03-15T12:00:00.000001Z" };
    const end = { ...change, id: "three", corrects: change.id, withdrawn: true, reason: "Duplicate", recorded_at: "2025-03-15T12:00:00.000002Z" };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(loaded(board, end, change)));
    panel();
    const history = (await screen.findByText("Delivery history")).parentElement!;
    expect(history).toHaveTextContent(/March 2, 2025.*Corrected · Earlier date.*Withdrawn · Duplicate/);
  });

  it("preserves a refused entry and retries an uncertain save unchanged after reload", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified())
      .mockResolvedValueOnce(Response.json({ error: "Check the date" }, { status: 422 }))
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
    expect(await screen.findByRole("alert")).toHaveTextContent("Check the date");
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
    expect(localStorage.getItem("report-delivery:editor:workspace:report:new")).toBeNull();
  });

  it("keeps this draft when another tab has a pending save", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(loaded()).mockResolvedValueOnce(verified()).mockResolvedValueOnce(Response.json({ id: "one" }))
      .mockResolvedValueOnce(loaded(board));
    vi.stubGlobal("fetch", fetch);
    panel();
    fireEvent.click(await screen.findByText("Record delivery"));
    await screen.findByLabelText("Organization");
    type("Organization", "New entry");
    type("Date received", board.day);
    localStorage.setItem("report-delivery:editor:workspace:report:new", JSON.stringify({
      artifactId: "new", workspaceId: "workspace", fileIdentity, requestId: "earlier", organization: board.organization, day: board.day,
    }));
    press("Save record");
    fireEvent.click(await screen.findByText("Retry"));
    await screen.findByText("Earlier save confirmed. Save your entry below.");
    expect(screen.getByLabelText("Organization")).toHaveValue("New entry");
    expect(JSON.parse(fetch.mock.calls[2][1].body).requestId).toBe("earlier");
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
