import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { awardTermsSchema, type AwardOccurrence, type AwardTerms } from "@/lib/grants/award-handoff";
import { awardTermsConflicts, readAwardTermsEntry, type AwardRecords } from "@/lib/grants/award-terms-entry";
import { awardTermsFixture, handoffId as id } from "./fixtures/grants/award-handoff";

const [report] = awardTermsFixture().occurrences;
const carried: AwardOccurrence = { ...report, disposition: "carry", priorOccurrenceId: id(21), fulfillmentStillApplies: true };
const records = (patch: Partial<AwardRecords> = {}): AwardRecords => ({
  award: { spending_status: "active" },
  obligations: [],
  occurrences: [{ id: id(21), requirement: report, milestone_id: null, submittal_status: "accepted", milestone_status: null }],
  invoices: [],
  ...patch,
});
const terms = (rows: AwardOccurrence[], patch: Partial<AwardTerms> = {}): AwardTerms => ({ ...awardTermsFixture(), occurrences: rows, ...patch });
const added = (patch: Partial<AwardOccurrence> = {}): AwardOccurrence => ({ ...report, conditionKey: "obligation", kind: "obligation", requirement: "Obligate the funds", ...patch });
const obligation = { id: id(40), title: "Obligate the funds", handoff_origin_revision_id: null as string | null };

describe("what a save of award terms would refuse, said at the review", () => {
  it.each<[string, AwardTerms, AwardRecords, Record<string, RegExp>]>([
    ["a closed award", terms([carried]), records({ award: { spending_status: "fully_spent" } }), { effective: /closed.*Reopen it/ }],
    ["a requirement left out", terms([]), records(), { occurrences: /also have "Report actual outputs"/ }],
    ["work already in the terms, added as new", terms([{ ...carried, disposition: "new" }]), records(), { "occurrences.0.disposition": /already in the terms in effect/ }],
    ["a changed code", terms([{ ...carried, occurrenceKey: "other" }]), records(), { "occurrences.0.occurrenceKey": /Keep "first"/ }],
    ["a replacement under the same codes", terms([{ ...carried, disposition: "replace" }]), records(), { "occurrences.0.occurrenceKey": /its own date code/ }],
    ["changed wording carried forward", terms([{ ...carried, citation: "Page 9" }]), records(), { "occurrences.0.disposition": /Choose "Reopen the prior requirement"/ }],
    ["a changed date carried forward", terms([{ ...carried, clock: { kind: "date_only", date: "2027-02-01" } }]), records(), { "occurrences.0.disposition": /Choose "Change the scheduled date"/ }],
    ["finished work given a new date", terms([{ ...carried, disposition: "reschedule", fulfillmentStillApplies: false }]), records(), { "occurrences.0.fulfillmentStillApplies": /already done/ }],
    ["a new obligation beside one entered earlier", terms([carried, added()]), records({ obligations: [obligation] }), { "occurrences.1.disposition": /Choose "Bring an existing obligation into the award conditions"/ }],
    ["a new obligation with no date yet", terms([carried, added({ clock: { kind: "unresolved_trigger", trigger: "Agreement" } })]), records({ obligations: [obligation] }), { "occurrences.1.disposition": /Bring an existing obligation/ }],
    ["a new obligation after one was withdrawn", terms([carried, added()]), records({ obligations: [{ ...obligation, handoff_origin_revision_id: id(11) }] }), { "occurrences.1.disposition": /It was withdrawn/ }],
    ["an invoice in another currency", terms([carried], { invoiceApplicability: [{ invoiceId: id(50), reason: "Same work" }] }), records({ invoices: [{ id: id(50), award_handoff_revision_id: id(11), currency_code: "CAD" }] }), { "invoiceApplicability.0.reason": /in USD/ }],
    ["an invoice no longer on the award", terms([carried], { invoiceApplicability: [{ invoiceId: id(50), reason: "Same work" }] }), records(), { invoiceApplicability: /no longer on this award/ }],
  ])("refuses %s", (_name, entered, standing, expected) => {
    const found = awardTermsConflicts(entered, standing);
    expect(Object.keys(found)).toEqual(Object.keys(expected));
    for (const [path, message] of Object.entries(expected)) expect(found[path]).toMatch(message);
    // Terms that are not in effect change no work, and the database takes them.
    expect(awardTermsConflicts({ ...entered, effective: false }, standing)).toEqual({});
  });

  it("sends a new obligation to the entry being withdrawn, which can be replaced", () => {
    const held = added({ clock: { kind: "date_only", date: "2027-01-15" } });
    const standing = records({
      obligations: [{ ...obligation, handoff_origin_revision_id: id(11) }],
      occurrences: [{ id: id(22), requirement: held, milestone_id: obligation.id, submittal_status: null, milestone_status: "scheduled" }],
    });
    const entered = terms([{ ...held, disposition: "withdraw", priorOccurrenceId: id(22) }, added({ occurrenceKey: "second" })]);
    expect(awardTermsConflicts(entered, standing)["occurrences.1.disposition"]).toMatch(/Remove this entry, and in entry 1 choose "Replace the prior requirement"/);
  });

  it.each<[string, AwardOccurrence]>([
    ["carried forward as it was", { ...carried, citation: ` ${report.citation} ` }],
    ["given a new date", { ...carried, disposition: "reschedule", clock: { kind: "date_only", date: "2027-02-01" } }],
    ["reopened with new wording", { ...carried, disposition: "reopen", requirement: "Report actual outcomes", fulfillmentStillApplies: false }],
    ["replaced under a new date code", { ...carried, disposition: "replace", occurrenceKey: "first-v2" }],
    ["withdrawn", { ...carried, disposition: "withdraw" }],
  ])("lets a requirement be %s", (_name, row) => {
    expect(readAwardTermsEntry(terms([row]), records()).ok).toBe(true);
  });

  it("refuses at the entry what the database refuses before the review", () => {
    const paths = (rows: AwardOccurrence[]) => (awardTermsSchema.safeParse(terms(rows)).error?.issues ?? []).map((issue) => issue.path.join("."));
    expect(paths([added(), added({ occurrenceKey: "second", distinctSourceIdentity: "Other clause" })])).toEqual(["occurrences.1.kind"]);
    expect(paths([report, { ...report, occurrenceKey: "again" }])).toEqual(["occurrences.1.distinctSourceIdentity"]);
    expect(paths([report, { ...report, occurrenceKey: "again", distinctSourceIdentity: "Clause 7" }])).toEqual([]);
  });

  // These checks restate the database's. A new refusal there needs its own sentence here.
  it("keeps up with the refusals in the save command", () => {
    const sql = readFileSync("supabase/migrations/20261024200100_award_handoff_command_aliases.sql", "utf8");
    const save = sql.slice(sql.indexOf("RAISE EXCEPTION 'Explicitly reopen the closed award"), sql.indexOf("UPDATE public.funding_awards SET"));
    expect(save.match(/RAISE EXCEPTION/g)).toHaveLength(15);
  });
});
