import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MeasureFundPage from "@/app/(app)/programs/[programId]/measure/page";
import { readMeasureBatches, readMeasureRows } from "@/lib/measures/fund-reads";
import { measurePurposeResolver, statementPurposes } from "@/lib/measures/statement-purposes";

const program = "acc81acc-028e-49cb-b41e-701db5a2af0f";
type Row = Record<string, unknown>;
let records: Record<string, Row[]>;
let failure: string | null;
let operator: string;
let role: "admin" | "member" | "viewer";
let reads: Array<{ table: string; columns: string[]; order: string[]; from: number; filters: Row }>;

const refreshRoute = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refreshRoute }),
  notFound: () => { throw new Error("unexpected missing program"); },
  redirect: () => { throw new Error("unexpected anonymous visit"); },
}));
vi.mock("@/lib/workspaces/current", () => ({
  loadCurrentWorkspaceMembership: async () => ({ membership: { workspace_id: records.programs[0].workspace_id, role } }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: operator } } }) },
    from: (table: string) => ({
      select: (fields: string, opts?: { count?: string }) => query(table, fields, opts?.count === "exact"),
    }),
  }),
}));

// Apply the requested projection and filters. The gateway returns one row per request.
function query(table: string, fields: string, counted: boolean) {
  const columns = fields.split(/,\s*/);
  const filters: Row = {};
  const order: string[] = [];
  const rows = () => records[table].filter((row) => Object.entries(filters).every(([key, value]) =>
    Array.isArray(value) ? value.includes(row[key]) : row[key] === value
  )).map((row) => Object.fromEntries(columns.map((key) => [key.replace("::text", ""), row[key.replace("::text", "")]])));
  const error = table === failure ? { message: "Temporary read failure" } : null;
  const builder = {
    eq(key: string, value: string) { filters[key] = value; return builder; },
    in(key: string, value: string[]) { filters[key] = value; return builder; },
    order(key: string) { order.push(key); return builder; },
    async range(from: number, to: number) {
      reads.push({ table, columns, order, from, filters });
      const all = rows();
      return { data: error ? null : all.slice(from, Math.min(from + 1, to + 1)), error, count: counted ? all.length : null };
    },
    async maybeSingle() { return { data: rows()[0] ?? null, error }; },
    async limit(n: number) { return { data: error ? null : rows().slice(0, n), error }; },
  };
  return builder;
}

function version(category: string, split: boolean, label = category) {
  return {
    version: 1,
    categories: [{
      id: category, label, percentOfAllocable: 100,
      distribution: split ? { kind: "return_to_source", basisId: "population" } : { kind: "pooled" },
    }],
    basisDefinitions: split ? [{ id: "population", label: "Population", statedSourceNote: "Certified estimate in the synthetic ordinance." }] : [],
  };
}

beforeEach(() => {
  failure = null;
  role = "admin";
  operator = "operator";
  reads = [];
  records = {
    programs: [{ id: program, workspace_id: "workspace", program_type: "local_measure", title: "Synthetic local measure" }],
    measure_funds: [{ id: "fund", program_id: program, currency_code: "USD", public_share_enabled: false }],
    measure_fund_periods: ["07", "10"].map((month, i) => ({
      id: "p" + i, measure_fund_id: "fund", period_label: "Quarter " + (i + 1), fiscal_year_label: "FY26",
      period_start: "2025-" + month + "-01", period_end: i === 0 ? "2025-09-30" : "2025-12-31", received_amount: "4000",
      received_on: i === 0 ? "2025-10-10" : "2026-01-10", receipt_source_note: "Synthetic receipt",
    })),
    measure_recipients: [{ id: "recipient", measure_fund_id: "fund", name: "Agency", is_active: true, recipient_kind: "city" }],
    measure_allocation_rules: [
      { id: "a", measure_fund_id: "fund", effective_from: "2025-10-01", rule: version("paths", false, "Off-street paths") },
      { id: "b", measure_fund_id: "fund", effective_from: "2025-07-01", rule: version("streets", true, "Local streets and roads") },
      { id: "c", measure_fund_id: "elsewhere", effective_from: "2025-08-01", rule: version("unrelated", false) },
    ],
    measure_allocations: [], measure_moe_records: [], measure_recipient_basis_values: [],
    measure_claims: [{
      id: "claim-1", measure_fund_id: "fund", recipient_id: "recipient", period_id: "p0", category_id: "streets",
      updated_at: "2025-10-15T11:00:00.000123+00:00", claim_reference: "ST-302", description: "Corrects ST-301 for Pine Street repairs.",
      status: "submitted", submitted_on: "2025-10-15", fiscal_year_label: "FY26", amount: "312.08", retention_amount: 0, retention_percent: 0,
    }],
    measure_retention_payments: [], measure_claim_documents: [], kb_documents: [],
  };
});

async function showFund() {
  const page = () => MeasureFundPage({ params: Promise.resolve({ programId: program }) });
  const view = render(await page());
  return async () => view.rerender(await page());
}

function quarter(number: number) {
  return within(screen.getByText("Quarter " + number).closest("tr")!);
}

describe("filing and allocating under the same period rule", () => {
  function retainedClaim() {
    Object.assign(records.measure_claims[0], { status: "paid", paid_on: "2025-10-17", amount: "1000", retention_percent: "10" });
  }

  it("shows corrections to viewers without offering a write", async () => {
    retainedClaim();
    role = "viewer";
    const first = { id: "old", claim_id: "claim-1", day: "2025-10-18", amount: "42", reference: "Ref 2", withdrawn: false };
    records.measure_retention_payments = [first, { ...first, id: "new", corrects: "old", amount: "40", reason: "Bank adjustment" }];
    await showFund();
    expect(screen.getByText("Paid out").parentElement).toHaveTextContent("$940.00");
    expect(screen.getByText("Paid out").parentElement).toHaveTextContent("including $40.00 paid later");
    expect(document.body).toHaveTextContent("$40.00 paid since");
    expect(document.body).toHaveTextContent("$60.00 still held");
    expect(document.body).toHaveTextContent("Bank adjustment");
    expect(document.body).toHaveTextContent("Superseded");
    expect(screen.queryByRole("button", { name: /Record retention payment|Correct payment|Withdraw payment/ })).toBeNull();
  });

  it("allows the same reference on two claims and names the existing total", async () => {
    retainedClaim();
    records.measure_claims.push({ ...records.measure_claims[0], id: "claim-2", claim_reference: "ST-303" });
    records.measure_retention_payments = ["claim-1", "claim-2"].map((claim_id, i) =>
      ({ id: "p" + i, claim_id, day: "2025-11-30", amount: i ? "0.10" : "0.20", reference: "X", withdrawn: false }));
    await showFund();
    fireEvent.click(screen.getAllByRole("button", { name: "Correct payment" })[0]);
    expect(screen.getByLabelText("Payment reference")).toHaveValue("X");
    expect(screen.getByText("Paid out").parentElement).toHaveTextContent("$1,800.30");
    expect(document.body).toHaveTextContent("Already recorded under this reference · $0.30");
    expect(screen.getByRole("button", { name: "Save correction" })).toBeEnabled();
  });

  it("keeps the claim readable without guessing a balance when payment history fails", async () => {
    retainedClaim();
    failure = "measure_retention_payments";
    await showFund();
    expect(document.body).toHaveTextContent("Retention payments could not be loaded");
    expect(screen.getByText("Paid out").parentElement).toHaveTextContent("Total unavailable");
    expect(document.body).toHaveTextContent("$900.00 net");
    expect(document.body).not.toHaveTextContent("No later payment recorded");
    expect(screen.queryByRole("button", { name: "Record retention payment" })).toBeNull();
  });

  it("does not ask for payments when no paid claim held anything back", async () => {
    Object.assign(records.measure_claims[0], { status: "paid", paid_on: "2025-10-17" });
    failure = "measure_retention_payments";
    await showFund();
    expect(screen.getByText("Paid out").parentElement).toHaveTextContent("$312.08");
    expect(document.body).toHaveTextContent("$312.08 claimed");
    expect(document.body).not.toHaveTextContent(/retention payments/i);
    expect(reads.some(read => read.table === "measure_retention_payments")).toBe(false);
  });

  it("keeps the history and its corrections when payments exceed the hold", async () => {
    retainedClaim();
    records.measure_retention_payments = [{ id: "p", claim_id: "claim-1", day: "2025-10-18", amount: "100.01", withdrawn: false }];
    await showFund();
    expect(document.body).toHaveTextContent("$100.00 withheld · $100.01 paid since");
    expect(document.body).toHaveTextContent("Payments are more than the amount withheld");
    expect(document.body).not.toHaveTextContent("could not be loaded");
    expect(screen.getByRole("button", { name: "Correct payment" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Withdraw payment" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Record retention payment" })).toBeNull();
  });

  it.each<[string | null, string, string]>([
    [null, "2026-06-30T16:00:00Z", "2026-07-01"],
    ["UTC", "2026-06-30T16:00:00Z", "2026-06-30"],
    ["America/Los_Angeles", "2026-07-01T02:00:00Z", "2026-06-30"],
  ])("bounds retention dates with workspace zone %s at %s", async (zone, now, maximum) => {
    retainedClaim();
    records.workspaces = [{ id: "workspace", home_country_code: "US", time_zone: zone }];
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date(now));
      await showFund();
      fireEvent.click(screen.getByRole("button", { name: "Record retention payment" }));
      expect(screen.getByLabelText("Payment date")).toHaveAttribute("max", maximum);
    } finally {
      vi.useRealTimers();
    }
  });

  const retentionKey = "measure-retention:operator:workspace:fund:claim-1";
  const warnsOnReload = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  it("keeps a separate payment draft through failed fund reads after another claim saves", async () => {
    retainedClaim();
    records.measure_claims.push({ ...records.measure_claims[0], id: "claim-2", claim_reference: "ST-303" });
    const refresh = await showFund();
    const claim = (reference: string) => within(screen.getByRole("article", { name: `Claim ${reference} for Agency` }));
    for (const [reference, value] of [["ST-302", "35"], ["ST-303", "12"]]) {
      const card = claim(reference);
      fireEvent.click(card.getByRole("button", { name: "Record retention payment" }));
      fireEvent.change(card.getByLabelText("Payment date"), { target: { value: "2025-10-19" } });
      fireEvent.change(card.getByLabelText("Amount (USD)"), { target: { value } });
      fireEvent.change(card.getByLabelText("Payment reference"), { target: { value: reference } });
      fireEvent.change(card.getByLabelText("Note"), { target: { value: "Partial release" } });
    }
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ id: "saved" })));
    fireEvent.click(claim("ST-303").getByRole("button", { name: "Save payment" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save payment" }));
    await screen.findByText("Payment saved.");
    for (const table of ["measure_moe_records", "measure_allocations", "measure_allocation_rules",
      "measure_recipients", "measure_fund_periods", "measure_claims", "measure_funds"]) {
      failure = table;
      await refresh();
      expect(screen.getByText(/fund( records)? unavailable/i)).toBeVisible();
      expect(screen.queryByRole("button", { name: /Save payment|Retry$/ })).toBeNull();
      expect(warnsOnReload()).toBe(true);
      refreshRoute.mockClear();
      fireEvent.click(screen.getByRole("button", { name: "Refresh records" }));
      expect(refreshRoute).toHaveBeenCalledOnce();
      failure = null;
      await refresh();
      const draft = claim("ST-302");
      expect(draft.getByLabelText("Amount (USD)")).toHaveValue("35");
      expect(draft.getByLabelText("Payment date")).toHaveValue("2025-10-19");
      expect(draft.getByLabelText("Payment reference")).toHaveValue("ST-302");
      expect(draft.getByLabelText("Note")).toHaveValue("Partial release");
      expect(draft.getByRole("button", { name: "Save payment" })).toBeEnabled();
      expect(claim("ST-303").queryByLabelText("Payment date")).toBeNull();
    }
    failure = "measure_claims";
    await refresh();
    records.measure_retention_payments.push({ id: "new", claim_id: "claim-1", amount: "10", day: "2025-10-18", withdrawn: false });
    failure = null;
    await refresh();
    expect(claim("ST-302").getByRole("button", { name: "Save payment" })).toBeDisabled();
    expect(claim("ST-302").getByRole("button", { name: "I reviewed changes" })).toBeEnabled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(["actor", "workspace", "authority"])("drops private drafts when the %s changes during a failed fund read", async change => {
    retainedClaim();
    const refresh = await showFund();
    fireEvent.click(screen.getByRole("button", { name: "Record retention payment" }));
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Private draft" } });
    failure = "measure_claims";
    await refresh();
    expect(warnsOnReload()).toBe(true);
    if (change === "actor") operator = "other";
    if (change === "workspace") records.programs[0].workspace_id = "other";
    if (change === "authority") role = "member";
    await refresh();
    expect(warnsOnReload()).toBe(false);
    failure = null;
    await refresh();
    expect(screen.queryByDisplayValue("Private draft")).toBeNull();
    operator = "operator";
    records.programs[0].workspace_id = "workspace";
    role = "admin";
    await refresh();
    expect(screen.queryByLabelText("Payment date")).toBeNull();
    expect(warnsOnReload()).toBe(false);
  });

  it.each(["kb_documents", "measure_claim_documents"])("keeps the payment draft when %s fails but clears it on loss of authority", async table => {
    retainedClaim();
    const refresh = await showFund();
    fireEvent.click(screen.getByRole("button", { name: "Record retention payment" }));
    const amount = screen.getByLabelText("Amount (USD)", { selector: "input[name=amount]" });
    fireEvent.change(amount, { target: { value: "35" } });
    for (const failedRead of [table, null]) {
      failure = failedRead;
      await refresh();
      expect(amount).toBeInTheDocument();
      expect(amount).toHaveValue("35");
      expect(warnsOnReload()).toBe(true);
    }
    role = "member";
    await refresh();
    expect(screen.queryByLabelText("Payment date")).toBeNull();
    expect(screen.queryByRole("button", { name: /retention payment/i })).toBeNull();
    expect(warnsOnReload()).toBe(false);
    role = "admin";
    await refresh();
    expect(screen.getByRole("button", { name: "Record retention payment" })).toBeEnabled();
    expect(amount).not.toBeInTheDocument();
  });

  it.each(["discard", "refresh", "history unavailable"])("protects an unsent payment when another tab has a pending withdrawal (%s)", async step => {
    retainedClaim();
    records.measure_retention_payments = [{ id: "p", claim_id: "claim-1", day: "2025-10-18", amount: "40", withdrawn: false }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ id: "withdrawal" }) }));
    const refresh = await showFund();
    fireEvent.click(screen.getByRole("button", { name: "Record retention payment" }));
    fireEvent.change(screen.getByLabelText("Payment date"), { target: { value: "2025-10-19" } });
    fireEvent.change(screen.getByLabelText("Payment reference"), { target: { value: "Transfer 54" } });
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: "Partial release" } });
    const amount = screen.getByLabelText("Amount (USD)", { selector: "input[name=amount]" });
    fireEvent.change(amount, { target: { value: "$35.00" } });
    const key = retentionKey;
    const pending = JSON.stringify({ requestId: crypto.randomUUID(), expectedCount: 1, expectedUpdatedAt: records.measure_claims[0].updated_at,
      corrects: "p", withdrawn: true, reason: "Duplicate" });
    localStorage.setItem(key, pending);
    try {
      fireEvent.click(screen.getByRole("button", { name: "Save payment" }));
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save payment" }));
      const retry = await screen.findByRole("button", { name: "Retry" });
      fireEvent.click(retry);
      expect(fetch).not.toHaveBeenCalled();
      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveTextContent("Withdraw $40.00 paid on 2025-10-18");
      if (step === "history unavailable") {
        failure = "measure_retention_payments";
        await refresh();
        fireEvent.click(within(dialog).getByRole("button", { name: "Discard and retry" }));
        expect(await screen.findByText(/Retention payments could not be loaded/)).toBeVisible();
        expect(fetch).not.toHaveBeenCalled();
        expect(localStorage.getItem(key)).toBe(pending);
        expect(amount).toHaveValue("$35.00");
        return;
      }
      fireEvent.click(within(dialog).getByRole("button", { name: "Keep entry" }));
      expect(amount).toHaveValue("$35.00");
      expect(localStorage.getItem(key)).toBe(pending);
      if (step === "refresh") {
        localStorage.removeItem(key);
        records.measure_retention_payments.push({ ...records.measure_retention_payments[0], id: "withdrawal", corrects: "p", withdrawn: true });
        await refresh();
        expect(screen.getByLabelText("Payment date")).toHaveValue("2025-10-19");
        expect(screen.getByLabelText("Payment reference")).toHaveValue("Transfer 54");
        expect(screen.getByLabelText("Note")).toHaveValue("Partial release");
        expect(screen.getByLabelText("Amount (USD)", { selector: "input[name=amount]" })).toHaveValue("$35.00");
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "I checked, dismiss it" })); });
        const save = screen.getByRole("button", { name: "Save payment" });
        expect(save).toBeDisabled();
        expect(document.body).toHaveTextContent("Review the updated claim and payment history");
        fireEvent.submit(save.closest("form")!);
        expect(screen.queryByRole("alertdialog")).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "I reviewed changes" }));
        expect(save).toBeEnabled();
        fireEvent.click(save);
        const confirm = within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save payment" });
        records.measure_claims[0].updated_at = "2025-10-15T11:00:00.000124+00:00";
        await refresh();
        expect(save).toBeDisabled();
        fireEvent.click(confirm);
        const review = await screen.findByRole("button", { name: "I reviewed changes" });
        expect(fetch).not.toHaveBeenCalled();
        fireEvent.click(review);
        fireEvent.click(save);
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save payment" }));
        expect(await screen.findByText("Payment saved.")).toBeInTheDocument();
        expect(JSON.parse(vi.mocked(fetch).mock.calls[0][1]?.body as string)).toMatchObject({
          expectedCount: 2, expectedUpdatedAt: records.measure_claims[0].updated_at,
          amount: "35.00", day: "2025-10-19", reference: "Transfer 54", note: "Partial release",
        });
        return;
      }
      fireEvent.click(retry);
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard and retry" }));
      expect(await screen.findByText("Payment withdrawn.")).toBeInTheDocument();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(vi.mocked(fetch).mock.calls[0][1]?.body).toBe(pending);
      expect(localStorage.getItem(key)).toBeNull();
    } finally {
      localStorage.removeItem(key);
    }
  });

  it("recovers both saves after another tab replaces one before retry, only for this user, workspace and claim", async () => {
    retainedClaim();
    const entry = { expectedCount: 0, expectedUpdatedAt: records.measure_claims[0].updated_at, day: "2025-10-19" };
    const first = JSON.stringify({ ...entry, requestId: crypto.randomUUID(), amount: "35.00" });
    const second = JSON.stringify({ ...entry, requestId: crypto.randomUUID(), amount: "12.00" });
    try {
      localStorage.setItem(retentionKey, first);
      await showFund();
      localStorage.setItem(retentionKey, second);
      fireEvent(window, new StorageEvent("storage", { key: retentionKey, oldValue: first, newValue: second }));
      cleanup();
      role = "viewer";
      const refresh = await showFund();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      role = "admin";
      for (const [user, workspace, claim] of [
        ["other", "workspace", "claim-1"], ["operator", "other", "claim-1"], ["operator", "workspace", "claim-2"],
      ]) {
        operator = user;
        records.programs[0].workspace_id = workspace;
        records.measure_claims[0].id = claim;
        await refresh();
        expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      }
      records.measure_claims[0].id = "claim-1";
      await refresh();
      for (const amount of ["12", "35"]) {
        expect(screen.getByText(`Record $${amount}.00 on 2025-10-19`)).toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "I checked, dismiss it" })); });
      }
      expect(Object.keys(localStorage).filter(name => name.startsWith(retentionKey))).toEqual([]);
    } finally {
      localStorage.clear();
    }
  });

  it.each(["reload", "storage full", "another save"])("retains a displaced retry verbatim through %s", async step => {
    retainedClaim();
    let refresh = await showFund();
    const key = retentionKey;
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(
      { ok: true, json: async () => ({ id: "saved" }) }));
    try {
      fireEvent.click(screen.getByRole("button", { name: "Record retention payment" }));
      fireEvent.change(screen.getByLabelText("Payment date"), { target: { value: "2025-10-19" } });
      fireEvent.change(screen.getByLabelText("Amount (USD)", { selector: "input[name=amount]" }), { target: { value: "35" } });
      fireEvent.click(screen.getByRole("button", { name: "Save payment" }));
      fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save payment" }));
      const retry = await screen.findByRole("button", { name: "Retry" });
      const first = vi.mocked(fetch).mock.calls[0][1]?.body as string;
      const other = JSON.stringify({ ...JSON.parse(first), requestId: crypto.randomUUID(), amount: "12.00" });
      localStorage.setItem(key, other);
      const writeFromOtherTab = localStorage.setItem.bind(localStorage);
      if (step === "storage full") vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
      fireEvent.click(retry);
      expect(await screen.findByText("Record $12.00 on 2025-10-19")).toBeInTheDocument();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(key)).toBe(other);
      const third = JSON.stringify({ ...JSON.parse(first), requestId: crypto.randomUUID(), amount: "8.00" });
      if (step === "another save") vi.mocked(fetch).mockImplementationOnce(async () => {
        localStorage.setItem(key, third);
        return Response.json({ id: "saved" });
      });
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await screen.findByText("Payment saved.");
      if (step === "storage full") {
        expect(warnsOnReload()).toBe(true);
        expect(document.body).toHaveTextContent("Leaving or reloading may lose it");
        failure = "measure_moe_records";
        await refresh();
        expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
        expect(warnsOnReload()).toBe(true);
        // Another tab gets the shared slot while this tab still cannot store a backup.
        writeFromOtherTab(key, third);
        failure = "measure_retention_payments";
        await refresh();
        expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
        expect(warnsOnReload()).toBe(true);
        expect(screen.getByRole("button", { name: "Refresh records" })).toBeEnabled();
        failure = null;
        await refresh();
        expect(warnsOnReload()).toBe(true);
        expect(screen.getByText("Record $8.00 on 2025-10-19")).toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByRole("button", { name: "I checked, dismiss it" })); });
        expect(warnsOnReload()).toBe(true);
        vi.restoreAllMocks();
      } else {
        if (step === "another save") expect(localStorage.getItem(key)).toBe(third);
        failure = "measure_retention_payments";
        await refresh();
        expect(document.body).toHaveTextContent("Retention payments could not be loaded");
        cleanup();
        failure = null;
        refresh = await showFund();
        if (step === "another save") {
          expect(screen.getByText("Record $8.00 on 2025-10-19")).toBeInTheDocument();
          await act(async () => { fireEvent.click(screen.getByRole("button", { name: "I checked, dismiss it" })); });
        }
      }
      expect(screen.getByText("Record $35.00 on 2025-10-19")).toBeInTheDocument();
      records.measure_retention_payments.push({ id: "saved", claim_id: "claim-1", day: "2025-10-19", amount: "12", withdrawn: false });
      await refresh();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByText("Payment saved.")).toBeInTheDocument();
      expect(vi.mocked(fetch).mock.calls.map(call => call[1]?.body)).toEqual([first, other, first]);
      expect(warnsOnReload()).toBe(false);
      cleanup();
      await showFund();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    } finally {
      vi.restoreAllMocks();
      localStorage.clear();
    }
  });

  it("keeps a superseded correction readable through unavailable history without retargeting it", async () => {
    retainedClaim();
    const payment = { id: "p", claim_id: "claim-1", day: "2025-10-18", amount: "40", withdrawn: false };
    records.measure_retention_payments = [payment];
    const refresh = await showFund();
    fireEvent.click(screen.getByRole("button", { name: "Correct payment" }));
    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Returned check" } });
    failure = "measure_allocations";
    await refresh();
    expect(warnsOnReload()).toBe(true);
    failure = "measure_retention_payments";
    await refresh();
    expect(screen.getByLabelText("Reason")).toHaveValue("Returned check");
    expect(screen.getByRole("button", { name: "Save correction" })).toBeDisabled();
    failure = null;
    records.measure_retention_payments.push({ ...payment, id: "new", corrects: "p", amount: "20" });
    await refresh();
    expect(screen.getByLabelText("Reason")).toHaveValue("Returned check");
    expect(screen.getByRole("button", { name: "Save correction" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "I reviewed changes" })).toBeNull();
    expect(document.body).toHaveTextContent("This payment was already changed");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Correct payment" })).toBeEnabled();
  });

  it("does not offer a blind retry when a correction target is missing from this tab", async () => {
    retainedClaim();
    const key = retentionKey;
    const correction = { requestId: crypto.randomUUID(), expectedCount: 1, expectedUpdatedAt: records.measure_claims[0].updated_at,
      corrects: "missing", day: "2025-10-19", amount: "25", reason: "Adjustment" };
    localStorage.setItem(key, JSON.stringify(correction));
    try {
      await showFund();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
      expect(document.body).toHaveTextContent("Refresh before retrying");
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "I checked, dismiss it" })); });
      expect(screen.getByRole("button", { name: "Record retention payment" })).toBeEnabled();
    } finally {
      localStorage.removeItem(key);
    }
  });

  it("keeps typed amounts and retries an uncertain save with the same request", async () => {
    retainedClaim();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(
      { ok: false, status: 409, json: async () => ({ error: "Reload the claim" }) }));
    await showFund();
    fireEvent.click(screen.getByRole("button", { name: "Record retention payment" }));
    fireEvent.change(screen.getByLabelText("Payment date"), { target: { value: "2025-10-18" } });
    const amount = screen.getByLabelText("Amount (USD)", { selector: "input[name=amount]" });
    fireEvent.change(amount, { target: { value: "$40.01" } });
    fireEvent.click(screen.getByRole("button", { name: "Save payment" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save payment" }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText(/Reload the claim/)).toBeInTheDocument();
    expect(amount).toHaveValue("$40.01");
    const [first, retry] = vi.mocked(fetch).mock.calls;
    expect(first[0]).toBe("/api/measures/fund/claims/claim-1/retention");
    expect(JSON.parse(first[1]?.body as string)).toMatchObject({ amount: "40.01", expectedCount: 0, expectedUpdatedAt: records.measure_claims[0].updated_at });
    expect(retry[1]?.body).toBe(first[1]?.body);
  });

  it("still says on a later visit what a period could not distribute", async () => {
    const before = "2025-10-10T09:00:00+00:00";
    records.measure_recipients = [["recipient", "Agency"], ["other", "Birch"]].map(([id, name]) => ({
      id, measure_fund_id: "fund", name, is_active: true, recipient_kind: "city", created_at: before, updated_at: before }));
    records.measure_recipient_basis_values = [
      { id: "figure", recipient_id: "recipient", basis_id: "population", vintage_label: "2025", basis_value: "100",
        created_at: before }];
    records.measure_allocations = [{ id: "held", measure_fund_id: "fund", period_id: "p0", category_id: "streets",
      recipient_id: null, allocation_rule_id: "b", amount: "4000", computation_basis: "descriptor",
      created_at: "2025-10-11T09:00:00+00:00" }];
    await showFund();
    const line = "Not distributed: Local streets and roads, $4,000.00. Missing Population figure in every edition: Birch.";
    expect(screen.getByRole("row", { name: /Quarter 1/ })).toHaveTextContent(line);
    expect(screen.getByRole("row", { name: /Quarter 2/ })).not.toHaveTextContent("Not distributed");
  });

  it("offers the earlier period's actual basis and vintage after an amendment", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) }));
    records.measure_allocation_rules[0].rule = version("paths", true);
    records.measure_allocation_rules[1].rule = {
      version: 1,
      categories: [{ id: "streets", label: "Streets", percentOfAllocable: 100,
        distribution: { kind: "return_to_source", basisId: "lane_miles" } }],
      basisDefinitions: [{ id: "lane_miles", label: "Lane miles", statedSourceNote: "Certified road report",
        vintageInForce: "2025 road report" }],
    };
    await showFund();
    expect(within(screen.getByLabelText("Basis")).getByRole("option", { name: "Population" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Figures for period"), { target: { value: "p0" } });
    const basis = within(screen.getByLabelText("Basis"));
    expect(basis.getByRole("option", { name: "Lane miles" })).toHaveValue("lane_miles");
    expect(basis.queryByRole("option", { name: "Population" })).toBeNull();
    expect(screen.getByText(/has no figure for edition/)).toHaveTextContent("2025 road report");
    // The receipts box and the figures table name the same thing with the same word, because the two must match exactly.
    const editionNote = document.getElementById(screen.getByLabelText("Edition for Quarter 1").getAttribute("aria-describedby")!);
    expect(editionNote).toHaveTextContent("under Apportionment values");
    expect(screen.getByRole("columnheader", { name: "Edition" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/vintage/i);
    const editor = within(screen.getByText("Apportionment values").closest("section")!);
    for (const [label, value] of [["Recipient", "recipient"], ["Basis", "lane_miles"],
      ["Edition", "2025 road report"], ["Figure", "12.25"], ["Where it came from", "Certified Q1 report"]]) {
      fireEvent.change(editor.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(editor.getByRole("button", { name: "Record the figure" }));
    await editor.findByText("Figure recorded.");
    const [url, request] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("/api/measures/fund/basis-values");
    expect(JSON.parse(request?.body as string)).toMatchObject({ basisId: "lane_miles",
      vintageLabel: "2025 road report", basisValue: "12.25", basisSourceNote: "Certified Q1 report" });
  });

  it.each(["narrative", "no rule", "pooled"])("keeps historical figures accessible when the latest period has %s", async (kind) => {
    if (kind === "narrative") records.measure_allocation_rules[0].rule = {
      version: 1, kind: "narrative", text: "Use the adopted schedule for manual allocations.",
    };
    if (kind === "no rule") records.measure_allocation_rules = [];
    await showFund();
    expect(screen.getByLabelText("Basis").tagName).toBe("INPUT");
    if (kind === "narrative") {
      expect(screen.getByText("Written allocation rule for the latest period")).toBeInTheDocument();
    }
    fireEvent.change(screen.getByLabelText("Figures for period"), { target: { value: "p0" } });
    expect(screen.getByLabelText("Basis").tagName).toBe(kind === "no rule" ? "INPUT" : "SELECT");
  });

  it("keeps a readable earlier basis accessible when the latest rule is damaged", async () => {
    records.measure_allocation_rules[0].rule = { version: 99 };
    await showFund();
    expect(screen.queryByRole("button", { name: "Record the figure" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Figures for period"), { target: { value: "p0" } });
    expect(within(screen.getByLabelText("Basis")).getByRole("option", { name: "Population" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record the figure" })).toBeDisabled();
  });

  it("lets viewers inspect period figures without offering writes", async () => {
    role = "viewer";
    await showFund();
    fireEvent.change(screen.getByLabelText("Figures for period"), { target: { value: "p0" } });
    expect(screen.getByText(/Which edition governs/)).toHaveTextContent("Population");
    expect(screen.queryByRole("button", { name: "Record the figure" })).toBeNull();
    expect(screen.queryByLabelText("Figure")).toBeNull();
  });

  it("keeps the three wide tables reachable by keyboard, including empty records", async () => {
    await showFund();
    for (const name of ["Fund receipts", "Apportionment values", "Maintenance of effort"]) {
      const region = screen.getByRole("region", { name });
      expect(region.tabIndex).toBe(0);
      expect(within(region).getByRole("table")).toBeInTheDocument();
    }
  });

  it("checks earlier categories only for a dated proposal and renews confirmation when it changes", async () => {
    await showFund();
    const warning = { name: "Categories missing from this version" };
    expect(screen.queryByRole("group", warning)).toBeNull();
    const date = screen.getByLabelText("This version takes effect");
    const save = screen.getByRole("button", { name: "Record this version" });
    fireEvent.change(screen.getByLabelText("Where this reading comes from"), { target: { value: "Board record B" } });
    fireEvent.change(date, { target: { value: "2026-01-01" } });
    const prior = screen.getByRole("group", warning);
    expect(prior).toHaveTextContent('"streets": 1 claim is filed against it');
    expect(prior).toHaveTextContent("Each period uses the rule in effect when it starts");
    expect(save).toBeDisabled();
    const confirm = within(prior).getByRole("checkbox");
    fireEvent.click(confirm);
    expect(save).toBeEnabled();
    fireEvent.change(date, { target: { value: "2025-09-01" } });
    expect(confirm).not.toBeChecked();
    expect(save).toBeDisabled();
    fireEvent.click(confirm);
    fireEvent.change(within(screen.getByRole("group", { name: "Category 1" })).getByLabelText(/Short reference/), {
      target: { value: "bridge" },
    });
    expect(confirm).not.toBeChecked();
    expect(save).toBeDisabled();
  });

  it.each(["measure_claims", "measure_allocations", "measure_allocation_rules"])(
    "withholds amendments with an incomplete %s read",
    async (table) => {
      failure = table;
      await showFund();
      expect(screen.getByText("Fund records unavailable")).toBeVisible();
      expect(screen.getByText(/before filing a claim, reviewing balances or changing the ordinance/)).toBeVisible();
      expect(screen.queryByRole("button", { name: "Record this version" })).toBeNull();
      expect(screen.queryByLabelText("This version takes effect")).toBeNull();
    },
  );

  it("reads through the last page and applies the amendment only from its effective date", async () => {
    await showFund();
    expect(quarter(1).getByRole("button", { name: "Apply the ordinance" })).toBeDisabled();
    expect(screen.getByText(/edition of the figures/)).toHaveTextContent("streets");
    expect(quarter(2).getByRole("button", { name: "Apply the ordinance" })).toBeEnabled();
    expect(quarter(2).queryByLabelText(/Edition for/)).toBeNull();
    const period = screen.getByLabelText("Period");
    const category = screen.getByLabelText("Category");
    for (const [id, eligible, excluded] of [["p0", "streets", "paths"], ["p1", "paths", "streets"]]) {
      fireEvent.change(period, { target: { value: id } });
      expect(within(category).getByRole("option", { name: new RegExp(eligible) })).toBeInTheDocument();
      expect(within(category).queryByRole("option", { name: new RegExp(excluded) })).toBeNull();
    }
    const rules = reads.filter(({ table }) => table === "measure_allocation_rules");
    expect(rules.map(({ from }) => from)).toEqual([0, 1]);
    expect(rules[0].filters).toEqual({ measure_fund_id: "fund" });
    expect(reads.every((read) => read.order.at(-1) === "id")).toBe(true);
    for (const [table, keys] of Object.entries({
      measure_fund_periods: ["id", "period_start", "period_end", "fiscal_year_label", "received_amount"],
      measure_recipients: ["id", "name", "is_active"],
      measure_allocation_rules: ["id", "rule", "effective_from"],
      measure_allocations: ["id", "period_id", "recipient_id", "category_id", "computation_basis", "amount"],
      measure_claims: ["id", "recipient_id", "period_id", "category_id", "status", "amount", "retention_amount",
        "retention_percent", "updated_at", "decision_note", "denial_reason", "claim_reference", "description"],
      measure_claim_documents: ["id", "claim_id", "document_role", "kb_document_id"],
      measure_recipient_basis_values: ["id", "recipient_id", "basis_id", "basis_value", "vintage_label", "basis_source_note"],
    })) {
      expect(reads.find((read) => read.table === table)?.columns).toEqual(expect.arrayContaining(keys));
    }
  });

  it("keeps the edition named for one period out of another", async () => {
    records.measure_allocation_rules[0].rule = version("paths", true);
    await showFund();
    fireEvent.change(screen.getByLabelText("Edition for Quarter 1"), { target: { value: "2025 estimate" } });
    expect(quarter(1).getByRole("button", { name: "Apply the ordinance" })).toBeEnabled();
    expect(quarter(2).getByRole("button", { name: "Apply the ordinance" })).toBeDisabled();
    expect(screen.getByText(/edition of the figures/)).toHaveTextContent("paths");
  });

  it("retains the claim but withholds a decision when backup links cannot be read", async () => {
    failure = "measure_claim_documents";
    await showFund();
    expect(screen.getByText(/Backup records unavailable/)).toBeInTheDocument();
    expect(screen.queryByText("No backup attached")).toBeNull();
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Attach backup" })).toBeNull();
    expect(screen.getAllByText(/312\.08/).length).toBeGreaterThan(0);
  });

  it("reports an empty backup list on a submitted claim without inviting changes during review", async () => {
    await showFund();
    expect(screen.getByText(/Local streets and roads · FY26 · Quarter 1 · Claim ST-302/)).toBeInTheDocument();
    expect(screen.getByText("Corrects ST-301 for Pine Street repairs.")).toBeVisible();
    expect(screen.getByText("No backup attached")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start review" })).toBeEnabled();
    expect(screen.getByText(/Backup is fixed after submission/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Attach backup" })).toBeNull();
  });

  it("preserves the named claim and saved feedback across the page's server rerender", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ok: true })));
    const view = render(await MeasureFundPage({ params: Promise.resolve({ programId: program }) }));
    const article = screen.getByRole("article", { name: "Claim ST-302 for Agency" });
    const claim = within(article);
    fireEvent.click(claim.getByRole("button", { name: "Start review" }));
    const confirm = claim.getByRole("button", { name: "Confirm review" });
    confirm.focus();
    fireEvent.click(confirm);
    await claim.findByText("Claim set to Under review.");
    Object.assign(records.measure_claims[0], { status: "under_review", updated_at: "2025-10-15T11:01:00.000123+00:00" });
    view.rerender(await MeasureFundPage({ params: Promise.resolve({ programId: program }) }));
    expect(screen.getByRole("article", { name: "Claim ST-302 for Agency" })).toBe(article);
    expect(article).toHaveFocus();
    expect(claim.getByText("Under review", { exact: true })).toBeVisible();
    expect(claim.getByRole("status")).toHaveTextContent("Claim set to Under review.");
    expect(claim.getByText(/Quarter 1 · Claim ST-302/)).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([null, "2026-12-14"])("offers correction advice only for a paid claim missing its date: %s", async (paidOn) => {
    Object.assign(records.measure_claims[0], { status: "paid", paid_on: paidOn });
    await showFund();
    const advice = screen.queryByText(/paid claims? (?:has|have) no payment date/);
    if (paidOn === null) {
      expect(advice).toBeVisible();
      expect(advice).toHaveTextContent("One paid claim has no payment date. Check the original payment records before reporting payment dates.");
    } else expect(advice).toBeNull();
    expect(screen.queryByText(/should make that impossible/)).toBeNull();
  });

  it("counts all paid claims missing dates without assuming when the fund paid", async () => {
    Object.assign(records.measure_claims[0], { status: "paid", paid_on: null });
    records.measure_claims.push({ ...records.measure_claims[0], id: "claim-2", claim_reference: "ST-303" });
    await showFund();
    expect(screen.getByText(/2 paid claims have no payment date/)).toHaveTextContent(
      "Check the original payment records before reporting payment dates."
    );
    expect(screen.getByText("2 claims")).toBeVisible();
  });

  it("lets staff add backup to a draft before they submit it", async () => {
    Object.assign(records.measure_claims[0], { status: "draft", submitted_on: null });
    await showFund();
    expect(screen.getByRole("button", { name: "Attach backup" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Start review" })).toBeNull();
  });

  it.each([
    ["period_id", "another-fund-period"],
    ["recipient_id", "another-fund-recipient"],
    ["fiscal_year_label", "FY25"],
  ])("allows closing a historical %s mismatch without advancing it", async (field, value) => {
    records.measure_claims[0][field] = value;
    await showFund();
    expect(screen.getByText(/does not match this fund/)).toBeVisible();
    for (const name of ["Withdraw claim", "Deny claim"]) expect(screen.getByRole("button", { name })).toBeEnabled();
    for (const name of ["Approve claim", "Start review", "Mark paid"]) expect(screen.queryByRole("button", { name })).toBeNull();
  });

  it("shows the actual recorded reason and agency note for the correct period", async () => {
    Object.assign(records.measure_claims[0], {
      status: "denied", denial_reason: "Outside the receipt period.", decision_note: "Check the July invoices.",
    });
    await showFund();
    expect(screen.getByText(/Denied because: Outside the receipt period/)).toBeInTheDocument();
    expect(screen.getByText(/Note: Check the July invoices/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve claim" })).toBeNull();
  });

  it("keeps the pooled period available when the apportionment figures cannot be read", async () => {
    failure = "measure_recipient_basis_values";
    await showFund();
    expect(screen.getByText("Apportionment figures unavailable")).toBeInTheDocument();
    expect(screen.queryByLabelText("Figures for period")).toBeNull();
    expect(screen.queryByRole("button", { name: "Record the figure" })).toBeNull();
    expect(screen.getByText(/Refresh the apportionment figures before allocating/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply the ordinance" })).toBeEnabled();
  });

  it("withholds totals and the composer when the primary claim read fails", async () => {
    failure = "measure_claims";
    await showFund();
    expect(screen.getByText("Fund records unavailable")).toBeInTheDocument();
    expect(screen.queryByText("New fund claim")).toBeNull();
    expect(screen.queryByText("Claims against the fund")).toBeNull();
  });
});

// These actions exercise projected records and real controls. They do not prove
// historical source accuracy, live RLS, browser layout or native keyboard defaults.
describe("the recorded purpose in a staff claim", () => {
  it("names both period purposes in complete history and in each decision review", async () => {
    records.measure_claims.push({ ...records.measure_claims[0], id: "claim-2", period_id: "p1",
      category_id: "paths", claim_reference: "PA-402" });
    await showFund();
    for (const [reference, label, period] of [
      ["ST-302", "Local streets and roads", "Quarter 1"],
      ["PA-402", "Off-street paths", "Quarter 2"],
    ]) {
      const claim = within(screen.getByRole("article", { name: `Claim ${reference} for Agency` }));
      expect(claim.getByText(`${label} · FY26 · ${period} · Claim ${reference} · submitted 2025-10-15`)).toBeVisible();
      fireEvent.click(claim.getByRole("button", { name: "Start review" }));
      const review = claim.getByRole("region", { name: "Start review" });
      expect(review).toHaveTextContent(`${label} · FY26 · ${period}.`);
      expect(review).toHaveTextContent("$312.08 claimed. $312.08 net.");
      fireEvent.click(within(review).getByRole("button", { name: "Cancel" }));
    }
    const projections = {
      measure_allocation_rules: "id, measure_fund_id, rule, effective_from, adopted_note, stated_by, stated_on",
      measure_allocations: "id, measure_fund_id, period_id, category_id, recipient_id, allocation_rule_id, amount, computation_basis, rationale, stated_by, stated_on, created_at",
      measure_fund_periods: "id, measure_fund_id, period_label, fiscal_year_label, period_start, period_end, forecast_amount, forecast_basis_note, received_amount, received_on, receipt_source_note, recorded_by, recorded_at",
      measure_claims: "id, workspace_id, measure_fund_id, recipient_id, period_id, fiscal_year_label, category_id, claim_reference, description, amount, retention_percent, retention_amount, status, submitted_on, decided_by, decided_at, decision_note, denial_reason, paid_on, payment_reference, created_by, created_at, updated_at",
    };
    for (const [table, columns] of Object.entries(projections)) {
      const requests = reads.filter((read) => read.table === table);
      expect(requests.length).toBeGreaterThan(0);
      for (const read of requests) {
        expect(read.columns).toEqual(columns.split(/,\s*/));
        expect(read.filters).toEqual({ measure_fund_id: "fund" });
      }
      expect(requests.map((read) => read.from)).toEqual(table === "measure_allocations" ? [0] : [0, 1]);
    }
  });

  it.each(["draft", "denied", "withdrawn", "submitted"])("resolves a %s purpose without relying on claimed totals", async (status) => {
    Object.assign(records.measure_claims[0], { status, amount: "0" });
    await showFund();
    const claim = within(screen.getByRole("article", { name: "Claim ST-302 for Agency" }));
    expect(claim.getByText(/Local streets and roads/)).toBeVisible();
    expect(claim.getByText("$0.00 claimed")).toBeVisible();
    if (status === "draft") {
      fireEvent.click(claim.getByRole("button", { name: "Submit claim" }));
      expect(claim.getByRole("region", { name: "Submit claim" })).toHaveTextContent(
        "Local streets and roads · FY26 · Quarter 1."
      );
    }
  });

  it.each(["submitted", "draft", "denied", "withdrawn"])("does not assign a reused code to a %s claim, including zero amounts", async (status) => {
    records.measure_allocation_rules[0].rule = version("streets", false, "Transit operations");
    Object.assign(records.measure_claims[0], { status, period_id: "p1", amount: "0" });
    await showFund();
    const claim = within(screen.getByRole("article", { name: "Claim ST-302 for Agency" }));
    expect(claim.getByText(/Purpose unconfirmed \(category streets\)/)).toBeVisible();
    expect(claim.queryByText(/Transit operations|Local streets and roads/)).toBeNull();
    if (status === "submitted" || status === "draft") {
      fireEvent.click(claim.getByRole("button", { name: "Withdraw claim" }));
      expect(claim.getByRole("region", { name: "Withdraw claim" })).toHaveTextContent(
        "Purpose unconfirmed (category streets) · FY26 · Quarter 2."
      );
    } else expect(claim.queryByRole("button")).toBeNull();
  });

  it("keeps an earlier purpose confirmed before a code changes meaning", async () => {
    records.measure_allocation_rules[0].rule = version("streets", false, "Transit operations");
    await showFund();
    const claim = within(screen.getByRole("article", { name: "Claim ST-302 for Agency" }));
    expect(claim.getByText(/Local streets and roads/)).toBeVisible();
    fireEvent.click(claim.getByRole("button", { name: "Start review" }));
    expect(claim.getByRole("region")).toHaveTextContent("Local streets and roads · FY26 · Quarter 1.");
  });

  it("uses period identity when two periods share a printed label", async () => {
    records.measure_fund_periods[1].period_label = "Quarter 1";
    records.measure_claims.push({ ...records.measure_claims[0], id: "claim-2", period_id: "p1",
      category_id: "paths", claim_reference: "PA-402" });
    await showFund();
    expect(within(screen.getByRole("article", { name: "Claim ST-302 for Agency" }))
      .getByText(/Local streets and roads/)).toBeVisible();
    expect(within(screen.getByRole("article", { name: "Claim PA-402 for Agency" }))
      .getByText(/Off-street paths/)).toBeVisible();
  });

  it.each([
    "missing period", "foreign period", "wrong fiscal year", "unknown code", "no rule", "narrative rule",
    "unreadable rule", "unreadable history", "manual history", "conflicting saved rules", "mixed saved history",
    "missing saved rule", "backdated rule", "missing period date",
  ])("keeps the reference and withholds a guessed purpose for %s", async (kind) => {
    const allocation = { id: "allocation-1", measure_fund_id: "fund", period_id: "p0", category_id: "streets",
      recipient_id: "recipient", amount: "500", computation_basis: "pooled", allocation_rule_id: "b" };
    if (kind === "missing period") records.measure_claims[0].period_id = null;
    if (kind === "missing period date") records.measure_fund_periods[0].period_start = null;
    if (kind === "foreign period") records.measure_claims[0].period_id = "foreign";
    if (kind === "wrong fiscal year") records.measure_claims[0].fiscal_year_label = "FY25";
    if (kind === "unknown code") records.measure_claims[0].category_id = "unknown";
    if (kind === "no rule") records.measure_allocation_rules = [];
    if (kind === "narrative rule") records.measure_allocation_rules[1].rule = {
      version: 1, kind: "narrative", text: "Narrative cannot establish the claim purpose.",
    };
    if (kind === "unreadable rule" || kind === "unreadable history") records.measure_allocation_rules[1].rule = { version: 99 };
    if (kind === "unreadable history") Object.assign(records.measure_claims[0], { period_id: "p1", category_id: "paths" });
    if (kind === "manual history") records.measure_allocations = [{ ...allocation, allocation_rule_id: null, computation_basis: "manual" }];
    if (kind === "conflicting saved rules") records.measure_allocations = [allocation, { ...allocation, id: "allocation-2", allocation_rule_id: "a" }];
    if (kind === "mixed saved history") records.measure_allocations = [allocation, { ...allocation, id: "allocation-2", allocation_rule_id: null, computation_basis: "manual" }];
    if (kind === "missing saved rule") records.measure_allocations = [{ ...allocation, allocation_rule_id: "missing-rule" }];
    if (kind === "backdated rule") {
      records.measure_allocations = [allocation];
      records.measure_allocation_rules.push({ id: "backdated", measure_fund_id: "fund", effective_from: "2025-07-15",
        rule: version("streets", false, "Local streets and roads") });
      records.measure_fund_periods[0].period_start = "2025-08-01";
    }
    await showFund();
    const claim = within(screen.getByRole("article", { name: "Claim ST-302 for Agency" }));
    const code = String(records.measure_claims[0].category_id);
    expect(claim.getByText(new RegExp(`Purpose unconfirmed \\(category ${code}\\)`))).toBeVisible();
    expect(claim.queryByText(/Local streets and roads|Off-street paths|Narrative cannot/)).toBeNull();
    fireEvent.click(claim.getByRole("button", { name: "Withdraw claim" }));
    expect(claim.getByRole("region", { name: "Withdraw claim" })).toHaveTextContent(`Purpose unconfirmed (category ${code}) ·`);
  });
});

function purposeInput(): Parameters<typeof measurePurposeResolver>[0] {
  return {
    periods: [{ id: "period", period_start: "2025-07-01", period_label: "Q1", fiscal_year_label: "FY26" }],
    allocations: [],
    rules: [{ id: "rule", measure_fund_id: "fund", effective_from: "2025-07-01",
      rule: version("streets", false, "Local streets and roads"), adopted_note: "Synthetic ordinance",
      stated_by: "operator", stated_on: "2025-07-01" }],
  };
}

describe("shared statement purpose custody", () => {
  const claim = { period_id: "period", fiscal_year_label: "FY26", category_id: "streets", amount: "100", status: "submitted" };

  it("cannot confirm a purpose when the allocation read is unavailable", () => {
    const input = { ...purposeInput(), allocationsAvailable: false };
    expect(measurePurposeResolver(input)?.claimLabel(claim)).toBeNull();
    const statement = statementPurposes({ ...input, undistributed: [], claims: [claim], currencyCode: "USD" });
    expect(statement?.rows).toEqual([expect.objectContaining({
      categoryId: "streets", label: "streets", purposeUnconfirmed: true, claimPurposeUnconfirmed: true,
      shareText: "Could not be loaded", setAsideUnavailable: true, claimedText: expect.stringMatching(/^USD\s100\.00$/),
    })]);
  });

  it.each(["unknown period", "blank category"])("withholds purpose resolution for an allocation with %s", (fault) => {
    const input = purposeInput();
    input.allocations = [{ id: "allocation", measure_fund_id: "fund", period_id: fault === "unknown period" ? "foreign" : "period",
      category_id: fault === "blank category" ? " " : "streets", recipient_id: null, allocation_rule_id: "rule",
      amount: "200", computation_basis: "pooled", rationale: null, stated_by: "operator", stated_on: "2025-07-01" }];
    expect(measurePurposeResolver(input)).toBeNull();
    expect(statementPurposes({ ...input, undistributed: [], claims: [claim], currencyCode: "USD" })).toBeNull();
  });

  it("does not infer a claim purpose from two missing fiscal years", () => {
    const input = purposeInput();
    const periods = input.periods.map((period) => ({ ...period, fiscal_year_label: null }));
    expect(measurePurposeResolver({ ...input, periods })?.claimLabel({ ...claim, fiscal_year_label: null })).toBeNull();
    expect(measurePurposeResolver(input)?.claimLabel(claim)).toBe("Local streets and roads");
  });

  it("keeps an empty statement empty and does not create financial rows for a draft", () => {
    const input = { ...purposeInput(), undistributed: [] };
    expect(statementPurposes({ ...input, claims: [], currencyCode: "USD" })).toEqual({ rows: [], setAsideShownTotal: null, narratives: [] });
    expect(statementPurposes({ ...input, claims: [{ ...claim, status: "draft" }], currencyCode: "USD" }))
      .toEqual({ rows: [], setAsideShownTotal: null, narratives: [] });
    expect(measurePurposeResolver(input)?.claimLabel({ ...claim, category_id: null })).toBeNull();
  });
});

describe("measure ledger completeness", () => {
  it("stops at the exact count without a trailing range and preserves a real range error", async () => {
    const calls: number[] = [];
    const rangeError = { code: "PGRST103", message: "Requested range not satisfiable" };
    const fetch = async (from: number) => {
      calls.push(from);
      return from === 0
        ? { data: [{ id: "only" }], error: null, count: 1 }
        : { data: null, error: rangeError, count: null };
    };
    const exact = await readMeasureRows(fetch);
    expect(exact).toEqual({ data: [{ id: "only" }], error: null });
    expect(calls).toEqual([0]);
    const changed = await readMeasureRows(async (from) => from === 0
      ? { data: [{ id: "one" }], error: null, count: 2 }
      : fetch(from));
    expect(changed.data).toBeNull();
    expect(changed.error).toEqual(rangeError);
  });

  it.each(["duplicate", "count change", "short read", "missing count", "missing id"])("rejects a %s instead of returning a prefix", async (fault) => {
    const result = await readMeasureRows(async (from) => ({
      data: from === 0 ? [{ id: "one" }]
        : from > 1 || fault === "short read" ? []
        : fault === "missing id" ? [{}] : [{ id: fault === "duplicate" ? "one" : "two" }],
      count: fault === "missing count" ? null : from === 0 && fault === "count change" ? 3 : 2,
      error: null,
    }));
    expect(result.data).toBeNull();
    expect(result.error?.message).toMatch(/read in full/);
  });

  it("bounds large parent filters and refuses a link that moved between groups", async () => {
    const ids = Array.from({ length: 161 }, (_, i) => "parent-" + i);
    const groups: string[][] = [];
    const pages = (batch: string[], from: number) => {
      if (!from) groups.push(batch);
      return { data: from ? [] : [{ id: batch[0] }], error: null, count: 1 };
    };
    const complete = await readMeasureBatches([...ids, ids[0]], async (batch, from) => pages(batch, from));
    expect(complete.data).toHaveLength(3);
    expect(groups.map((group) => group.length)).toEqual([80, 80, 1]);
    expect(groups.flat()).toEqual(ids);
    const drift = await readMeasureBatches(ids, async (_, from) => pages(["same"], from));
    expect(drift.data).toBeNull();
    expect(drift.error?.message).toMatch(/more than one group/);
  });
});
