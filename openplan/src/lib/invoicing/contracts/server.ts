import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { ContractReadError, normalizeContractCommand } from "./calculation";
import { budgetProblem } from "./baseline-budget";
import { billingChanged } from "./billing";
import { currentSettlementEvents } from "./closeout";
import { currentActuals } from "./reconciliation";
import { contractCommandSchema, type ContractCommand, type ContractState } from "./schema";
import { invoiceDateOrderProblem } from "@/lib/invoicing/request-dates";
import { refuseFutureDate } from "@/lib/time/refuse-future-date";
import { plainRefusal, refusedForm } from "@/lib/programs/work-program/refusals";
import { reportingError } from "@/lib/programs/work-program/reporting-server";
import { isUuid } from "@/lib/uuid";
import { SIGNED_IN_AS_ANOTHER, signedInAsAnother } from "@/lib/http/expected-user";
/**
 * Whether the contract read refused the reader itself. `read_contract_management_v046`, the innermost
 * layer of the read, raises this one message with 42501 both for a contract that does not exist and for a
 * reader with no role on it (`20260924000001_contract_staff_import_visibility.sql`). Other 42501 errors,
 * such as a missing EXECUTE grant or the delivery layer's own refusal, are faults, not this answer.
 */
function contractReadRefusedReader(error: { code?: string; message: string }): boolean {
 return error.code === "42501" && error.message === "Contract access denied";
}
/** Give `request` wherever something is saved, so a save made by someone else on this browser is refused. */
export async function contractAccess(engagementId: string, request?: NextRequest) {
 if (!isUuid(engagementId)) return { response: NextResponse.json({ error: "Invalid contract id" }, { status: 400 }), refusedReader: false };
 const client = await createClient();
 const { data: { user } } = await client.auth.getUser();
 if (!user) return { response: NextResponse.json({ error: "Sign in to manage this contract" }, { status: 401 }), refusedReader: false };
 if (request && signedInAsAnother(request.headers, user.id)) return { response: NextResponse.json(SIGNED_IN_AS_ANOTHER, { status: 409 }), refusedReader: false };
 const service = createServiceRoleClient();
 const result = await service.rpc("read_contract_management", { p_engagement_id: engagementId, p_actor_id: user.id });
 if (result.error) return { response: reportingError(result.error), refusedReader: contractReadRefusedReader(result.error) };
 return { user, client, service, state: result.data };
}
/**
 * The date a command gives money as paid, when that date starts counting now. Only the current version of
 * money already counted as the same kind on the same date is left unchecked: an excluded event, an earlier
 * version or another kind was never counted on that date, so bringing it in is a new payment date.
 */
function enteredPaymentDate(command: ContractCommand, state: ContractState): string | null {
 if (command.kind === "settlement") {
  const { eventId, kind, state: eventState, date } = command.content;
  if ((kind !== "payment" && kind !== "refund") || eventState !== "recorded") return null;
  const counted = currentSettlementEvents(state.closeout?.settlements ?? []).some(saved => saved.content.eventId === eventId && saved.content.kind === kind && saved.content.date === date);
  return counted ? null : date;
 }
 if (command.kind !== "actual" || command.category !== "payment" || command.status === "excluded") return null;
 const counted = currentActuals(state.actuals).some(saved => saved.entry_id === command.entryId && saved.command.category === "payment" && saved.command.status === "approved" && saved.command.entryDate === command.entryDate);
 return counted ? null : command.entryDate;
}
/**
 * Refuse a payment dated after the workspace's day. The calendar is read with the service client, as the
 * contract page does, because a person with contract access may not be a workspace member.
 */
export async function refuseFuturePayment(service: NonNullable<Awaited<ReturnType<typeof contractAccess>>["service"]>, state: ContractState, commands: ContractCommand[]) {
 return refuseFutureDate(service, state.engagement.workspace_id, commands.flatMap(command => enteredPaymentDate(command, state) ?? []), "payment date");
}
/**
 * Refuse a bill whose entries, amounts or baseline are no longer what the planner confirmed. One already
 * saved goes on, so the database gives its first answer again instead of a refusal.
 */
async function refuseChangedBill(service: NonNullable<Awaited<ReturnType<typeof contractAccess>>["service"]>, state: ContractState, command: ContractCommand) {
 if (command.kind !== "bill") return null;
 // A role granted after this read must not turn an unchecked command into a new bill.
 if (!["owner", "admin", "finance"].includes(state.role))
  return NextResponse.json({ error: "You need billing access to prepare an invoice." }, { status: 403 });
 const error = billingChanged(state, command);
 if (!error) return null;
 const saved = await service.from("contract_commands").select("request_id").eq("engagement_id", state.engagement.id).eq("request_id", command.requestId).maybeSingle();
 if (saved.error) return reportingError(saved.error);
 return saved.data ? null : NextResponse.json({ error }, { status: 409 });
}
/** The database names the budget that does not add up; the planner also needs the amount and the fix. */
function unbalancedBaseline(error: { code?: string; message: string }, state: ContractState, command: ContractCommand): string | null {
 if (command.kind !== "approve" || error.code !== "22023" || !/ allocations (do not reconcile|exceed)/.test(error.message)) return null;
 const baseline = state.baselines.find(saved => saved.id === command.baselineId);
 return baseline ? budgetProblem(baseline.content) : null;
}
export async function saveContractCommand(request: NextRequest, engagementId: string, input: unknown) {
 const audit = createApiAuditLogger("invoicing.contract.command", request);
 const access = await contractAccess(engagementId, request);
 if (access.response) return access.response;
 if (readAssistantExecutionSource(request) !== "manual") return NextResponse.json({ error: "Contract management is not a registered Planner Agent action. Use the contract management page." }, { status: 403 });
 const command = contractCommandSchema.safeParse(input);
 if (!command.success) return NextResponse.json(refusedForm(command.error.issues), { status: 400 });
 const dateOrderProblem = command.data.kind === "bill" ? invoiceDateOrderProblem(command.data) : null;
 if (dateOrderProblem) return NextResponse.json({ error: dateOrderProblem }, { status: 422 });
 const futurePayment = await refuseFuturePayment(access.service!, access.state as ContractState, [command.data]);
 if (futurePayment) return futurePayment;
 const changedBill = await refuseChangedBill(access.service!, access.state as ContractState, command.data);
 if (changedBill) { audit.warn("contract_bill_changed", { engagementId, requestId: command.data.requestId }); return changedBill; }
 let normalized:unknown;
 try{normalized=await normalizeContractCommand(access.service!,engagementId,access.user!.id,command.data);}catch(error){
  // A failed read says nothing about an earlier try of this save, so it answers like any lost save.
  if(error instanceof ContractReadError){audit.warn("contract_sources_unread",{engagementId,kind:command.data.kind});return reportingError(error);}
  return NextResponse.json(plainRefusal(error instanceof Error?error.message:"This could not be calculated."),{status:400});
 }
 const result = await access.service!.rpc("record_contract_command", { p_engagement_id: engagementId, p_actor_id: access.user!.id, p_command: normalized });
 if (result.error) audit.warn("contract_command_refused", { engagementId, kind: command.data.kind, code: result.error.code });
 else audit.info("contract_command_saved", { engagementId, kind: command.data.kind, requestId: command.data.requestId });
 // Keep a warning for self-hosted sites that have not installed the billing check yet.
 if (!result.error && command.data.kind === "bill" && command.data.reviewed && result.data.gross !== command.data.reviewed.total) audit.warn("contract_bill_differs", { engagementId, invoiceId: result.data.invoiceId, confirmed: command.data.reviewed.total, billed: result.data.gross });
 const unbalanced = result.error ? unbalancedBaseline(result.error, access.state as ContractState, command.data) : null;
 if (unbalanced) return NextResponse.json({ error: unbalanced }, { status: 400 });
 return result.error ? reportingError(result.error) : NextResponse.json(result.data, { headers: { "Cache-Control": "private, no-store" } });
}
