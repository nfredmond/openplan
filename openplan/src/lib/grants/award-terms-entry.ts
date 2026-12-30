import { awardTermsSchema, dispositionLabels, type AwardOccurrence, type AwardTerms } from "@/lib/grants/award-handoff";
import { readTypedDecimal } from "@/lib/money/typed-amount";

/** One message for each box that cannot be saved, by the box's path. An empty message means the box is blank. */
export type EntryRefusals = Record<string, string>;
export type AwardTermsEntry = { ok: true; terms: AwardTerms } | { ok: false; refusals: EntryRefusals };

const CURRENCY = "Use the three-letter code of a currency with two decimal places, such as USD.";
const CODE = "Use letters, numbers, dots, dashes or underscores, with no spaces.";
const TOO_LARGE = "This amount is too large to save.";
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

/** The award's own records, as its terms page reads them. */
export type AwardRecords = {
  award: { spending_status?: string | null };
  /** Every obligation on the award. One with no origin was entered before the award had terms here. */
  obligations: Array<{ id: string; title: string; handoff_origin_revision_id: string | null }>;
  occurrences: Array<{ id: string; requirement: AwardOccurrence; milestone_id: string | null; submittal_status: string | null; milestone_status: string | null }>;
  invoices: Array<{ id: string; award_handoff_revision_id: string | null; currency_code: string | null }>;
};

/**
 * What the database will refuse when these terms are saved, by the box to change.
 * It makes the same checks at the save, in award_handoff_command, but not at the review.
 */
export function awardTermsConflicts(terms: AwardTerms, records: AwardRecords): EntryRefusals {
  const refusals: EntryRefusals = {};
  if (!terms.effective) return refusals;
  const choose = (disposition: AwardOccurrence["disposition"]) => `Choose "${dispositionLabels[disposition]}"`;
  if (records.award.spending_status === "fully_spent") refusals.effective = "This award is closed. Reopen it before changing the terms in effect.";
  const left = records.occurrences.filter((now) => !terms.occurrences.some((row) => row.priorOccurrenceId === now.id));
  if (left.length) refusals.occurrences = `The terms in effect also have "${left[0].requirement.requirement}". Reload the page to start from them.`;
  const obligation = records.obligations[0];
  terms.occurrences.forEach((row, index) => {
    const refuse = (field: keyof AwardOccurrence, message: string) => { refusals[`occurrences.${index}.${field}`] ??= message; };
    const prior = records.occurrences.find((now) => now.id === row.priorOccurrenceId);
    const was = prior?.requirement;
    const same = (field: keyof AwardOccurrence) => String(row[field]).trim() === String(was?.[field]);
    const sameClock = () => JSON.stringify(Object.entries(row.clock).sort()) === JSON.stringify(Object.entries(was!.clock).sort());
    if (row.priorOccurrenceId && !prior) refuse("disposition", "The terms in effect changed. Reload the page to start from them.");
    if (was && row.disposition === "new") refuse("disposition", "This entry is already in the terms in effect. Choose what to do with it, and add new work as its own entry.");
    if (was && ["carry", "reschedule", "reopen", "withdraw"].includes(row.disposition)) {
      for (const field of ["conditionKey", "occurrenceKey"] as const) if (!same(field)) refuse(field, `Keep "${was[field]}", the code this entry was saved with.`);
    }
    if (was && row.disposition === "replace" && same("conditionKey") && same("occurrenceKey")) refuse("occurrenceKey", "Give the replacement its own date code.");
    if (was && ["carry", "reschedule"].includes(row.disposition)) {
      if (!(["requirement", "responsibleParty", "citation", "kind", "distinctSourceIdentity"] as const).every(same)) {
        refuse("disposition", `This entry no longer matches the terms in effect. ${choose("reopen")}, or "${dispositionLabels.replace}" with a new date code.`);
      } else if (row.disposition === "carry" && !sameClock()) refuse("disposition", `The due date changed. ${choose("reschedule")}.`);
      if (row.disposition === "reschedule" && !row.fulfillmentStillApplies && ["submitted", "accepted", "complete"].includes(prior!.submittal_status ?? prior!.milestone_status ?? "")) {
        refuse("fulfillmentStillApplies", `This work is already done. Tick this to keep it, or choose "${dispositionLabels.reopen}".`);
      }
    }
    if (row.disposition === "adopt_legacy" && row.legacyObligationId && !records.obligations.some((o) => o.id === row.legacyObligationId && !o.handoff_origin_revision_id)) {
      refuse("legacyObligationId", "This obligation is no longer available. Reload the page and select it again.");
    }
    if (row.kind !== "obligation" || !obligation) return;
    const existing = `This award already has the obligation "${obligation.title}".`;
    if (row.disposition === "new") {
      const holder = terms.occurrences.findIndex((other) => records.occurrences.some((now) => now.id === other.priorOccurrenceId && now.milestone_id === obligation.id));
      // Beside an entry that keeps the obligation, the terms themselves already refuse a second one.
      if (holder >= 0 && terms.occurrences[holder].disposition !== "withdraw") return;
      refuse("disposition", !obligation.handoff_origin_revision_id ? `${existing} ${choose("adopt_legacy")} and select it.`
        : holder >= 0 ? `${existing} Remove this entry, and in entry ${holder + 1} choose "${dispositionLabels.replace}".`
          : `${existing} It was withdrawn, and a new one cannot be added here. Remove this entry and track the date on the project.`);
    } else if (["carry", "reschedule"].includes(row.disposition) && row.clock.kind !== "unresolved_trigger" && prior && !prior.milestone_id) {
      refuse("disposition", `${existing} ${choose("reopen")} to give this entry its own date.`);
    }
  });
  // An invoice is marked by its reason, the one box it has.
  terms.invoiceApplicability.forEach(({ invoiceId }, index) => {
    const invoice = records.invoices.find((row) => row.id === invoiceId);
    // An invoice no longer on the award has no box, so this is said for the whole list.
    if (!invoice) refusals.invoiceApplicability = "An invoice these terms cover is no longer on this award. Reload the page to start without it.";
    else if (!invoice.award_handoff_revision_id || invoice.currency_code !== terms.currency.code) {
      refusals[`invoiceApplicability.${index}.reason`] = `These terms are in ${terms.currency.code || "another currency"}, so they cannot cover this invoice. Clear its box.`;
    }
  });
  return refusals;
}

/** Refusals as sentences for where the boxes are not on screen. */
export function refusalSentences(refusals: EntryRefusals): string {
  return Object.entries(refusals).map(([path, message]) => {
    const [list, index] = path.split(".");
    return list === "occurrences" && index ? `Entry ${Number(index) + 1}: ${message}` : message;
  }).join(" ");
}

/** Reads the terms as typed. An amount may have commas, and a currency code may be in small letters. */
export function readAwardTermsEntry(typed: AwardTerms, records?: AwardRecords | null): AwardTermsEntry {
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
  const conflicts = records ? awardTermsConflicts(terms, records) : {};
  if (parsed.success && Object.keys({ ...refusals, ...conflicts }).length === 0) return { ok: true, terms: parsed.data };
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
  return { ok: false, refusals: { ...conflicts, ...refusals } };
}
