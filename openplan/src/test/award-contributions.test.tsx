import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AwardContributions } from "@/components/projects/award-contributions";
import { loadContributions, type Contribution, type ContributionHistory } from "@/lib/grants/award-contributions";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const award = { id: "first", project_id: "project", title: "Bridge", updated_at: "2026-01-01T00:00:00.123456Z",
  match_amount: "50000", match_posture: "secured" };
const row: Contribution = { id: "original", award_id: award.id, contributor: "Transit district", form: "in_kind",
  status: "confirmed", amount: "30000.00", received_amount: "10000", received_on: "2025-12-01", currency_code: "USD",
  reference: "A1", evidence: "Agreement", corrects: null, reason: null, withdrawn: false, recorded_at: award.updated_at };
const props = { award, calendar: null, workspaceId: "workspace" };
const history: ContributionHistory = { current: [row], past: [], repeated: [] };
const empty: ContributionHistory = { current: [], past: [], repeated: [] };
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); vi.clearAllMocks(); });

function database() {
  const range = vi.fn();
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), neq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), range };
  const from = vi.fn(() => query);
  return { query, from, range, load: () => loadContributions({ from } as unknown as Parameters<typeof loadContributions>[0], "workspace", "project", ["first", "second"]) };
}

describe("match contributions on the award", () => {
  it("counts receipts within confirmations, excluding proposals and other currencies without changing the award status", () => {
    const proposed = { ...row, id: "p", status: "proposed" as const, received_amount: "0", received_on: null };
    const foreign = { ...row, id: "f", currency_code: "CAD" };
    render(<AwardContributions {...props} history={{ ...history, current: [row, proposed, foreign] }} />);
    expect(screen.getByText(/Match required:/)).toHaveTextContent("Match required: $50,000.00 · Award match status: Secured");
    expect(screen.getByText(/Confirmed:/)).toHaveTextContent("Confirmed: $30,000.00 · Received of that: $10,000.00 · Still needed: $20,000.00");
    expect(screen.getByText(/Left out of totals/)).toHaveTextContent("CAD");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("never relabels a prior amount when the currency changes", () => {
    render(<AwardContributions {...props} history={{ ...empty, current: [{ ...row, currency_code: "CAD" }] }} writer="admin" />);
    expect(screen.getByText(/Still needed/)).toHaveTextContent("$50,000.00");
    press("Correct contribution from Transit district");
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("");
    expect(screen.getByLabelText("Received to date (USD)")).toHaveValue("");
  });
  it("distinguishes a failed read, a blank match, a stated zero and rescission", () => {
    const view = render(<AwardContributions {...props} writer="admin" />);
    expect(screen.getByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText(/No contributions/)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    const zero = { ...award, match_amount: "0" };
    view.rerender(<AwardContributions {...props} award={zero} history={empty} />);
    expect(screen.getByText(/Match required:/)).toHaveTextContent("Match required: not recorded");
    expect(screen.getByText("No contributions recorded")).toBeInTheDocument();
    expect(screen.queryByText(/Still needed/)).toBeNull();
    view.rerender(<AwardContributions {...props} award={{ ...zero, match_posture: "not_required" }} history={history} />);
    expect(screen.getByText(/Above the requirement/)).toHaveTextContent("Above the requirement: $30,000.00");
    view.rerender(<AwardContributions {...props} writer="owner" award={{ ...award, current_handoff_revision_id: "r",
      current_terms: { state: "rescinded" }, currency_code: "USD" }} history={history} />);
    expect(screen.getByText(/award rescinded/)).toBeInTheDocument();
    expect(screen.queryByText(/Still needed/)).toBeNull();
    expect(screen.getByRole("button", { name: /Withdraw contribution/ })).toBeEnabled();
  });
  it("pages history, counts only the latest correction, and warns about a current reference on another project", async () => {
    const { range, query, load, from } = database();
    const corrected = { ...row, id: "new", amount: "30000.01", corrects: row.id, reason: "New valuation" };
    const sibling = { ...row, id: "s", award_id: "second", reference: "B1" };
    range.mockResolvedValueOnce({ data: [corrected], count: 3 }).mockResolvedValueOnce({ data: [row, sibling], count: 3 })
      .mockResolvedValueOnce({ data: [{ ...row, id: "a", award_id: "third", contributor: " transit  DISTRICT ", reference: "a1" },
        { ...sibling, award_id: "third" }, { ...sibling, award_id: "third", id: "undo", withdrawn: true, corrects: "s" }], count: 3 });
    const result = await load();
    expect(from).toHaveBeenCalledWith("award_contributions");
    expect(query.select.mock.calls[0][0]).toContain("amount::text, received_amount::text, received_on, currency_code");
    expect(query.eq).toHaveBeenCalledWith("workspace_id", "workspace");
    expect(query.eq).toHaveBeenCalledWith("funding_awards.project_id", "project");
    expect(query.neq).toHaveBeenCalledWith("funding_awards.project_id", "project");
    expect(range.mock.calls[1][0]).toBe(1);
    expect(result?.get("second")?.repeated).toEqual([]);
    render(<AwardContributions {...props} history={result?.get("first")} />);
    expect(screen.getByText(/Still needed/)).toHaveTextContent("$19,999.99");
    expect(screen.getByText(/Another award/)).toBeInTheDocument();
    expect(screen.getByText(/New valuation/)).toBeInTheDocument();
    expect(screen.getByText("Contribution history")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("does not turn pending schema, missing data or truncated history into zero", async () => {
    const { load, range } = database();
    range.mockResolvedValueOnce({ data: null, error: { message: "schema cache" } }).mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: [row], count: 2 }).mockResolvedValueOnce({ data: [], count: 2 });
    for (let i = 0; i < 3; i++) expect(await load()).toBeNull();
    range.mockResolvedValueOnce({ data: [row, { ...row, id: "w", withdrawn: true, corrects: row.id }], count: 2 });
    expect((await load())?.get("first")?.current).toEqual([]);
  });
  it("keeps a refused draft and retries the same exact save after a lost response", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ error: "Check evidence" }, { status: 422 }))
      .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json({ id: "saved" }));
    vi.stubGlobal("fetch", fetch);
    render(<AwardContributions {...props} writer="admin" history={empty} />);
    press("Add contribution to Bridge");
    type("Contributor", "Road fund");
    type("Amount (USD)", "$1,234.01");
    press("Save contribution");
    expect(await screen.findByRole("alert")).toHaveTextContent("Check evidence");
    expect(screen.getByLabelText("Contributor")).toHaveValue("Road fund");
    press("Save contribution");
    await screen.findByRole("button", { name: "Retry" });
    press("Retry");
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(fetch.mock.calls[1][0]).toBe("/api/funding-awards/first/contributions");
    expect(fetch.mock.calls[2][1].body).toBe(fetch.mock.calls[1][1].body);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ expectedUpdatedAt: award.updated_at, expectedCount: 0,
      contributor: "Road fund", amount: "1234.01", receivedAmount: "0", status: "proposed", form: "cash" });
  });
  it("keeps the original version across a refresh, and asks before withdrawing", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ error: "Changed" }, { status: 409 })).mockResolvedValueOnce(Response.json({ id: "w" }));
    vi.stubGlobal("fetch", fetch);
    const view = render(<AwardContributions {...props} writer="admin" history={history} />);
    press("Correct contribution from Transit district");
    type("Reason", "Valuation");
    view.rerender(<AwardContributions {...props} award={{ ...award, updated_at: "newer" }} writer="admin" history={history} />);
    press("Save correction");
    expect(await screen.findByRole("alert")).toHaveTextContent("Changed");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ expectedUpdatedAt: award.updated_at, expectedCount: 1, corrects: row.id, reason: "Valuation" });
    press("Cancel");
    press("Withdraw contribution from Transit district");
    type("Reason", "Cancelled");
    press("Withdraw contribution");
    expect(fetch).toHaveBeenCalledOnce();
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Withdraw contribution" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ corrects: row.id, reason: "Cancelled", withdrawn: true });
  });
});
