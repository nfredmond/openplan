import { hasUniqueKeys } from "@/lib/supabase/paged-read";
import { z } from "zod";
import { roundCurrencyAmount } from "@/lib/invoicing/invoice-records";
import { moneyCents, moneyFromCents, type ExactMoneyAmount } from "@/lib/money/optional-amount";
import { groupByCurrency } from "@/lib/money/currency-mix";
import { DEFAULT_MONEY_CURRENCY, formatMoney, isSupportedCurrency } from "@/lib/money/format";
import { isFundingAwardMatchZeroOrBlank } from "@/lib/programs/catalog";

// Preview and apply share this deliberate UTF-8 JSON transport limit. Never truncate review data.
export const AWARD_HANDOFF_BODY_LIMIT = 2 * 1024 * 1024;
export function serializeHandoffApply(review: { reviewed: Record<string, unknown>; reviewHash: string }): string {
  const body = JSON.stringify({ operation: "apply", reviewed: review.reviewed, reviewHash: review.reviewHash });
  if (new TextEncoder().encode(body).byteLength > AWARD_HANDOFF_BODY_LIMIT) throw new Error("The application and award terms together are too large to save. The limit is 2 MB, and nothing was saved.");
  return body;
}

export const AWARD_HANDOFF_MIGRATION = "20261018000003_award_condition_handoff";
export const HANDOFF_AWARD_SELECT = "id, workspace_id, project_id, funding_opportunity_id, title, awarded_amount, match_amount, currency_code, latest_handoff_revision_id, current_handoff_revision_id, has_source_backed_issuance, spending_status";
const text = z.string().trim().min(1).max(12000);
const id = z.string().uuid();
export const exactAmountSchema = z.union([z.number(), z.string()]).superRefine((value, ctx) => {
  try { storageMoney(value, "award"); } catch (error) { ctx.addIssue({ code: "custom", message: String(error) }); }
});

/** Validate the storage column independently. Never round money into range. */
export function storageMoney(value: ExactMoneyAmount, kind: "award" | "invoice"): ExactMoneyAmount {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value))) throw new Error("Enter a nonnegative amount with at most two decimal places");
  const cents = moneyCents(value);
  if (cents > BigInt(kind === "award" ? "99999999999999" : "999999999999")) throw new Error(`${kind} amount exceeds its storage range`);
  return moneyFromCents(cents);
}

// A currency descriptor confirms cent precision explicitly. Geography supplies no currency.
export const currencySchema = z.object({ code: z.string().regex(/^[A-Z]{3}$/), minorUnits: z.literal(2), source: text }).strict().refine((c)=>{try{return new Intl.NumberFormat("en",{style:"currency",currency:c.code}).resolvedOptions().maximumFractionDigits===2;}catch{return false;}},"This currency requires unsupported precision; no rounding or exchange is available");
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const date = new Date(`${s}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === s;
}, "Invalid calendar date");
export const awardClockSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("date_only"), date: dateOnly }).strict(),
  z.object({ kind: z.literal("instant"), value: z.string().datetime({ offset: true }), sourceZone: text, calendarDate: dateOnly, calendarDateBasis: text }).strict(),
  z.object({ kind: z.literal("unresolved_trigger"), trigger: text }).strict(),
]);
const sourceSchema = z.object({ family: z.enum(["kb_pdf", "application_pdf"]), id, version: text, sourceDate: text, citation: text }).strict();
export const occurrenceSchema = z.object({
  conditionKey: z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/), occurrenceKey: z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/),
  requirement: text, responsibleParty: text, citation: text,
  kind: z.enum(["report", "obligation", "expenditure"]), clock: awardClockSchema,
  disposition: z.enum(["new", "carry", "reschedule", "replace", "reopen", "withdraw", "adopt_legacy"]),
  legacyObligationId: id.nullable().default(null),
  priorOccurrenceId: id.nullable(), reason: text, distinctSourceIdentity: text,
  fulfillmentStillApplies: z.boolean(),
}).strict();
export const awardTermsSchema = z.object({
  ceiling: exactAmountSchema, match: exactAmountSchema, currency: currencySchema,
  issued: z.literal(true), issuanceDisposition:z.object({state:z.enum(["issued","rescinded","corrected"]),evidence:text,priorRevisionId:id.nullable()}).strict(), recipient: text, funder: text, scope: text, differences: text, commitments: text,
  applicability: text, submissionReceipt: text, scheduleCoverage: text,
  acceptance: z.enum(["not_recorded", "pending", "accepted", "declined"]), acceptanceEvidence: text, acceptanceSourceId:id.nullable(),
  authorization: z.object({ state: z.enum(["not_recorded", "not_authorized", "authorized"]), amount: exactAmountSchema.nullable(), amountCurrencyCode:z.string().regex(/^[A-Z]{3}$/).nullable(), unknownReason: text, sourceId:id.nullable(), authority: text, scope: text, period: text, evidence: text }).strict(),
  effective: z.boolean(), effectiveEvidence: text, sources: z.array(sourceSchema).min(1).max(40), noticeSourceId: id,
  occurrences: z.array(occurrenceSchema).max(200),
  invoiceApplicability: z.array(z.object({ invoiceId: id, reason: text })).max(500),
}).strict().superRefine((terms, ctx) => {
  if (!terms.sources.some((source) => source.id === terms.noticeSourceId && source.family === "kb_pdf")) ctx.addIssue({ code: "custom", path: ["noticeSourceId"], message: "Select the award notice PDF." });
  const sourced=(sourceId:string|null)=>terms.sources.some((s)=>s.id===sourceId);
  const actual=(value:string)=>value.trim().length>0 && !/not recorded|unresolved|unknown/i.test(value);
  // Each issue carries the path of the box it is about, so the form can say it there.
  if (terms.issuanceDisposition.state !== "issued" && !terms.issuanceDisposition.priorRevisionId) {
    ctx.addIssue({ code: "custom", path: ["issuanceDisposition", "priorRevisionId"], message: "Select the version that was corrected or rescinded." });
  }
  if (["accepted", "declined"].includes(terms.acceptance)) {
    if (!sourced(terms.acceptanceSourceId)) ctx.addIssue({ code: "custom", path: ["acceptanceSourceId"], message: "Select the document showing the acceptance or decline." });
    if (!actual(terms.acceptanceEvidence)) ctx.addIssue({ code: "custom", path: ["acceptanceEvidence"], message: "Cite the acceptance or decline in that document." });
  }
  if (terms.authorization.state !== "not_recorded" || terms.authorization.amount !== null) {
    if (!sourced(terms.authorization.sourceId)) ctx.addIssue({ code: "custom", path: ["authorization", "sourceId"], message: "Select the document showing the spending authorization." });
    for (const field of ["authority", "scope", "period", "evidence"] as const) {
      if (!actual(terms.authorization[field])) ctx.addIssue({ code: "custom", path: ["authorization", field], message: "Fill this in from the document showing the spending authorization." });
    }
  }
  if(terms.authorization.amount!==null && (!terms.authorization.amountCurrencyCode || !currencySchema.safeParse({code:terms.authorization.amountCurrencyCode,minorUnits:2,source:terms.authorization.evidence}).success))ctx.addIssue({code:"custom",path:["authorization","amountCurrencyCode"],message:"Enter the currency of the authorized amount, such as USD."});
  terms.sources.forEach((source, index) => {
    if (terms.sources.findIndex((other) => other.family === source.family && other.id === source.id) !== index) ctx.addIssue({ code: "custom", path: ["sources", index, "id"], message: "This PDF is already selected above." });
  });
  const keys = new Set<string>();
  // The database compares the wording and date as stored, so key order is all that is set aside here.
  const dated = (o: typeof terms.occurrences[number]) => JSON.stringify([o.requirement, ...Object.entries(o.clock).sort()]);
  const obligation = terms.occurrences.findIndex((o) => o.kind === "obligation" && o.disposition !== "withdraw");
  for (const [index, occurrence] of terms.occurrences.entries()) {
    const refuse = (field: keyof typeof occurrence, message: string) => ctx.addIssue({ code: "custom", path: ["occurrences", index, field], message });
    const key = `${occurrence.conditionKey}/${occurrence.occurrenceKey}`;
    if (keys.has(key)) refuse("occurrenceKey", "Another entry for this requirement has the same date code.");
    keys.add(key);
    if (terms.occurrences.slice(0, index).some((other) => dated(other) === dated(occurrence) && other.distinctSourceIdentity === occurrence.distinctSourceIdentity)) {
      refuse("distinctSourceIdentity", "Another entry has this requirement and date. Say what sets this one apart.");
    }
    if (occurrence.kind === "obligation" && occurrence.disposition !== "withdraw" && index !== obligation) {
      refuse("kind", `Entry ${obligation + 1} is already the obligation, and an award can have only one.`);
    }
    if (occurrence.disposition === "adopt_legacy") {
      if (occurrence.kind !== "obligation") refuse("kind", "Only an obligation can be brought in from an existing obligation.");
      if (!occurrence.legacyObligationId) refuse("legacyObligationId", "Select the existing obligation.");
      if (occurrence.priorOccurrenceId) refuse("disposition", "This entry already comes from the current terms, so it cannot be brought in again.");
      if (!occurrence.fulfillmentStillApplies) refuse("fulfillmentStillApplies", "Tick this to keep the work already done on the existing obligation.");
    } else if (occurrence.legacyObligationId) refuse("disposition", "An existing obligation is selected. Choose to bring it into the award conditions.");
    if (!["new", "adopt_legacy"].includes(occurrence.disposition) && !occurrence.priorOccurrenceId) refuse("disposition", "This entry has no earlier requirement to change. Choose to add a new one.");
  }
});
export type AwardTerms = z.infer<typeof awardTermsSchema>;
export type AwardOccurrence = z.infer<typeof occurrenceSchema>;
/** What an entry does to the terms in effect, as the form and the saved terms name it. */
export const dispositionLabels: Record<AwardOccurrence["disposition"], string> = {
  new: "Add a new requirement",
  carry: "Carry the prior requirement forward",
  reschedule: "Change the scheduled date",
  replace: "Replace the prior requirement",
  reopen: "Reopen the prior requirement",
  withdraw: "Withdraw the prior requirement",
  adopt_legacy: "Bring an existing obligation into the award conditions",
};
export const handoffRequestSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("preview"), opportunityId: id, requestKey: id, terms: awardTermsSchema }).strict(),
  z.object({ operation: z.literal("apply"), reviewed: z.record(z.string(), z.unknown()), reviewHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
]);

/**
 * Add this to every award read whose money is totalled or whose status is shown.
 * An award's row keeps its ceiling after the funder rescinds it, and only its
 * current terms say so.
 */
export const CURRENT_TERMS_SELECT =
  "current_terms:funding_award_handoff_revisions!funding_awards_current_handoff_revision_id_id_project_id_w_fkey(state:terms->issuanceDisposition->>state)";

/** Keep the award terms and the distinction between an unstated and a zero match in every funding snapshot. */
export const FUNDING_AWARD_COLUMNS =
  `id, awarded_amount, match_amount, match_posture, risk_flag, obligation_due_at, obligated_on, updated_at, created_at, latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance, spending_status, closure_basis, closure_released_amount, closed_at, reopened_at, funding_opportunity_id, ${CURRENT_TERMS_SELECT}`;
type CurrentTermsRead = { state: string | null };

export type ComparableAward = {
  id?: string; current_handoff_revision_id?: string | null; latest_handoff_revision_id?: string | null;
  currency_code?: string | null; awarded_amount?: ExactMoneyAmount | null; match_amount?: ExactMoneyAmount | null;
  /** Undefined when the read did not ask for it. Its zero is then taken as recorded. */
  match_posture?: string | null;
  current_terms?: CurrentTermsRead | CurrentTermsRead[] | null;
  spending_status?: string | null; closure_basis?: string | null; closure_released_amount?: ExactMoneyAmount | null;
};

/** In cents, what closing the award gave back to the funder. That part of its ceiling is no longer committed. Zero while it is open. */
export function awardReleasedCents(
  award: Pick<ComparableAward, "awarded_amount" | "spending_status" | "closure_basis" | "closure_released_amount">
): bigint {
  if (award.spending_status !== "fully_spent" || award.closure_basis !== "reconciled_with_balance") return BigInt(0);
  try {
    const [released, ceiling] = [moneyCents(award.closure_released_amount), moneyCents(award.awarded_amount)];
    return released <= BigInt(0) ? BigInt(0) : released < ceiling ? released : ceiling;
  } catch { return BigInt(0); }
}
/** Those releases added within each currency, for `releasedAtCloseoutText`. */
export function releasedByCurrency(awards: ReadonlyArray<Parameters<typeof awardReleasedCents>[0] & Parameters<typeof awardMoneyCurrency>[0]>): NonNullable<ComparableFunding["released"]> {
  return groupByCurrency(awards.filter((award) => awardReleasedCents(award) > BigInt(0)), awardMoneyCurrency).flatMap(({ currency, rows }) =>
    currency ? { currency, amount: moneyFromCents(rows.reduce((sum, award) => sum + awardReleasedCents(award), BigInt(0))) } : []);
}
/** What to say beside a total that a release made smaller, or null when none did. */
export function releasedAtCloseoutText(facts: { released?: ComparableFunding["released"]; committedReleasedAmount?: number | null }): string | null {
  const released = facts.released ?? (facts.committedReleasedAmount ? [{ amount: facts.committedReleasedAmount, currency: DEFAULT_MONEY_CURRENCY }] : []);
  return released.length ? `${released.map(({ amount, currency }) => formatMoney(amount, { precision: "cents", currency })).join(" and ")} released at closeout` : null;
}
/** The same words in brackets, to follow a total in a sentence. */
export function releasedAtCloseoutAside(facts: Parameters<typeof releasedAtCloseoutText>[0]): string {
  const text = releasedAtCloseoutText(facts);
  return text ? ` (${text})` : "";
}

/**
 * A match left blank is stored as zero. It is a real zero only when no match is
 * required, or when current terms state it, as on the deadline sheet.
 */
function matchZeroOrBlank(award: ComparableAward): boolean {
  return !award.current_handoff_revision_id && award.match_posture !== undefined
    && isFundingAwardMatchZeroOrBlank(award.match_amount, award.match_posture);
}
/** The awards a match total cannot speak for, or null when it covers them all. */
export function matchLeftOutText(awards: readonly ComparableAward[]): string | null {
  const count = awards.filter((award) => !awardLeftOutReason(award) && matchZeroOrBlank(award)).length;
  return count ? `${count} award${count === 1 ? "" : "s"} left out of match: zero or not entered.` : null;
}
/** A match total, or NaN when no award in it states a match. */
export function statedMatchTotal(awards: readonly ComparableAward[], total: number): number {
  return awards.length > 0 && awards.every(matchZeroOrBlank) ? Number.NaN : total;
}

/** What an award's current terms say of it, or "unread" when it has current terms and they did not arrive. */
export function awardIssuance(award: Pick<ComparableAward, "current_handoff_revision_id" | "current_terms">): "standing" | "rescinded" | "unread" {
  if (!award.current_handoff_revision_id || award.current_terms === undefined) return "standing";
  const terms = Array.isArray(award.current_terms) ? award.current_terms[0] : award.current_terms;
  if (!terms?.state) return "unread";
  return terms.state === "rescinded" ? "rescinded" : "standing";
}
export function isRescindedAward(award: Pick<ComparableAward, "current_handoff_revision_id" | "current_terms">): boolean {
  return awardIssuance(award) === "rescinded";
}

export const RESCINDED_AWARD_REQUEST_MESSAGE = "The funder rescinded this award, so no request can be added to it.";
/** Why a request may not be put on this award, or null when it may. Read the award with `CURRENT_TERMS_SELECT`. */
export function requestOnAwardRefusal(award: Pick<ComparableAward, "current_handoff_revision_id" | "current_terms">): { status: number; error: string } | null {
  const issuance = awardIssuance(award);
  if (issuance === "rescinded") return { status: 409, error: RESCINDED_AWARD_REQUEST_MESSAGE };
  if (issuance === "unread") return { status: 503, error: "The award's current terms could not be read, so the request was not added to it. Try again." };
  return null;
}

/**
 * The currency an award's money may be added in, or null when it may not be
 * added. An award with no current terms uses the register's dollars, and a
 * saved notice not yet in effect does not change that. One with current terms
 * needs a currency of its own.
 */
export function awardMoneyCurrency(award: Pick<ComparableAward, "current_handoff_revision_id" | "currency_code">): string | null {
  if (!award.current_handoff_revision_id && !award.currency_code) return DEFAULT_MONEY_CURRENCY;
  return award.current_handoff_revision_id && isSupportedCurrency(award.currency_code) ? award.currency_code! : null;
}

/** Only an award without terms or a separately recorded currency uses the register's implicit dollars. */
export function isOrdinaryUsdAward(award: ComparableAward) {
  return award.latest_handoff_revision_id == null && award.current_handoff_revision_id == null && award.currency_code == null;
}

export type AwardsLeftOut = { reason: string; count: number };
/** `match` is null when no award in the currency states one. */
export type AwardMoneyTotal = { currency: string; ceiling: ExactMoneyAmount; match: ExactMoneyAmount | null };
export type ComparableFunding = {
  state: "exact" | "unassessed"; amountMeaning: "recorded_award_ceiling" | "committed_after_release"; currency: string | null;
  ceiling: ExactMoneyAmount | null; match: ExactMoneyAmount | null; reasons: string[];
  versions: Array<{ awardId: string; revisionId: string }>;
  /** One total for each currency, when the awards do not all share one total or some state no match. */
  totals?: AwardMoneyTotal[];
  /** The awards in none of the totals. Absent when every award is counted. */
  leftOut?: AwardsLeftOut[];
  /** What closeouts took off the ceilings. Absent when none did. */
  released?: Array<{ amount: ExactMoneyAmount; currency: string }>;
};

export const CURRENCIES_NOT_ADDED = "Totals in different currencies are not added together.";
const RESCINDED = "rescinded by the funder";
export function countLeftOut(reasons: readonly string[]): AwardsLeftOut[] {
  return [...new Set(reasons)].map((reason) => ({ reason, count: reasons.filter((item) => item === reason).length }));
}
/** "1 award left out: rescinded by the funder." */
export function awardsLeftOutText({ reason, count }: AwardsLeftOut, noun: "award" | "request" = "award"): string {
  return `${count} ${noun}${count === 1 ? "" : "s"} left out: ${reason}.`;
}
/** Why an award's money is in no total, or null when it is counted. */
export function awardLeftOutReason(award: ComparableAward): string | null {
  const issuance = awardIssuance(award);
  if (issuance === "rescinded") return RESCINDED;
  if (issuance === "unread") return "award terms could not be read";
  if (!awardMoneyCurrency(award)) return "no currency in current award terms";
  return null;
}

/**
 * Award ceilings and match, added only within one currency. An award whose
 * money cannot be added is counted and named with its reason, and never blanks
 * the others. `ceiling` and `match` are set only when one total covers every
 * standing award; otherwise `totals` holds what could be added. A match that is
 * zero or was left blank is in no match total, and does not hold back the ceiling.
 * An amount released at closeout is off its award's ceiling.
 */
export function comparableAwardFunding(awards: ComparableAward[]): ComparableFunding {
  const skipped: string[] = [];
  const counted: Array<{ currency: string; ceiling: bigint; match: bigint | null }> = [];
  const versions: ComparableFunding["versions"] = [];
  for (const award of awards) {
    const reason = awardLeftOutReason(award);
    if (reason) { skipped.push(reason); continue; }
    try {
      counted.push({
        currency: awardMoneyCurrency(award)!,
        ceiling: moneyCents(storageMoney(award.awarded_amount!, "award")) - awardReleasedCents(award),
        match: matchZeroOrBlank(award) ? null : moneyCents(storageMoney(award.match_amount!, "award")),
      });
      if (award.id && award.current_handoff_revision_id) versions.push({ awardId: award.id, revisionId: award.current_handoff_revision_id });
    } catch { skipped.push("amount missing or not valid"); }
  }
  const leftOut = countLeftOut(skipped);
  // With every award rescinded, what stands is zero, not unknown.
  const rescinded = awards.find(isRescindedAward);
  if (rescinded && counted.length === 0 && leftOut.length === 1) {
    counted.push({ currency: awardMoneyCurrency(rescinded) ?? DEFAULT_MONEY_CURRENCY, ceiling: BigInt(0), match: BigInt(0) });
  }
  const totals = groupByCurrency(counted, (award) => award.currency).map(({ currency, rows }) => {
    const matches = rows.flatMap((row) => row.match ?? []);
    return {
      currency: currency!,
      ceiling: moneyFromCents(rows.reduce((sum, row) => sum + row.ceiling, BigInt(0))),
      match: matches.length ? moneyFromCents(matches.reduce((sum, match) => sum + match, BigInt(0))) : null,
    };
  });
  const released = releasedByCurrency(awards.filter((award) => !awardLeftOutReason(award)));
  const releasedText = releasedAtCloseoutText({ released });
  const matchLeftOut = matchLeftOutText(awards);
  const only = totals.length === 1 ? totals[0] : null;
  const exact = only !== null && leftOut.every((item) => item.reason === RESCINDED);
  const reasons = [
    ...(totals.length > 1 ? [CURRENCIES_NOT_ADDED] : []),
    ...(awards.length === 0 ? ["No awards are recorded."] : []),
    ...leftOut.map((item) => awardsLeftOutText(item)),
    ...(releasedText ? [`${releasedText}.`] : []),
    ...(matchLeftOut ? [matchLeftOut] : []),
  ];
  return {
    state: exact ? "exact" : "unassessed", amountMeaning: released.length ? "committed_after_release" : "recorded_award_ceiling", currency: only?.currency ?? null,
    ceiling: exact ? only.ceiling : null, match: exact && !matchLeftOut ? only.match : null, reasons, versions,
    ...(exact && !matchLeftOut ? {} : { totals }), ...(leftOut.length ? { leftOut } : {}), ...(released.length ? { released } : {}),
  };
}

/** Keep retention and net exact, with each NUMERIC(12,2) bound checked separately. */
export function exactInvoiceAmounts(amount: ExactMoneyAmount, percent: ExactMoneyAmount) {
  const gross = moneyCents(storageMoney(amount, "invoice")); const basisPoints = moneyCents(percent);
  if (basisPoints < BigInt(0) || basisPoints > BigInt(10000)) throw new Error("Invalid retention percentage");
  const retention = (gross * basisPoints + BigInt(5000)) / BigInt(10000);
  return { amount: storageMoney(amount, "invoice"), retentionAmount: storageMoney(moneyFromCents(retention), "invoice"), netAmount: storageMoney(moneyFromCents(gross - retention), "invoice") };
}

export type ManagedInvoice = {
  request_receipts?: import("@/lib/invoicing/invoice-records").RequestReceipt[];
  invoice_number?: string | null; invoice_date?: string | null; due_date?: string | null; paid_date?: string | null;
  rejection_reason?: string | null; resubmits_invoice_id?: string | null;
  id?: string | null; funding_award_id?: string | null; award_handoff_revision_id?: string | null;
  handoff_applicable_revision_id?: string | null; currency_code?: string | null;
  status?: string | null; amount?: ExactMoneyAmount | null; retention_amount?: ExactMoneyAmount | null; net_amount?: ExactMoneyAmount | null;
};
export type ManagedInvoiceTotals = { state: "exact" | "unassessed"; currency: string | null; reasons: string[]; grossClaimed: ExactMoneyAmount | null; paid: ExactMoneyAmount | null; outstanding: ExactMoneyAmount | null; draft: ExactMoneyAmount | null; rejected: ExactMoneyAmount | null; retentionHeld: ExactMoneyAmount | null; retentionPending: ExactMoneyAmount | null; rows: ManagedInvoice[] };
/** The original terms still apply, or a reviewed amendment explicitly carried the invoice forward. */
export function invoiceUsesAwardTerms(row: ManagedInvoice, award: Pick<ComparableAward, "current_handoff_revision_id">): boolean {
  const current = award.current_handoff_revision_id;
  return Boolean(current && row.award_handoff_revision_id &&
    (row.award_handoff_revision_id === current || row.handoff_applicable_revision_id === current));
}

export function managedInvoiceTotals(rows: ManagedInvoice[], award?: ComparableAward): ManagedInvoiceTotals {
  const currencies = new Set<string>(); const reasons: string[] = [];
  let claimed = BigInt(0), paid = BigInt(0), outstanding = BigInt(0), draft = BigInt(0), rejected = BigInt(0), held = BigInt(0), pending = BigInt(0);
  if (award && (!award.id || !award.current_handoff_revision_id)) {
    reasons.push("Current award terms are unavailable. Invoice totals are unassessed.");
  }
  for (const row of rows) {
    if (!row.currency_code || !row.award_handoff_revision_id) reasons.push("Unbound or unknown-currency invoice coverage remains unassessed");
    else currencies.add(row.currency_code);
    if (award && (row.funding_award_id !== award.id || row.currency_code !== award.currency_code || !invoiceUsesAwardTerms(row, award))) reasons.push("Invoice applicability to current award terms is unresolved");
    try {
      const gross = moneyCents(storageMoney(row.amount!, "invoice")); const retention = moneyCents(storageMoney(row.retention_amount!, "invoice")); const net = moneyCents(storageMoney(row.net_amount!, "invoice"));
      if (gross - retention !== net) throw new Error("Invoice gross/retention/net disagree");
      const isClaimed = ['internal_review','submitted','approved_for_payment','paid'].includes(row.status ?? '');
      if (!isClaimed && row.status !== "draft" && row.status !== "rejected") {
        reasons.push("An invoice status is missing or unrecognized. Check the register before using totals.");
      }
      if (isClaimed) claimed += gross;
      if (row.status === 'paid') { paid += net; held += retention; }
      else if (isClaimed) { outstanding += net; pending += retention; }
      if (row.status === 'draft') draft += net;
      if (row.status === 'rejected') rejected += gross;
    } catch { reasons.push("Invalid or unavailable invoice money"); }
  }
  if (award?.currency_code) currencies.add(award.currency_code);
  if (currencies.size !== 1) reasons.push("One comparable invoice currency is not established");
  const exact = (v: bigint) => reasons.length ? null : moneyFromCents(v);
  return { state: reasons.length ? 'unassessed' : 'exact', currency: currencies.size === 1 ? [...currencies][0] : null, reasons: [...new Set(reasons)], grossClaimed:exact(claimed),paid:exact(paid),outstanding:exact(outstanding),draft:exact(draft),rejected:exact(rejected),retentionHeld:exact(held),retentionPending:exact(pending),rows };
}

/** A serialized funding snapshot uses null deliberately, never JSON's NaN coercion. */
export function assessedFundingNumber(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}
export function sumAssessedFunding(values: Array<number | null | undefined>): number | null {
  return values.some((v)=>v===null || v===undefined || !Number.isFinite(v)) ? null : values.reduce<number>((sum,v)=>roundCurrencyAmount(sum+v!),0);
}
/** The totals that could be made, for a snapshot saved before or after they were kept apart. */
export function comparableFundingTotals(facts: ComparableFunding, field: "ceiling" | "match"): Array<{ amount: ExactMoneyAmount; currency: string }> {
  if (facts.totals) return facts.totals.flatMap((total) => total[field] === null ? [] : [{ amount: total[field], currency: total.currency }]);
  const amount = facts[field];
  return facts.state === "exact" && amount !== null && facts.currency ? [{ amount, currency: facts.currency }] : [];
}
export function comparableFundingText(facts: ComparableFunding, field: "ceiling" | "match" = "ceiling"): string {
  const totals = comparableFundingTotals(facts, field).map(({ amount, currency }) => `${amount} ${currency}`);
  // A snapshot saved earlier holds reasons with no closing period.
  if (totals.length === 0) return `Unassessed: ${facts.reasons.map((reason) => reason.replace(/\.$/, "")).join("; ") || "Comparable currency and terms are not established"}`;
  // Retained snapshots also store match-only omissions in their reasons, separate from excluded awards.
  const qualification = field === "ceiling" ? releasedAtCloseoutText(facts)
    : facts.reasons.find(reason => /^\d+ awards? left out of match\b/.test(reason))?.replace(/\.$/, "");
  return [totals.join(" and "), ...(qualification ? [qualification] : []), ...(facts.leftOut ?? []).map((item) => `${item.count} left out, ${item.reason}`)].join("; ");
}
/** What a printed document says where a comparable snapshot's `reason` tells staff which screen to use. */
export const COMPARISON_BASIS_NOT_ESTABLISHED = "The target currency and cost basis are not established.";
export function comparableFundingDisclosure(facts: ComparableFunding): string {
  return `${facts.released ? "Committed" : "Recorded award ceilings"} ${comparableFundingText(facts)}; match ${comparableFundingText(facts,'match')}. Terms ${facts.versions.map((v)=>`${v.awardId}/${v.revisionId}`).join(', ')}. Target coverage and spending authorization remain unassessed.`;
}
export function readComparableFunding(value: unknown): ComparableFunding | undefined {
  const parsed=z.object({state:z.enum(['exact','unassessed']),amountMeaning:z.enum(['recorded_award_ceiling','committed_after_release']),currency:z.string().regex(/^[A-Z]{3}$/).nullable(),ceiling:z.union([z.number(),z.string()]).nullable(),match:z.union([z.number(),z.string()]).nullable(),reasons:z.array(z.string()),versions:z.array(z.object({awardId:id,revisionId:id})),
    totals:z.array(z.object({currency:z.string().regex(/^[A-Z]{3}$/),ceiling:z.union([z.number(),z.string()]),match:z.union([z.number(),z.string()]).nullable()})).optional(),
    leftOut:z.array(z.object({reason:z.string(),count:z.number()})).optional(),
    released:z.array(z.object({amount:z.union([z.number(),z.string()]),currency:z.string().regex(/^[A-Z]{3}$/)})).optional()}).safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

type FundingRead = { data: unknown; error?: unknown; count?: unknown };

function completeFundingRead(read: FundingRead, uniqueBy?: string) {
  return !read.error && Array.isArray(read.data) && read.count === read.data.length
    && (!uniqueBy || hasUniqueKeys(read.data, uniqueBy));
}

/** Surface incomplete financial reads in the existing read-failure logs. */
export function checkedFundingRead<T extends FundingRead>(read: T | null | undefined, uniqueBy?: string) {
  if (read?.error) return { ...read, data: null };
  if (read && completeFundingRead(read, uniqueBy)) return read;
  return {
    data: null,
    count: null,
    error: { message: "The financial records are incomplete. Check the full register before using totals." },
  };
}

/** Refuse finite Data API truncation before a financial snapshot becomes an artifact. */
export function assertCompleteFundingRead(...reads: FundingRead[]): void {
  for (const read of reads) if (!completeFundingRead(read)) throw new Error("Complete funding currency/version source sets are unavailable. No partial financial snapshot is accepted.");
}
