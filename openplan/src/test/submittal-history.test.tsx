import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordStatusAdvanceButton } from "@/components/projects/record-status-advance-button";
import { projectRecordStatuses, submittalReviewStep } from "@/lib/projects/record-status-transitions";
import { confirmDestructiveAction } from "./helpers/confirm-dialog";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const seen = "2026-01-02T09:00:00.123456Z";
const step = { id: "original", step: 1, kind: "sent", cycle: 1, day: "2025-12-01", reference: "R1", agency: "DOT" };
const response = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body });
const loaded = (steps: unknown[] = []) => response({ steps, seen, userId: "writer" });
const send = vi.fn();
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const enter = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const renderRow = (canWrite = true, currentStatus = "submitted", sentOn: string | null = null) => render(
  <RecordStatusAdvanceButton projectId="project" recordId="packet" recordType="submittal" seen={seen} sentOn={sentOn} reviewCycle={2}
    currentStatus={currentStatus} canWrite={canWrite} today="2026-02-01" agency="Office" reference="File" />
);
const choose = (status: string) => fireEvent.change(screen.getByLabelText("Set submittal status"), { target: { value: status } });
const plainSaves = () => send.mock.calls.filter(([url]) => url === "/api/projects/project/records/packet").map(([, init]) => JSON.parse(init.body));
const statuses = projectRecordStatuses("submittal");
const accepted = { ...step, id: "a", step: 2, kind: "accepted", day: "2026-01-20" };

describe("opening a submittal's review history", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", send.mockReset().mockResolvedValue(loaded()));
    refresh.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it("loads on request, distinguishes an unreadable history and never lets a viewer edit", async () => {
    send.mockRejectedValueOnce(new Error("offline"));
    renderRow(false);
    expect(send).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Set submittal status")).toBeNull();
    click("Review history");
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText("No review history recorded")).toBeNull();
    click("Try again");
    expect(await screen.findByText("No review history recorded")).toBeVisible();
    click("Close history");
    send.mockResolvedValueOnce(loaded([step, { ...step, id: "replacement", corrects: "original", reason: "Postmark" },
      { ...step, step: 3, cycle: 2, id: "again" }]));
    click("Review history");
    expect(await screen.findByText("Sent again")).toBeVisible();
    expect(screen.getByText(/Superseded/)).toBeVisible();
    expect(screen.getByText(/Postmark/)).toBeVisible();
    expect(screen.queryByText("Correct")).toBeNull();
    expect(screen.queryByText("Withdraw")).toBeNull();
  });

  it("preserves a refused correction and submits the new day against the exact version", async () => {
    send.mockResolvedValueOnce(loaded([step])).mockResolvedValueOnce(response({ error: "Keep the dates in order" }, 422));
    renderRow();
    click("Review history");
    fireEvent.click(await screen.findByRole("button", { name: "Correct" }));
    expect(screen.getByLabelText("Agency")).toHaveValue("DOT");
    enter("Reason for change", "Postmark");
    click("Save correction");
    expect(await screen.findByRole("alert")).toHaveTextContent("Keep the dates in order");
    expect(screen.getByLabelText("Reason for change")).toHaveValue("Postmark");
    enter("Date sent", "2025-12-02");
    click("Save correction");
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(JSON.parse(send.mock.calls[2][1].body)).toMatchObject({ seen, entry: {
      kind: "sent", corrects: "original", day: "2025-12-02", reason: "Postmark", reference: "R1",
    } });
  });

  it("withdraws only the latest step after a reason and confirmation", async () => {
    send.mockResolvedValueOnce(loaded([step, { ...step, id: "a", step: 2, kind: "accepted" }]));
    renderRow();
    click("Review history");
    fireEvent.click(await screen.findByRole("button", { name: "Withdraw" }));
    enter("Reason for change", "Wrong packet");
    click("Withdraw step");
    expect(send).toHaveBeenCalledTimes(1);
    await confirmDestructiveAction("Withdraw step");
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(JSON.parse(send.mock.calls[1][1].body).entry).toEqual({ kind: "accepted", corrects: "a", withdrawn: true, reason: "Wrong packet" });
  });

  it("retries the same acceptance after a lost response and a remount", async () => {
    send.mockResolvedValueOnce(loaded()).mockRejectedValueOnce(new Error("disconnected"));
    const row = renderRow();
    click("Mark accepted");
    await waitFor(() => expect(button("Mark accepted")).toBeEnabled());
    click("Mark accepted");
    expect(await screen.findByText(/may have gone through/)).toBeVisible();
    row.unmount();
    renderRow();
    click("Review history");
    fireEvent.click(await screen.findByRole("button", { name: "Retry save" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(send.mock.calls[3]).toEqual(send.mock.calls[1]);
    expect(send.mock.calls[3][1].headers["x-openplan-expected-user"]).toBe("writer");
    expect(JSON.parse(send.mock.calls[3][1].body).entry).toMatchObject({ kind: "accepted", agency: "Office", reference: "File" });
  });

  it("does not post a response earlier than a known legacy send", async () => {
    renderRow(true, "submitted", "2026-01-10");
    click("Mark accepted");
    await waitFor(() => expect(button("Mark accepted")).toBeEnabled());
    enter("Date accepted", "2026-01-09");
    click("Mark accepted");
    expect(send).toHaveBeenCalledTimes(1);
    enter("Date accepted", "2026-01-10");
    click("Mark accepted");
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  it("refuses to save from a stale project row", async () => {
    send.mockResolvedValueOnce(response({ seen: "later", steps: [], userId: "writer" }));
    renderRow();
    click("Mark accepted");
    expect(await screen.findByRole("alert")).toHaveTextContent("changed");
    expect(button("Mark accepted")).toBeDisabled();
  });

  it.each([
    ["an unchanged send", "internal_review", [step], "2025-12-01"],
    ["no history", "draft", [], "2025-12-01"],
    ["a send after a return", "internal_review", [step, { ...step, id: "r", step: 2, kind: "returned" }], "2026-02-01"],
    ["a resubmission", "revise_and_resubmit", [], "2026-02-01"],
  ])("starts from the right day for %s", async (_, status, steps, day) => {
    send.mockResolvedValue(loaded(steps));
    renderRow(true, status, "2025-12-01");
    choose("submitted");
    await waitFor(() => expect(screen.getByRole("button", { name: /^Mark (re)?submitted$/ })).toBeEnabled());
    expect(screen.getByLabelText("Date sent")).toHaveValue(day);
  });

  it("keeps every other status move a single step", async () => {
    const moves = statuses.flatMap(from => statuses.filter(to => to !== from && !submittalReviewStep(from, to)).map(to => [from, to]));
    expect(moves).toEqual(expect.arrayContaining([["draft", "accepted"], ["draft", "revise_and_resubmit"], ["internal_review", "accepted"],
      ["internal_review", "revise_and_resubmit"], ["revise_and_resubmit", "accepted"]]));
    for (const [from, to] of moves) {
      send.mockClear();
      const row = renderRow(true, from);
      expect(screen.getAllByRole<HTMLOptionElement>("option").some(option => option.disabled)).toBe(false);
      choose(to);
      await waitFor(() => expect(plainSaves()).toEqual([{ recordType: "submittal", seen, status: to }]));
      row.unmount();
    }
  });

  it("withdraws the recorded acceptance when an accepted packet is set back to submitted", async () => {
    send.mockResolvedValueOnce(loaded([step, accepted]));
    renderRow(true, "accepted", "2025-12-01");
    choose("submitted");
    const reason = await screen.findByLabelText("Reason for change");
    expect(reason).toHaveFocus();
    fireEvent.change(reason, { target: { value: "Wrong packet" } });
    click("Withdraw step");
    await confirmDestructiveAction("Withdraw step");
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(JSON.parse(send.mock.calls[1][1].body).entry).toEqual({ kind: "accepted", corrects: "a", withdrawn: true, reason: "Wrong packet" });
    expect(plainSaves()).toEqual([]);
  });

  it("does not change the status of an accepted packet from a stale page", async () => {
    send.mockResolvedValueOnce(response({ seen: "later", steps: [], userId: "writer" }));
    renderRow(true, "accepted", "2025-12-01");
    choose("submitted");
    expect(await screen.findByRole("alert")).toHaveTextContent("changed");
    expect(screen.queryByLabelText("Date sent")).toBeNull();
  });

  describe("on a site without the history table", () => {
    const missing = response({ error: "Review history needs a database update.", notInstalled: true }, 503);
    beforeEach(() => { send.mockResolvedValue(loaded()).mockResolvedValueOnce(missing); });

    it.each([["submitted", "accepted"], ["submitted", "revise_and_resubmit"]])("still moves %s to %s", async (from, to) => {
      renderRow(true, from);
      choose(to);
      await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
      expect(screen.getByRole("status")).toHaveTextContent("Review history was unavailable. No step was recorded.");
      expect(plainSaves()).toEqual([{ recordType: "submittal", seen, status: to }]);
    });

    it.each([
      ["internal_review", "Mark submitted", "2025-12-01", {}],
      ["revise_and_resubmit", "Mark resubmitted", "2026-02-01", { submittedOn: "2026-02-01", reviewCycle: 3 }],
    ])("still sends from %s with its date", async (from, name, day, extra) => {
      renderRow(true, from, "2025-12-01");
      click(name);
      await waitFor(() => expect(screen.queryByLabelText("Agency")).toBeNull());
      expect(screen.getByLabelText("Date sent")).toHaveValue(day);
      expect(screen.getByLabelText("Date sent")).toHaveFocus();
      expect(plainSaves()).toEqual([]);
      click(name);
      expect(await screen.findByRole("status")).toHaveTextContent("Review history was unavailable. No step was recorded.");
      expect(plainSaves()).toEqual([{ recordType: "submittal", seen, status: "submitted", ...extra }]);
    });

    it("keeps the opening version through the date prompt and reports a conflict without claiming success", async () => {
      send.mockResolvedValueOnce(response({ error: "Reload this submittal before saving the change." }, 409));
      const row = renderRow(true, "internal_review");
      click("Mark submitted");
      await waitFor(() => expect(screen.queryByLabelText("Agency")).toBeNull());
      row.rerender(<RecordStatusAdvanceButton projectId="project" recordId="packet" recordType="submittal"
        currentStatus="internal_review" seen="2026-02-01T10:00:00Z" today="2026-02-01" />);
      click("Mark submitted");
      expect(await screen.findByRole("alert")).toHaveTextContent("Reload this submittal");
      expect(plainSaves()).toEqual([{ recordType: "submittal", seen, status: "submitted", submittedOn: "2026-02-01" }]);
      expect(screen.queryByRole("status")).toBeNull();
      expect(refresh).not.toHaveBeenCalled();
    });

    it("says so instead of offering another try", async () => {
      renderRow();
      click("Review history");
      expect(await screen.findByRole("alert")).toHaveTextContent("needs a database update");
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      expect(screen.queryByText("No review history recorded")).toBeNull();
      expect(plainSaves()).toEqual([]);
    });
  });

  it("moves the keyboard into the opened history and back", async () => {
    renderRow();
    click("Review history");
    const panel = document.activeElement!;
    expect(panel).toContainElement(button("Close history"));
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(button("Review history")).toHaveFocus();
  });
});
