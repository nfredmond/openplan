import { awardIssuance, awardMoneyCurrency, matchLeftOutText, statedMatchTotal, type ComparableAward } from "./award-handoff";
import { moneyCents } from "@/lib/money/optional-amount";
import { readEveryPage } from "@/lib/supabase/paged-read";
import { isMissingPublicTable } from "@/lib/supabase/pending-schema";
import type { createClient } from "@/lib/supabase/server";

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

// Read the project's entries together. Only look outside it for references to
// compare, and never send another project's entries to the browser.
export async function loadContributions(client: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string, projectId: string, awardIds: string[]): Promise<ContributionRead> {
  const histories = new Map<string, ContributionHistory>();
  for (const id of awardIds) histories.set(id, { current: [], past: [], repeated: [] });
  if (!awardIds.length) return { histories };
  try {
    const history = await readEveryPage(async (from, to) => {
      const page = await client.from("award_contributions")
        .select("id, award_id, contributor, form, status, amount::text, received_amount::text, received_on, currency_code, reference, evidence, corrects, withdrawn, reason, recorded_at, funding_awards!inner(project_id)", { count: "exact" })
        .eq("workspace_id", workspaceId).eq("funding_awards.project_id", projectId)
        .order("recorded_at", { ascending: false }).order("id").range(from, to);
      if (!page.error && (!page.data || page.count == null)) throw new Error("Missing contributions");
      return page;
    }, { exactCount: true });
    if (!history.complete) return isMissingPublicTable(history.error, "award_contributions") ? NOT_INSTALLED : UNREAD;
    const rows = history.rows as Contribution[];
    const current = active(rows);
    const byReference = new Map<string, Set<string>>();
    function include(row: Link) {
      if (!row.reference) return;
      const key = referenceKey(row);
      const ids = byReference.get(key) ?? new Set<string>();
      ids.add(row.award_id);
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
      const other = await readEveryPage(async (from, to) => {
        const page = await client.from("award_contributions")
          .select("id, award_id, contributor, reference, corrects, withdrawn, funding_awards!inner(project_id)", { count: "exact" })
          .eq("workspace_id", workspaceId).neq("funding_awards.project_id", projectId)
          .order("recorded_at", { ascending: false }).order("id").range(from, to);
        if (!page.data || page.count == null) throw new Error("Missing references");
        return page;
      }, { exactCount: true });
      if (!other.complete) return UNREAD;
      other.rows.filter(active(other.rows)).forEach(include);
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
export function contributionTotals(award: ComparableAward, current: Contribution[]) {
  const currency = awardMoneyCurrency(award);
  const issuance = awardIssuance(award);
  const required = currency && issuance === "standing" && award.match_amount != null
    && !matchLeftOutText([award]) && Number.isFinite(statedMatchTotal([award], 0))
    ? moneyCents(award.match_amount) : null;
  let confirmed = BigInt(0), received = BigInt(0);
  // The part of each total given in kind. Funders may treat it differently from cash.
  const inKind = { confirmed: BigInt(0), received: BigInt(0) };
  for (const row of current) {
    if (row.status !== "confirmed" || row.currency_code !== currency) continue;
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
