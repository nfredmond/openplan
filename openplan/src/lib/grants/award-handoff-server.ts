import "server-only";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { looksLikePendingSchema } from "@/lib/supabase/pending-schema";
import { AWARD_HANDOFF_MIGRATION } from "./award-handoff";
import { FUNDING_AWARD_OPEN_SPENDING_STATUS_OPTIONS } from "@/lib/programs/catalog";

export const MANAGED_AWARD_CLOSEOUT_MIGRATION = "20261024200200_managed_award_reopen_status";

/** A database refusal is written for developers. These are the ones a planner can act on, in the app's words. */
const REFUSALS: Record<string, string> = {
  "Only ordinary same-audience uploaded PDFs are allowed": "Select a PDF that was uploaded to this workspace and that your whole team can open.",
  "Original PDF unavailable": "A selected PDF could not be found. Upload it again and select it.",
  "Paid coverage is below the recorded award ceiling": "Paid invoices are below the award ceiling, so the award cannot be closed yet.",
  "Paid coverage is unassessed: require positive recorded ceiling, known matching currency and applicable version for every paid row":
    "The award cannot be closed until every paid invoice is in the award's currency and covered by its current terms.",
  "Reopen requires a closed award and reason": "Give a reason to reopen. Only a closed award can be reopened.",
};
const REFUSED = {
  403: "You do not have access to this award.",
  409: "The award or its records changed. Reload the page and check them before trying again.",
  422: "These entries could not be saved. Check them and try again.",
  500: "The award could not be reached. Try again. Nothing is saved twice.",
};

export function handoffFailure(error: { code?: string; message: string }, migration = AWARD_HANDOFF_MIGRATION) {
  const missing = looksLikePendingSchema(error.message);
  const status = missing ? 503 : ["PT409", "40001"].includes(error.code ?? "") ? 409 : error.code === "42501" ? 403 : ["22023", "23514", "23503", "22P02", "22007", "22008"].includes(error.code ?? "") ? 422 : 500;
  if (missing) return NextResponse.json({ error: `Award handoff requires migration ${migration}.` }, { status });
  console.warn("award_handoff_refused_by_database", { code: error.code, message: error.message });
  return NextResponse.json({ error: (status !== 500 && REFUSALS[error.message]) || REFUSED[status as keyof typeof REFUSED] }, { status });
}

type VerifiedSource = { id: string; checksum: string; byteSize: number; objectIdentity: unknown };
/** The SQL snapshot has already checked actor/same-audience/source scope. Verify actual
 * bytes against its stored upload checksum. SQL compares and locks the exact object
 * identity at apply; object/row guards prevent replacement while the source exists. */
export async function verifyHandoffBytes(reviewed: Record<string, unknown>): Promise<VerifiedSource[]> {
  const state = reviewed.state as { sources?: Array<{ id: string; bucket: string; objectName: string; checksum: string; byteSize: number; objectIdentity: unknown }> } | undefined;
  if (!state || !Array.isArray(state.sources) || !state.sources.length) throw new Error("Select the award notice PDF.");
  const verified: VerifiedSource[] = [];
  const service = createServiceRoleClient();
  for (const source of state.sources) {
    if (source.bucket !== "kb-documents" || !source.objectName.startsWith(`${(reviewed.state as { workspaceId: string }).workspaceId}/${source.id}/`)) throw new Error("A selected PDF could not be matched to this workspace. Upload it again and select it.");
    const result = await service.storage.from(source.bucket).download(source.objectName);
    if (result.error || !result.data) throw new Error("A selected PDF could not be opened. Try again, or upload it again and select it.");
    const bytes = Buffer.from(await result.data.arrayBuffer());
    if (bytes.byteLength !== Number(source.byteSize) || createHash("sha256").update(bytes).digest("hex") !== source.checksum || !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw new Error("A selected PDF is not the file that was uploaded. Upload it again and select it.");
    verified.push({ id: source.id, checksum: source.checksum, byteSize: source.byteSize, objectIdentity: source.objectIdentity });
  }
  return verified;
}

export async function managedCloseout(input: { actorId: string; awardId: string; expectedRevisionId: string | null | undefined; event: "earned_coverage" | "reopen"; note: string | null; reopenSpendingStatus?: string }) {
  if (!input.expectedRevisionId && input.event!=="reopen") return NextResponse.json({ error: "Review current award conditions and supply expectedCurrentRevisionId." }, { status: 409 });
  if (input.reopenSpendingStatus !== undefined && (input.event !== "reopen" || !FUNDING_AWARD_OPEN_SPENDING_STATUS_OPTIONS.some((option) => option.value === input.reopenSpendingStatus))) return NextResponse.json({ error: "Reopen destination must be not_started, active or delayed and belongs only to reopen." }, { status: 422 });
  const result = await createServiceRoleClient().rpc("managed_award_closeout", { p_actor: input.actorId, p_award: input.awardId, p_expected: input.expectedRevisionId ?? null, p_event: input.event, p_note: input.note, p_reopen_spending_status: input.reopenSpendingStatus ?? null });
  if (result.error) return handoffFailure(result.error, MANAGED_AWARD_CLOSEOUT_MIGRATION);
  return NextResponse.json(result.data);
}

const FUNDING_AWARD_CLOSEOUT_MIGRATION = "20261117000000_award_closure_custody";

export type FundingAwardCloseoutEvent = "earned_coverage" | "reconciled_with_balance" | "recorded_on_import" | "reopen";

export type FundingAwardCloseoutCommandOutcome =
  | { outcome: "done"; result: Record<string, unknown> }
  | { outcome: "refused"; status: 403 | 404 | 409 | 422 | 503; message: string; detail: string | null };

/**
 * The one writer of an unmanaged award's closure columns (20261117000000).
 * The caller has already read the award through the caller's own session and
 * checked `programs.write`; the SQL command checks the actor's membership
 * again inside the transaction and evaluates the close-out there.
 */
export async function runFundingAwardCloseoutCommand(input: {
  actorId: string;
  awardId: string;
  event: FundingAwardCloseoutEvent;
  note: string | null;
  calendarDate: string;
  reopenSpendingStatus?: string | null;
  reviewed?: { paid: string; ceiling: string };
}): Promise<FundingAwardCloseoutCommandOutcome> {
  const command = input.reviewed ? "reviewed_funding_award_closeout" : "funding_award_closeout_command";
  const result = await createServiceRoleClient().rpc(command, {
    p_actor: input.actorId,
    p_award: input.awardId,
    p_event: input.event,
    p_note: input.note,
    p_calendar_date: input.calendarDate,
    ...(input.reviewed
      ? { p_paid: input.reviewed.paid, p_ceiling: input.reviewed.ceiling }
      : { p_reopen_spending_status: input.reopenSpendingStatus ?? null }),
  });
  if (!result.error) return { outcome: "done", result: (result.data ?? {}) as Record<string, unknown> };
  const code = result.error.code ?? "";
  if (looksLikePendingSchema(result.error.message) || code === "PGRST202") {
    const migration = input.reviewed ? "20261230000700_request_receipts" : FUNDING_AWARD_CLOSEOUT_MIGRATION;
    return { outcome: "refused", status: 503, message: `Award close-out requires migration ${migration}.`, detail: null };
  }
  const status = code === "PT409" ? 409 : code === "42501" ? 403 : code === "P0002" ? 404 : ["22023", "23514"].includes(code) ? 422 : null;
  if (status === null) throw new Error(result.error.message || "funding_award_closeout_command_failed");
  const detail = (result.error as { details?: string | null }).details ?? null;
  return { outcome: "refused", status, message: result.error.message, detail };
}
