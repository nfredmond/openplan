import { describe, expect, it, vi } from "vitest";
import { loadContributions, type Contribution, type ContributionRead } from "@/lib/grants/award-contributions";
import { buildProjectFundingProfileScan, buildProjectFundingSnapshot } from "@/lib/projects/funding";
import { loadMatchEvidence } from "@/lib/projects/match-coverage";
import { describeFundingSnapshot, parseStoredFundingSnapshot } from "@/lib/reports/catalog";
import { buildFundingPostureDriftItem } from "@/app/(app)/reports/[reportId]/_components/_funding-drift";

const profile = { funding_need_amount: 100000, local_match_need_amount: 50000 };
const award = { id: "a", awarded_amount: 100000, match_amount: 50000, match_posture: "unfunded" };
const entry = {
  workspace_id: "workspace", funding_awards: { id: "a", project_id: "project" },
  id: "one", award_id: "a", amount: "30000.00", received_amount: "20000.00", received_on: "2026-04-01",
  form: "in_kind", contributor: "District", status: "confirmed", currency_code: "USD", evidence: "Agreement",
  reference: null, reason: null, corrects: null, withdrawn: false, recorded_at: "2026-04-02T00:00:00.000Z",
} as const;

function query() {
  return { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), neq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn() };
}

const client = (q: ReturnType<typeof query>) => ({ from: vi.fn(() => q) }) as unknown as Parameters<typeof loadContributions>[0];
const snapshot = (contributions: ContributionRead) => buildProjectFundingSnapshot({ awards: [award], profile, contributions });
const lane = (summary: ReturnType<typeof snapshot>) => buildProjectFundingProfileScan({ summary }).lanes.find(row => row.id === "local_match");

describe("award requirements and confirmed contributions", () => {
  it.each([
    [[], 0, "No match committed"],
    [[{ ...entry, status: "proposed", amount: "50000", received_amount: "0", received_on: null }], 0, "No match committed"],
    [[entry, { ...entry, id: "cad", currency_code: "CAD" }], 30000, "Match gap"],
    [[{ ...entry, amount: "50000" }], 50000, "Review match status"],
    [[{ ...entry, amount: "49999.99" }], 49999.99, "Match gap"],
  ] as const)("checks the project and retained packet against %j", async (data, confirmed, statusLabel) => {
    const q = query();
    q.range.mockResolvedValue({ data, count: data.length });
    const current = snapshot(await loadContributions(client(q), "workspace", "project", ["a"]));
    const saved = parseStoredFundingSnapshot(JSON.parse(JSON.stringify({ sourceContext: { projectFundingSnapshot: current } })))!;
    for (const value of [current, saved]) {
      expect(value).toMatchObject({ status: "funded", recordedMatchRequirement: 50000, committedMatchAmount: confirmed,
        remainingMatchGap: confirmed === 49999.99 ? 0.01 : 50000 - confirmed });
      expect(lane(value)).toMatchObject({ statusLabel });
      expect(describeFundingSnapshot(value)?.detail).toContain("Required by awards $50,000.");
    }
    expect(award.match_posture).toBe("unfunded");
    expect(q.range).toHaveBeenCalledOnce();
    expect(q.select).toHaveBeenCalledWith("id, award_id, contributor, form, status, amount::text, received_amount::text, received_on, currency_code, reference, evidence, corrects, withdrawn, reason, recorded_at, workspace_id, funding_awards!inner(id, project_id)", { count: "exact" });
  });

  it.each([
    ["unfunded", "50000", 0], ["secured", "30000", 20000], ["partial", "50000", 0],
  ] as const)("retains the %s award separately and withholds closeout", (match_posture, amount, gap) => {
    const current = buildProjectFundingSnapshot({
      profile, awards: [{ ...award, match_posture, obligated_on: "2026-03-01" }],
      contributions: { histories: new Map([["a", { current: [{ ...entry, amount }], past: [], repeated: [] }]]) },
      invoices: [{ funding_award_id: "a", status: "paid", amount: 100000, retention_amount: 0, retention_percent: 0 }],
    });
    const saved = parseStoredFundingSnapshot(JSON.parse(JSON.stringify({ sourceContext: { projectFundingSnapshot: current } })))!;
    for (const summary of [current, saved]) {
      const scan = buildProjectFundingProfileScan({ summary, hasComparisonEvidence: true });
      expect(summary).toMatchObject({ committedMatchAmount: Number(amount), remainingMatchGap: gap, reimbursementStatus: "paid" });
      expect(lane(summary)?.detail.toLowerCase()).toContain("award match status " + match_posture);
      expect(lane(summary)?.detail).toContain("Review the difference");
      expect(lane(summary)?.status).not.toBe("ready");
      expect(scan.lanes.find(row => row.id === "closeout")).toMatchObject({ statusLabel: "Check match before closeout" });
      expect(scan.label).not.toBe("Nothing to fix");
    }
  });

  it.each([null, "", 0, "0.00"])("retains a known award deficit with project target %j", target => {
    const current = buildProjectFundingSnapshot({
      profile: { ...profile, local_match_need_amount: target }, awards: [award],
      contributions: { histories: new Map([["a", { current: [], past: [], repeated: [] }]]) },
    });
    const saved = parseStoredFundingSnapshot(JSON.parse(JSON.stringify({ sourceContext: { projectFundingSnapshot: current } })))!;
    for (const summary of [current, saved]) {
      const blank = target == null || target === "";
      expect(summary.localMatchNeedAmount).toBe(blank ? null : 0);
      expect(lane(summary)).toMatchObject({ amount: 50000, status: "blocked" });
      const detail = describeFundingSnapshot(summary)?.detail;
      expect(detail).toContain(blank ? "Project match target not recorded." : "Project match target $0.");
      expect(detail).toContain(blank ? "Award shortfall $50,000." : "Still needed $50,000.");
    }
  });

  it("keeps an unavailable saved ledger unassessed after access returns", () => {
    const before = buildProjectFundingSnapshot({ awards: [award], profile });
    const current = snapshot({ histories: new Map([["a", { current: [], past: [], repeated: [] }]]) });
    expect(lane(current)).toMatchObject({ status: "blocked", amount: 50000 });
    const result = buildFundingPostureDriftItem(before, current, null)!;
    expect(result.status).toBe("unassessed");
    expect(result.detail).toContain("Saved match contributions unavailable");
    expect(result.detail).toContain("Still needed $50,000.");
    const changed = buildFundingPostureDriftItem(before, { ...current, latestFundingRecordAt: "2026-04-03" }, null)!;
    expect(changed.status).toBe("updated");
    expect(changed.detail).toContain("Saved match contributions unavailable");
    expect(changed.detail).toContain("Funding source timing");
  });

  it.each([50000, 70000, null, 0])("preserves the minimum when one award lacks a requirement and the target is %j", target => {
    const current = buildProjectFundingSnapshot({
      profile: { ...profile, local_match_need_amount: target },
      awards: [award, { ...award, id: "b", match_amount: 0 }],
      contributions: { histories: new Map(["a", "b"].map(id => [id, { current: [], past: [], repeated: [] }])) },
    });
    const saved = parseStoredFundingSnapshot(JSON.parse(JSON.stringify({ sourceContext: { projectFundingSnapshot: current } })))!;
    const minimum = target === 70000 ? 70000 : 50000;
    for (const value of [current, saved]) {
      expect(lane(value)).toMatchObject({ status: "blocked", amount: minimum, amountLimit: "At least" });
      expect(lane(value)?.detail).toContain("Some awards lack a stated requirement.");
      expect(describeFundingSnapshot(value)?.detail).toContain("at least $" + minimum.toLocaleString("en-US"));
      expect(value.remainingMatchGap).toBeNull();
    }
  });

  it("discloses a retained award deficit without assigning a meaning to an old zero target", () => {
    const current = snapshot({ histories: new Map([["a", { current: [], past: [], repeated: [] }]]) });
    const legacy = { ...current, awardMatches: undefined, localMatchNeedAmount: 0 };
    expect(lane(legacy)).toMatchObject({ status: "blocked", amount: 50000 });
    const detail = describeFundingSnapshot(legacy)?.detail;
    expect(detail).toContain("Award shortfall $50,000.");
    expect(detail).not.toMatch(/Project match target|Match coverage unknown/);
    expect(describeFundingSnapshot({ ...legacy, remainingMatchGap: 0 })?.detail).toContain("Match coverage unknown.");
  });

  it("limits a legacy total to the minimum it proves and ignores an unavailable ledger", () => {
    const base = snapshot({ histories: new Map([["a", { current: [entry], past: [], repeated: [] }]]) });
    const legacy = { ...base, awardMatches: undefined, recordedMatchRequirement: 70000, matchLeftOut: true, remainingMatchGap: null };
    expect(lane(legacy)).toMatchObject({ amountLimit: "At least", amount: 40000, status: "attention" });
    expect(lane({ ...legacy, committedMatchAmount: null })).toMatchObject({ amount: null, status: "unknown" });
    expect(lane({ ...legacy, recordedMatchRequirement: undefined })).toMatchObject({ amount: null, status: "unknown" });
  });

  it("compares known pre-ledger targets even when a later invoice masks the profile edit", () => {
    const current = snapshot({ histories: new Map([["a", { current: [], past: [], repeated: [] }]]) });
    const old = { ...current, recordedMatchRequirement: undefined, awardMatches: undefined, latestFundingRecordAt: undefined,
      committedMatchAmount: 50000, remainingMatchGap: 0, latestSourceUpdatedAt: "2026-04-01" };
    const saved = parseStoredFundingSnapshot(JSON.parse(JSON.stringify({ sourceContext: { projectFundingSnapshot: old } })))!;
    const compare = (target: number | null, latest = "2026-04-01", previous = 50000) =>
      buildFundingPostureDriftItem({ ...saved, localMatchNeedAmount: previous },
        { ...current, localMatchNeedAmount: target, latestSourceUpdatedAt: latest, latestFundingRecordAt: latest }, null)!;
    for (const date of ["2026-04-01", "2026-04-02"]) {
      const changed = compare(80000, date);
      expect(changed.status).toBe("updated");
      expect(changed.detail).toContain("Project match target: $50,000 -> $80,000.");
      expect(changed.detail).toContain("Saved match contributions unverified");
      expect(changed.detail).not.toMatch(/Confirmed contributions \$50,000|Contribution history changed/);
    }
    expect(compare(null).detail).toContain("$50,000 -> Not recorded");
    expect(compare(0).detail).toContain("$50,000 -> $0");
    expect(compare(50000).status).toBe("unassessed");
    expect(compare(80000, "2026-04-01", 0).detail).toContain("Not recorded or $0 -> $80,000");
    for (const target of [null, 0]) {
      const ambiguous = compare(target, "2026-04-01", 0);
      expect(ambiguous.status).toBe("unassessed");
      expect(ambiguous.detail).not.toContain("Project match target: $0");
    }
  });

  it("does not turn newly readable history into a change in a legacy funding date", () => {
    const current = snapshot({ histories: new Map([["a", { current: [entry], past: [], repeated: [] }]]) });
    const saved = { ...current, latestFundingRecordAt: undefined, latestSourceUpdatedAt: "2026-03-15",
      committedMatchAmount: null, remainingMatchGap: null, latestContributionAt: null };
    const compare = (latestFundingRecordAt: string) =>
      buildFundingPostureDriftItem(saved, { ...current, latestFundingRecordAt }, null)!;
    expect(compare("2026-03-01").status).toBe("unassessed");
    expect(compare("2026-04-01").status).toBe("updated");
    expect(compare("2026-04-01").detail).toContain("Funding source timing");
  });

  it("reports verified target, award and timing changes when the ledger cannot be read", () => {
    const make = (target: number | null, required: number, updated_at: string, readable: boolean) =>
      buildProjectFundingSnapshot({ profile: { ...profile, local_match_need_amount: target },
        awards: [{ ...award, match_amount: required, updated_at }],
        contributions: readable ? { histories: new Map([["a", { current: [entry], past: [], repeated: [] }]]) } : undefined });
    const before = make(null, 50000, "2026-03-01", true);
    const compare = (target: number | null, required: number, date = "2026-03-01") =>
      buildFundingPostureDriftItem(before, make(target, required, date, false), null)!;
    expect(compare(null, 50000).status).toBe("unassessed");
    expect(compare(null, 50000, "2026-03-02").detail).toContain("Funding source timing");
    expect(compare(0, 50000).detail).toContain("Project match target $0.");
    const drift = compare(null, 80000);
    expect(drift.status).toBe("updated");
    expect(drift.detail).toContain("Required by awards $80,000.");
    expect(drift.detail).not.toMatch(/Confirmed contributions|Still needed|Contribution history changed/);
  });

  it("keeps the award status change when totals stay equal and the current ledger is unavailable", () => {
    const before = snapshot({ histories: new Map([["a", { current: [], past: [], repeated: [] }]]) });
    const current = buildProjectFundingSnapshot({ awards: [{ ...award, match_posture: "secured" }], profile });
    const drift = buildFundingPostureDriftItem(before, current, null);
    expect(drift?.detail).toMatch(/Award match status Unfunded.*Award match status Secured/);
    expect(drift?.detail).not.toMatch(/Confirmed contributions|Review the difference/);
  });

  it("preserves corrections and withdrawals across pages and dates the last change", async () => {
    const q = query();
    const correction = { ...entry, id: "two", corrects: "one", reason: "Updated value", amount: "50000" };
    const gone = { ...correction, id: "three", corrects: "two", withdrawn: true, recorded_at: "2026-04-03T00:00:00.000Z" };
    const read = async (newest: Contribution[]) => {
      const count = newest.length + 1;
      q.range.mockResolvedValueOnce({ data: newest, count }).mockResolvedValueOnce({ data: [entry], count });
      return snapshot(await loadContributions(client(q), "workspace", "project", ["a"]));
    };
    const before = await read([correction]);
    const after = await read([gone, correction]);
    expect(before.committedMatchAmount).toBe(50000);
    expect(after).toMatchObject({ committedMatchAmount: 0, remainingMatchGap: 50000, latestSourceUpdatedAt: gone.recorded_at });
    const drift = buildFundingPostureDriftItem(before, after, null);
    expect(drift?.detail).toContain("Confirmed contributions $0.");
    expect(drift?.detail).toContain("Contribution history changed.");
  });

  it("keeps each award shortfall even if the project target and sum of requirements are met", async () => {
    const q = query();
    q.range.mockResolvedValue({ data: [{ ...entry, amount: "100000" }], count: 1 });
    const awards = [award, { ...award, id: "b" }];
    const contributions = await loadContributions(client(q), "workspace", "project", ["a", "b"]);
    const result = buildProjectFundingSnapshot({ awards, profile, contributions });
    expect(result).toMatchObject({ recordedMatchRequirement: 100000, committedMatchAmount: 100000, remainingMatchGap: 50000 });
    expect(lane(result)).toMatchObject({ statusLabel: "Match gap", amount: 50000 });
    expect(buildProjectFundingSnapshot({ awards: [...awards, { ...award, id: "c", currency_code: "CAD" }], profile, contributions }))
      .toMatchObject({ committedMatchAmount: null, remainingMatchGap: null, recordedMatchRequirement: null });
  });

  it("reads projects together and excludes repeated references within and across projects", async () => {
    const q = query();
    const data = [entry, { ...entry, id: "two" }, { ...entry, id: "three", award_id: "b" }]
      .map((row, i) => ({ ...row, funding_awards: { id: row.award_id, project_id: i === 2 ? "q" : "p" }, reference: i ? "A  1" : " a 1 " }));
    q.range.mockResolvedValue({ data, count: 3 });
    const read = await loadMatchEvidence(client(q), "workspace", new Map([["p", [award]], ["q", [{ ...award, id: "b" }]]]));
    expect(q.in).toHaveBeenCalledWith("funding_awards.project_id", ["p", "q"]);
    expect(q.range).toHaveBeenCalledTimes(2);
    expect(q.select).toHaveBeenLastCalledWith("id, award_id, contributor, reference, corrects, withdrawn, workspace_id, funding_awards!inner(id, project_id)", { count: "exact" });
    expect(snapshot(read)).toMatchObject({ committedMatchAmount: 0, repeatedMatchCount: 2, remainingMatchGap: 50000 });
    expect(lane(snapshot(read))?.detail).toContain("Repeated references excluded");
  });

  it("rejects contradictory copies of the project's references on a workspace-wide read", async () => {
    const local = { ...entry, reference: "Letter" };
    const projects = new Map([["project", [award]], ["second", [{ ...award, id: "b" }]]]);
    for (const data of [[], [{ ...local, reference: null }], [{ ...local, id: "new" }],
      [{ ...local, award_id: "external", funding_awards: { id: "external", project_id: "third" } }]]) {
      const q = query();
      q.range.mockResolvedValueOnce({ data: [local], count: 1 }).mockResolvedValueOnce({ data, count: data.length });
      expect((await loadMatchEvidence(client(q), "workspace", projects)).histories).toBeNull();
    }
  });

  it("requires each contribution to identify its award and project within the requested batch", async () => {
    const projects = new Map<string, typeof award[]>(Array.from({ length: 101 }, (_, i) => ["p" + i, [{ ...award, id: "a" + i }]]));
    const parent = { id: "a100", project_id: "p100" };
    const read = async (funding_awards: unknown, wrongBatch = false, award_id = parent.id) => {
      const q = query();
      const data = [{ ...entry, award_id, funding_awards }];
      const found = { data, count: 1 }, empty = { data: [], count: 0 };
      q.range.mockResolvedValueOnce(wrongBatch ? found : empty).mockResolvedValueOnce(wrongBatch ? empty : found);
      return loadMatchEvidence(client(q), "workspace", projects);
    };
    for (const embed of [parent, [parent]]) {
      const result = await read(embed);
      expect(result.histories?.get("a100")?.current[0].amount).toBe("30000.00");
    }
    for (const embed of [null, undefined, [], [parent, parent], { ...parent, id: "a0" },
      { ...parent, project_id: "p0" }, { ...parent, project_id: "p99" }]) {
      expect((await read(embed)).histories, JSON.stringify(embed)).toBeNull();
    }
    expect((await read(parent, true)).histories).toBeNull();
    // Both projects are in the first batch, but a0 belongs only to p0.
    expect((await read({ id: "a0", project_id: "p1" }, true, "a0")).histories).toBeNull();
  });

  it("withholds match findings on failed, repeated or incomplete pages without losing the funding target", async () => {
    const q = query();
    q.range.mockResolvedValueOnce({ data: [entry], count: 2 }).mockResolvedValueOnce({ data: [], count: 2 })
      .mockResolvedValueOnce({ data: [entry, entry], count: 2 })
      .mockResolvedValueOnce({ data: null, error: { message: "denied" } });
    for (let i = 0; i < 3; i++) {
      const result = snapshot(await loadContributions(client(q), "workspace", "project", ["a"]));
      expect(result).toMatchObject({ status: "funded", recordedMatchRequirement: 50000, committedMatchAmount: null, remainingMatchGap: null });
      expect(lane(result)).toMatchObject({ statusLabel: "Match unverified", amount: null });
    }
  });
});
