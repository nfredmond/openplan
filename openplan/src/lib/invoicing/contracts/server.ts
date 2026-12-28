import "server-only";
import { NextRequest, NextResponse } from "next/server";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { readAssistantExecutionSource } from "@/lib/assistant/action-approval-server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { normalizeContractCommand } from "./calculation";
import { contractCommandSchema, type ContractCommand, type ContractState } from "./schema";
import { invoiceDateOrderProblem } from "@/lib/invoicing/request-dates";
import { verifiedTodayInWorkspace } from "@/lib/time/workspace-calendar";
import { reportingError } from "@/lib/programs/work-program/reporting-server";
import { isUuid } from "@/lib/uuid";
/**
 * Whether the contract read refused the reader itself. `read_contract_management_v046`, the innermost
 * layer of the read, raises this one message with 42501 both for a contract that does not exist and for a
 * reader with no role on it (`20260924000001_contract_staff_import_visibility.sql`). Other 42501 errors,
 * such as a missing EXECUTE grant or the delivery layer's own refusal, are faults, not this answer.
 */
function contractReadRefusedReader(error: { code?: string; message: string }): boolean {
 return error.code === "42501" && error.message === "Contract access denied";
}
export async function contractAccess(engagementId: string) {
 if (!isUuid(engagementId)) return { response: NextResponse.json({ error: "Invalid engagement id" }, { status: 400 }), refusedReader: false };
 const client = await createClient();
 const { data: { user } } = await client.auth.getUser();
 if (!user) return { response: NextResponse.json({ error: "Sign in to manage this contract" }, { status: 401 }), refusedReader: false };
 const service = createServiceRoleClient();
 const result = await service.rpc("read_contract_management", { p_engagement_id: engagementId, p_actor_id: user.id });
 if (result.error) return { response: reportingError(result.error), refusedReader: contractReadRefusedReader(result.error) };
 return { user, client, service, state: result.data };
}
/** The date a command gives money as paid, when that date is being entered now. A date already saved is not checked again. */
function enteredPaymentDate(command: ContractCommand, state: ContractState): string | null {
 if (command.kind === "settlement") {
  const { eventId, kind, state: eventState, date } = command.content;
  const kept = state.closeout?.settlements.some(saved => saved.content.eventId === eventId && saved.content.date === date);
  return (kind === "payment" || kind === "refund") && eventState === "recorded" && !kept ? date : null;
 }
 if (command.kind !== "actual" || command.category !== "payment" || command.status === "excluded") return null;
 return state.actuals.some(saved => saved.entry_id === command.entryId && saved.command.entryDate === command.entryDate) ? null : command.entryDate;
}
/**
 * Refuse a payment dated after the workspace's day. The calendar is read with the service client, as the
 * contract page does, because a person with contract access may not be a workspace member.
 */
export async function refuseFuturePayment(service: NonNullable<Awaited<ReturnType<typeof contractAccess>>["service"]>, state: ContractState, commands: ContractCommand[]) {
 const dates = commands.flatMap(command => enteredPaymentDate(command, state) ?? []);
 if (!dates.length) return null;
 const today = await verifiedTodayInWorkspace(service, state.engagement.workspace_id);
 if (today === null) return NextResponse.json({ error: "Could not verify the workspace calendar. Check the time zone and try again." }, { status: 503 });
 return dates.some(date => date > today) ? NextResponse.json({ error: "The payment date is in the future on the workspace calendar." }, { status: 422 }) : null;
}
export async function saveContractCommand(request: NextRequest, engagementId: string, input: unknown) {
 const audit = createApiAuditLogger("invoicing.contract.command", request);
 const access = await contractAccess(engagementId);
 if (access.response) return access.response;
 if (readAssistantExecutionSource(request) !== "manual") return NextResponse.json({ error: "Contract management is not a registered Planner Agent action. Use the contract management page." }, { status: 403 });
 const command = contractCommandSchema.safeParse(input);
 if (!command.success) return NextResponse.json({ error: "Check required dates, source evidence, exact amounts and allocations", issues: command.error.issues }, { status: 400 });
 const dateOrderProblem = command.data.kind === "bill" ? invoiceDateOrderProblem(command.data) : null;
 if (dateOrderProblem) return NextResponse.json({ error: dateOrderProblem }, { status: 422 });
 const futurePayment = await refuseFuturePayment(access.service!, access.state as ContractState, [command.data]);
 if (futurePayment) return futurePayment;
 let normalized:unknown;
 try{normalized=await normalizeContractCommand(access.service!,engagementId,access.user!.id,command.data);}catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Contract calculation unavailable"},{status:400});}
 const result = await access.service!.rpc("record_contract_command", { p_engagement_id: engagementId, p_actor_id: access.user!.id, p_command: normalized });
 if (result.error) audit.warn("contract_command_refused", { engagementId, kind: command.data.kind, code: result.error.code });
 else audit.info("contract_command_saved", { engagementId, kind: command.data.kind, requestId: command.data.requestId });
 return result.error ? reportingError(result.error) : NextResponse.json(result.data, { headers: { "Cache-Control": "private, no-store" } });
}
