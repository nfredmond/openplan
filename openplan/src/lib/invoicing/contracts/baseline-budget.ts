import { cents, decimal, decimalText } from "@/lib/programs/work-program/reporting";
import { contractMoney } from "./money";
import type { ContractBaseline } from "./schema";

const NAMES = {
 fee: { of: "Task fees", total: "the approved fee" },
 cost: { of: "Task costs", total: "the internal cost budget" },
 hours: { of: "Task hours", total: "the budget hours" },
} as const;

/** An amount in cents, null when it is not set, undefined when what is typed cannot be read yet. */
function read(value: string | null | undefined): bigint | null | undefined {
 if (value == null) return null;
 const parsed = decimal.safeParse(value);
 return parsed.success ? cents(parsed.data) : undefined;
}

/**
 * Where the task and staff amounts do not add up to the budget above them, as sentences. The database
 * decides at approval (`validate_contract_budget`); this is the same rule, told before then with the amount.
 */
export function budgetGaps(baseline: ContractBaseline): string[] {
 const gaps: string[] = [];
 function compare(parts: (string | null)[], limit: string | null, mustMatch: boolean, metric: keyof typeof NAMES, of: string, total: string) {
  const whole = read(limit), amounts = parts.map(read);
  if (whole == null || amounts.includes(undefined)) return;
  const difference = amounts.reduce<bigint>((sum, amount) => sum + (amount ?? BigInt(0)), BigInt(0)) - whole;
  if (!difference || (difference < BigInt(0) && (!mustMatch || amounts.includes(null)))) return;
  const size = decimalText(difference).replace(/^-/, "");
  gaps.push(`${of} are ${metric === "hours" ? size.replace(/\.00$/, "") : contractMoney(size, baseline.currency)} ${difference < BigInt(0) ? "less" : "more"} than ${total}.`);
 }
 if (!baseline.tasks.length) return gaps;
 for (const metric of ["fee", "cost", "hours"] as const) compare(baseline.tasks.map(task => task[metric]), baseline[metric], true, metric, NAMES[metric].of, NAMES[metric].total);
 // Staff amounts may stay below their task, never above it.
 for (const task of baseline.tasks) for (const metric of ["cost", "hours"] as const) compare(task.staff.map(person => person[metric]), task[metric], false, metric, `Staff ${metric === "cost" ? "costs" : metric}`, `the task allows on ${task.title.trim() || "an unnamed task"}`);
 return gaps;
}

/** What stops this proposal from being approved and what to do about it, or null when it adds up. */
export function budgetProblem(baseline: ContractBaseline): string | null {
 const gaps = budgetGaps(baseline);
 return gaps.length ? `${gaps.join(" ")} Change these amounts, save a new proposal, then approve it.` : null;
}
