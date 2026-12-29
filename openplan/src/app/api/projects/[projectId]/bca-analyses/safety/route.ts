import { NextRequest, NextResponse } from "next/server";
import { authorizeBcaProject } from "@/lib/bca/workbench/access";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadBcaSafetyPlanOffers, type BcaSafetySupabaseLike } from "@/lib/safety/bca-evidence-loader";
import { isUuid } from "@/lib/uuid";

/** The project's saved safety plans, with the crashes of one acquisition counted. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> },
) {
  const audit = createApiAuditLogger("projects.bca-analyses.safety", request);
  const { projectId } = await context.params;
  const access = await authorizeBcaProject(projectId, false);
  if (access.error) return access.error;
  const ingestId = request.nextUrl.searchParams.get("ingestId");
  if (!ingestId || !isUuid(ingestId))
    return NextResponse.json({ error: "Invalid crash acquisition id" }, { status: 400 });
  const read = await loadBcaSafetyPlanOffers(access.supabase as unknown as BcaSafetySupabaseLike, {
    workspaceId: access.project.workspace_id,
    projectId,
    ingestId,
  });
  const about = { projectId, ingestId, workspaceId: access.project.workspace_id, userId: access.user.id };
  if (read.status === "failed") {
    audit.error("bca_safety_counts_read_failed", about);
    return NextResponse.json({ error: "Saved safety plans could not be read. Try again." }, { status: 503 });
  }
  const asked = read.plans.filter((plan) => plan.ingestId === ingestId);
  const unavailable = asked.filter((plan) => plan.status === "unavailable").length;
  if (asked.length === 0) audit.info("bca_safety_counts_no_plan", about);
  else if (unavailable > 0) audit.warn("bca_safety_counts_unavailable", { ...about, unavailable });
  else audit.info("bca_safety_counts_read", { ...about, plans: asked.length });
  return NextResponse.json(read);
}
