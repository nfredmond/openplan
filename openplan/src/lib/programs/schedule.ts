import { z } from "zod";
import { isUuid } from "@/lib/uuid";
import { escapeCsvField } from "@/lib/export/csv";
import { moneyCents } from "@/lib/money/optional-amount";
import { readTypedDecimal } from "@/lib/money/typed-amount";

// JSONB cannot store NUL or unpaired surrogates. PostgreSQL counts Unicode
// characters, while JavaScript string length counts UTF-16 code units.
const storable = (value: string) => !value.includes("\0") && !/[\ud800-\udfff]/u.test(value);
const field = (max: number) => z.string().min(1).refine(storable, "Remove unsupported characters.")
  .refine(value => value.length <= max || (value.length <= 2 * max && [...value].length <= max), `Use up to ${max} characters.`);
const text = field(500).refine(value => !!value.trim(), "Enter a name or reference.");
const name = field(200).regex(/^\S+(?: \S+)*$/, "Use single spaces between words.");
const yearLabel = field(200).refine(value => value.trim() === value, "Remove spaces around the year name.");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date.");
const limit = z.object({
  fund: name, year: yearLabel, amount: z.string().regex(/^\d{1,10}(?:\.\d{1,2})?$/, "Enter dollars and cents."),
}).strict();
const line = limit.extend({ project: text, projectId: z.string().refine(isUuid).nullish(), phase: name });
const content = z.object({
  years: z.array(z.object({ label: yearLabel, start: day, end: day }).strict()).min(1).max(30),
  lines: z.array(line), limits: z.array(limit),
}).strict();
const decision = { decisionBody: text, decisionReference: text, decisionDay: day };
export const scheduleCommand = z.object({
  workspaceId: z.string().refine(isUuid), expected: z.number().int().nonnegative().max(2147483647), requestId: z.string().uuid(),
  entry: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("opening"), content, sourceNote: text, ...decision }).strict(),
    z.object({ kind: z.literal("draft"), content, sourceNote: text.optional() }).strict(),
    z.object({ kind: z.literal("correction"), content, sourceNote: text.nullish(), reason: text, ...decision }).strict(),
    z.object({ kind: z.literal("adopted"), ...decision }).strict(),
    z.object({ kind: z.literal("discarded") }).strict(),
  ]),
}).strict();
export type ScheduleCommand = z.infer<typeof scheduleCommand>;
export type Schedule = z.infer<typeof content>;
export type ScheduleLine = Schedule["lines"][number];
export const scheduleTitles = {
  opening: "Opening schedule", correction: "Recording correction", adopted: "Adopted amendment",
  draft: "Draft amendment", discarded: "Discarded draft",
} as const;
const edition = z.object({
  revision: z.number().int().positive(), kind: z.enum(["opening","draft","adopted","correction","discarded"]),
  based_on: z.number().nullable(), content_json: content, source_note: z.string().nullable(),
  decision_body: z.string().nullable(), decision_day: day.nullable(), decision_reference: z.string().nullable(),
  reason: z.string().nullable(), recorded_at: z.string(),
});
export type Edition = z.infer<typeof edition>;
export const scheduleRead = z.object({
  latest: z.number().int().nonnegative(), current: edition.nullable(), selected: edition.nullable(),
});
export type ScheduleRead = z.infer<typeof scheduleRead>;

// Amounts remain strings through typing, review and the database call.
export function scheduleAmount(raw: string) {
  const parsed = readTypedDecimal(raw, "amount");
  if (!parsed.ok) throw new Error(parsed.message);
  if (!parsed.value || parsed.value.split(".")[0].length > 10) throw new Error("Enter an amount below $10 billion.");
  return parsed.value;
}

export function dollars(value: bigint) {
  const digits = String(value < 0 ? -value : value).padStart(3, "0");
  return (value < 0 ? "-" : "") + digits.slice(0, -2) + "." + digits.slice(-2);
}

type Balance = {
  fund: string; year: string; before: bigint; after: bigint; limit: bigint | null;
};

// Include discontinued lines and unused limits. Only a stated limit in the
// later edition can establish what is still available.
export function scheduleBalances(before: Schedule | undefined, after: Schedule) {
  const rows = new Map<string, Balance>();
  function row({ fund, year }: Schedule["limits"][number]) {
    const key = JSON.stringify([fund, year]);
    if (!rows.has(key)) rows.set(key, { fund, year, before: BigInt(0), after: BigInt(0), limit: null });
    return rows.get(key)!;
  }
  for (const item of before?.lines ?? []) row(item).before += moneyCents(item.amount);
  for (const item of before?.limits ?? []) row(item);
  for (const item of after.lines) row(item).after += moneyCents(item.amount);
  for (const item of after.limits) {
    const balance = row(item);
    if (balance.limit !== null) throw new Error("Give just one limit for each fund and year.");
    balance.limit = moneyCents(item.amount);
  }
  const periods = new Map(after.years.map(y => [y.label, y]));
  const changed = new Map<string, { from: Schedule["years"][number]; to: Schedule["years"][number] }>();
  for (const from of before?.years ?? []) {
    const to = periods.get(from.label);
    if (to && (from.start !== to.start || from.end !== to.end)) changed.set(from.label, { from, to });
  }
  return [...rows.values()].map(item => ({
    datesChanged: changed.get(item.year),
    ...item, change: item.after - item.before,
    available: item.limit === null ? null : item.limit - item.after,
  })).sort((a,b) => a.fund.localeCompare(b.fund) || a.year.localeCompare(b.year, "en", { numeric: true }));
}

export function scheduleCsv(before: Schedule | undefined, after: Schedule) {
  const dates = (schedule: Schedule | undefined, year: string) => {
    const match = schedule?.years.find(y => y.label === year);
    return [match?.start ?? "", match?.end ?? ""];
  };
  return ["Fund,Year,Before start,Before end,After start,After end,Before,Change,After,Limit,Available,Calendar",
    ...scheduleBalances(before, after).map(row => [
      ...[row.fund, row.year, ...dates(before, row.year), ...dates(after, row.year)].map(escapeCsvField),
      ...(before ? [dollars(row.before), dollars(row.change)] : ["", ""]),
      ...[row.after, row.limit, row.available].map(value => value === null ? "Unknown" : dollars(value)),
      row.datesChanged ? "Dates changed" : "",
    ].join(",")),
  ].join("\r\n") + "\r\n";
}

export function scheduleLinesCsv(schedule: Schedule) {
  return ["Project,Phase,Fund,Year,Amount", ...schedule.lines.map(item =>
    [item.project, item.phase, item.fund, item.year, item.amount].map(escapeCsvField).join(","),
  )].join("\r\n") + "\r\n";
}

export type ImportRow = { row: number; fields: string[]; error: string } | { row: number; fields: string[]; line: ScheduleLine };

// JSONB text adds a space after each colon and separating comma. Count
// structure separately so punctuation inside a project name stays literal.
function scheduleBytes(schedule: Schedule) {
  let spaces = 0;
  const json = JSON.stringify(schedule, (key, value) => {
    if (value && typeof value === "object") {
      const array = Array.isArray(value);
      const count = array ? value.length : Object.values(value).filter(v => v !== undefined).length;
      spaces += Math.max(0, count - 1) + (array ? 0 : count);
    }
    if (key === "amount") {
      try { return scheduleAmount(value); } catch { return value; }
    }
    return value;
  });
  return new TextEncoder().encode(json).length + spaces;
}

export async function reviewScheduleCsv(csv: string, schedule: Schedule): Promise<ImportRow[]> {
  const { parse } = await import("csv-parse/browser/esm/sync");
  const delimiter = csv.split(/\r?\n/,1)[0].includes(";") ? ";" : ",";
  const fields = ["project","phase","fund","year","amount"];
  let records: string[][];
  try {
    records = parse(csv, { bom: true, delimiter, relax_column_count: true });
  } catch (error) {
    throw new Error(`Check the CSV quotes near line ${(error as { lines?: number }).lines ?? 1}.`);
  }
  const header = records.shift()?.map(field => field.trim().toLowerCase());
  if (header?.length !== fields.length || !fields.every(field => header.includes(field))) {
    throw new Error("Use the columns Project, Phase, Fund, Year and Amount.");
  }
  if (!records.length) throw new Error("Add project rows below the headings.");
  const funds = new Map([...schedule.lines, ...schedule.limits].map(item => [item.fund.toLowerCase(), item.fund]));
  const phases = new Map(schedule.lines.map(item => [item.phase.toLowerCase(), item.phase]));
  const review: ImportRow[] = records.map((record, index) => {
    const row = index + 2;
    const values = fields.map(field => record[header.indexOf(field)]?.trim() ?? "");
    try {
      if (record.length !== fields.length) throw new Error("Use five columns.");
      const [project, phase, fund, year, amount] = values;
      if (!values.every(storable)) throw new Error("Remove unsupported characters from this row.");
      if (!text.safeParse(project).success) throw new Error("Enter a project of up to 500 characters.");
      if (!name.safeParse(fund).success || !name.safeParse(phase).success) throw new Error("Check the fund and phase names and spacing.");
      if (!yearLabel.safeParse(year).success || !schedule.years.some(item => item.label === year)) throw new Error("Use a year listed above.");
      for (const [names, value] of [[funds, fund], [phases, phase]] as const) {
        const previous = names.get(value.toLowerCase());
        if (previous && value !== previous) throw new Error(`Use the spelling “${previous}”.`);
      }
      const item = { project, phase, fund, year, amount: scheduleAmount(amount), projectId: null };
      funds.set(fund.toLowerCase(), fund);
      phases.set(phase.toLowerCase(), phase);
      return { row, fields: values, line: item };
    } catch (error) {
      return { row, fields: record, error: (error as Error).message };
    }
  });
  const lines = [...schedule.lines, ...review.flatMap(row => "line" in row ? [row.line] : [])];
  if (scheduleBytes({ ...schedule, lines }) > 2_000_000) {
    throw new Error("The combined schedule exceeds 2 MB. Import fewer rows or shorten project names.");
  }
  return review;
}
