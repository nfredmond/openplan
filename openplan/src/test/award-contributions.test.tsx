import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AwardContributions } from "@/components/projects/award-contributions";
import { loadContributions, type Contribution, type ContributionHistory } from "@/lib/grants/award-contributions";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const award = { id: "first", project_id: "project", title: "Bridge", updated_at: "2026-01-01T00:00:00.123456Z",
  match_amount: "50000", match_posture: "secured" };
const row: Contribution & { workspace_id: string; funding_awards: { id: string; project_id: string } } = {
  workspace_id: "workspace", funding_awards: { id: "first", project_id: "project" }, id: "original", award_id: award.id, contributor: "Transit district", form: "in_kind",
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
    expect(screen.getByText(/Confirmed:/)).toHaveTextContent("Confirmed: $30,000.00 (cash $0.00, in kind $30,000.00) · Received of that: $10,000.00 (cash $0.00, in kind $10,000.00) · Still needed: $20,000.00");
    expect(screen.getByText(/Left out of totals/)).toHaveTextContent("CAD");
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("shows how much of the total is cash and how much is in kind", () => {
    const cash = { ...row, id: "c", form: "cash" as const, amount: "20000", received_amount: "4000.50" };
    const view = render(<AwardContributions {...props} history={{ ...empty, current: [row, cash] }} />);
    expect(screen.getByText(/Confirmed:/)).toHaveTextContent("Confirmed: $50,000.00 (cash $20,000.00, in kind $30,000.00) · Received of that: $14,000.50 (cash $4,000.50, in kind $10,000.00) · Still needed: $0.00");
    view.rerender(<AwardContributions {...props} history={{ ...empty, current: [cash] }} />);
    expect(screen.getByText(/Confirmed:/)).toHaveTextContent("Confirmed: $20,000.00 · Received of that: $4,000.50 · Still needed: $30,000.00");
  });
  it("marks a replaced entry in the history", () => {
    const next = { ...row, id: "new", corrects: row.id, reason: "New valuation" };
    const gone = { ...next, id: "gone", withdrawn: true, corrects: "new", reason: "Pulled out" };
    const view = render(<AwardContributions {...props} history={{ ...empty, past: [gone, next, row] }} />);
    expect(screen.getAllByText(/In kind · .*Superseded/)).toHaveLength(2);
    expect(screen.getByText("Withdrawn · Pulled out").parentElement?.querySelector("p")).not.toHaveTextContent("Superseded");
    view.rerender(<AwardContributions {...props} history={history} />);
    expect(screen.queryByText(/Superseded/)).toBeNull();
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
    expect(screen.getByText(/Match required:/)).toHaveTextContent("Match required: $0.00 or not entered");
    expect(screen.getByText("No contributions recorded")).toBeInTheDocument();
    expect(screen.queryByText(/Still needed/)).toBeNull();
    view.rerender(<AwardContributions {...props} award={{ ...award, match_amount: null }} history={empty} />);
    expect(screen.getByText(/Match required:/)).toHaveTextContent("Match required: not recorded");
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
    const sibling = { ...row, id: "s", award_id: "second", funding_awards: { id: "second", project_id: "project" }, reference: "B1" };
    const third = { award_id: "third", funding_awards: { id: "third", project_id: "elsewhere" } };
    range.mockResolvedValueOnce({ data: [corrected], count: 3 }).mockResolvedValueOnce({ data: [row, sibling], count: 3 })
      .mockResolvedValueOnce({ data: [{ ...row, id: "a", ...third, contributor: " transit  DISTRICT ", reference: "a1" },
        { ...sibling, ...third, id: "other" }, { ...sibling, ...third, id: "undo", withdrawn: true, corrects: "other" }], count: 3 });
    const result = (await load()).histories;
    expect(from).toHaveBeenCalledWith("award_contributions");
    expect(query.select.mock.calls[0][0]).toContain("amount::text, received_amount::text, received_on, currency_code");
    expect(query.eq).toHaveBeenCalledWith("workspace_id", "workspace");
    expect(query.eq).toHaveBeenCalledWith("funding_awards.project_id", "project");
    expect(query.neq).toHaveBeenCalledWith("funding_awards.project_id", "project");
    expect(range.mock.calls[1][0]).toBe(1);
    expect(result?.get("second")?.repeated).toEqual([]);
    render(<AwardContributions {...props} history={result?.get("first")} />);
    expect(screen.getByText(/Still needed/)).toHaveTextContent("$50,000.00");
    expect(screen.getByText(/Excluded from totals/)).toBeInTheDocument();
    expect(screen.getByText(/New valuation/)).toBeInTheDocument();
    expect(screen.getByText("Contribution history")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("does not turn pending schema, missing data or truncated history into zero", async () => {
    const { load, range } = database();
    range.mockResolvedValueOnce({ data: null, error: { message: "schema cache" } }).mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: [row], count: 2 }).mockResolvedValueOnce({ data: [], count: 2 });
    for (let i = 0; i < 3; i++) expect(await load()).toEqual({ histories: null, problem: expect.stringContaining("Reload") });
    range.mockResolvedValueOnce({ data: [row, { ...row, id: "w", reason: "Canceled", withdrawn: true, corrects: row.id }], count: 2 });
    expect((await load()).histories?.get("first")?.current).toEqual([]);
  });
  it.each(["history", "reference check"])("rejects a missing contribution identity in the %s", async stage => {
    const { load, range } = database();
    if (stage === "reference check") range.mockResolvedValueOnce({ data: [row], count: 1 });
    range.mockResolvedValueOnce({ data: [{ ...row, id: "" }], count: 1 }).mockResolvedValueOnce({ data: [], count: 0 });
    expect((await load()).histories).toBeNull();
  });
  it.each(["history", "reference check"])("requires complete evidence and same-award corrections in the %s", async stage => {
    const foreign = stage === "reference check";
    const original = foreign ? { id: "outside", contributor: row.contributor, reference: row.reference,
      corrects: null, withdrawn: false, workspace_id: row.workspace_id, award_id: "third",
      funding_awards: { id: "third", project_id: "elsewhere" } } : row;
    const withdrawal = { ...original, id: "w", corrects: original.id, withdrawn: true, reason: "Canceled" };
    const read = async (data: object[]) => {
      const { load, range } = database();
      if (foreign) range.mockResolvedValueOnce({ data: [row], count: 1 });
      range.mockResolvedValueOnce({ data, count: data.length }).mockResolvedValue({ data: [], count: 0 });
      return (await load()).histories;
    };
    expect((await read([withdrawal, original]))?.get("first")?.current).toEqual(foreign ? [row] : []);
    expect((await read([{ ...original, reference: null }]))?.get("first")?.repeated).toEqual([]);
    for (const key of Object.keys(original)) {
      expect.soft(await read([{ ...original, [key]: undefined }]), key).toBeNull();
    }
    const other = foreign ? { id: "fourth", project_id: "elsewhere" } : { id: "second", project_id: "project" };
    for (const change of [{ withdrawn: undefined }, { withdrawn: "false" }, { corrects: "missing" }, { reference: "Other letter" },
      { award_id: other.id, funding_awards: other }, { contributor: "" }, { reference: 1 }]) {
      expect.soft(await read([original, { ...withdrawal, ...change }]), JSON.stringify(change)).toBeNull();
    }
    if (!foreign) expect.soft(await read([original, { ...withdrawal, amount: "30001" }])).toBeNull();
    if (foreign) {
      const funding_awards = { id: original.award_id, project_id: "different" };
      expect(await read([original, { ...withdrawal, funding_awards }])).toBeNull();
    }
    const correction = { ...withdrawal, withdrawn: false };
    expect.soft(await read([original, withdrawal, { ...correction, id: "fork" }])).toBeNull();
    expect.soft(await read([original, withdrawal, { ...correction, id: "later", corrects: "w" }])).toBeNull();
    expect.soft(await read([correction, { ...original, reason: "Loop", corrects: "w" }])).toBeNull();
  });

  it("withholds invalid amounts, dates and confirmations without rejecting a proposal", async () => {
    for (const change of [{ amount: "0" }, { amount: "1.001" }, { received_amount: "30000.01" },
      { received_on: null }, { status: "proposed" }, { evidence: null }, { form: "other" },
      { currency_code: "" }, { recorded_at: "yesterday" }, { withdrawn: true }]) {
      const { load, range } = database();
      range.mockResolvedValueOnce({ data: [{ ...row, reference: null, ...change }], count: 1 });
      expect.soft((await load()).histories, JSON.stringify(change)).toBeNull();
    }
    const { load, range } = database();
    const proposal = { ...row, status: "proposed", evidence: null, reference: null, received_amount: "0", received_on: null };
    range.mockResolvedValueOnce({ data: [proposal], count: 1 });
    expect((await load()).histories?.get("first")?.current).toEqual([proposal]);
  });

  it("checks award and project scope on the separate reference read", async () => {
    const { load, range } = database();
    for (const parent of [{ id: "third", project_id: "project" }, { id: "first", project_id: "elsewhere" },
      { id: "different", project_id: "elsewhere" }]) {
      range.mockResolvedValueOnce({ data: [row], count: 1 }).mockResolvedValueOnce({
        data: [{ ...row, id: "other", award_id: parent.id === "first" ? "first" : "third", funding_awards: parent }], count: 1,
      });
      expect((await load()).histories).toBeNull();
    }
  });

  it("rejects a malformed duplicate-reference response even after a complete history", async () => {
    const { load, range, query } = database();
    range.mockResolvedValueOnce({ data: [row], count: 1 }).mockResolvedValueOnce({ data: {}, count: 0 });
    expect((await load()).histories).toBeNull();
    expect(query.select).toHaveBeenNthCalledWith(2, expect.stringContaining("reference, corrects, withdrawn"), { count: "exact" });
  });
  it("does not suggest a reload when the table is not installed", async () => {
    const { load, range } = database();
    const message = "Could not find the table 'public.award_contributions' in the schema cache";
    range.mockResolvedValueOnce({ data: null, count: null, error: { code: "PGRST205", message } });
    expect(await load()).toEqual({ histories: null, problem: expect.stringMatching(/^(?!.*Reload).*database update/) });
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
  it("keeps the entry when the award changes elsewhere, then saves it against the refreshed award", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ error: "Changed. Reload and try again" }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ id: "saved" }));
    vi.stubGlobal("fetch", fetch);
    const view = render(<AwardContributions {...props} writer="admin" history={empty} />);
    press("Add contribution to Bridge");
    type("Contributor", "Road fund");
    type("Amount (USD)", "10");
    press("Save contribution");
    expect(await screen.findByText("The award changed. Check the figures above, then save again.")).toBeInTheDocument();
    expect(screen.queryByText(/Reload/)).toBeNull();
    expect(refresh).toHaveBeenCalledOnce();
    // A read that fails during that refresh must not take the entry with it.
    view.rerender(<AwardContributions {...props} writer="admin" history={null} />);
    expect(screen.getByLabelText("Contributor")).toHaveValue("Road fund");
    expect(screen.queryByText(/No contributions|Still needed/)).toBeNull();
    view.rerender(<AwardContributions {...props} award={{ ...award, updated_at: "newer" }} writer="admin" history={history} />);
    expect(screen.getByLabelText("Contributor")).toHaveValue("Road fund");
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("10");
    press("Save contribution");
    await screen.findByText("Contribution saved.");
    const sent = fetch.mock.calls.map(call => JSON.parse(call[1].body));
    expect(sent[0]).toMatchObject({ expectedUpdatedAt: award.updated_at, expectedCount: 0 });
    expect(sent[1]).toMatchObject({ expectedUpdatedAt: "newer", expectedCount: 1, contributor: "Road fund", amount: "10" });
  });
  it("says the award changed while the form was open and saves on the first press", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: "saved" }));
    vi.stubGlobal("fetch", fetch);
    const view = render(<AwardContributions {...props} writer="admin" history={history} />);
    press("Correct contribution from Transit district");
    type("Reason", "Valuation");
    expect(screen.queryByText(/The award changed/)).toBeNull();
    view.rerender(<AwardContributions {...props} award={{ ...award, updated_at: "newer" }} writer="admin" history={history} />);
    expect(screen.getByText("The award changed. Check the figures above, then save again.")).toBeInTheDocument();
    press("Save correction");
    await screen.findByText("Contribution saved.");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ expectedUpdatedAt: "newer", expectedCount: 1, corrects: row.id, reason: "Valuation" });
  });
  it("does not save over an entry someone else changed, or amounts typed in another currency", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const view = render(<AwardContributions {...props} writer="admin" history={history} />);
    press("Correct contribution from Transit district");
    type("Reason", "Valuation");
    view.rerender(<AwardContributions {...props} writer="admin" history={{ ...empty, current: [{ ...row, id: "new", corrects: row.id }], past: [row] }} />);
    press("Save correction");
    expect(screen.getByRole("alert")).toHaveTextContent("already corrected or withdrawn");
    press("Cancel");
    press("Correct contribution from Transit district");
    type("Reason", "Valuation");
    view.rerender(<AwardContributions {...props} award={{ ...award, current_handoff_revision_id: "r", currency_code: "CAD" }} writer="admin"
      history={{ ...empty, current: [{ ...row, id: "new", corrects: row.id }], past: [row] }} />);
    expect(screen.getByLabelText("Amount (USD)")).toHaveValue("30000.00");
    press("Save correction");
    expect(screen.getByRole("alert")).toHaveTextContent("The award currency changed");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("says so when an earlier save is refused because the award changed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error: "Changed" }, { status: 409 })));
    localStorage.setItem("award-contribution:admin:workspace:first", JSON.stringify({ requestId: "earlier", contributor: "Road fund" }));
    render(<AwardContributions {...props} writer="admin" history={empty} />);
    press("Retry");
    expect(await screen.findByText(/the earlier save was refused/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledOnce();
  });
  it("asks before withdrawing", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ id: "w" }));
    vi.stubGlobal("fetch", fetch);
    render(<AwardContributions {...props} writer="admin" history={history} />);
    press("Withdraw contribution from Transit district");
    type("Reason", "Cancelled");
    press("Withdraw contribution");
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Withdraw contribution" }));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ corrects: row.id, reason: "Cancelled", withdrawn: true });
  });
});
