import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { replacePublicShareToken } from "@/lib/api/public-share-token";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { authorizeMeasureWrite } from "@/lib/measures/write-authorization";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { createClient } from "@/lib/supabase/server";

const paramsSchema = z.object({ measureId: z.string().uuid() });

/**
 * Replace the oversight page's public link. The old `/measure/<token>` page
 * stops working at once. Its own route with its own confirmation, apart from
 * the publish switch, so nobody replaces a printed link by turning the page on.
 * Same authority as the public-share route beside it, and it never publishes
 * or takes the page down. A person's action: not in the agent action registry.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ measureId: string }> }) {
  const audit = createApiAuditLogger("measures.share_token.replace", request);

  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) {
      return NextResponse.json({ error: "Invalid measure id" }, { status: 400 });
    }

    if (readAssistantExecutionSource(request) !== "manual") {
      audit.warn("planner_agent_execution_refused", { measureId: routeParams.data.measureId });
      return NextResponse.json(
        { error: "Replacing a public link is not a registered Planner Agent action. Replace it on the measure's page." },
        { status: 403 }
      );
    }

    const supabase = await createClient();
    // Cast for the same reason as the public-share route: the structural
    // client type recurses when given the real client.
    const authorization = await authorizeMeasureWrite(
      supabase as unknown as Parameters<typeof authorizeMeasureWrite>[0],
      audit,
      routeParams.data.measureId
    );
    if (!authorization.ok) return authorization.response;

    const replaced = await replacePublicShareToken({
      request,
      supabase,
      audit,
      table: "measure_funds",
      id: authorization.fund.id,
      workspaceId: authorization.workspaceId,
      userId: authorization.userId,
    });
    if (!replaced.ok) return replaced.response;

    return NextResponse.json({
      enabled: replaced.enabled,
      token: replaced.token,
      shareUrl: replaced.enabled ? `/measure/${replaced.token}` : null,
    });
  } catch (error) {
    audit.error("unhandled_error", { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "Unexpected error while replacing the public link" }, { status: 500 });
  }
}
