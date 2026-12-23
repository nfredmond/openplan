import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const uploads = vi.hoisted(() => ({ upload: vi.fn(), finish: vi.fn(), cancel: vi.fn(), pending: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/aerial/imagery-upload-client", () => ({ uploadAerialPhoto: uploads.upload, finishPendingAerialUpload: uploads.finish,
  cancelPendingAerialUpload: uploads.cancel, pendingAerialUploads: uploads.pending, savePendingAerialUpload: uploads.save }));
vi.mock("@/components/ui/confirm-dialog", () => ({ useConfirmDialog: () => ({ confirm: vi.fn(), confirmDialog: null }) }));
import { AerialImageryPanel } from "@/components/aerial/aerial-imagery-panel";
const mission = "22222222-2222-4222-8222-222222222222", actor = "11111111-1111-4111-8111-111111111111";
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
beforeEach(() => {
  vi.clearAllMocks(); uploads.pending.mockReturnValue([]); uploads.save.mockReturnValue(true);
  fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ imagery: [], uploadActorId: actor, directUpload: { status: "ready" } })));
  vi.stubGlobal("fetch", fetcher);
});
afterEach(() => vi.unstubAllGlobals());
describe("mission photo upload panel", () => {
  it("uses the direct client without sending the File to the imagery body route", async () => {
    const file = new File(["synthetic transport input"], "synthetic-only.jpg", { type: "image/jpeg" });
    uploads.upload.mockResolvedValue({ value: { requestId: "r", actorId: actor, missionId: mission, filename: file.name, byteSize: file.size },
      outcome: { ok: true, pending: false } });
    const view = render(<AerialImageryPanel missionId={mission} canWrite />);
    await screen.findByText("No photos are stored for this mission yet.");
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await screen.findByText("synthetic-only.jpg: stored.");
    expect(uploads.upload).toHaveBeenCalledWith(file, actor, mission, expect.any(Function));
    expect(fetcher.mock.calls.every(call => !call[1] || call[1].method !== "POST")).toBe(true);
  });
  it("keeps an unfinished request available for retry and cancellation", async () => {
    const value = { requestId: "r", intakeId: "i", actorId: actor, missionId: mission, filename: "unfinished.jpg", byteSize: 5 };
    uploads.pending.mockReturnValue([value]); uploads.finish.mockResolvedValue({ ok: false, pending: true, message: "Verification is pending." });
    render(<AerialImageryPanel missionId={mission} canWrite />);
    fireEvent.click(await screen.findByRole("button", { name: "Check and retry" }));
    await waitFor(() => expect(uploads.finish).toHaveBeenCalledWith(value, expect.any(Function)));
    expect(await screen.findByRole("button", { name: "Cancel upload" })).toBeTruthy();
    expect(screen.queryByText("unfinished.jpg: stored.")).toBeNull();
  });
  it.each(["Check and retry", "Cancel upload"])("clears confirmed no-admission recovery after %s", async action => {
    const value = { requestId: "r", actorId: actor, missionId: mission, filename: "refused.jpg", byteSize: 3 };
    uploads.pending.mockReturnValueOnce([value]).mockReturnValue([]);
    const outcome = { ok: false, pending: false, message: "No photo intake was admitted." };
    uploads.finish.mockResolvedValue(outcome); uploads.cancel.mockResolvedValue({ value, outcome });
    render(<AerialImageryPanel missionId={mission} canWrite />);
    fireEvent.click(await screen.findByRole("button", { name: action }));
    await screen.findByText("refused.jpg: No photo intake was admitted.");
    expect(uploads.save).toHaveBeenCalledWith(value, true);
    expect(screen.queryByRole("button", { name: "Check and retry" })).toBeNull();
    expect(uploads.upload).not.toHaveBeenCalled();
  });
  it("preserves the legacy body door when direct transfer is unassessed", async () => {
    fetcher.mockImplementation(async (_url, init) => new Response(JSON.stringify(init?.method === "POST"
      ? { deduped: false } : { imagery: [], uploadActorId: actor, directUpload: { status: "unassessed" } })));
    const file = new File(["synthetic legacy input"], "legacy.jpg");
    const view = render(<AerialImageryPanel missionId={mission} canWrite />);
    await screen.findByText("No photos are stored for this mission yet.");
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await screen.findByText("legacy.jpg: stored.");
    expect(uploads.upload).not.toHaveBeenCalled();
    expect(fetcher).toHaveBeenCalledWith(`/api/aerial/missions/${mission}/imagery?filename=legacy.jpg`, { method: "POST", body: file });
  });
  it("does not carry in-memory recovery into another mission when persistence is unavailable", async () => {
    uploads.save.mockReturnValue(false);
    const file = new File(["synthetic only"], "retained.jpg");
    const value = { requestId: "r", intakeId: "i", actorId: actor, missionId: mission, filename: file.name, byteSize: file.size };
    uploads.upload.mockImplementation(async (_file, _actor, _mission, retain) => {
      retain(value); return { value, outcome: { ok: false, pending: true } };
    });
    const view = render(<AerialImageryPanel missionId={mission} canWrite />);
    await screen.findByText("No photos are stored for this mission yet.");
    fireEvent.change(view.container.querySelector('input[type="file"]')!, { target: { files: [file] } });
    await screen.findByRole("button", { name: "Check and retry" });
    view.rerender(<AerialImageryPanel missionId="33333333-3333-4333-8333-333333333333" canWrite />);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Check and retry" })).toBeNull());
    expect(uploads.pending).toHaveBeenCalledWith(actor, "33333333-3333-4333-8333-333333333333");
  });
});
