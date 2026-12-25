import type { SupabaseClient } from "@supabase/supabase-js";
import { vi } from "vitest";
import { synthesisThematicJobFixture } from "./synthesis-thematic-job";
import { thematicRowTransport, type ThematicRowOptions, type ThematicRowTrace } from "./synthesis-thematic-worker";
import { sourceHash as hash } from "./synthesis-source";
import { loadSynthesisThematicScheduleAuthority } from "@/lib/engagement/synthesis-thematic-worker-authority";

type Plan = Awaited<ReturnType<typeof synthesisThematicJobFixture>>["plan"];
type CustodyRows = {
  inputSealRow: { manifest_text: string; manifest_sha256: string; receipt_text: string; receipt_sha256: string };
  planRow: { header_text: string; header_sha256: string }; sealRow: { receipt_text: string; receipt_sha256: string };
};

/** Edits that keep every dependent checksum consistent, so a case reaches the check it names. */
function custodyEdits(plan: Plan, grantIntent: { headerSha256: string }, resealGrant: () => void, { inputSealRow, planRow, sealRow }: CustodyRows) {
  function changeHeader(patch: Record<string, unknown>) {
    planRow.header_text = JSON.stringify({ ...JSON.parse(planRow.header_text), ...patch }); planRow.header_sha256 = hash(planRow.header_text);
    grantIntent.headerSha256 = planRow.header_sha256; resealGrant();
    sealRow.receipt_text = JSON.stringify({ ...JSON.parse(sealRow.receipt_text), headerSha256: planRow.header_sha256 }); sealRow.receipt_sha256 = hash(sealRow.receipt_text);
  }
  function resealInputCustody(override: { manifestSha256?: string; receiptSha256?: string; preserveReceiptManifest?: boolean } = {}) {
    inputSealRow.manifest_sha256 = override.manifestSha256 ?? hash(inputSealRow.manifest_text);
    inputSealRow.receipt_text = JSON.stringify({ ...JSON.parse(inputSealRow.receipt_text), manifestSha256: override.preserveReceiptManifest ? JSON.parse(inputSealRow.receipt_text).manifestSha256 : inputSealRow.manifest_sha256 });
    inputSealRow.receipt_sha256 = override.receiptSha256 ?? hash(inputSealRow.receipt_text);
    const continuation = { ...plan.continuation.header, inputManifestSha256: inputSealRow.manifest_sha256, inputSealSha256: inputSealRow.receipt_sha256 };
    const continuationHeaderSha256 = hash(JSON.stringify(continuation));
    changeHeader({ inputManifestSha256: inputSealRow.manifest_sha256, inputSealSha256: inputSealRow.receipt_sha256, continuationHeaderSha256 });
    const receipt = JSON.parse(sealRow.receipt_text), reference = JSON.parse(receipt.proposalReferenceText);
    receipt.proposalReferenceText = JSON.stringify({ ...reference, inputManifestSha256: inputSealRow.manifest_sha256,
      inputSealSha256: inputSealRow.receipt_sha256, continuationHeaderSha256 });
    receipt.proposalReferenceSha256 = hash(receipt.proposalReferenceText);
    sealRow.receipt_text = JSON.stringify(receipt); sealRow.receipt_sha256 = hash(sealRow.receipt_text);
  }
  return { changeHeader, resealInputCustody };
}

/** Retain the same immutable database identities as the actual replay fixture.
 * Authority-only reads deliberately do not invoke current-scope RPCs.
 */
export async function synthesisThematicAuthorityFixture() {
  const f = await synthesisThematicJobFixture(0), request = f.prepared.request.state, intent = f.prepared.request.intent;
  const requestRow = { id: request.request.id, campaign_id: request.campaignId, workspace_id: request.workspaceId,
    actor_id: request.request.actorId, source_id: intent.sourceId, configuration_revision_id: intent.configurationRevisionId,
    intent_text: request.request.intentText, intent_sha256: request.request.intentSha256, created_at: request.request.createdAt };
  const thematicRow = { request_id: request.request.id, parent_request_id: request.thematic.parentRequestId,
    thematic_text: request.thematic.thematicText, thematic_sha256: request.thematic.thematicSha256, created_at: request.thematic.createdAt };
  const inputSealRow = { request_id: request.request.id, manifest_text: f.prepared.seal.manifestText,
    manifest_sha256: f.prepared.seal.manifestSha256, receipt_text: f.prepared.seal.receiptText, receipt_sha256: f.prepared.seal.receiptSha256 };
  const planRow = { request_id: request.request.id, header_text: f.plan.headerText, header_sha256: f.plan.headerSha256 };
  const sealRow = { request_id: request.request.id, receipt_text: f.state.seal!.receiptText, receipt_sha256: f.state.seal!.receiptSha256 };
  for (const [table, row] of [
    ["engagement_synthesis_generation_requests", requestRow], ["engagement_synthesis_thematic_requests", thematicRow],
    ["engagement_synthesis_thematic_input_seals", inputSealRow], ["engagement_synthesis_generation_plans", planRow],
    ["engagement_synthesis_generation_plan_seals", sealRow],
  ] as const) f.rows.set(table, [row]);
  f.trace.splice(0); f.rpc.mockClear();
  return { ...f, requestRow, thematicRow, inputSealRow, planRow, sealRow,
    ...custodyEdits(f.plan, f.grantIntent, f.resealGrant, { inputSealRow, planRow, sealRow }),
    load: () => loadSynthesisThematicScheduleAuthority(f.service, f.args.authorizationId, f.controller.signal) };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) { Object.freeze(value); Object.values(value).forEach(deepFreeze); }
  return value;
}
/** The six rows the authority reads and the plan they describe, replayed once and frozen. */
async function replayAuthoritySource() {
  const f = await synthesisThematicAuthorityFixture();
  return deepFreeze(structuredClone({ f: f.f, plan: f.plan, args: f.args, grantIntent: f.grantIntent, grant: f.grant,
    requestRow: f.requestRow, thematicRow: f.thematicRow, inputSealRow: f.inputSealRow, planRow: f.planRow, sealRow: f.sealRow }));
}
let authoritySource: ReturnType<typeof replayAuthoritySource> | undefined;

/** One authority case. The replay runs once per test file, which is nearly all of the cost.
 * Each case gets its own copies of the rows, its own transport, options, trace and abort
 * controller, so an edit cannot reach another case. The shared plan and scope are frozen:
 * an edit to them throws. The authority reads these six rows and nothing else, so any
 * other read or RPC fails the case here instead of reaching an earlier stage.
 */
export async function synthesisThematicAuthorityCase() {
  const source = await (authoritySource ??= replayAuthoritySource());
  const grantIntent = { ...source.grantIntent }, grant = { ...source.grant }, requestRow = { ...source.requestRow }, thematicRow = { ...source.thematicRow };
  const inputSealRow = { ...source.inputSealRow }, planRow = { ...source.planRow }, sealRow = { ...source.sealRow };
  const rows = new Map<string, Record<string, unknown>[]>([
    ["engagement_synthesis_generation_authorizations", [grant]], ["engagement_synthesis_generation_requests", [requestRow]],
    ["engagement_synthesis_thematic_requests", [thematicRow]], ["engagement_synthesis_thematic_input_seals", [inputSealRow]],
    ["engagement_synthesis_generation_plans", [planRow]], ["engagement_synthesis_generation_plan_seals", [sealRow]],
  ]);
  const options = { failRpc: "", failTable: "", abortTable: "", missingTable: "", returnedPatch: null as ThematicRowOptions["returnedPatch"] };
  const trace: ThematicRowTrace = [], controller = new AbortController();
  const from = thematicRowTransport(rows, options, trace, controller, { from(table: string) {
    throw new Error(`SYNTHETIC authority case holds no matching ${table} row`);
  } } as unknown as Pick<SupabaseClient, "from">);
  const rpc = vi.fn((name: string) => { throw new Error(`SYNTHETIC authority case answers no RPC, asked for ${name}`); });
  const service = { from, rpc } as unknown as Pick<SupabaseClient, "from" | "rpc">;
  const resealGrant = () => { grant.intent_text = JSON.stringify(grantIntent); grant.intent_sha256 = hash(grant.intent_text); };
  return { f: source.f, plan: source.plan, args: source.args, grantIntent, grant, requestRow, thematicRow, inputSealRow, planRow, sealRow,
    rows, options, trace, controller, from, rpc, service, resealGrant,
    ...custodyEdits(source.plan, grantIntent, resealGrant, { inputSealRow, planRow, sealRow }),
    load: () => loadSynthesisThematicScheduleAuthority(service, source.args.authorizationId, controller.signal) };
}
