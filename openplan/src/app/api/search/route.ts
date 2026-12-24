import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import {
  RECORD_SEARCH_KINDS,
  RECORD_SEARCH_MIN_QUERY_LENGTH,
  normalizeRecordSearchQuery,
  searchWorkspaceRecords,
} from "@/lib/search/record-search";

/**
 * GET /api/search?q= — names in the open workspace, for the header search.
 *
 * Reads as the signed-in planner, never the service role, and every read also
 * names the current workspace. An empty `q` lists what changed most recently.
 * The typed text is not written to the log.
 */
export async function GET(request: NextRequest) {
  const audit = createApiAuditLogger("search.records", request);
  const startedAt = Date.now();

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const query = normalizeRecordSearchQuery(request.nextUrl.searchParams.get("q"));
    if (query.length > 0 && query.length < RECORD_SEARCH_MIN_QUERY_LENGTH) {
      return NextResponse.json(
        { error: `Type at least ${RECORD_SEARCH_MIN_QUERY_LENGTH} characters to search.` },
        { status: 400 }
      );
    }

    const { membership } = await loadCurrentWorkspaceMembership(supabase, user.id);
    if (!membership) {
      return NextResponse.json({ results: [], unsearched: [], more: false }, { status: 200 });
    }

    const { results, unsearched, more, failures } = await searchWorkspaceRecords(
      supabase,
      membership.workspace_id,
      query
    );

    if (failures.length > 0) {
      audit.error("record_search_read_failed", {
        workspaceId: membership.workspace_id,
        failures,
      });
    }

    // Nothing could be read, so there is no partial answer to give.
    if (failures.length === RECORD_SEARCH_KINDS.length) {
      return NextResponse.json({ error: "Search failed" }, { status: 500 });
    }

    audit.info("record_search_answered", {
      workspaceId: membership.workspace_id,
      queryLength: query.length,
      count: results.length,
      unsearchedCount: unsearched.length,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ results, unsearched, more }, { status: 200 });
  } catch (error) {
    audit.error("record_search_unhandled_error", { durationMs: Date.now() - startedAt, error });
    return NextResponse.json({ error: "Unexpected error while searching" }, { status: 500 });
  }
}
