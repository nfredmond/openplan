import { NextResponse } from "next/server";
import { z } from "zod";
import { mintPublicShareToken } from "@/lib/engagement/public-portal";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import type { createClient } from "@/lib/supabase/server";

type AuditLike = Record<"info" | "warn" | "error", (event: string, payload: Record<string, unknown>) => void>;

// The token column is unique. A collision is practically impossible, and a
// fresh token on retry settles a real one.
const MAX_MINT_ATTEMPTS = 3;
const UNIQUE_VIOLATION = "23505";
/** The link on the page when the person confirmed replacing it. */
const confirmedLinkSchema = z.object({ currentToken: z.string().min(1).max(200) });
const NOT_REPLACED = "The link was not replaced. The current link still works. Reload the page and try again.";

/**
 * Give a plan or a measure fund a new public link.
 *
 * Only the token changes, never whether the page is public, so replacing the
 * link of an unpublished page leaves it unpublished. The old link stops working
 * as soon as the row updates. The caller has already checked the role and the
 * workspace. The token is a credential and is never logged.
 *
 * The request names the link the person saw, and only that link is replaced.
 * If someone else replaced it first, their new link stays and this answers 409.
 */
export async function replacePublicShareToken({
  request,
  supabase,
  audit,
  table,
  id,
  workspaceId,
  userId,
}: {
  request: Request;
  supabase: Awaited<ReturnType<typeof createClient>>;
  audit: AuditLike;
  table: "rtp_cycles" | "measure_funds";
  id: string;
  workspaceId: string;
  userId: string;
}): Promise<{ ok: true; token: string; enabled: boolean } | { ok: false; response: NextResponse }> {
  const body = await readJsonOrNullWithLimit(request, BODY_LIMITS.smallJson);
  if (!body.ok) return { ok: false, response: body.response };
  const confirmed = confirmedLinkSchema.safeParse(body.data);
  if (!confirmed.success) return { ok: false, response: NextResponse.json({ error: NOT_REPLACED }, { status: 400 }) };

  for (let attempt = 1; attempt <= MAX_MINT_ATTEMPTS; attempt += 1) {
    const token = mintPublicShareToken();
    const { data, error } = await supabase
      .from(table)
      .update({ public_share_token: token })
      .eq("id", id)
      .eq("workspace_id", workspaceId)
      .eq("public_share_token", confirmed.data.currentToken)
      // An update that matched no row answers without an error. Read the row
      // back so a link that was not replaced is never reported as replaced.
      .select("id, public_share_enabled");

    if (error?.code === UNIQUE_VIOLATION) {
      audit.warn("share_token_collision_retry", { id, attempt });
      continue;
    }
    if (error) {
      audit.error("update_failed", { id, code: error.code ?? null });
      return { ok: false, response: NextResponse.json({ error: "Failed to replace the public link" }, { status: 500 }) };
    }
    if (!data || data.length === 0) {
      audit.warn("update_matched_no_rows", { id });
      // Refresh the card under the same caller and workspace. A conflict never
      // retries the write, even if the current link is available.
      const current = await supabase.from(table)
        .select("public_share_token, public_share_enabled")
        .eq("id", id)
        .eq("workspace_id", workspaceId)
        .maybeSingle();
      if (!current.error && current.data?.public_share_token && current.data.public_share_token !== confirmed.data.currentToken) {
        return { ok: false, response: NextResponse.json({
          error: "Someone else replaced this link. Check the current link before replacing it.",
          token: current.data.public_share_token,
          enabled: Boolean(current.data.public_share_enabled),
        }, { status: 409 }) };
      }
      return { ok: false, response: NextResponse.json({ error: NOT_REPLACED }, { status: 409 }) };
    }

    audit.info("replaced", { id, workspaceId, userId });
    return { ok: true, token, enabled: Boolean(data[0].public_share_enabled) };
  }

  audit.error("share_token_mint_exhausted", { id });
  return { ok: false, response: NextResponse.json({ error: "Failed to replace the public link" }, { status: 500 }) };
}
