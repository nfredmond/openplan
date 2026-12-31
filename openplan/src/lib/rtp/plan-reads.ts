import { fundingReadIssues, identity, profileFields } from "@/lib/projects/funding-read-fields";
import { REQUEST_RECEIPT_COLUMNS } from "@/lib/invoicing/invoice-records";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FundingAwardLike, FundingInvoiceLike, FundingOpportunityLike } from "@/lib/projects/funding";
import { readEveryPageAsResult, readEveryPageByIds, type PagedReadPage } from "@/lib/supabase/paged-read";
import { FUNDING_AWARD_COLUMNS } from "@/lib/grants/award-handoff";

/**
 * The reads a regional plan's page, documents and exports share.
 *
 * The server stops one response at 1,000 rows and reports no error, so a plan
 * with more projects than that showed too few of them and too low a total.
 * Each read here returns every row or an error, never part of the answer.
 */

type PlanReadClient = Pick<SupabaseClient, "from">;
export type PlanReadError = { message: string; code?: string | null };
type PlanRead<Row> = { data: Row[] | null; error: PlanReadError | null };
type PlanPage<Row> = PromiseLike<PagedReadPage<Row, PlanReadError>>;

/** Every project link, newest first. A repeated link cannot establish a complete portfolio. */
export async function readPlanProjectLinks<Row extends {
  id: string; project_id?: string; rtp_cycle_id?: string; projects?: { id: string } | { id: string }[] | null;
}>(
  supabase: PlanReadClient,
  rtpCycleIds: readonly string[],
  columns: string
): Promise<PlanRead<Row>> {
  const singlePlan = !columns.includes("rtp_cycle_id") && rtpCycleIds.length === 1 ? rtpCycleIds[0] : undefined;
  const links = await readEveryPageByIds<Row, PlanReadError>(
    rtpCycleIds,
    (ids, from, to) =>
      supabase
        .from("project_rtp_cycle_links")
        .select(columns, { count: "exact" })
        .in("rtp_cycle_id", ids)
        .order("created_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to) as PlanPage<Row>,
    "The plan's project list could not be read in full.", {
      exactCount: "required", uniqueBy: "id",
      inBatch(link, ids) {
        const id = link.rtp_cycle_id ?? singlePlan;
        return !!id && ids.has(id);
      },
    }
  );
  // A project may belong to several plans, but only once in each plan.
  const embedded = /\bprojects\s*\(/.test(columns);
  if (!embedded && !columns.includes("project_id")) return links;
  const projects = new Set<string>();
  for (const link of links.data ?? []) {
    const planId = link.rtp_cycle_id ?? singlePlan;
    const key = JSON.stringify([planId, link.project_id]);
    const matches = Array.isArray(link.projects)
      ? link.projects.length === 1 && link.projects[0]?.id === link.project_id
      : link.projects?.id === link.project_id;
    if (!identity.safeParse(link.project_id).success
      || projects.has(key) || (embedded && !matches)) {
      return { data: null, error: { message: "The plan's project links could not be verified." } };
    }
    projects.add(key);
  }
  return links;
}

/** How many figures copied out of a document each plan has saved and waiting, counted by the database. */
export async function countPlanCopiedText(
  supabase: PlanReadClient,
  rtpCycleIds: readonly string[]
): Promise<{ data: Map<string, { acceptedCount: number; waitingCount: number }> | null; error: PlanReadError | null }> {
  // One row comes back beside each count, because a count with no body also loses the reason it failed.
  const count = (rtpCycleId: string, status: "accepted" | "pending") =>
    supabase
      .from("rtp_extraction_candidates")
      .select("id", { count: "exact" })
      .eq("rtp_cycle_id", rtpCycleId)
      .eq("status", status)
      .limit(1);
  const counts = new Map<string, { acceptedCount: number; waitingCount: number }>();
  const errors = await Promise.all(
    rtpCycleIds.map(async (id): Promise<PlanReadError | null> => {
      const [accepted, waiting] = await Promise.all([count(id, "accepted"), count(id, "pending")]);
      const error = accepted.error ?? waiting.error;
      if (error) return error;
      if (accepted.count === null || waiting.count === null) return { message: "the copied text was not counted" };
      counts.set(id, { acceptedCount: accepted.count, waitingCount: waiting.count });
      return null;
    })
  );
  const error = errors.find((entry) => entry) ?? null;
  return error ? { data: null, error } : { data: counts, error: null };
}

/** Every engagement campaign attached to one plan, most recently updated first. */
export function readPlanCampaigns<Row>(
  supabase: PlanReadClient,
  plan: { id: string; workspace_id: string },
  columns: string
): Promise<PlanRead<Row>> {
  return readEveryPageAsResult<Row, PlanReadError>(
    (from, to) =>
      supabase
        .from("engagement_campaigns")
        .select(columns, { count: "exact" })
        .eq("workspace_id", plan.workspace_id)
        .eq("rtp_cycle_id", plan.id)
        .order("updated_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to) as PlanPage<Row>,
    "the plan's engagement campaigns have more rows than could be read", { exactCount: true }
  );
}

export type PlanFundingProfileRow = {
  project_id: string;
  funding_need_amount: number | null;
  local_match_need_amount: number | null;
  updated_at: string | null;
};
export type PlanFundingAwardRow = FundingAwardLike & { project_id: string };
export type PlanFundingOpportunityRow = FundingOpportunityLike & { project_id: string };
export type PlanFundingInvoiceRow = FundingInvoiceLike & { project_id: string };

export type PlanFundingReads = {
  profiles: PlanRead<PlanFundingProfileRow>;
  awards: PlanRead<PlanFundingAwardRow>;
  opportunities: PlanRead<PlanFundingOpportunityRow>;
  invoices: PlanRead<PlanFundingInvoiceRow>;
};

function projectInBatch(row: { project_id: string }, ids: ReadonlySet<string>) {
  return ids.has(row.project_id) && identity.safeParse(row.project_id).success;
}

/** Every funding record behind these projects. Each read is complete or carries its own error. */
export async function readPlanFunding(
  supabase: PlanReadClient,
  projectIds: readonly string[],
  workspaceId: string,
  joinedProfiles?: PlanRead<PlanFundingProfileRow>
): Promise<PlanFundingReads> {
  const incomplete = "The funding records could not be verified.";
  const [profiles, awards, opportunities, invoices] = await Promise.all([
    joinedProfiles ?? readEveryPageByIds<PlanFundingProfileRow, PlanReadError>(
      projectIds,
      (ids, from, to) =>
        supabase
          .from("project_funding_profiles")
          .select("project_id, funding_need_amount, local_match_need_amount, updated_at", { count: "exact" })
          .in("project_id", ids)
          .order("id", { ascending: true })
          .range(from, to),
      "The project match targets could not be read in full.", { exactCount: "required", uniqueBy: "project_id", inBatch: projectInBatch }
    ),
    readEveryPageByIds<PlanFundingAwardRow, PlanReadError>(
      projectIds,
      (ids, from, to) =>
        supabase
          .from("funding_awards")
          .select(`project_id, ${FUNDING_AWARD_COLUMNS}`, { count: "exact" })
          .in("project_id", ids)
          .order("id", { ascending: true })
          .range(from, to),
      "The award records could not be read in full.", { exactCount: "required", uniqueBy: "id", inBatch: projectInBatch }
    ),
    readEveryPageByIds<PlanFundingOpportunityRow, PlanReadError>(
      projectIds,
      (ids, from, to) =>
        supabase
          .from("funding_opportunities")
          .select("id, project_id, expected_award_amount, decision_state, opportunity_status, closes_at, updated_at, created_at, has_source_backed_issuance", { count: "exact" })
          .in("project_id", ids)
          .order("id", { ascending: true })
          .range(from, to),
      incomplete, { exactCount: "required", uniqueBy: "id", inBatch: projectInBatch }
    ),
    readEveryPageByIds<PlanFundingInvoiceRow, PlanReadError>(
      projectIds,
      (ids, from, to) =>
        supabase
          .from("billing_invoice_records")
          .select(`id, project_id, funding_award_id, status, amount, retention_percent, retention_amount, net_amount, due_date, invoice_date, created_at, award_handoff_revision_id, currency_code, handoff_applicable_revision_id, ${REQUEST_RECEIPT_COLUMNS}`, { count: "exact" })
          .in("project_id", ids)
          .order("id", { ascending: true })
          .range(from, to),
      incomplete, { exactCount: "required", uniqueBy: "id", inBatch: projectInBatch }
    ),
  ]);
  const unread = { data: null, error: { message: incomplete } };
  const requested = new Set(projectIds);
  const issues = await fundingReadIssues(supabase, workspaceId, awards.data, opportunities.data, invoices.data);
  // Keep a failed query's own error, including pending schema information.
  return {
    profiles: profiles.data?.some(row => !profileFields.safeParse(row).success || !requested.has(row.project_id)) ? unread : profiles,
    awards: awards.data && issues.awards ? unread : awards,
    opportunities: opportunities.data && issues.opportunities ? unread : opportunities,
    invoices: invoices.data && issues.invoices ? unread : invoices,
  };
}

/** Rows keyed by the project they belong to. A failed read groups to nothing. */
export function groupByProject<Row extends { project_id: string }>(rows: readonly Row[] | null): Map<string, Row[]> {
  const grouped = new Map<string, Row[]>();
  for (const row of rows ?? []) {
    const current = grouped.get(row.project_id);
    if (current) current.push(row);
    else grouped.set(row.project_id, [row]);
  }
  return grouped;
}
