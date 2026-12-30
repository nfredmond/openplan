/**
 * Where a resident reading a published plan can send a comment.
 *
 * The public plan document runs on the service-role client, so row-level
 * security decides nothing here. Three things together are the access control:
 *
 *  - the read is filtered on the plan's id AND the plan's workspace, and each
 *    returned row is checked against both again, because nothing in the
 *    database stops a campaign in one workspace from naming another
 *    workspace's plan;
 *  - a campaign is returned only when `getPublicPortalState` says its page is
 *    reachable and taking comments right now, which is the same rule the
 *    `/engage` page and the submit routes apply;
 *  - only a title, a path and the chapter the campaign is aimed at leave this
 *    module.
 *
 * A private, staged, closed or view-only campaign's address is never returned.
 *
 * `rtp_cycle_chapter_id` is read because staff may aim a campaign at one
 * chapter, and its comments are then filed against that chapter. A page that
 * offered such a campaign as the place to comment on the whole plan would
 * misreport the scope of what a resident was asked.
 *
 * No workspace time zone is read. The zone changes only the wording of a staff
 * sentence in `getPublicPortalState`; whether comments are open is decided by
 * comparing instants.
 */
import { getPublicPortalState } from "@/lib/engagement/public-portal";

/** The projection, named so a test can assert on the string itself. */
export const PUBLIC_COMMENT_CAMPAIGN_COLUMNS =
  "title, workspace_id, rtp_cycle_id, rtp_cycle_chapter_id, status, share_token, " +
  "allow_public_submissions, submissions_closed_at, participation_starts_at, participation_ends_at";

export type CampaignRow = {
  title: string | null;
  workspace_id: string | null;
  rtp_cycle_id: string | null;
  rtp_cycle_chapter_id: string | null;
  status: string | null;
  share_token: string | null;
  allow_public_submissions: boolean | null;
  submissions_closed_at: string | null;
  participation_starts_at: string | null;
  participation_ends_at: string | null;
};

type QueryResult = { data: unknown; error: { message?: string | null } | null };

type CampaignQuery = PromiseLike<QueryResult> & {
  eq(column: string, value: string): CampaignQuery;
  order(column: string, options: { ascending: boolean }): CampaignQuery;
};

export interface PublicCommentLinkSupabaseLike {
  from(table: string): { select(columns: string): CampaignQuery };
}

export type PublicCommentLink = {
  title: string;
  path: string;
  /** The chapter this campaign files comments against. Null means the whole plan. */
  chapterId: string | null;
};

export type PublicCommentLinks = {
  /** Empty when the read failed. Check `result.error` before reading that as "none". */
  links: PublicCommentLink[];
  /** The raw read, for the caller's `ReadFailureLog`. */
  result: QueryResult;
};

export async function loadPublicCommentLinks(
  supabase: PublicCommentLinkSupabaseLike,
  { cycleId, workspaceId, now = new Date() }: { cycleId: string; workspaceId: string; now?: Date }
): Promise<PublicCommentLinks> {
  const result = await supabase
    .from("engagement_campaigns")
    .select(PUBLIC_COMMENT_CAMPAIGN_COLUMNS)
    .eq("rtp_cycle_id", cycleId)
    .eq("workspace_id", workspaceId)
    .eq("status", "active")
    .order("created_at", { ascending: true });

  if (result.error) return { links: [], result };

  const rows = (Array.isArray(result.data) ? result.data : []) as CampaignRow[];
  const links: PublicCommentLink[] = [];
  for (const row of rows) {
    if (row.rtp_cycle_id !== cycleId || row.workspace_id !== workspaceId) continue;
    const portal = getPublicPortalState(row, { now });
    if (!portal.isPubliclyReachable || !portal.isAcceptingSubmissions || !portal.portalPath) continue;
    links.push({
      title: row.title?.trim() || "Public comment page",
      path: portal.portalPath,
      chapterId: row.rtp_cycle_chapter_id || null,
    });
  }

  return { links, result };
}
