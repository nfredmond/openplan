import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { InvoiceFundingAwardLinker } from "@/components/invoicing/invoice-funding-award-linker";
import { InvoiceRequestEditor } from "@/components/invoicing/invoice-request-editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvoiceStatusAdvanceButton } from "@/components/invoicing/invoice-status-advance-button";
import { RequestCosts } from "@/components/invoicing/request-costs";
import { listedCosts, type CostRecord } from "@/lib/invoicing/request-costs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const invoiceId = crypto.randomUUID();
const owner = crypto.randomUUID();
const cost = { id: crypto.randomUUID(), day: "2026-04-20", description: "Survey", vendor: "Field team",
  amount: "1500.20", held: "200.10", contract: true, unavailable: null };
const seen = "2026-04-20T08:04:10.123456+00:00";
const change = { ...cost, kind: "link" as const, amount: "60.00", cost: cost.amount, at: seen };
const record: CostRecord = { id: invoiceId, seen, gross: "1400", status: "draft", canEdit: true, canRelease: false, readOnly: null,
  costs: [cost], history: [] };
const fetcher = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetcher);
  fetcher.mockReset();
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

function open(saved: CostRecord, canWrite = true) {
  fetcher.mockResolvedValueOnce(Response.json({ owner, record: saved }));
  const panel = (updatedAt: string) => <RequestCosts invoiceId={invoiceId} updatedAt={updatedAt} canWrite={canWrite} calendar={null} />;
  const view = render(panel(saved.seen));
  fireEvent.click(screen.getByText("Costs in this request"));
  /** The register reads the request again. */
  return (updatedAt: string) => view.rerender(panel(updatedAt));
}

describe("listed project costs", () => {
  it("shows the available balance, sends exact text, and keeps a refused edit", async () => {
    open(record);
    expect(await screen.findByText("No costs listed")).toBeTruthy();
    expect(screen.getByText("On a contract", { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox"));
    const input = screen.getByLabelText("Amount claimed") as HTMLInputElement;
    expect(input.value).toBe("1300.10");
    fireEvent.change(input, { target: { value: "$1,200.09" } });
    expect(screen.getByText("Left to claim: $100.01")).toBeTruthy();
    fetcher.mockResolvedValueOnce(Response.json({ error: "Reload the request." }, { status: 409 }));
    fireEvent.click(screen.getByText("Save costs"));
    expect(await screen.findByText("Reload the request.")).toBeTruthy();
    expect(input.value).toBe("$1,200.09");
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({
      seen, entry: { lines: [{ spendEntryId: cost.id, amount: "1200.09" }] },
    });
  });

  it("retries the same save when its answer was lost", async () => {
    open({ ...record, history: [change] });
    fireEvent.click(await screen.findByRole("checkbox"));
    fetcher.mockRejectedValueOnce(new Error("lost"));
    fireEvent.click(screen.getByText("Save costs"));
    const retry = await screen.findByText("Retry save");
    fetcher.mockResolvedValueOnce(Response.json({ updatedAt: seen })).mockResolvedValueOnce(Response.json({ owner, record }));
    fireEvent.click(retry);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
    expect(fetcher.mock.calls[1][1].body).toEqual(fetcher.mock.calls[2][1].body);
    expect(JSON.parse(fetcher.mock.calls[2][1].body).entry.lines).toEqual([]);
  });

  it("keeps history and change warnings visible without viewer controls", async () => {
    open({ ...record, history: [change], costs: [{ ...cost, vendor: "Changed" }] }, false);
    expect(await screen.findByText("Cost changed after it was linked")).toBeTruthy();
    expect(screen.getByText("Cost history")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("confirms release and keeps the original amount after corrections and release", async () => {
    const rejected = { ...record, status: "rejected", canRelease: true, canEdit: false, history: [change] };
    open(rejected);
    fireEvent.change(await screen.findByLabelText("Reason for release"), { target: { value: "Returned" } });
    fireEvent.click(screen.getByText("Release costs"));
    expect(await screen.findByText("Release these costs?")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(1);
    const result = listedCosts({ ...rejected, history: [change, { ...change, amount: "-10" },
      { id: cost.id, kind: "release", reason: "Returned", at: seen }] });
    expect(result.released).toBe("Returned");
    expect(result.listed.get(cost.id)?.claimed).toBe(BigInt(5000));
    expect(result.unlisted).toBe(BigInt(135000));
  });

  const later = "2026-04-20T09:00:00.5+00:00";
  const answer = (saved: CostRecord) => fetcher.mockResolvedValueOnce(Response.json({ owner, record: saved }));
  const design = { ...cost, id: crypto.randomUUID(), description: "Design" };
  const typeAmount = (value: string) => fireEvent.change(screen.getByLabelText("Amount claimed"), { target: { value } });
  async function startCeilingNote() {
    fetcher.mockResolvedValueOnce(Response.json({ code: "over_award_ceiling", overCeilingReview: { gross: 1400 } }, { status: 422 }));
    fireEvent.click(screen.getByText("Move to internal review"));
    fireEvent.change(await screen.findByRole("textbox", { name: /Why claim/ }), { target: { value: "Agreement" } });
  }
  const request = { id: invoiceId, status: "draft", updated_at: seen, invoice_number: "A", consultant_name: null,
    billing_basis: "lump_sum", amount: 1400, retention_percent: 0, invoice_date: null, due_date: null,
    submitted_to: null, notes: null, supporting_docs_status: "pending" };
  const reviewRow = (updatedAt: string, status = "draft") => (
    <RequestCosts invoiceId={invoiceId} projectId="project" viewerId={owner} updatedAt={updatedAt} canWrite calendar={null}>
      <InvoiceStatusAdvanceButton invoiceId={invoiceId} updatedAt={updatedAt} workspaceId="workspace"
        currentStatus={status} canWrite workspaceCalendar={null} />
      {status === "draft" && <InvoiceRequestEditor workspaceId="workspace" request={{ ...request, updated_at: updatedAt }} canWrite />}
    </RequestCosts>
  );

  it("checks the signed-in editor's retained save before opening the panel, including in Grants", async () => {
    const key = `request-costs:${owner}:${invoiceId}`;
    const command = { requestId: crypto.randomUUID(), seen, entry: { lines: [] } };
    localStorage.setItem(key, JSON.stringify(command));
    const view = render(<>{reviewRow(seen)}
      <InvoiceStatusAdvanceButton invoiceId={invoiceId} updatedAt={seen} workspaceId="workspace"
        viewerId={owner} currentStatus="internal_review" canWrite workspaceCalendar={null} />
    </>);
    expect(screen.getByText("Mark submitted")).toBeDisabled();
    expect(screen.getByText("Move to internal review")).toBeDisabled();
    expect(screen.getByText("Delete draft")).toBeDisabled();
    answer(record);
    fireEvent.click(screen.getByText("Costs in this request"));
    await screen.findByText("Retry save");
    expect(fetcher).toHaveBeenCalledTimes(1);
    view.unmount();
    render(<InvoiceStatusAdvanceButton invoiceId={invoiceId} updatedAt={seen} workspaceId="workspace"
      viewerId="someone-else" currentStatus="internal_review" canWrite workspaceCalendar={null} />);
    expect(screen.getByText("Mark submitted")).toBeEnabled();
  });

  it.each(["amount", "removal"])("keeps a refused %s after reopening without overwriting another editor's addition", async kind => {
    answer({ ...record, history: [change] });
    const view = render(reviewRow(seen));
    fireEvent.click(screen.getByText("Costs in this request"));
    const box = await screen.findByRole("checkbox");
    if (kind === "amount") typeAmount("$35.01");
    else fireEvent.click(box);
    fetcher.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    fireEvent.click(screen.getByText("Save costs"));
    await screen.findByText("Retry save");
    view.unmount();

    const newer = { ...record, seen: later, costs: [cost, design],
      history: [change, { ...change, id: design.id, description: "Design", at: later }] };
    answer(newer);
    render(reviewRow(later));
    fireEvent.click(screen.getByText("Costs in this request"));
    fetcher.mockResolvedValueOnce(Response.json({ error: "Request changed" }, { status: 409 }));
    fireEvent.click(await screen.findByText("Retry save"));
    await screen.findByText(/Request changed/);
    expect(fetcher.mock.calls[3][1].body).toBe(fetcher.mock.calls[1][1].body);
    expect(screen.getByText("Move to internal review")).toBeDisabled();
    expect(screen.getByText("Delete draft")).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: /Design/ })).toBeChecked();
    if (kind === "amount") expect(screen.getAllByLabelText("Amount claimed")[0]).toHaveValue("$35.01");
    else expect(screen.getByLabelText(/Survey/)).not.toBeChecked();

    fetcher.mockResolvedValueOnce(Response.json({ updatedAt: later }));
    const amount = kind === "amount" ? "-24.99" : "-60";
    answer({ ...newer, history: [...newer.history, { ...change, amount }] });
    fireEvent.click(screen.getByText("Save costs"));
    await screen.findByText("Saved.");
    const body = JSON.parse(fetcher.mock.calls[4][1].body);
    expect(body.requestId).not.toBe(JSON.parse(fetcher.mock.calls[1][1].body).requestId);
    expect(body.seen).toBe(later);
    expect(body.entry.lines).toEqual([
      ...(kind === "amount" ? [{ spendEntryId: cost.id, amount: "35.01" }] : []),
      { spendEntryId: design.id, amount: "60.00" },
    ]);
    expect(screen.getByText("Move to internal review")).toBeEnabled();
  });

  it.each(["amount", "removal"])("requires a decision on a refused %s when only the old retry survives", async kind => {
    const lines = kind === "amount" ? [{ spendEntryId: cost.id, amount: "35" }] : [];
    localStorage.setItem(`request-costs:${owner}:${invoiceId}`, JSON.stringify({ requestId: crypto.randomUUID(), seen, entry: { lines } }));
    answer({ ...record, seen: later, history: [change] });
    const view = render(reviewRow(later));
    fireEvent.click(screen.getByText("Costs in this request"));
    fetcher.mockResolvedValueOnce(Response.json({ error: "Request changed" }, { status: 409 }));
    fireEvent.click(await screen.findByText("Retry save"));
    await screen.findByText(/Request changed/);
    expect(screen.getByText("Move to internal review")).toBeDisabled();
    expect(screen.getByText("Save costs")).toBeDisabled();
    view.unmount();
    answer({ ...record, seen: later, history: [change] });
    render(reviewRow(later));
    expect(screen.getByText("Move to internal review")).toBeDisabled();
    fireEvent.click(screen.getByText("Costs in this request"));
    expect(await screen.findByText(kind === "amount" ? /Survey.*35/ : /Survey.*removal/)).toBeVisible();
    expect(screen.getByText("Save costs")).toBeDisabled();
    fireEvent.click(screen.getByText("Discard edits"));
    expect(screen.getByText("Move to internal review")).toBeEnabled();
    expect(screen.getByLabelText("Amount claimed")).toHaveValue("60.00");
  });

  it("restores unsent costs after saving an award link filters the row out and All brings it back", async () => {
    const award = { id: "award", projectId: "project", spendingStatus: "active", title: "Roads", managed: false };
    const path = window.location.href;
    window.history.replaceState(null, "", "/invoicing?linkage=unlinked");
    try {
      answer({ ...record, history: [change] });
      const view = render(<>{reviewRow(seen)}<InvoiceFundingAwardLinker invoiceId={invoiceId} workspaceId="workspace"
        projectId="project" fundingAwards={[award]} canWrite /></>);
      fireEvent.click(screen.getByText("Costs in this request"));
      await screen.findByLabelText("Amount claimed");
      typeAmount("35");
      fetcher.mockResolvedValueOnce(Response.json({ award: { id: award.id, project_id: "project", workspace_id: "workspace",
        current_handoff_revision_id: null, latest_handoff_revision_id: null, currency_code: null }, history: [] }));
      fireEvent.change(screen.getByRole("combobox", { name: "Funding award link" }), { target: { value: award.id } });
      await screen.findByText(/No award conditions are recorded/);
      fetcher.mockResolvedValueOnce(Response.json({ invoice: { id: invoiceId, funding_award_id: award.id } }));
      fireEvent.click(screen.getByText("Save funding link"));
      await waitFor(() => expect(window.location.search).toContain(`relinkedInvoiceId=${invoiceId}`));
      expect(fetcher.mock.calls[2][1].method).toBe("PATCH");
      view.rerender(<></>);
      window.history.replaceState(null, "", "/invoicing");
      view.rerender(reviewRow(later));
      expect(screen.getByText("Move to internal review")).toBeDisabled();
      answer({ ...record, seen: later, history: [change] });
      fireEvent.click(screen.getByText("Costs in this request"));
      expect(await screen.findByLabelText("Amount claimed")).toHaveValue("35");
      expect(screen.getByText("Move to internal review")).toBeDisabled();
      expect(fetcher.mock.calls.some(([, init]) => init.method === "POST")).toBe(false);
      fireEvent.click(screen.getByText("Discard edits"));
      view.unmount();
      render(reviewRow(later));
      expect(screen.getByText("Move to internal review")).toBeEnabled();
    } finally {
      window.history.replaceState(null, "", path);
    }
  });

  it("scopes a recovered edit to its writer and checks the original cents against the new list", async () => {
    answer({ ...record, history: [change] });
    const view = render(reviewRow(seen));
    fireEvent.click(screen.getByText("Costs in this request"));
    await screen.findByLabelText("Amount claimed");
    typeAmount("35");
    const other = crypto.randomUUID();
    const panel = (viewerId: string, canWrite: boolean) =>
      <RequestCosts invoiceId={invoiceId} updatedAt={later} canWrite={canWrite} viewerId={viewerId} calendar={null} />;
    view.rerender(panel(other, true));
    expect(screen.queryByDisplayValue("35")).toBeNull();
    fetcher.mockResolvedValueOnce(Response.json({ owner: other, record: { ...record, seen: later, history: [change] } }));
    fireEvent.click(screen.getByText("Costs in this request"));
    expect(await screen.findByLabelText("Amount claimed")).toHaveValue("60.00");

    view.rerender(panel(owner, false));
    answer({ ...record, seen: later, history: [change], canEdit: false });
    fireEvent.click(screen.getByText("Costs in this request"));
    await screen.findByText("Cost history");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();

    view.rerender(<InvoiceStatusAdvanceButton invoiceId={invoiceId} updatedAt={later} workspaceId="workspace"
      viewerId={owner} currentStatus="internal_review" canWrite workspaceCalendar={null} />);
    expect(screen.getByText("Mark submitted")).toBeDisabled();
    view.rerender(reviewRow(later));
    answer({ ...record, seen: later, history: [change, { ...change, at: later, amount: "-0.01" }] });
    fireEvent.click(screen.getByText("Costs in this request"));
    expect(await screen.findByLabelText("Amount claimed")).toHaveValue("35");
    expect(screen.getByText("Save costs")).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(/Survey.*35/);
    fireEvent.click(screen.getByText("Discard edits"));
    expect(screen.getByLabelText("Amount claimed")).toHaveValue("59.99");
    expect(screen.getByText("Move to internal review")).toBeEnabled();
  });

  it("warns when the browser cannot keep an unsent edit across navigation", async () => {
    answer({ ...record, history: [change] });
    render(reviewRow(seen));
    fireEvent.click(screen.getByText("Costs in this request"));
    await screen.findByLabelText("Amount claimed");
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    try {
      typeAmount("35");
      expect(screen.getByRole("alert")).toHaveTextContent(/before leaving/);
      expect(screen.getByText("Move to internal review")).toBeDisabled();
    } finally {
      write.mockRestore();
    }
  });

  it.each([true, false])("settles a reopened release without reusing its reason as a cost edit (saved %s)", async saved => {
    const rejected = { ...record, status: "rejected", canRelease: true, canEdit: false, history: [change] };
    answer(rejected);
    const view = render(reviewRow(seen, "rejected"));
    fireEvent.click(screen.getByText("Costs in this request"));
    fireEvent.change(await screen.findByLabelText("Reason for release"), { target: { value: "Returned" } });
    fireEvent.click(screen.getByText("Release costs"));
    fetcher.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("Release costs"));
    await screen.findByText("Retry save");
    view.unmount();

    const next = saved ? { ...rejected, seen: later, history: [change,
      { id: cost.id, kind: "release" as const, reason: "Returned", at: later }] } : { ...record, seen: later, history: [change] };
    answer(next);
    render(reviewRow(later, next.status));
    fireEvent.click(screen.getByText("Costs in this request"));
    fetcher.mockResolvedValueOnce(saved ? Response.json({ updatedAt: later }) : Response.json({ error: "Request changed" }, { status: 409 }));
    if (saved) answer(next);
    fireEvent.click(await screen.findByText("Retry save"));
    if (saved) {
      await screen.findByText("Earlier save confirmed.");
      expect(screen.queryByText("Discard edits")).toBeNull();
    } else {
      await screen.findByText(/Request changed/);
      expect(screen.getByText(/Your reason was Returned/)).toBeVisible();
      expect(screen.getByText("Save costs")).toBeDisabled();
      fireEvent.click(screen.getByText("Discard edits"));
      expect(screen.getByText("Save costs")).toBeEnabled();
    }
  });

  it.each(["review", "delete"])("prevents new edits while a delayed %s could close the draft", async action => {
    answer({ ...record, history: [change] });
    render(reviewRow(seen));
    fireEvent.click(screen.getByText("Costs in this request"));
    const input = await screen.findByLabelText("Amount claimed");
    const delayed = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(delayed.promise);
    if (action === "delete") {
      fireEvent.click(screen.getByText("Delete draft"));
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("Delete draft"));
    } else fireEvent.click(screen.getByText("Move to internal review"));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(input).toBeDisabled();
    delayed.resolve(Response.json({ error: "Changed" }, { status: 409 }));
    await screen.findByText("Changed");
    expect(input).toBeEnabled();
  });

  it("rechecks a pending delete confirmation when another tab starts a cost save", async () => {
    render(reviewRow(seen));
    const button = screen.getByRole("button", { name: "Delete draft A" });
    fireEvent.click(button);
    const dialog = within(await screen.findByRole("alertdialog"));
    const key = `request-costs:${owner}:${invoiceId}`;
    localStorage.setItem(key, JSON.stringify({ requestId: crypto.randomUUID(), seen, entry: { lines: [] } }));
    fireEvent(window, new StorageEvent("storage", { key }));
    expect(button).toBeDisabled();
    fireEvent.click(dialog.getByText("Delete draft"));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("settles another tab's save without discarding this tab's unsent amount", async () => {
    answer({ ...record, history: [change] });
    const view = render(reviewRow(seen));
    fireEvent.click(screen.getByText("Costs in this request"));
    await screen.findByLabelText("Amount claimed");
    typeAmount("27.02");
    const command = { requestId: crypto.randomUUID(), seen, entry: { lines: [{ spendEntryId: cost.id, amount: "30" }] } };
    localStorage.setItem(`request-costs:${owner}:${invoiceId}`, JSON.stringify(command));
    fireEvent.click(screen.getByText("Save costs"));
    const retry = await screen.findByText("Retry save");
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValueOnce(Response.json({ updatedAt: later }));
    answer({ ...record, seen: later, history: [change, { ...change, at: later, amount: "-30" }] });
    fireEvent.click(retry);
    await screen.findByLabelText("Amount claimed");
    view.rerender(reviewRow(later));
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual(command);
    expect(screen.getByLabelText("Amount claimed")).toHaveValue("27.02");
    expect(screen.getByText("Move to internal review")).toBeDisabled();
    expect(screen.getByText("Save costs")).toBeDisabled();
  });

  it("requires reopening a list replaced while the panel was closed during a read", async () => {
    answer({ ...record, history: [change] });
    const view = render(reviewRow(seen));
    const summary = screen.getByText("Costs in this request");
    fireEvent.click(summary);
    await screen.findByText("Cost history");
    const delayed = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(delayed.promise);
    view.rerender(reviewRow(later));
    await screen.findByText("Checking costs…");
    const toggled = new Promise(resolve => summary.closest("details")!.addEventListener("toggle", resolve, { once: true }));
    fireEvent.click(summary);
    await toggled;
    const replacement = { ...record, seen: later, history: [] };
    delayed.resolve(Response.json({ owner, record: replacement }));
    await screen.findByText("No costs listed");
    expect(screen.getByText("Move to internal review")).toBeDisabled();
    answer(replacement);
    fireEvent.click(summary);
    await waitFor(() => expect(screen.getByText("Move to internal review")).toBeEnabled());
  });

  it.each(["draft", "internal_review", "ceiling"])("holds %s for unsaved edits until reverted or discarded", async mode => {
    const status = mode === "internal_review" ? mode : "draft";
    answer({ ...record, status, history: [change] });
    render(reviewRow(seen, status));
    fireEvent.click(screen.getByText("Costs in this request"));
    const box = await screen.findByRole("checkbox");
    if (mode === "ceiling") await startCeilingNote();
    const action = screen.getByText(mode === "ceiling" ? "Save with note" : mode === "draft" ? "Move to internal review" : "Mark submitted");
    for (const amount of ["35", "", "60.001"]) {
      typeAmount(amount);
      expect(action).toBeDisabled();
      if (mode === "ceiling") fireEvent.submit(action.closest("form")!);
      else fireEvent.click(action);
      expect(fetcher).toHaveBeenCalledTimes(mode === "ceiling" ? 2 : 1);
    }
    typeAmount("$60");
    expect(action).toBeEnabled();
    fireEvent.click(box);
    expect(action).toBeDisabled();
    fireEvent.click(box);
    expect(action).toBeEnabled();
    typeAmount("35");
    if (status === "draft") expect(screen.getByText("Delete draft")).toBeDisabled();
    fireEvent.click(screen.getByText("Discard edits"));
    expect(screen.getByLabelText("Amount claimed")).toHaveValue("60.00");
    expect(action).toBeEnabled();
    expect(fetcher).toHaveBeenCalledTimes(mode === "ceiling" ? 2 : 1);
  });

  it.each([false, true])("holds a lost removal through refresh and a delayed retry (ceiling %s)", async ceiling => {
    answer({ ...record, history: [change] });
    const view = render(reviewRow(seen));
    fireEvent.click(screen.getByText("Costs in this request"));
    const box = await screen.findByRole("checkbox");
    if (ceiling) await startCeilingNote();
    fireEvent.click(box);
    fetcher.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    fireEvent.click(screen.getByText("Save costs"));
    await screen.findByText("Retry save");
    const move = screen.getByText(ceiling ? "Save with note" : "Move to internal review");
    expect(move).toBeDisabled();
    expect(screen.getByText("Delete draft")).toBeDisabled();
    expect(screen.queryByText("Discard edits")).toBeNull();
    const saved = { ...record, seen: later, history: [change, { ...change, at: later, amount: "-60" }] };
    answer(saved);
    view.rerender(reviewRow(later));
    await screen.findByText("No costs listed");
    expect(move).toBeDisabled();
    if (ceiling) fireEvent.submit(move.closest("form")!);
    const delayed = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(delayed.promise);
    fireEvent.click(screen.getByText("Retry save"));
    expect(move).toBeDisabled();
    const posts = () => fetcher.mock.calls.filter(([, init]) => init.method === "POST");
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts()[1][1].body).toEqual(posts()[0][1].body);
    expect(move).toBeDisabled();
    answer(saved);
    delayed.resolve(Response.json({ updatedAt: later }));
    await screen.findByText("Saved.");
    expect(move).toBeEnabled();
    fetcher.mockResolvedValueOnce(ceiling ? Response.json({ error: "Request changed" }, { status: 409 }) : Response.json({}));
    fireEvent.click(move);
    expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body).reviewedAt).toBe(ceiling ? seen : later);
    if (ceiling) await screen.findByText("Request changed");
    else await screen.findByText("Moved to internal review.");
  });

  it.each(["deleted", "claimed", "terms"])("keeps a %s picker edit visible and removable without losing Design", async kind => {
    const refresh = open({ ...record, costs: [cost, design] });
    fireEvent.click(await screen.findByLabelText(/Survey/));
    typeAmount("55");
    if (kind === "terms") {
      answer({ ...record, seen: later, readOnly: "terms", canEdit: false, costs: [] });
      refresh(later);
      await screen.findByText(/under award conditions/);
    } else {
      answer({ ...record, seen: later, costs: kind === "deleted" ? [design] : [{ ...cost, unavailable: "claimed" }, design] });
      refresh(later);
      await waitFor(() => expect(screen.queryByRole("checkbox", { name: /Survey/ })).toBeNull());
      fireEvent.click(screen.getByLabelText(/Design/));
      typeAmount("20");
      expect(screen.getByText("Save costs")).toBeDisabled();
    }
    expect(screen.getByRole("alert")).toHaveTextContent(/Survey.*55/);
    fireEvent.click(screen.getByRole("button", { name: /Discard edit for Survey/ }));
    expect(screen.queryByRole("alert")).toBeNull();
    if (kind === "terms") return;
    fetcher.mockResolvedValueOnce(Response.json({ error: "Stop" }, { status: 422 }));
    fireEvent.click(screen.getByText("Save costs"));
    await screen.findByText("Stop");
    expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body).entry.lines).toEqual([{ spendEntryId: design.id, amount: "20" }]);
  });

  it("merges a concurrent addition without losing the local removal or claiming the old list", async () => {
    answer({ ...record, history: [change], costs: [cost, design] });
    const view = render(reviewRow(seen));
    fireEvent.click(screen.getByText("Costs in this request"));
    fireEvent.click(await screen.findByLabelText(/Survey/));
    answer({ ...record, seen: later, history: [change, { ...change, id: design.id, description: "Design", at: later }], costs: [cost, design] });
    view.rerender(reviewRow(later));
    await waitFor(() => expect(screen.getByLabelText(/Design/)).toBeChecked());
    expect(screen.getByLabelText(/Survey/)).not.toBeChecked();
    expect(screen.getByText("Move to internal review")).toBeDisabled();
    fetcher.mockResolvedValueOnce(Response.json({ error: "Stop" }, { status: 422 }));
    fireEvent.click(screen.getByText("Save costs"));
    await screen.findByText("Stop");
    expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body)).toMatchObject({
      seen: later, entry: { lines: [{ spendEntryId: design.id, amount: "60.00" }] },
    });
  });

  it("rechecks sibling balances only after deletion succeeds and retains its typed amount", async () => {
    const second = crypto.randomUUID();
    render(<>{reviewRow(seen)}<RequestCosts invoiceId={second} projectId="project" updatedAt={seen} canWrite calendar={null} /></>);
    answer({ ...record, id: second, costs: [{ ...cost, unavailable: "claimed", held: cost.amount }, design] });
    fireEvent.click(screen.getAllByText("Costs in this request")[1]);
    await screen.findByText("Fully claimed");
    fireEvent.click(screen.getByLabelText(/Design/));
    typeAmount("20.01");
    const remove = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Delete draft A" }));
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("Delete draft"));
    };
    fetcher.mockResolvedValueOnce(Response.json({ error: "Changed" }, { status: 409 }));
    await remove();
    await screen.findByText("Changed");
    expect(fetcher).toHaveBeenCalledTimes(2);
    const delayed = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(delayed.promise);
    await remove();
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
    expect(screen.getByText("Fully claimed")).toBeInTheDocument();
    answer({ ...record, id: second, costs: [cost, design] });
    delayed.resolve(Response.json({ deleted: true }));
    await waitFor(() => expect(screen.queryByText("Delete draft")).toBeNull());
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(await screen.findByLabelText(/Survey/)).not.toBeChecked();
    expect(screen.getByLabelText("Amount claimed")).toHaveValue("20.01");
  });

  it.each([false, true])("blocks review during delayed and failed reads, including a ceiling retry (%s)", async ceiling => {
    const row = (updatedAt: string) => reviewRow(updatedAt, ceiling ? "draft" : "internal_review");
    answer({ ...record, history: [change] });
    const view = render(row(seen));
    fireEvent.click(screen.getByText("Costs in this request"));
    await screen.findByText("Cost history");
    if (ceiling) await startCeilingNote();
    const action = () => screen.getByRole("button", { name: ceiling ? "Save with note" : "Mark submitted" });
    const delayed = Promise.withResolvers<Response>();
    fetcher.mockReturnValueOnce(delayed.promise);
    view.rerender(row(later));
    const reads = ceiling ? 3 : 2;
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(reads));
    expect(action()).toBeDisabled();
    fireEvent.click(action());
    expect(fetcher).toHaveBeenCalledTimes(reads);
    delayed.resolve(Response.json({}, { status: 503 }));
    await screen.findByText(/Costs could not be loaded/);
    expect(action()).toBeDisabled();
    if (ceiling) fireEvent.submit(action().closest("form")!);
    else fireEvent.click(action());
    expect(fetcher).toHaveBeenCalledTimes(reads);
    answer({ ...record, seen: later, history: [{ ...change, description: "Replacement" }] });
    fireEvent.click(screen.getByText("Try again"));
    await screen.findByText(/Replacement/, { selector: "div" });
    expect(action()).toBeEnabled();
    fetcher.mockResolvedValueOnce(Response.json({}));
    fireEvent.click(action());
    await screen.findByText(ceiling ? "Moved to internal review." : "Moved to submitted.");
    expect(JSON.parse(fetcher.mock.calls.at(-1)![1].body)).toMatchObject(ceiling
      ? { reviewedAt: seen, overCeilingNote: "Agreement" }
      : { reviewedAt: later, status: "submitted" });
  });

  it("rechecks shared costs on reopening, retaining typed amounts across a failed read", async () => {
    open({ ...record, history: [change] });
    fireEvent.change(await screen.findByLabelText("Amount claimed"), { target: { value: "51.23" } });
    const history = screen.getByText("Cost history");
    const toggled = new Promise(resolve => history.closest("details")!.addEventListener("toggle", resolve, { once: true }));
    fireEvent.click(history);
    await toggled;
    expect(fetcher).toHaveBeenCalledTimes(1);
    const summary = screen.getByText("Costs in this request");
    fireEvent.click(summary);
    await waitFor(() => expect(summary.closest("details")).not.toHaveAttribute("open"));
    fetcher.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(summary);
    await screen.findByText(/Costs could not be loaded/);
    answer({ ...record, history: [change], costs: [{ ...cost, held: cost.amount, vendor: "New vendor" }] });
    fireEvent.click(screen.getByText("Try again"));
    await screen.findByText("Cost changed after it was linked");
    expect(screen.getByLabelText("Amount claimed")).toHaveValue("51.23");
    expect(screen.getByText("Left to claim: $8.77")).toBeTruthy();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("updates the balance in another open request after saving a share, without duplicate reads", async () => {
    const second = crypto.randomUUID();
    const panel = (id: string, updatedAt: string) =>
      <RequestCosts invoiceId={id} projectId="project" updatedAt={updatedAt} canWrite calendar={null} />;
    const rows = (updatedAt: string) => <>{panel(invoiceId, updatedAt)}{panel(second, seen)}</>;
    const view = render(rows(seen));
    const [first, other] = screen.getAllByText("Costs in this request");
    answer(record);
    fireEvent.click(first);
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Amount claimed"), { target: { value: "60" } });
    answer({ ...record, id: second, history: [change] });
    fireEvent.click(other);
    await screen.findByText("Cost history");
    const input = screen.getAllByLabelText("Amount claimed")[1];
    fireEvent.change(input, { target: { value: "55.50" } });
    expect(screen.getByText("Left to claim: $1,304.60")).toBeTruthy();
    const held = { ...cost, held: "260.10" };
    fetcher.mockImplementation(async (url: string, init: RequestInit) => init.method === "POST"
      ? Response.json({ updatedAt: later })
      : Response.json({ owner, record: { ...record, history: [change], costs: [held],
          ...(url.includes(second) ? { id: second } : { seen: later }) } }));
    fireEvent.click(screen.getAllByText("Save costs")[0]);
    await screen.findByText("Saved.");
    view.rerender(rows(later));
    await screen.findByText("Left to claim: $1,244.60");
    expect(input).toHaveValue("55.50");
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it("keeps the panel open after a save and says so by the button", async () => {
    const refresh = open(record);
    fireEvent.click(await screen.findByRole("checkbox"));
    fetcher.mockResolvedValueOnce(Response.json({ updatedAt: later }));
    answer({ ...record, seen: later, history: [change] });
    const button = screen.getByText("Save costs");
    button.focus();
    fireEvent.click(button);
    const saved = await screen.findByText("Saved.");
    refresh(later);
    expect(button.nextElementSibling).toBe(saved);
    expect(document.activeElement).toBe(button);
    expect(button.closest("details")!.open).toBe(true);
    expect((screen.getByLabelText("Amount claimed") as HTMLInputElement).value).toBe("60.00");
    expect(fetcher).toHaveBeenCalledTimes(3);
    fireEvent.change(screen.getByLabelText("Amount claimed"), { target: { value: "61" } });
    expect(screen.queryByText("Saved.")).toBeNull();
  });

  it("moves focus to the result when a release takes its button away", async () => {
    const rejected = { ...record, status: "rejected", canRelease: true, canEdit: false, history: [change] };
    open(rejected);
    fireEvent.change(await screen.findByLabelText("Reason for release"), { target: { value: "Returned" } });
    fireEvent.click(screen.getByText("Release costs"));
    fetcher.mockResolvedValueOnce(Response.json({ updatedAt: later }));
    answer({ ...rejected, seen: later, history: [change, { id: cost.id, kind: "release", reason: "Returned", at: later }] });
    fireEvent.click((await screen.findAllByText("Release costs")).at(-1)!);
    const saved = await screen.findByText("Saved.");
    await waitFor(() => expect(document.activeElement).toBe(saved.parentElement));
    expect(screen.getByText("Costs released. Returned")).toBeTruthy();
  });

  it("loads the costs again when the request changes elsewhere, and keeps typed amounts", async () => {
    const refresh = open(record);
    fireEvent.click(await screen.findByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Amount claimed"), { target: { value: "12.34" } });
    answer({ ...record, seen: later, gross: "100" });
    refresh(later);
    expect(await screen.findByText("Unlisted amount: $87.66")).toBeTruthy();
    fetcher.mockResolvedValueOnce(Response.json({ error: "No" }, { status: 422 }));
    fireEvent.click(screen.getByText("Save costs"));
    await screen.findByText("No");
    expect(JSON.parse(fetcher.mock.calls[2][1].body)).toMatchObject({ seen: later, entry: { lines: [{ amount: "12.34" }] } });
    answer({ ...record, seen, history: [change] });
    refresh(seen);
    await screen.findByText("Cost history");
    expect(screen.getByLabelText("Amount claimed")).toHaveValue("12.34");
    expect(screen.getByText("Save costs")).toBeDisabled();
    fireEvent.click(screen.getByText("Discard edits"));
    expect(screen.getByLabelText("Amount claimed")).toHaveValue("60.00");
  });

  it.each([
    ["claimed", "Fully claimed"], ["work_program", "On a work program claim"], ["zero", "No amount"],
  ] as const)("says why a cost cannot be listed: %s", async (unavailable, words) => {
    open({ ...record, costs: [{ ...cost, unavailable }] });
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.getByText("Unavailable costs (1)").closest("details")!.open).toBe(true);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("This project has no costs yet.")).toBeNull();
  });

  it.each([["terms", "under award conditions"], ["currency", "US dollars"], ["project", "no project"]] as const)(
    "says why an open request cannot list costs: %s", async (readOnly, words) => {
      open({ ...record, canEdit: false, readOnly, costs: [] });
      expect(await screen.findByText(words, { exact: false })).toBeTruthy();
    });

  it("offers only removal when award conditions arrive after the costs", async () => {
    open({ ...record, history: [change], readOnly: "terms" });
    const keep = await screen.findByLabelText("Keep Survey");
    expect(keep).toBeChecked();
    expect(screen.queryByLabelText("Amount claimed")).toBeNull();
    fireEvent.click(keep);
    fetcher.mockResolvedValueOnce(Response.json({ error: "Reload" }, { status: 409 }));
    fireEvent.click(screen.getByText("Save costs"));
    await screen.findByText("Reload");
    expect(JSON.parse(fetcher.mock.calls[1][1].body)).toMatchObject({ seen, entry: { lines: [] } });
  });

  it("never interprets a failed read as an empty list", async () => {
    fetcher.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    open(record);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText("No costs listed")).toBeNull();
  });
});
