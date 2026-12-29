import { awardTermsSchema, type AwardTerms } from "@/lib/grants/award-handoff";
import { readTypedDecimal } from "@/lib/money/typed-amount";

/** One message for each box that cannot be saved, by the box's path. An empty message means the box is blank. */
export type EntryRefusals = Record<string, string>;
export type AwardTermsEntry = { ok: true; terms: AwardTerms } | { ok: false; refusals: EntryRefusals };

const CURRENCY = "Use the three-letter code of a currency with two decimal places, such as USD.";
const CODE = "Use letters, numbers, dots, dashes or underscores, with no spaces.";
const TOO_LARGE = "This amount is too large to record.";
const BOX_MESSAGES: Record<string, string> = {
  ceiling: TOO_LARGE,
  match: TOO_LARGE,
  amount: TOO_LARGE,
  code: CURRENCY,
  amountCurrencyCode: CURRENCY,
  conditionKey: CODE,
  occurrenceKey: CODE,
  date: "Enter a real calendar date.",
  calendarDate: "Enter a real calendar date.",
  value: "Give the date, time and UTC offset, such as 2027-01-15T17:00:00-05:00.",
};

const isBlank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && !value.trim());

/** Reads the terms as typed. An amount may have commas, and a currency code may be in small letters. */
export function readAwardTermsEntry(typed: AwardTerms): AwardTermsEntry {
  const refusals: EntryRefusals = {};
  const amount = (path: string, label: string, raw: string | number | null) => {
    const read = readTypedDecimal(String(raw ?? ""), label);
    if (read.ok) return read.value ?? "";
    refusals[path] = read.message;
    return raw ?? "";
  };
  const code = (raw: string) => raw.trim().toUpperCase();
  const terms: AwardTerms = {
    ...typed,
    ceiling: amount("ceiling", "award ceiling", typed.ceiling),
    match: amount("match", "required match", typed.match),
    currency: { ...typed.currency, code: code(typed.currency.code) },
    authorization: {
      ...typed.authorization,
      amount: amount("authorization.amount", "authorized amount", typed.authorization.amount) || null,
      amountCurrencyCode: code(typed.authorization.amountCurrencyCode ?? "") || null,
    },
    // With no notice chosen, its boxes are still on the page and still blank.
    sources: typed.sources.length ? typed.sources : [{ family: "kb_pdf", id: "", version: "", sourceDate: "", citation: "" }],
  };
  const parsed = awardTermsSchema.safeParse(terms);
  if (parsed.success && Object.keys(refusals).length === 0) return { ok: true, terms: parsed.data };
  for (const issue of parsed.success ? [] : parsed.error.issues) {
    // The currency as a whole is refused for the code typed.
    const at = issue.path.length === 1 && issue.path[0] === "currency" ? ["currency", "code"] : issue.path;
    const path = at.join(".");
    if (path in refusals) continue;
    const value = at.reduce<unknown>((part, key) => (part as Record<PropertyKey, unknown> | null | undefined)?.[key], terms);
    const known = BOX_MESSAGES[String(at.at(-1))];
    if (issue.code === "custom" && !known) refusals[path] = issue.message;
    else if (isBlank(value)) refusals[path] = "";
    else refusals[path] = known ?? (issue.code === "too_big" ? "Shorten this to 12,000 characters." : issue.message);
  }
  // The notice's own id and the choice of notice are one box on the page.
  if ("noticeSourceId" in refusals) delete refusals[`sources.${terms.sources.findIndex((source) => source.id === terms.noticeSourceId)}.id`];
  return { ok: false, refusals };
}
