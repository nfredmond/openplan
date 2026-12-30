import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

  it.each([false, true])("blocks review during delayed and failed reads, including a ceiling retry (%s)", async ceiling => {
    const row = (updatedAt: string) => (
      <RequestCosts invoiceId={invoiceId} updatedAt={updatedAt} canWrite calendar={null}>
        <InvoiceStatusAdvanceButton invoiceId={invoiceId} updatedAt={updatedAt} workspaceId="workspace"
          currentStatus={ceiling ? "draft" : "internal_review"} canWrite workspaceCalendar={null} />
      </RequestCosts>
    );
    answer({ ...record, history: [change] });
    const view = render(row(seen));
    fireEvent.click(screen.getByText("Costs in this request"));
    await screen.findByText("Cost history");
    if (ceiling) {
      fetcher.mockResolvedValueOnce(Response.json({ code: "over_award_ceiling", overCeilingReview: { gross: 1400 } }, { status: 422 }));
      fireEvent.click(screen.getByText("Move to internal review"));
      fireEvent.change(await screen.findByRole("textbox", { name: /Why claim/ }), { target: { value: "Agreement" } });
    }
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
    await waitFor(() => expect((screen.getByLabelText("Amount claimed") as HTMLInputElement).value).toBe("60.00"));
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
