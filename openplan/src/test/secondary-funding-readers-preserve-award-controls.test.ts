import { deposit } from "./helpers/request-receipt-rows";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadProjectFundingSourceRows } from "@/app/(app)/reports/[reportId]/_components/_helpers";
import { CURRENT_TERMS_SELECT, FUNDING_AWARD_COLUMNS } from "@/lib/grants/award-handoff";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import { buildWorkspaceOperationsSummaryFromSourceRows } from "@/lib/operations/workspace-summary";
import * as funding from "@/lib/projects/funding";

const readers = [
  "lib/projects/rtp-posture-writeback.ts",
  "lib/rtp/plan-reads.ts",
  "lib/grants/narrative-evidence.ts",
  "lib/assistant/context.ts",
  "lib/operations/workspace-summary.ts",
  "app/(app)/reports/[reportId]/_components/_helpers.ts",
  "app/api/reports/[reportId]/generate/route.ts",
  "app/api/reports/[reportId]/narrative-draft/route.ts",
];

/** These read a regional plan's funding through `lib/rtp/plan-reads.ts`, checked above. */
const planReaders = [
  "lib/rtp/export-input.ts",
  "app/(app)/rtp/page.tsx",
  "app/(app)/rtp/[rtpCycleId]/page.tsx",
  "lib/reports/rtp-packet-plan-reads.ts",
  "app/api/rtp-cycles/[rtpCycleId]/chapters/[chapterId]/draft/route.ts",
];

const awardFields = [
  "id", "awarded_amount", "match_amount", "match_posture", "spending_status", "closure_basis",
  "closure_released_amount", "closed_at", "reopened_at", "latest_handoff_revision_id",
  "current_handoff_revision_id", "currency_code", "has_source_backed_issuance",
];
const invoiceFields = [
  "funding_award_id", "status", "amount", "retention_percent", "retention_amount",
  "net_amount", "award_handoff_revision_id", "handoff_applicable_revision_id", "currency_code",
  "request_receipts:request_receipt_history",
];

const award = {
  id: "award-closed", project_id: "project-1", funding_opportunity_id: null,
  title: "Closed award", awarded_amount: "1000.00", match_amount: "100.00", match_posture: "secured",
  spending_status: "fully_spent", closure_basis: "reconciled_with_balance", closure_released_amount: "600.00",
  closed_at: "2026-12-01T00:00:00Z", reopened_at: null,
  latest_handoff_revision_id: "revision-1", current_handoff_revision_id: "revision-1",
  currency_code: "USD", has_source_backed_issuance: true, current_terms: { state: "issued" },
  updated_at: "2026-12-01T00:00:00Z", created_at: "2026-01-01T00:00:00Z",
  risk_flag: "none", obligation_due_at: null, obligated_on: null,
};
const invoice = {
  id: "invoice-linked", project_id: "project-1", funding_award_id: award.id,
  invoice_date: null, created_at: "2026-11-01T00:00:00Z",
  status: "paid", amount: "400.00", retention_percent: 0, retention_amount: "0.00",
  net_amount: "400.00", due_date: null, award_handoff_revision_id: "revision-1",
  handoff_applicable_revision_id: "revision-1", currency_code: "USD", request_receipts: [],
};

afterEach(() => vi.restoreAllMocks());

function selectedColumns(expression: string) {
  if (expression === "FUNDING_AWARD_COLUMNS") return FUNDING_AWARD_COLUMNS;
  const columns = expression.slice(1, -1);
  if (!expression.startsWith("`")) return columns;
  return columns
    .replace("${FUNDING_AWARD_COLUMNS}", FUNDING_AWARD_COLUMNS)
    .replace("${CURRENT_TERMS_SELECT}", CURRENT_TERMS_SELECT)
    .replace("${REQUEST_RECEIPT_COLUMNS}", REQUEST_RECEIPT_COLUMNS);
}

describe("secondary funding reader projections", () => {
  // These assertions inspect the actual select expressions, not a second field
  // list unused by the readers. Runtime adapter tests below cover field flow.
  it.each(readers)("%s selects closure controls and invoice award identity", (reader) => {
    const source = readFileSync(resolve("src", reader), "utf8");
    const projections = [...source.matchAll(
      /\.from\("(funding_awards|billing_invoice_records)"\)\s*\.select\(\s*(FUNDING_AWARD_COLUMNS|["`][^"`]+["`])([^)]*)\)/g
    )];
    expect(projections.filter((match) => match[1] === "funding_awards")).not.toHaveLength(0);
    expect(projections.filter((match) => match[1] === "billing_invoice_records")).not.toHaveLength(0);
    for (const match of projections) {
      const [read, table, expression, options] = match;
      const selected = selectedColumns(expression).split(",").map((column) => column.trim());
      for (const field of table === "funding_awards" ? awardFields : invoiceFields) {
        expect(selected, `${reader}: ${table} requires ${field}`).toContain(field);
      }
      if (table === "funding_awards") expect(selected, `${reader}: ${table} requires the current terms`).toContain(CURRENT_TERMS_SELECT);
      expect(selected).not.toContain("*");
      expect(selected).not.toContain("notes");
      expect(selected).not.toContain("account_id");
      // Complete either way: an exact count to check against, or every page read to an empty one.
      const rest = source.slice(match.index + read.length).split(".from(")[0];
      expect(
        /count\s*:\s*"exact"/.test(options) || /\.order\("id"[^)]*\)\s*\.range\(from, to\)/.test(rest),
        `${reader}: ${table} must check an exact count or read every page`
      ).toBe(true);
    }
  });

  it.each(planReaders)("%s reads a plan's funding only through the shared plan read", (reader) => {
    const source = readFileSync(resolve("src", reader), "utf8");
    expect(source).toMatch(/readPlanFunding\(/);
    expect(source).not.toMatch(/\.from\("(funding_awards|billing_invoice_records)"\)/);
  });

  it("the report source loader returns selected controls and both linked and unlinked invoice identities", async () => {
    const unlinked = { ...invoice, id: "invoice-direct", funding_award_id: null };
    const rows: Record<string, Array<Record<string, unknown>>> = {
      funding_awards: [award], funding_opportunities: [], billing_invoice_records: [invoice, unlinked],
    };
    const projections: Record<string, string[]> = {};
    const scopes: Array<[string, string, string]> = [];
    const client = {
      from(table: string) {
        let selected: string[] = [];
        const result = () => ({
          data: (rows[table] ?? []).map((row) => Object.fromEntries(selected.map((field) => {
            const [key] = field.split(":");
            return [key, row[key]];
          }))),
          error: null, count: rows[table]?.length ?? 0,
        });
        const query = {
          select(columns: string) { selected = columns.split(",").map((key) => key.trim()); projections[table] = selected; return query; },
          eq(column: string, value: string) { scopes.push([table, column, value]); return query; },
          limit: async () => result(),
          order: async () => result(),
        };
        return query;
      },
    };
    const result = await loadProjectFundingSourceRows(client, "project-1");
    expect(result.unreadable).toBe(false);
    for (const field of awardFields) expect(projections.funding_awards).toContain(field);
    for (const field of invoiceFields) expect(projections.billing_invoice_records).toContain(field);
    expect(result.awards[0]).toMatchObject(Object.fromEntries(awardFields.map((key) => [key, award[key as keyof typeof award]])));
    expect(result.invoices.map((row) => [row.id, row.funding_award_id])).toEqual([
      [invoice.id, award.id], [unlinked.id, null],
    ]);
    expect(result.invoices[0]).toMatchObject({ net_amount: "400.00", award_handoff_revision_id: "revision-1", request_receipts: [] });
    expect(scopes).toContainEqual(["funding_awards", "project_id", "project-1"]);
    expect(scopes).toContainEqual(["billing_invoice_records", "project_id", "project-1"]);

    const later = { ...unlinked, award_handoff_revision_id: null, handoff_applicable_revision_id: null,
      amount: 1000, net_amount: 1000, request_receipts: [deposit] };
    rows.billing_invoice_records = [invoice, later];
    expect((await loadProjectFundingSourceRows(client, "project-1")).invoices[1]).toMatchObject({ request_receipts: [deposit] });
    later.request_receipts = [{ ...deposit, amount: "979.99" }];
    await expect(loadProjectFundingSourceRows(client, "project-1")).rejects.toThrow("Incomplete project funding evidence");
  });

  it("the report source loader refuses successful but incomplete financial sets", async () => {
    const query = {
      select: () => query, eq: () => query,
      limit: async () => ({ data: [], count: 0, error: null }),
      order: async () => ({ data: [], error: null, count: 1 }),
    };
    await expect(loadProjectFundingSourceRows({ from: () => query }, "project-1"))
      .rejects.toThrow(/complete/i);
  });

  it("operations adapters carry award closure and managed claim identity into every applicable summary", () => {
    const summarize = vi.spyOn(funding, "buildProjectFundingStackSummary");
    const reopened = { ...award, id: "award-reopened", spending_status: "active", closure_basis: null,
      closure_released_amount: null, closed_at: null, reopened_at: "2026-12-03T00:00:00Z" };
    const otherClaim = { ...invoice, id: "invoice-other-award", funding_award_id: reopened.id };
    buildWorkspaceOperationsSummaryFromSourceRows({
      projects: [{ id: "project-1", name: "Test project", status: "active", delivery_phase: "delivery", updated_at: null }],
      plans: [], programs: [], reports: [], fundingOpportunities: [],
      fundingAwards: [award, reopened],
      fundingInvoices: [invoice, otherClaim, { ...invoice, id: "invoice-direct", funding_award_id: null }],
      projectFundingProfiles: [{ project_id: "project-1", funding_need_amount: 3000, local_match_need_amount: 100 }],
    });
    expect(summarize.mock.calls.length).toBeGreaterThan(0);
    for (const [, awards] of summarize.mock.calls) {
      expect(awards).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: award.id, spending_status: "fully_spent", closure_basis: award.closure_basis,
          closure_released_amount: "600.00", closed_at: award.closed_at, reopened_at: null,
          current_handoff_revision_id: "revision-1", currency_code: "USD" }),
        expect.objectContaining({ id: reopened.id, spending_status: "active", closure_basis: null,
          closure_released_amount: null, closed_at: null, reopened_at: reopened.reopened_at }),
      ]));
    }
    const claimCalls = summarize.mock.calls.filter((call) => (call[3]?.length ?? 0) > 0);
    expect(claimCalls).not.toHaveLength(0);
    for (const [, , , invoices] of claimCalls) {
      expect(invoices?.map((row) => [row.id, row.funding_award_id])).toEqual([
        [invoice.id, award.id], [otherClaim.id, reopened.id],
      ]);
      expect(invoices?.[0]).toMatchObject({ net_amount: "400.00", award_handoff_revision_id: "revision-1",
        handoff_applicable_revision_id: "revision-1", currency_code: "USD" });
    }
  });
});
