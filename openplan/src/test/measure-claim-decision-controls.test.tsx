import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimDecisionControls, type ClaimDecisionClaim } from "@/components/measures/claim-decision-controls";

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

const fund = "44444444-4444-4444-8444-444444444444";
const saved: ClaimDecisionClaim = {
  id: "55555555-5555-4555-8555-555555555555",
  updatedAt: "2026-12-14T00:00:00.123456+00:00",
  periodLabel: "Q1", claimReference: "C1", status: "draft", recipientName: "Synthetic City",
  categoryId: "streets", fiscalYearLabel: "FY26", grossAmount: 100, netAmount: 90,
  retentionWithheld: 10, submittedOn: null, paidOn: null, decidedAt: null,
  decisionNote: null, denialReason: null, documentCount: 1, documents: [],
};

function controls(claim = saved, canDecide = true, canWrite = true) {
  return <ClaimDecisionControls measureId={fund} claim={claim} currencyCode="USD"
    canDecide={canDecide} canWrite={canWrite} attachableDocuments={[]} />;
}

function patchBody(request: { mock: { calls: Parameters<typeof globalThis.fetch>[] } }) {
  const [url, options] = request.mock.calls[0];
  expect(options?.method).toBe("PATCH");
  return { url, body: JSON.parse(String(options?.body)) as Record<string, unknown> };
}

beforeEach(() => { mocks.refresh.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

// Real controls and useMeasureSubmit reach fetch. These tests do not establish
// database permissions, native browser key defaults, hit targets or layout.
describe("claim decision actions", () => {
  it.each([
    ["draft", "Submit claim", "Confirm submission", "submitted", "Submitted"],
    ["submitted", "Start review", "Confirm review", "under_review", "Under review"],
    ["under_review", "Approve claim", "Confirm approval", "approved", "Approved"],
    ["approved", "Mark paid", "Confirm payment", "paid", "Paid"],
    ["submitted", "Deny claim", "Confirm denial", "denied", "Denied"],
    ["submitted", "Withdraw claim", "Confirm withdrawal", "withdrawn", "Withdrawn"],
  ])("uses two explicit clicks to PATCH %s with %s", async (status, action, confirmation, next, savedStatus) => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    render(controls({ ...saved, status }));
    const trigger = screen.getByRole("button", { name: action });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).not.toHaveAttribute("aria-controls");
    fireEvent.click(trigger);
    const region = screen.getByRole("region", { name: action });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", region.id);
    expect(within(region).getByRole("heading", { name: action })).toBeVisible();
    expect(region).toHaveTextContent("Claim C1 for Synthetic City.");
    expect(region).toHaveTextContent("$100.00 claimed. $90.00 net.");
    expect(region).toHaveTextContent("FY26 · Q1.");
    const confirm = within(region).getByRole("button", { name: confirmation });
    expect(within(region).getByRole("heading").parentElement).toHaveFocus();
    expect(confirm).not.toHaveFocus();
    expect(request).not.toHaveBeenCalled();
    if (next === "denied") {
      expect(confirm).toBeDisabled();
      fireEvent.change(screen.getByLabelText("Why is this claim denied?"), { target: { value: "   " } });
      expect(confirm).toBeDisabled();
      fireEvent.change(screen.getByLabelText("Why is this claim denied?"), { target: { value: "Outside the eligible period." } });
    }
    if (next === "paid") {
      expect(confirm).toBeDisabled();
      fireEvent.change(screen.getByLabelText("Paid on"), { target: { value: "2026-12-14" } });
      fireEvent.change(screen.getByLabelText("Payment reference"), { target: { value: "EFT-42" } });
    }
    if (["under_review", "approved", "paid", "denied"].includes(next)) {
      fireEvent.change(screen.getByLabelText("Note for the record"), { target: { value: "Reviewed invoice C1." } });
    }
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(await screen.findByText(`Claim set to ${savedStatus}.`)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
    expect(patchBody(request)).toEqual({
      url: `/api/measures/${fund}/claims/${saved.id}`,
      body: {
        status: next, expectedUpdatedAt: saved.updatedAt,
        ...(["under_review", "approved", "paid", "denied"].includes(next) ? { decisionNote: "Reviewed invoice C1." } : {}),
        ...(next === "denied" ? { denialReason: "Outside the eligible period." } : {}),
        ...(next === "paid" ? { paidOn: "2026-12-14", paymentReference: "EFT-42" } : {}),
      },
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: action })).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("recovers trigger focus on Cancel and clears the abandoned decision", () => {
    const request = vi.spyOn(globalThis, "fetch");
    render(controls({ ...saved, status: "submitted" }));
    const trigger = screen.getByRole("button", { name: "Deny claim" });
    fireEvent.click(trigger);
    fireEvent.change(screen.getByLabelText("Why is this claim denied?"), { target: { value: "Abandoned reason" } });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    cancel.focus();
    fireEvent.click(cancel);
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("region")).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByLabelText("Why is this claim denied?")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Confirm denial" })).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
  });

  it("supports keyboard activation and Escape without focusing the final submission", async () => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    render(controls());
    const trigger = screen.getByRole("button", { name: "Submit claim" });
    trigger.focus();
    expect(fireEvent.keyDown(trigger, { key: "Enter", repeat: true })).toBe(false);
    // jsdom does not generate a native click from Enter. Dispatch its detail=0 click.
    fireEvent.keyDown(trigger, { key: "Enter" });
    fireEvent.click(trigger, { detail: 0 });
    fireEvent.keyUp(trigger, { key: "Enter" });
    const summary = within(screen.getByRole("region", { name: "Submit claim" })).getByRole("heading").parentElement!;
    expect(summary).toHaveFocus();
    fireEvent.keyDown(summary, { key: "Enter" });
    expect(request).not.toHaveBeenCalled();
    fireEvent.keyDown(summary, { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Confirm submission" })).toBeNull();
    fireEvent.click(trigger, { detail: 0 });
    const confirm = screen.getByRole("button", { name: "Confirm submission" });
    expect(fireEvent.keyDown(confirm, { key: " ", repeat: true })).toBe(false);
    confirm.focus();
    fireEvent.keyDown(confirm, { key: "Enter" });
    fireEvent.click(confirm, { detail: 0 });
    fireEvent.keyUp(confirm, { key: "Enter" });
    await screen.findByText("Claim set to Submitted.");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("keeps a mouse double click on the opener at the review step", () => {
    const request = vi.spyOn(globalThis, "fetch");
    render(controls());
    const trigger = screen.getByRole("button", { name: "Submit claim" });
    fireEvent.click(trigger, { detail: 1 });
    fireEvent.click(trigger, { detail: 2 });
    fireEvent.doubleClick(trigger);
    expect(screen.getByRole("region", { name: "Submit claim" })).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("locks duplicate confirmation synchronously before the busy render", async () => {
    let resolveResponse!: (response: Response) => void;
    const request = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise<Response>((resolve) => { resolveResponse = resolve; }));
    render(controls());
    fireEvent.click(screen.getByRole("button", { name: "Submit claim" }));
    const confirm = screen.getByRole("button", { name: "Confirm submission" });
    act(() => { confirm.click(); confirm.click(); });
    expect(request).toHaveBeenCalledTimes(1);
    expect(confirm).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(confirm, { key: "Escape" });
    expect(screen.getByRole("region", { name: "Submit claim" })).toBeVisible();
    await act(async () => { resolveResponse(Response.json({ ok: true })); });
    await screen.findByText("Claim set to Submitted.");
    fireEvent.click(confirm);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(["id", "updatedAt"] as const)("discards an open confirmation when %s changes and never revives it", async (field) => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    const original = { ...saved, status: "approved" };
    const changed = { ...original, [field]: field === "id" ? "66666666-6666-4666-8666-666666666666" : "2026-12-14T00:00:01.123456+00:00" };
    const view = render(controls(original));
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    fireEvent.change(screen.getByLabelText("Paid on"), { target: { value: "2026-12-13" } });
    fireEvent.change(screen.getByLabelText("Note for the record"), { target: { value: "Old version" } });
    const staleConfirm = screen.getByRole("button", { name: "Confirm payment" });
    expect(staleConfirm).toBeEnabled();
    view.rerender(controls(changed));
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.getByRole("button", { name: "Mark paid" })).toHaveAttribute("aria-expanded", "false");
    view.rerender(controls(original));
    expect(screen.queryByRole("region")).toBeNull();
    view.rerender(controls(changed));
    fireEvent.click(staleConfirm);
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    expect(screen.getByLabelText("Paid on")).toHaveValue("");
    expect(screen.getByLabelText("Note for the record")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Confirm payment" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Paid on"), { target: { value: "2026-12-14" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm payment" }));
    await screen.findByText("Claim set to Paid.");
    expect(request).toHaveBeenCalledTimes(1);
    expect(patchBody(request)).toEqual({ url: `/api/measures/${fund}/claims/${changed.id}`,
      body: { status: "paid", expectedUpdatedAt: changed.updatedAt, paidOn: "2026-12-14" } });
  });

  it("requires a fresh decision after a change in permission", () => {
    const request = vi.spyOn(globalThis, "fetch");
    const submitted = { ...saved, status: "submitted" };
    const view = render(controls(submitted));
    fireEvent.click(screen.getByRole("button", { name: "Deny claim" }));
    fireEvent.change(screen.getByLabelText("Why is this claim denied?"), { target: { value: "Old reason" } });
    view.rerender(controls(submitted, false));
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByRole("button", { name: "Deny claim" })).toBeNull();
    view.rerender(controls(submitted));
    expect(screen.queryByRole("region")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Deny claim" }));
    expect(screen.getByLabelText("Why is this claim denied?")).toHaveValue("");
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps server refusal visible and permits a deliberate retry", async () => {
    const request = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ error: "Claim changed.", details: "Refresh and review the claim again." }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    render(controls());
    fireEvent.click(screen.getByRole("button", { name: "Submit claim" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm submission" }));
    expect(await screen.findByText("Claim changed.")).toBeVisible();
    expect(screen.getByText("Refresh and review the claim again.")).toBeVisible();
    expect(mocks.refresh).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Confirm submission" });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    await screen.findByText("Claim set to Submitted.");
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("identifies an unreferenced unavailable period before safe withdrawal", () => {
    render(controls({ ...saved, status: "submitted", claimReference: null, periodLabel: null }, false));
    fireEvent.click(screen.getByRole("button", { name: "Withdraw claim" }));
    const region = screen.getByRole("region", { name: "Withdraw claim" });
    expect(region).toHaveTextContent("Claim without a reference for Synthetic City.");
    expect(region).toHaveTextContent("FY26 · Period unavailable.");
    expect(region).toHaveTextContent("does not match this fund. This action closes the claim.");
    expect(within(region).getByRole("button", { name: "Confirm withdrawal" })).toBeEnabled();
    for (const name of ["Start review", "Approve claim", "Mark paid", "Deny claim"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("keeps decision permissions distinct from writing and preserves terminal status text", () => {
    const view = render(controls({ ...saved, status: "submitted" }, false));
    expect(screen.getByText("Submitted")).toBeVisible();
    expect(screen.getByRole("button", { name: "Withdraw claim" })).toBeVisible();
    for (const name of ["Start review", "Approve claim", "Deny claim"]) expect(screen.queryByRole("button", { name })).toBeNull();
    view.rerender(controls({ ...saved, status: "submitted" }, false, false));
    expect(screen.queryByRole("button")).toBeNull();
    for (const status of ["paid", "denied", "withdrawn"]) {
      view.rerender(controls({ ...saved, status }));
      expect(screen.getByText(new RegExp(`^${status}$`, "i"))).toBeVisible();
      expect(screen.queryByRole("button")).toBeNull();
    }
  });
});
