import { declineConfirmation, confirmDestructiveAction, openConfirmDialog } from "./helpers/confirm-dialog";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimActivity, ClaimListNote } from "@/components/measures/claim-activity";
import { ClaimComposer } from "@/components/measures/claim-composer";
import { ClaimDecisionControls, type ClaimDecisionClaim } from "@/components/measures/claim-decision-controls";
import type { PaymentHistory } from "@/lib/measures/retention";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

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

function controls(claim = saved, canDecide = true, canWrite = true, workspaceCalendar: WorkspaceCalendar | null = null) {
  return <ClaimDecisionControls measureId={fund} claim={claim} currencyCode="USD"
    canDecide={canDecide} canWrite={canWrite} attachableDocuments={[]} workspaceCalendar={workspaceCalendar} />;
}

function patchBody(request: { mock: { calls: Parameters<typeof globalThis.fetch>[] } }) {
  const [url, options] = request.mock.calls[0];
  expect(options?.method).toBe("PATCH");
  return { url, body: JSON.parse(String(options?.body)) as Record<string, unknown> };
}

beforeEach(() => { mocks.refresh.mockReset(); });
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("retention payment focus", () => {
  const paid = { ...saved, status: "paid", paidOn: "2026-12-01" };
  const payment = { id: "p1", claim_id: saved.id, day: "2026-12-02", amount: "4.00", corrects: null, withdrawn: false, current: true, year: "FY26" };
  const view = (payments: PaymentHistory) => <ClaimDecisionControls measureId={fund} claim={paid} currencyCode="USD"
    canDecide canWrite attachableDocuments={[]} retention={{ payments, userId: "u", workspaceId: "w", canPay: true, references: new Map() }} />;
  const button = (name: string) => screen.getByRole("button", { name });

  it.each([
    ["Record retention payment", "Payment date"],
    ["Correct payment", "Payment date"],
    ["Withdraw payment", "Reason"],
  ])("moves %s to its first field and Cancel back again", (name, field) => {
    render(view([payment]));
    button(name).focus();
    fireEvent.click(button(name));
    expect(screen.getByLabelText(field)).toHaveFocus();
    fireEvent.click(button("Cancel"));
    expect(button(name)).toHaveFocus();
  });

  it("names the act, keeps the confirmation when the new history arrives, and offers the next payment", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ id: "p2" }));
    const page = render(view([payment]));
    fireEvent.click(button("Withdraw payment"));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Entered twice" } });
    fireEvent.click(button("Withdraw payment"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).not.toHaveTextContent(/published|Confirm payment/);
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw payment" }));
    expect(await screen.findByText("Payment withdrawn.")).toBeVisible();
    expect(screen.getByRole("article")).toHaveFocus();
    page.rerender(view([{ ...payment, current: false }, { ...payment, id: "p2", corrects: "p1", withdrawn: true, current: false }]));
    expect(screen.getByText("Payment withdrawn.")).toBeVisible();
    expect(screen.getByRole("article")).toHaveFocus();
    fireEvent.click(button("Record retention payment"));
    expect(screen.queryByText("Payment withdrawn.")).toBeNull();
  });

  it("offers payments again when a retried save was already in the history", async () => {
    localStorage.setItem(`measure-retention:u:w:${fund}:${saved.id}`, JSON.stringify({
      requestId: "r", expectedUpdatedAt: saved.updatedAt, expectedCount: 0, day: payment.day, amount: payment.amount }));
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ id: "p1" }));
    render(view([payment]));
    fireEvent.click(button("Retry"));
    expect(await screen.findByText("Payment saved.")).toBeVisible();
    expect(await screen.findByRole("button", { name: "Record retention payment" })).toBeEnabled();
  });

  it("keeps an uncertain payment when storage is unreadable or dismissal fails", async () => {
    const key = `measure-retention:u:w:${fund}:${saved.id}`;
    const pending = JSON.stringify({ requestId: "r", expectedUpdatedAt: saved.updatedAt, expectedCount: 0, day: payment.day, amount: payment.amount });
    localStorage.setItem(key, pending);
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ id: "p1" }));
    render(view([payment]));
    const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    fireEvent.click(button("Retry"));
    expect(request).not.toHaveBeenCalled();
    expect(screen.getByText(/Nothing was sent/)).toBeVisible();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    read.mockRestore();
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw new Error("blocked"); });
    fireEvent.click(button("I checked, dismiss it"));
    expect(await screen.findByText(/could not dismiss/)).toBeVisible();
    expect(localStorage.getItem(key)).toBe(pending);
    expect(button("Retry")).toBeEnabled();
    vi.restoreAllMocks();
    localStorage.removeItem(key);
    fireEvent(window, new StorageEvent("storage", { key, oldValue: pending }));
    expect(localStorage.length).toBe(0);
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
  });

  it("leaves the keyboard beside Retry when no answer came back", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error());
    render(view([payment]));
    fireEvent.click(button("Withdraw payment"));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Entered twice" } });
    fireEvent.click(button("Withdraw payment"));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Withdraw payment" }));
    await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByRole("region", { name: "Retention payments" })).toHaveFocus();
  });
});

// Real controls and useMeasureSubmit reach fetch. These tests do not establish
// database permissions, native browser key defaults, hit targets or layout.
describe("claim decision actions", () => {
  it("only removes the draft after confirmation",async()=>{
    const request=vi.spyOn(globalThis,"fetch").mockResolvedValue(Response.json({ok:true}));
    render(controls());
    const discard=()=>fireEvent.click(screen.getByRole("button",{name:"Discard draft"}));
    discard();
    expect(request).not.toHaveBeenCalled();
    await declineConfirmation();
    expect(request).not.toHaveBeenCalled();
    discard();
    await confirmDestructiveAction();
    await waitFor(()=>expect(request).toHaveBeenCalledOnce());
    expect(request.mock.calls[0][1]?.method).toBe("DELETE");
  });
  describe("with the new claim form below the list", () => {
    const page = (claims: ClaimDecisionClaim[]) => (
      <ClaimActivity>
        <ClaimListNote />
        {claims.map((claim) => <div key={claim.id}>{controls(claim)}</div>)}
        <ClaimComposer measureId={fund} canWrite currencyCode="USD" recipients={[{ id: "r", name: "Synthetic City", isActive: true }]}
          periods={[{ id: "p", periodLabel: "Q1", fiscalYearLabel: "FY26", categories: { ok: true, source: "ordinance_rule", categories: [{ id: "streets", label: "Streets" }] } }]} />
      </ClaimActivity>
    );
    async function saveDraft() {
      for (const [label, value] of [["Recipient", "r"], ["Period", "p"], ["Category", "streets"], ["Amount (USD)", "100"]]) {
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
      }
      fireEvent.click(screen.getByRole("button", { name: "Save as draft" }));
      await screen.findByText("Draft claim saved.");
    }

    it("replaces the saved message with the discarded one, keeps focus at the list, and says a later save again", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ok: true }));
      const view = render(page([]));
      await saveDraft();
      view.rerender(page([saved]));
      const discard = screen.getByRole("button", { name: "Discard draft" });
      discard.focus();
      fireEvent.click(discard);
      await confirmDestructiveAction();
      const note = await screen.findByText("Draft claim C1 for Synthetic City discarded.");
      expect(screen.queryByText("Draft claim saved.")).toBeNull();
      expect(note).toHaveFocus();
      expect(discard).toBeDisabled();
      // The refreshed list no longer has the card. The message and the focus stay.
      view.rerender(page([]));
      expect(note).toHaveFocus();
      expect(note).toHaveTextContent("discarded");
      await saveDraft();
      expect(screen.queryByText(/discarded/)).toBeNull();
    });

    it("leaves the saved message and the claim alone when the discard fails, and focus where the planner moved it", async () => {
      const request = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ok: true }));
      render(page([saved]));
      await saveDraft();
      request.mockImplementation(async () => Response.json({ error: "The claim was submitted." }, { status: 409 }));
      fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
      await confirmDestructiveAction();
      await screen.findByText("The claim was submitted.");
      expect(screen.getByText("Draft claim saved.")).toBeInTheDocument();
      expect(screen.queryByText(/ discarded\.$/)).toBeNull();

      request.mockImplementation(async () => Response.json({ ok: true }));
      fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
      await openConfirmDialog();
      let answer: (response: Response) => void = () => undefined;
      request.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
      await confirmDestructiveAction();
      screen.getByLabelText("Amount (USD)").focus();
      await act(async () => answer(Response.json({ ok: true })));
      expect(screen.getByText(/ discarded\.$/)).toBeInTheDocument();
      expect(screen.getByLabelText("Amount (USD)")).toHaveFocus();
    });
  });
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
    const connectedOpener = screen.getByRole("button", { name: "Submit claim" });
    expect(connectedOpener).toBeInTheDocument();
    expect(connectedOpener).toBeDisabled();
    connectedOpener.click();
    expect(screen.queryByRole("region")).toBeNull();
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
    expect(staleConfirm).not.toBeInTheDocument();
    // Exercise the connected replacement. Reopening alone cannot submit the old decision.
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    expect(request).not.toHaveBeenCalled();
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

  it("requires fresh confirmation when writing permission is lost and restored", () => {
    const request = vi.spyOn(globalThis, "fetch");
    const submitted = { ...saved, status: "submitted" };
    const view = render(controls(submitted, false));
    fireEvent.click(screen.getByRole("button", { name: "Withdraw claim" }));
    expect(screen.getByRole("region", { name: "Withdraw claim" })).toBeVisible();
    view.rerender(controls(submitted, false, false));
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.queryByRole("button", { name: "Withdraw claim" })).toBeNull();
    view.rerender(controls(submitted, false));
    expect(screen.queryByRole("region")).toBeNull();
    expect(screen.getByRole("button", { name: "Withdraw claim" })).toHaveAttribute("aria-expanded", "false");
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


const refreshedAt = "2026-12-14T00:00:02.123456+00:00";

function withOtherTask(claim = saved, canDecide = true, canWrite = true) {
  return <>{controls(claim, canDecide, canWrite)}<button type="button">Other task</button><p>Other details</p></>;
}

function confirmSubmission() {
  fireEvent.click(screen.getByRole("button", { name: "Submit claim" }));
  const confirm = screen.getByRole("button", { name: "Confirm submission" });
  confirm.focus();
  fireEvent.click(confirm);
  return confirm;
}

describe("the purpose in the decision review", () => {
  it.each([
    ["Local streets and roads", "Local streets and roads"],
    [null, "Purpose unconfirmed (category streets)"],
    [undefined, "streets"],
  ] as const)("keeps the supplied purpose or legacy reference visible: %s", (purposeLabel, purpose) => {
    const request = vi.spyOn(globalThis, "fetch");
    render(controls({ ...saved, status: "submitted", purposeLabel }));
    expect(screen.getByText(`${purpose} · FY26 · Q1 · Claim C1`)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Approve claim" }));
    const review = screen.getByRole("region", { name: "Approve claim" });
    expect(review).toHaveTextContent(`${purpose} · FY26 · Q1.`);
    expect(review).toHaveTextContent("$100.00 claimed. $90.00 net.");
    expect(within(review).getByRole("button", { name: "Confirm approval" })).toBeEnabled();
    expect(request).not.toHaveBeenCalled();
  });
});

describe("saved claim focus across server refresh", () => {
  it.each([
    ["draft", "Submit claim", "Confirm submission", "submitted", "Submitted"],
    ["submitted", "Start review", "Confirm review", "under_review", "Under review"],
    ["under_review", "Approve claim", "Confirm approval", "approved", "Approved"],
    ["approved", "Mark paid", "Confirm payment", "paid", "Paid"],
    ["submitted", "Deny claim", "Confirm denial", "denied", "Denied"],
    ["submitted", "Withdraw claim", "Confirm withdrawal", "withdrawn", "Withdrawn"],
  ])("keeps focus and named saved status through refreshed %s with %s", async (status, action, confirmation, next, label) => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    const original = { ...saved, status };
    const view = render(withOtherTask(original));
    const article = screen.getByRole("article", { name: "Claim C1 for Synthetic City" });
    fireEvent.click(screen.getByRole("button", { name: action }));
    if (next === "paid") fireEvent.change(screen.getByLabelText("Paid on"), { target: { value: "2026-12-14" } });
    if (next === "denied") fireEvent.change(screen.getByLabelText("Why is this claim denied?"), { target: { value: "Outside the eligible period." } });
    const confirm = screen.getByRole("button", { name: confirmation });
    confirm.focus();
    fireEvent.click(confirm);
    await screen.findByText(`Claim set to ${label}.`);
    await waitFor(() => expect(article).toHaveFocus());
    const refreshed = { ...original, status: next, updatedAt: refreshedAt };
    view.rerender(withOtherTask(refreshed));
    expect(screen.getByRole("article", { name: "Claim C1 for Synthetic City" })).toBe(article);
    expect(article).toHaveFocus();
    expect(article).toHaveClass("focus:outline", "focus:outline-2");
    const record = within(article);
    const badge = record.getByText(label, { exact: true });
    const reference = record.getByText(/streets · FY26 · Q1 · Claim C1/);
    expect(badge).toBeVisible();
    expect(reference).toBeVisible();
    const feedback = record.getByRole("status");
    expect(feedback).toHaveTextContent(`Claim set to ${label}.`);
    expect(feedback).toBeVisible();
    expect(article).toHaveAccessibleDescription(`Claim set to ${label}.`);
    expect(badge.compareDocumentPosition(reference) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(reference.compareDocumentPosition(feedback) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(record.queryByRole("region")).toBeNull();
    if (["paid", "denied", "withdrawn"].includes(next)) expect(record.queryByRole("button")).toBeNull();
    fireEvent.keyDown(article, { key: "Enter" });
    fireEvent.keyUp(article, { key: "Enter" });
    fireEvent.click(article, { detail: 0 });
    expect(record.queryByRole("region")).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    const elsewhere = screen.getByRole("button", { name: "Other task" });
    elsewhere.focus();
    view.rerender(withOtherTask({ ...refreshed, updatedAt: "2026-12-14T00:00:03.123456+00:00" }));
    expect(elsewhere).toHaveFocus();
    expect(record.getByText(`Claim set to ${label}.`)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(["Cancel", "Escape", "same trigger"])("clears the previous approval when payment review opens and keeps it cleared after %s", async (dismissal) => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    const original = { ...saved, status: "under_review", purposeLabel: "Local streets and roads" };
    const view = render(withOtherTask(original));
    const article = screen.getByRole("article", { name: "Claim C1 for Synthetic City" });
    const claim = within(article);
    fireEvent.click(claim.getByRole("button", { name: "Approve claim" }));
    fireEvent.click(claim.getByRole("button", { name: "Confirm approval" }));
    await claim.findByText("Claim set to Approved.");
    const approved = { ...original, status: "approved", updatedAt: refreshedAt };
    view.rerender(withOtherTask(approved));
    expect(article).toHaveAccessibleDescription("Claim set to Approved.");
    const trigger = claim.getByRole("button", { name: "Mark paid" });
    fireEvent.click(trigger);
    const review = claim.getByRole("region", { name: "Mark paid" });
    expect(review).toHaveTextContent("Local streets and roads · FY26 · Q1.");
    expect(claim.queryByText("Claim set to Approved.")).toBeNull();
    expect(article).not.toHaveAttribute("aria-describedby");
    expect(within(review).getByRole("button", { name: "Confirm payment" })).toBeDisabled();
    if (dismissal === "Cancel") fireEvent.click(within(review).getByRole("button", { name: "Cancel" }));
    else if (dismissal === "Escape") fireEvent.keyDown(within(review).getByRole("heading").parentElement!, { key: "Escape" });
    else fireEvent.click(trigger);
    expect(trigger).toHaveFocus();
    expect(claim.queryByRole("region")).toBeNull();
    view.rerender(withOtherTask({ ...approved, updatedAt: "2026-12-14T00:00:03.123456+00:00" }));
    expect(claim.getByText("Approved", { exact: true })).toBeVisible();
    expect(claim.queryByText("Claim set to Approved.")).toBeNull();
    expect(article).not.toHaveAttribute("aria-describedby");
    fireEvent.click(claim.getByRole("button", { name: "Mark paid" }));
    expect(claim.getByRole("region", { name: "Mark paid" })).toBeVisible();
    expect(claim.queryByText("Claim set to Approved.")).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("keeps the right claim focused when another named claim is also on the page", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    const other = { ...saved, id: "other-claim", claimReference: "C2" };
    const view = render(<>{controls(saved)}{controls(other)}</>);
    const first = screen.getByRole("article", { name: "Claim C1 for Synthetic City" });
    const second = screen.getByRole("article", { name: "Claim C2 for Synthetic City" });
    fireEvent.click(within(second).getByRole("button", { name: "Submit claim" }));
    fireEvent.click(within(second).getByRole("button", { name: "Confirm submission" }));
    await within(second).findByText("Claim set to Submitted.");
    view.rerender(<>{controls(saved)}{controls({ ...other, status: "submitted", updatedAt: refreshedAt })}</>);
    expect(second).toHaveFocus();
    expect(within(first).queryByText("Claim set to Submitted.")).toBeNull();
    expect(within(second).getByText("Submitted", { exact: true })).toBeVisible();
  });

  it("focuses a saved terminal closure while keeping the historical mismatch visible", async () => {
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    const original = { ...saved, status: "submitted", claimReference: null, periodLabel: null };
    const view = render(controls(original, false));
    const article = screen.getByRole("article", { name: "Claim for Synthetic City, FY26, period unavailable" });
    fireEvent.click(screen.getByRole("button", { name: "Withdraw claim" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm withdrawal" }));
    await screen.findByText("Claim set to Withdrawn.");
    view.rerender(controls({ ...original, status: "withdrawn", updatedAt: refreshedAt }, false));
    expect(article).toHaveFocus();
    expect(within(article).getByText("Withdrawn", { exact: true })).toBeVisible();
    expect(within(article).getByText(/does not match this fund/)).toBeVisible();
    expect(article).toHaveAccessibleDescription("Claim set to Withdrawn.");
    expect(within(article).queryByRole("button")).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("saves feedback before a refresh replaces the controls during submit completion", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    const view = render(withOtherTask());
    const article = screen.getByRole("article");
    mocks.refresh.mockImplementationOnce(() => view.rerender(withOtherTask({ ...saved, status: "submitted", updatedAt: refreshedAt })));
    confirmSubmission();
    expect(await screen.findByText("Claim set to Submitted.")).toBeVisible();
    await waitFor(() => expect(article).toHaveFocus());
    expect(within(article).getByText("Submitted", { exact: true })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Confirm submission" })).toBeNull();
  });

  it("leaves focus alone when the user moves after saving but before the refresh arrives", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    const view = render(withOtherTask());
    confirmSubmission();
    await screen.findByText("Claim set to Submitted.");
    const elsewhere = screen.getByRole("button", { name: "Other task" });
    elsewhere.focus();
    view.rerender(withOtherTask({ ...saved, status: "submitted", updatedAt: refreshedAt }));
    expect(elsewhere).toHaveFocus();
    expect(screen.getByText("Claim set to Submitted.")).toBeVisible();
  });

  it.each(["version", "permission"])("does not focus or announce a passive %s refresh", (change) => {
    const view = render(withOtherTask());
    const elsewhere = screen.getByRole("button", { name: "Other task" });
    elsewhere.focus();
    view.rerender(withOtherTask({ ...saved, status: "submitted", updatedAt: refreshedAt }, change !== "permission"));
    expect(elsewhere).toHaveFocus();
    expect(screen.queryByText(/Claim set to/)).toBeNull();
  });

  it.each(["outside focus", "leave and return", "outside pointer"])("does not recover focus after %s during the request", async (movement) => {
    let resolveResponse!: (response: Response) => void;
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise<Response>((resolve) => { resolveResponse = resolve; }));
    const view = render(withOtherTask());
    confirmSubmission();
    const summary = within(screen.getByRole("region")).getByRole("heading").parentElement!;
    const elsewhere = screen.getByRole("button", { name: "Other task" });
    if (movement === "outside pointer") fireEvent.pointerDown(screen.getByText("Other details"));
    else elsewhere.focus();
    if (movement === "leave and return") summary.focus();
    await act(async () => { resolveResponse(Response.json({ ok: true })); });
    await screen.findByText("Claim set to Submitted.");
    expect(screen.getByRole("article")).not.toHaveFocus();
    if (movement === "outside focus") expect(elsewhere).toHaveFocus();
    view.rerender(withOtherTask({ ...saved, status: "submitted", updatedAt: refreshedAt }));
    expect(screen.getByRole("article")).not.toHaveFocus();
    if (movement === "outside focus") expect(elsewhere).toHaveFocus();
    expect(screen.getByText("Claim set to Submitted.")).toBeVisible();
  });

  it.each(["stays outside", "returns inside"])("does not take focus when submission started outside and the user %s", async (movement) => {
    let resolveResponse!: (response: Response) => void;
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise<Response>((resolve) => { resolveResponse = resolve; }));
    const view = render(withOtherTask());
    fireEvent.click(screen.getByRole("button", { name: "Submit claim" }));
    const elsewhere = screen.getByRole("button", { name: "Other task" });
    elsewhere.focus();
    // A connected programmatic activation need not represent keyboard focus intent.
    fireEvent.click(screen.getByRole("button", { name: "Confirm submission" }));
    if (movement === "returns inside") within(screen.getByRole("region")).getByRole("heading").parentElement!.focus();
    await act(async () => { resolveResponse(Response.json({ ok: true })); });
    await screen.findByText("Claim set to Submitted.");
    view.rerender(withOtherTask({ ...saved, status: "submitted", updatedAt: refreshedAt }));
    expect(screen.getByRole("article")).not.toHaveFocus();
    if (movement === "stays outside") expect(elsewhere).toHaveFocus();
  });

  it.each(["refusal", "lost response"])("does not announce a save or recover focus after %s", async (outcome) => {
    const request = vi.spyOn(globalThis, "fetch");
    if (outcome === "refusal") request.mockResolvedValue(Response.json({ error: "Claim changed." }, { status: 409 }));
    else request.mockRejectedValue(new Error("Connection lost."));
    const view = render(withOtherTask());
    const confirm = confirmSubmission();
    await screen.findByText(outcome === "refusal" ? "Claim changed." : "Connection lost.");
    expect(confirm).toHaveFocus();
    expect(screen.queryByText(/Claim set to/)).toBeNull();
    expect(mocks.refresh).not.toHaveBeenCalled();
    const elsewhere = screen.getByRole("button", { name: "Other task" });
    elsewhere.focus();
    // A later read may show the write, but cannot establish that this response saved it.
    view.rerender(withOtherTask({ ...saved, status: "submitted", updatedAt: refreshedAt }));
    expect(elsewhere).toHaveFocus();
    expect(screen.queryByText(/Claim set to/)).toBeNull();
  });

  it.each(["version", "identity", "permission", "measure"])("ignores a late success after %s remount and a return to the original props", async (change) => {
    let resolveResponse!: (response: Response) => void;
    const request = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise<Response>((resolve) => { resolveResponse = resolve; }));
    const view = render(controls());
    confirmSubmission();
    if (change === "measure") view.rerender(<ClaimDecisionControls measureId="other-fund" claim={saved}
      currencyCode="USD" canDecide canWrite attachableDocuments={[]} />);
    else view.rerender(controls({ ...saved,
      ...(change === "version" ? { updatedAt: refreshedAt } : {}),
      ...(change === "identity" ? { id: "other-claim" } : {}),
    }, change !== "permission"));
    view.rerender(controls());
    fireEvent.click(screen.getByRole("button", { name: "Submit claim" }));
    const summary = within(screen.getByRole("region")).getByRole("heading").parentElement!;
    expect(summary).toHaveFocus();
    await act(async () => { resolveResponse(Response.json({ ok: true })); });
    expect(summary).toHaveFocus();
    expect(screen.getByRole("region", { name: "Submit claim" })).toBeVisible();
    expect(screen.queryByText(/Claim set to/)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each(["conflicting status", "unchanged timestamp conflict", "unconfirmed version", "unreadable version", "changed claim", "changed measure"])("clears saved feedback after %s and does not revive it", async (change) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    const view = render(withOtherTask());
    confirmSubmission();
    await screen.findByText("Claim set to Submitted.");
    const submitted = { ...saved, status: "submitted", updatedAt: refreshedAt };
    view.rerender(withOtherTask(submitted));
    const elsewhere = screen.getByRole("button", { name: "Other task" });
    elsewhere.focus();
    if (change === "changed measure") view.rerender(<><ClaimDecisionControls measureId="other-fund" claim={submitted}
      currencyCode="USD" canDecide canWrite attachableDocuments={[]} /><button type="button">Other task</button><p>Other details</p></>);
    else view.rerender(withOtherTask({ ...submitted,
      ...(change === "changed claim" ? { id: "other-claim" } : {}),
      ...(change === "conflicting status" ? { status: "under_review" } : {}),
      ...(change === "unchanged timestamp conflict" ? { status: "under_review", updatedAt: saved.updatedAt } : {}),
      ...(change === "unconfirmed version" ? { status: "draft" } : {}),
      ...(change === "unreadable version" ? { updatedAt: null } : {}),
    }));
    expect(screen.queryByText(/Claim set to/)).toBeNull();
    view.rerender(withOtherTask(submitted));
    expect(screen.queryByText(/Claim set to/)).toBeNull();
    expect(screen.getByRole("article")).not.toHaveFocus();
  });
});

// 01:00 UTC on October 13 is October 12 in Los Angeles and October 13 in Tokyo.
describe("a payment cannot be dated after the workspace's day", () => {
  it.each([
    ["America/Los_Angeles", "2026-10-12", "2026-10-13"],
    ["Asia/Tokyo", "2026-10-13", "2026-10-14"],
  ])("holds the payment date to today in %s", async (timeZone, today, tomorrow) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-13T01:00:00Z"));
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ ok: true }));
    render(controls({ ...saved, status: "approved" }, true, true, { timeZone, source: "workspace_setting" }));
    fireEvent.click(screen.getByRole("button", { name: "Mark paid" }));
    const date = screen.getByLabelText("Paid on");
    expect(date).toHaveAttribute("max", today);
    expect(screen.getByText(`Today or earlier (${timeZone}).`)).toBeVisible();

    fireEvent.change(date, { target: { value: tomorrow } });
    const confirm = screen.getByRole("button", { name: "Confirm payment" });
    expect(confirm).toBeDisabled();
    expect(screen.getByText("The payment date is in the future.")).toBeVisible();
    fireEvent.click(confirm);
    expect(request).not.toHaveBeenCalled();
    expect(date).toHaveValue(tomorrow);

    fireEvent.change(date, { target: { value: today } });
    expect(screen.queryByText("The payment date is in the future.")).toBeNull();
    fireEvent.click(confirm);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(patchBody(request).body).toMatchObject({ status: "paid", paidOn: today });
  });
});
