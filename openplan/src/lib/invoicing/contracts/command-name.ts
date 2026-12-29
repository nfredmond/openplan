import { contractMoney } from "./money";
import type { ContractCommand } from "./schema";
import { cents, decimal, decimalText } from "@/lib/programs/work-program/reporting";
import { inWords } from "@/lib/text/words";

const names: Record<Exclude<ContractCommand["kind"], "actual" | "settlement">, string> = {
  access: "Contract access", accounting_import: "Accounting file", accounting_review: "Accounting check", apply_response: "Response applied", approve: "Baseline approval",
  approve_master_terms: "Master terms approval", baseline: "Baseline", bill: "Draft invoice", capacity: "Capacity", closeout: "Closeout", deliverable_event: "Deliverable decision",
  estimate: "Estimate of remaining work", forecast: "Forecast", master_terms: "Master terms", order_period: "Order period", rate: "Rate", received_invoice: "Received invoice",
  received_review: "Received invoice review", reopen: "Contract reopened", response: "Response", schedule: "Schedule", snapshot: "Snapshot", task_order: "Task order",
  work_review: "Work update review", work_update: "Work update",
};

/** The number or title a person would know the save by, and its amount. */
function details(command: ContractCommand, currency: string | null | undefined): (string | null | undefined)[] {
  const money = (amount: string | null | undefined, own = currency) => amount == null ? null : contractMoney(decimal.safeParse(amount).data ?? amount, own);
  const hours = (amount: string | null | undefined) => amount == null ? null : `${amount} hours`;
  switch (command.kind) {
    case "settlement": return [command.content.sourceKey, money(command.content.amount, command.content.currency)];
    case "actual": return [command.sourceKey, hours(command.hours), money(command.amount)];
    case "received_invoice": return [command.content.number, money(decimalText(command.content.lines.reduce((sum, line) => sum + cents(decimal.parse(line.amount)), BigInt(0))), command.content.currency)];
    case "baseline": return [command.content.title, money(command.content.fee, command.content.currency)];
    case "master_terms": return [money(command.ceiling, command.currency)];
    case "rate": return [command.hourlyRate && `${money(command.hourlyRate)} an hour`];
    case "estimate": return [hours(command.hours), money(command.cost)];
    case "work_review": return [money(command.remainingCost)];
    case "bill": return [command.invoiceNumber];
    case "accounting_import": return [command.filename];
    case "access": return [command.email];
    case "task_order": case "snapshot": case "closeout": return [command.title];
    default: return [];
  }
}

/** What a kept save will send, such as "Payment, WIRE-7, $40.00". A copy with parts missing is named by the parts it has. */
export function contractCommandName(command: ContractCommand, currency?: string | null): string {
  let name = "Contract save", rest: ReturnType<typeof details> = [];
  try {
    name = command.kind === "settlement" ? inWords(command.content.kind) : command.kind === "actual" ? inWords(command.category) : names[command.kind] ?? name;
    rest = details(command, currency);
  } catch { /* Read back from browser storage, so any part may be missing. */ }
  return [name, ...rest].filter(Boolean).join(", ");
}
