import { openAward } from "./helpers/funding-rows";
import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { countPlanCopiedText, readPlanFunding, readPlanProjectLinks } from "@/lib/rtp/plan-reads";

type Client = Parameters<typeof readPlanProjectLinks>[0];

describe("a plan's project list", () => {
  it("refuses a repeated link even if another link left and the total stayed the same", async () => {
    // Newest first, as the read asks. One link is added at the front after the first page.
    let links = Array.from({ length: 700 }, (_, index) => ({ id: `link-${index}` }));
    let pages = 0;
    const query: Record<string, unknown> = {
      range: async (from: number, to: number) => {
        const data = links.slice(from, to + 1);
        if ((pages += 1) === 1) links = [{ id: "added" }, ...links.slice(0, -1)];
        return { data, count: links.length, error: null };
      },
    };
    for (const method of ["select", "in", "order"]) query[method] = () => query;

    const read = await readPlanProjectLinks<{ id: string }>({ from: () => query } as unknown as Client, ["plan"], "id");
    expect(pages).toBe(2);
    expect(read.data).toBeNull();
    expect(read.error).toBeTruthy();
  });
});

describe("project and plan batches", () => {
  const ids = Array.from({ length: 101 }, (_, index) => "id-" + index);
  const project_id = ids[100];
  const award = { ...openAward, project_id, id: "award", awarded_amount: "200000.00", match_amount: 50000, match_posture: "secured" };
  const invoice = { project_id, id: "invoice", funding_award_id: award.id, amount: 100, net_amount: 100, status: "paid",
    retention_amount: 0, retention_percent: 0, invoice_date: null, due_date: null, currency_code: null,
    created_at: "2026-04-05T00:00:00Z", request_receipts: [], award_handoff_revision_id: null, handoff_applicable_revision_id: null };
  function clientFor(misplaced: boolean, parent: object = award, bill: object = invoice) {
    const rows: Record<string, object> = {
      project_rtp_cycle_links: { id: "link", rtp_cycle_id: project_id, project_id },
      project_funding_profiles: { project_id, funding_need_amount: null, local_match_need_amount: null, updated_at: "2026-04-05T00:00:00Z" },
      funding_awards: parent,
      billing_invoice_records: bill,
      funding_opportunities: { project_id, id: "call", decision_state: "monitor", opportunity_status: "open",
        expected_award_amount: null, has_source_backed_issuance: false, closes_at: null,
        updated_at: "2026-04-05T00:00:00Z", created_at: "2026-04-05T00:00:00Z" },
    };
    return createClient("https://fixture.invalid", "fixture", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async input => {
        const url = new URL(String(input));
        const table = url.pathname.split("/").at(-1)!;
        const filter = table === "project_rtp_cycle_links" ? "rtp_cycle_id" : "project_id";
        const last = url.searchParams.get(filter)?.includes(project_id) ?? false;
        const data = Array.isArray(rows[table]) ? rows[table] : [rows[table]];
        return last !== misplaced ? Response.json(data, { headers: { "Content-Range": `0-${data.length - 1}/${data.length}` } })
          : Response.json([], { headers: { "Content-Range": "*/0" } });
      } },
    });
  }

  it.each([false, true])("checks each result before combining batches (misplaced %s)", async misplaced => {
    const client = clientFor(misplaced);
    const links = await readPlanProjectLinks(client, ids, "id, rtp_cycle_id, project_id");
    const funding = await readPlanFunding(client, ids);
    for (const [name, result] of Object.entries({ links, ...funding })) {
      if (misplaced) expect.soft(result.data, name).toBeNull();
      else expect(result.data, name).toHaveLength(1);
    }
  });

  it.each(Object.keys(award))("refuses a missing award %s", async key => {
    const read = await readPlanFunding(clientFor(false, { ...award, [key]: undefined }), ids);
    expect(read.awards.data).toBeNull();
  });

  it("requires readable terms and complete closeout figures", async () => {
    const issued = { ...award, latest_handoff_revision_id: "r", current_handoff_revision_id: "r", currency_code: "USD" };
    for (const current_terms of [{ state: "issued" }, [{ state: "rescinded" }]]) {
      expect((await readPlanFunding(clientFor(false, { ...issued, current_terms }), ids)).awards.error).toBeNull();
    }
    for (const row of [issued, { ...award, awarded_amount: "1000000000000.00" }, { ...issued, current_terms: { state: "unknown" } }, { ...award, currency_code: "" },
      { ...award, spending_status: "fully_spent", closure_basis: "reconciled_with_balance" },
      { ...award, funding_opportunity_id: "" }, { ...award, updated_at: "invalid" }]) {
      expect.soft((await readPlanFunding(clientFor(false, row), ids)).awards.data).toBeNull();
    }
  });

  it("requires linked opportunities and receipt corrections to belong to the same record", async () => {
    const paid = { id: "r", kind: "payment", amount: "50.00", disallowed: "0", corrects: null, withdrawn: false };
    const change = { ...paid, id: "new", corrects: paid.id, amount: "100.00" };
    const read = (funding_opportunity_id: string, request_receipts: object[]) => readPlanFunding(
      clientFor(false, { ...award, funding_opportunity_id }, { ...invoice, request_receipts }), ids);
    const good = await read("call", [change, paid]);
    expect(good.invoices.error).toBeNull();
    expect(good.awards.error).toBeNull();
    expect((await read("unknown", [])).awards.data).toBeNull();
    const bill = { ...invoice, request_receipts: [paid] };
    expect((await readPlanFunding(clientFor(false, award, [bill, { ...bill, id: "other" }]), ids)).invoices.data).toBeNull();
    for (const rows of [[paid, paid], [change], [{ ...paid, withdrawn: true }]]) {
      expect((await read("call", rows)).invoices.data).toBeNull();
    }
  });

  it("does not credit an invoice to another project's award", async () => {
    const read = await readPlanFunding(clientFor(false, { ...award, project_id: ids[0] }), [ids[0], project_id]);
    expect(read.invoices.data).toBeNull();
  });
});

describe("a plan's copied text counts", () => {
  const client = (answer: (plan: unknown) => { count: number | null; error: { message: string } | null }) =>
    ({
      from: () => {
        let plan: unknown;
        const query = {
          select: () => query,
          eq: (column: string, value: unknown) => {
            if (column === "rtp_cycle_id") plan = value;
            return query;
          },
          limit: async () => ({ data: [], ...answer(plan) }),
        };
        return query;
      },
    }) as unknown as Client;

  it.each([
    ["one plan's count fails", { count: null, error: { message: "statement timeout" } }, "statement timeout"],
    ["the server sends no count", { count: null, error: null }, "the copied text was not counted"],
  ])("gives no counts when %s", async (_label, broken, message) => {
    const read = await countPlanCopiedText(client((plan) => (plan === "b" ? broken : { count: 3, error: null })), ["a", "b"]);
    expect(read).toEqual({ data: null, error: { message } });
  });

  it("keeps each plan's own counts", async () => {
    const read = await countPlanCopiedText(client((plan) => ({ count: plan === "a" ? 3 : 0, error: null })), ["a", "b"]);
    expect(read.data).toEqual(new Map([
      ["a", { acceptedCount: 3, waitingCount: 3 }],
      ["b", { acceptedCount: 0, waitingCount: 0 }],
    ]));
  });
});
