import { isDeepStrictEqual } from "node:util";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { authorizeGtfsHumanRoute } from "@/lib/gtfs/managed-human-route";
import { GTFS_REVIEW_MAX_BYTES } from "@/lib/gtfs/managed-progress";
import { readRouteChanges } from "@/lib/gtfs/managed-route-changes";
import { readGtfsAdoptionReview } from "@/lib/gtfs/managed-human-command";

export const runtime = "nodejs";
export const maxDuration = 60;
const id = z.string().uuid().transform(value => value.toLowerCase());

/** Read completed parser counts and the exact current predecessor. Reading
 * supplies a review basis; it does not adopt or validate actual service.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ versionId: string }> }) {
 const audit = createApiAuditLogger("gtfs.version.review", request);
 try {
  const params = z.object({ versionId: id }).strict().safeParse(await context.params), query = z.object({ workspaceId: id }).strict().safeParse(Object.fromEntries(request.nextUrl.searchParams));
  if (!params.success || !query.success) return NextResponse.json({ error: "Invalid transit review scope" }, { status: 400 });
  const authorized = await authorizeGtfsHumanRoute(request, query.data.workspaceId, false);
  if ("response" in authorized) return authorized.response;
  const scope = { workspaceId: query.data.workspaceId, versionId: params.data.versionId, actorId: authorized.actorId };
  const review = await readGtfsAdoptionReview(authorized.service, scope, request.signal);
  const changes = await readRouteChanges(authorized.service, query.data.workspaceId, review).catch(error => {
   audit.error("gtfs_route_comparison_unavailable", { error });
   return null;
  });
  // The two schedules take many reads. Check membership and the version in use again before showing them.
  if (changes && !isDeepStrictEqual(review, await readGtfsAdoptionReview(authorized.service, scope, request.signal))) {
   return NextResponse.json({ error: "The version in use changed. Read the version again." }, { status: 409 });
  }
  const headers = { "Cache-Control": "private, no-store" };
  const body = JSON.stringify({ managed: true, review: { ...review, changes } });
  // Never send a partial table or strand the existing counts and human decision on a large feed.
  if (changes && Buffer.byteLength(body) > GTFS_REVIEW_MAX_BYTES) {
   return NextResponse.json({ managed: true, review: { ...review, changes: "too_large" } }, { headers });
  }
  return new NextResponse(body, { headers: { ...headers, "Content-Type": "application/json" } });
 } catch (error) {
  audit.error("gtfs_adoption_review_unavailable", { error });
  return NextResponse.json({ error: "Transit version review is unavailable", detail: "Check processing status and retry after completion." }, { status: 503 });
 }
}
