import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordStatusAdvanceButton } from "@/components/projects/record-status-advance-button";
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
const renderRow = (canWrite = true) => render(
  <RecordStatusAdvanceButton projectId="project" recordId="packet" recordType="submittal" seen={seen}
    currentStatus="submitted" canWrite={canWrite} today="2026-02-01" agency="Office" reference="File" />
);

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

  it("refuses to save from a stale project row", async () => {
    send.mockResolvedValueOnce(response({ seen: "later", steps: [], userId: "writer" }));
    renderRow();
    click("Mark accepted");
    expect(await screen.findByRole("alert")).toHaveTextContent("changed");
    expect(button("Mark accepted")).toBeDisabled();
  });
});
