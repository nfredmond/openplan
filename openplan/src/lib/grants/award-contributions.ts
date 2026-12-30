import { awardIssuance, awardMoneyCurrency, matchLeftOutText, statedMatchTotal, type ComparableAward } from "./award-handoff";
import { moneyCents } from "@/lib/money/optional-amount";
import { readEveryPage, readEveryPageByIds } from "@/lib/supabase/paged-read";
import { isMissingPublicTable } from "@/lib/supabase/pending-schema";
import type { SupabaseClient } from "@supabase/supabase-js";

type Link = {
  id: string; award_id: string; contributor: string; reference: string | null;
  corrects: string | null; withdrawn: boolean;
};
export type Contribution = Link & {
  form: "cash" | "in_kind"; status: "proposed" | "confirmed";
  amount: string; received_amount: string; received_on: string | null; currency_code: string;
  evidence: string | null; reason: string | null; recorded_at: string;
};
export type ContributionHistory = { current: Contribution[]; past: Contribution[]; repeated: string[] };
/** `problem` says why there are no histories, once for the whole project. */
export type ContributionRead = { histories: Map<string, ContributionHistory>; problem?: undefined } | { histories: null; problem: string };
export const CONTRIBUTIONS_UNREAD = "Match contributions could not be loaded. Reload the page to try again.";
const UNREAD: ContributionRead = { histories: null, problem: CONTRIBUTIONS_UNREAD };
const NOT_INSTALLED: ContributionRead = { histories: null,
  problem: "Match contributions need a database update on this installation. Ask whoever runs OpenPlan here." };

function active(rows: Link[]) {
  const replaced = new Set(rows.map(row => row.corrects));
  return (row: Link) => !row.withdrawn && !replaced.has(row.id);
}

function referenceKey(row: Link) {
  return JSON.stringify([row.contributor, row.reference].map(value => value?.trim().replace(/\s+/g, " ").toLowerCase()));
}

type Parent = { id: string; project_id: string };
type ScopedLink = Link & { workspace_id: string; funding_awards: Parent | Parent[] | null };

function parentProject(row: ScopedLink, workspace: string) {
  const embed = row.funding_awards;
  const parent = Array.isArray(embed) ? (embed.length === 1 ? embed[0] : null) : embed;
  return row.workspace_id === workspace && validId(row.award_id) && parent?.id === row.award_id &&
    validId(parent.project_id) ? parent.project_id : null;
}

function validId(value: unknown): value is string {
  return typeof value === "string" && /^\S+$/.test(value);
}

export function loadContributions(client: Pick<SupabaseClient, "from">,
  workspaceId: string, projectId: string, awardIds: string[]) {
  return loadContributionsByProject(client, workspaceId, new Map([[projectId, awardIds]]));
}

// Read the project's entries together. Only look outside it for references to
// compare, and never send another project's entries to the browser.
export async function loadContributionsByProject(client: Pick<SupabaseClient, "from">,
  workspaceId: string, awards: ReadonlyMap<string, string[]>): Promise<ContributionRead> {
  const histories = new Map<string, ContributionHistory>();
  const owners = new Map<string, string>();
  for (const [project, ids] of awards) {
    for (const id of ids) {
      if (!validId(id) || !validId(project) || owners.has(id)) return UNREAD;
      owners.set(id, project);
      histories.set(id, { current: [], past: [], repeated: [] });
    }
  }
  if (!owners.size) return { histories };
  const projects = [...awards.keys()];
  try {
    const history = await readEveryPageByIds<Contribution & ScopedLink>(projects, (ids, from, to) => {
      const query = client.from("award_contributions")
        .select("id, award_id, contributor, form, status, amount::text, received_amount::text, received_on, currency_code, reference, evidence, corrects, withdrawn, reason, recorded_at, workspace_id, funding_awards!inner(id, project_id)", { count: "exact" })
        .eq("workspace_id", workspaceId);
      return (ids.length === 1 ? query.eq("funding_awards.project_id", ids[0]) : query.in("funding_awards.project_id", ids))
        .order("recorded_at", { ascending: false }).order("id").range(from, to);
    }, CONTRIBUTIONS_UNREAD, {
      exactCount: "required", uniqueBy: "id",
      inBatch(row, ids) {
        const project = parentProject(row, workspaceId);
        return project !== null && ids.has(project) && owners.get(row.award_id) === project;
      },
    });
    if (!history.data) return isMissingPublicTable(history.error, "award_contributions") ? NOT_INSTALLED : UNREAD;
    const rows = history.data;
    const current = active(rows);
    const byReference = new Map<string, Set<string>>();
    function include(row: Link) {
      if (!row.reference) return;
      const key = referenceKey(row);
      const ids = byReference.get(key) ?? new Set<string>();
      ids.add(row.id);
      byReference.set(key, ids);
    }
    for (const row of rows) {
      const list = histories.get(row.award_id);
      if (!list) return UNREAD;
      if (current(row)) {
        list.current.push(row);
        include(row);
      } else list.past.push(row);
    }
    if (byReference.size) {
      const other = await readEveryPage<ScopedLink>((from, to) => {
        const query = client.from("award_contributions")
          .select("id, award_id, contributor, reference, corrects, withdrawn, workspace_id, funding_awards!inner(id, project_id)", { count: "exact" })
          .eq("workspace_id", workspaceId);
        // A plan can have too many projects for a single exclusion filter.
        return (projects.length === 1 ? query.neq("funding_awards.project_id", projects[0]) : query)
          .order("recorded_at", { ascending: false }).order("id").range(from, to);
      }, { exactCount: "required", uniqueBy: "id" });
      if (!other.complete) return UNREAD;
      for (const row of other.rows) {
        const project = parentProject(row, workspaceId);
        if (!project || (projects.length === 1 && project === projects[0])) return UNREAD;
        const owner = owners.get(row.award_id);
        if (owner ? owner !== project : awards.has(project)) return UNREAD;
      }
      other.rows.filter(active(other.rows)).filter(row => !histories.has(row.award_id)).forEach(include);
      for (const list of histories.values()) {
        list.repeated = list.current.filter(row => (byReference.get(referenceKey(row))?.size ?? 0) > 1).map(row => row.id);
      }
    }
    return { histories };
  } catch {
    return UNREAD;
  }
}

// Stated match is a test for a missing requirement. Keep the actual amount
// in exact cents, even when the award arrived as decimal text.
export function contributionTotals(award: ComparableAward, current: Contribution[], repeated: string[] = []) {
  const excluded = new Set(repeated);
  const currency = awardMoneyCurrency(award);
  const issuance = awardIssuance(award);
  const required = currency && issuance === "standing" && award.match_amount != null
    && !matchLeftOutText([award]) && Number.isFinite(statedMatchTotal([award], 0))
    ? moneyCents(award.match_amount) : null;
  let confirmed = BigInt(0), received = BigInt(0);
  // The part of each total given in kind. Funders may treat it differently from cash.
  const inKind = { confirmed: BigInt(0), received: BigInt(0) };
  for (const row of current) {
    if (excluded.has(row.id) || row.status !== "confirmed" || row.currency_code !== currency) continue;
    const given = moneyCents(row.amount), arrived = moneyCents(row.received_amount);
    confirmed += given;
    received += arrived;
    if (row.form === "in_kind") {
      inKind.confirmed += given;
      inKind.received += arrived;
    }
  }
  return { currency, issuance, required, confirmed, received, inKind, difference: required === null ? null : required - confirmed };
}
