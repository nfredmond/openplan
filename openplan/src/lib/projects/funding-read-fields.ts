import { assertCompleteFundingRead, checkedFundingRead, exactAmountSchema as amount } from "@/lib/grants/award-handoff";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasUniqueKeys, readEveryPageByIds } from "@/lib/supabase/paged-read";
import { z } from "zod";
import { FUNDING_AWARD_CLOSURE_BASIS_OPTIONS, FUNDING_AWARD_MATCH_POSTURE_OPTIONS,
  FUNDING_AWARD_RISK_FLAG_OPTIONS, FUNDING_AWARD_SPENDING_STATUS_OPTIONS,
  FUNDING_OPPORTUNITY_DECISION_OPTIONS, FUNDING_OPPORTUNITY_STATUS_OPTIONS } from "@/lib/programs/catalog";
import { BILLING_INVOICE_STATUSES } from "@/lib/invoicing/invoice-records";
import { replacedEntries } from "@/lib/grants/correction-history";

// Snapshot builders also accept older, partial records. Live reads must distinguish
// a selected null from a missing column before those defaults can erase a figure.
export const identity = z.string().min(1).regex(/^\S+$/);
const timestamp = z.iso.datetime({ offset: true });
const currency = z.string().regex(/^[A-Z]{3}$/).nullable();
export const matchTargetFields = z.object({ project_id: identity, local_match_need_amount: amount.nullable() });
export const profileFields = matchTargetFields.extend({ funding_need_amount: amount.nullable(), updated_at: timestamp });
export const awardMatchFields = z.object({
  id: identity, match_amount: amount, currency_code: currency,
  latest_handoff_revision_id: identity.nullable(), current_handoff_revision_id: identity.nullable(),
  match_posture: z.enum(FUNDING_AWARD_MATCH_POSTURE_OPTIONS.map(option => option.value)),
});
const terms = z.object({ state: z.enum(["issued", "corrected", "rescinded"]) });
const awardFields = awardMatchFields.extend({
  project_id: identity.optional(), awarded_amount: amount, funding_opportunity_id: identity.nullable(),
  risk_flag: z.enum(FUNDING_AWARD_RISK_FLAG_OPTIONS.map(option => option.value)),
  spending_status: z.enum(FUNDING_AWARD_SPENDING_STATUS_OPTIONS.map(option => option.value)),
  closure_basis: z.enum(FUNDING_AWARD_CLOSURE_BASIS_OPTIONS.map(option => option.value)).nullable(),
  closure_released_amount: amount.nullable(), closed_at: timestamp.nullable(), reopened_at: timestamp.nullable(),
  obligation_due_at: timestamp.nullable(), obligated_on: z.iso.date().nullable(), updated_at: timestamp, created_at: timestamp,
  has_source_backed_issuance: z.boolean(), current_terms: z.union([terms, z.array(terms).max(1)]).nullable(),
}).refine(row => {
  const current = Array.isArray(row.current_terms) ? row.current_terms[0] : row.current_terms;
  return Boolean(current) === Boolean(row.current_handoff_revision_id) &&
    (row.closure_basis !== "reconciled_with_balance" || (Number(row.closure_released_amount) > 0 &&
      Number(row.closure_released_amount) <= Number(row.awarded_amount)));
});
const opportunityFields = z.object({
  project_id: identity.optional(), id: identity, expected_award_amount: amount.nullable(),
  decision_state: z.enum(FUNDING_OPPORTUNITY_DECISION_OPTIONS.map(option => option.value)),
  opportunity_status: z.enum(FUNDING_OPPORTUNITY_STATUS_OPTIONS.map(option => option.value)),
  closes_at: timestamp.nullable(), updated_at: timestamp, created_at: timestamp, has_source_backed_issuance: z.boolean(),
});
const invoiceFields = z.object({
  project_id: identity.optional(), id: identity, funding_award_id: identity.nullable(), status: z.enum(BILLING_INVOICE_STATUSES), amount,
  retention_percent: amount.refine(value => Number(value) <= 100), retention_amount: amount, net_amount: amount,
  due_date: z.iso.date().nullable(), invoice_date: z.iso.date().nullable(), created_at: timestamp,
  currency_code: currency,
  award_handoff_revision_id: identity.nullable(), handoff_applicable_revision_id: identity.nullable(),
  request_receipts: z.array(z.object({
    id: identity, kind: z.enum(["payment", "retention"]), amount, disallowed: amount,
    corrects: identity.nullable(), withdrawn: z.boolean(),
  })).refine(rows => replacedEntries(rows, () => true) !== null),
});

type FundingClient = Pick<SupabaseClient, "from">;

// An award can name a workspace opportunity with no project. Project filters
// omit it, so verify just the link without adding a pursuit to the project.
async function verifyAwardOpportunities(
  client: FundingClient,
  workspaceId: string | undefined,
  awards: z.infer<typeof awardFields>[],
  callProjects: Map<string, string | undefined>
) {
  const ids = new Set<string>();
  for (const { funding_opportunity_id: id, project_id } of awards) {
    if (id === null) continue;
    if (!callProjects.has(id)) ids.add(id);
    else if (callProjects.get(id) !== project_id) return false;
  }
  if (!ids.size) return true;
  if (!workspaceId) return false;
  const links = await readEveryPageByIds<{ id: string; workspace_id: string; project_id: string | null }>(
    [...ids],
    (batch, from, to) => client.from("funding_opportunities")
      .select("id, workspace_id, project_id", { count: "exact" })
      .in("id", batch)
      .eq("workspace_id", workspaceId)
      .order("id", { ascending: true })
      .range(from, to),
    "The award opportunity links could not be verified.",
    {
      exactCount: "required", uniqueBy: "id",
      inBatch: (row, batch) => batch.has(row.id) && row.workspace_id === workspaceId && row.project_id === null,
    }
  );
  return links.data?.length === ids.size;
}

export async function fundingReadIssues(
  client: FundingClient, workspaceId: string | undefined, awards: unknown, opportunities: unknown, invoices: unknown
) {
  const calls = opportunityFields.array().safeParse(opportunities);
  const grants = awardFields.array().safeParse(awards);
  const bills = invoiceFields.array().safeParse(invoices);
  const callProjects = new Map(calls.data?.map(row => [row.id, row.project_id]));
  const awardProjects = new Map(grants.data?.map(row => [row.id, row.project_id]));
  return {
    opportunities: !calls.success,
    awards: !grants.success || (calls.success && !(await verifyAwardOpportunities(client, workspaceId, grants.data, callProjects))),
    invoices: !bills.success || !hasUniqueKeys(bills.data.flatMap(row => row.request_receipts), "id")
      || (grants.success && bills.data.some(({ funding_award_id: id, project_id }) =>
        id !== null && (!awardProjects.has(id) || awardProjects.get(id) !== project_id))),
  };
}

type Read = Parameters<typeof assertCompleteFundingRead>[number];

/** Report detail discloses query errors separately. A successful response
 * still needs its full projection before it can be used for a comparison. */
export async function assertProjectFundingReads(
  client: FundingClient, workspaceId: string | undefined, awards: Read, opportunities: Read, invoices: Read
) {
  for (const read of [awards, opportunities, invoices]) {
    if (!read.error) assertCompleteFundingRead(checkedFundingRead(read, "id"));
  }
  const issues = await fundingReadIssues(client, workspaceId, awards.data, opportunities.data, invoices.data);
  if ((!awards.error && issues.awards) || (!opportunities.error && issues.opportunities) || (!invoices.error && issues.invoices)) {
    throw new Error("Incomplete project funding evidence.");
  }
}
