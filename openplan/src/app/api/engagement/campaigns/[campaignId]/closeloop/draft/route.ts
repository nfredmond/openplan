import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { withWorkspaceIntegrationContext } from "@/lib/integrations/workspace-keys";
import { readEveryPage } from "@/lib/supabase/paged-read";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadCampaignAccess } from "@/lib/engagement/api";
import { generateEngagementSynthesis, SYNTHESIS_MAX_ITEMS, type SynthesisItem } from "@/lib/engagement/ai-synthesis";
import { buildCloseLoopDraftsFromSynthesis } from "@/lib/engagement/close-loop";
import { AiUsageLimitReachedError, reserveAiUsage } from "@/lib/runtime/ai-rate-limit";

const paramsSchema = z.object({ campaignId: z.string().uuid() });

type RouteContext = { params: Promise<{ campaignId: string }> };

type ReadError = { message: string; code: string };

type ApprovedItemRow = {
  id: string;
  body: string | null;
  title: string | null;
  category_id: string | null;
  latitude: number | null;
  longitude: number | null;
};

/**
 * Generate DRAFT "you said" close-loop entries from approved engagement items,
 * reusing the engagement synthesis engine. Does NOT persist anything — the
 * operator reviews, edits, adds the "we did" side, and explicitly creates/publishes.
 * Runs at $0: with no ANTHROPIC_API_KEY the synthesis engine returns an honest
 * deterministic-fallback (source is surfaced so the UI can label it).
 */
export async function POST(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("engagement.closeloop.draft", request);
  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) return NextResponse.json({ error: "Invalid campaign id" }, { status: 400 });

    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const access = await loadCampaignAccess(supabase, routeParams.data.campaignId, user.id, "engagement.write");
    if (access.error) return NextResponse.json({ error: "Failed to verify engagement campaign access" }, { status: 500 });
    if (!access.campaign) return NextResponse.json({ error: "Engagement campaign not found" }, { status: 404 });
    return await withWorkspaceIntegrationContext(access.campaign.workspace_id, async () => {
      if (!access.campaign || !access.allowed) return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });

      const workspaceId = access.campaign.workspace_id;

      const campaignId = access.campaign.id;
      let totalApproved: number | null = null;
      const [comments, topics] = await Promise.all([
        readEveryPage<ApprovedItemRow, ReadError>(async (from, to) => {
          const page = await supabase
            .from("engagement_items")
            .select("id, body, title, category_id, latitude, longitude", from === 0 ? { count: "exact" } : {})
            .eq("campaign_id", campaignId)
            .eq("status", "approved")
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to);
          if (from === 0) totalApproved = page.count;
          return page;
        }),
        readEveryPage<{ id: string; label: string }, ReadError>((from, to) =>
          supabase
            .from("engagement_categories")
            .select("id, label")
            .eq("campaign_id", campaignId)
            .order("id")
            .range(from, to)
        ),
      ]);

      // Moderation can move a row between requests. Refuse a shifted or incomplete list.
      if (!comments.complete || !topics.complete || comments.rows.length !== totalApproved ||
          new Set(comments.rows.map((row) => row.id)).size !== totalApproved) {
        const readError = comments.error ?? topics.error;
        audit.warn("closeloop_draft_read_failed", {
          workspaceId, campaignId, message: readError?.message ?? "Incomplete or changing list", code: readError?.code ?? null,
        });
        return NextResponse.json({ error: "Could not load all approved comments and topics. Try again." }, { status: 503 });
      }

      const categoryLabelById = new Map<string, string>();
      for (const category of topics.rows) {
        categoryLabelById.set(category.id, category.label);
      }

      const items: SynthesisItem[] = comments.rows.map((item) => ({
        id: item.id,
        body: item.body,
        title: item.title,
        category_label: item.category_id ? categoryLabelById.get(item.category_id) ?? null : null,
        latitude: item.latitude,
        longitude: item.longitude,
      }));

      // The synthesis engine counts its model call before making it
      // (reserveAiUsage); the free deterministic fallback is not counted. When
      // the deployment's key pays, a usage lookup or record that fails throws
      // to the handler below, so no unmetered call is made. A failed call
      // keeps its reservation.
      let synthesis: Awaited<ReturnType<typeof generateEngagementSynthesis>>;
      try {
        synthesis = await generateEngagementSynthesis(items, {
          reserveUsage: async ({ model }) => {
            const rateLimit = await reserveAiUsage({
              workspaceId,
              bucketKey: "engagement_synthesis",
              eventKey: "engagement_closeloop_draft",
              sourceRoute: "/api/engagement/campaigns/[campaignId]/closeloop/draft",
              metadataJson: { model, totalApproved: items.length, analyzedItemCount: Math.min(items.length, SYNTHESIS_MAX_ITEMS) },
            });
            if (!rateLimit.allowed) throw new AiUsageLimitReachedError(rateLimit);
          },
        });
      } catch (error) {
        if (!(error instanceof AiUsageLimitReachedError)) throw error;
        audit.warn("closeloop_draft_rate_limited", { workspaceId, recentCount: error.limit.count });
        return NextResponse.json(
          { error: "Too many AI requests in a short window. Please wait a moment and try again." },
          { status: 429, headers: { "retry-after": String(error.limit.retryAfterSeconds) } }
        );
      }

      const drafts = buildCloseLoopDraftsFromSynthesis(synthesis);

      return NextResponse.json({
        drafts,
        source: synthesis.source, // "ai" | "deterministic-fallback"
        model: synthesis.model,
        fallbackReason: synthesis.fallback_reason,
        totalApproved: items.length,
        itemCount: synthesis.item_count,
        analyzedItemCount: synthesis.analyzed_item_count,
        caveat: synthesis.caveat,
      });
    });
  } catch (error) {
    audit.error("unhandled_error", { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "Unexpected error while drafting close-loop entries" }, { status: 500 });
  }
}
