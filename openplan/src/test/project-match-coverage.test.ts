import { describe, expect, it, vi } from "vitest";
import { loadContributions, type Contribution, type ContributionRead } from "@/lib/grants/award-contributions";
import { buildProjectFundingProfileScan, buildProjectFundingSnapshot } from "@/lib/projects/funding";
import { loadMatchEvidence } from "@/lib/projects/match-coverage";
import { describeFundingSnapshot, parseStoredFundingSnapshot } from "@/lib/reports/catalog";
import { buildFundingPostureDriftItem } from "@/app/(app)/reports/[reportId]/_components/_funding-drift";

const profile = { funding_need_amount: 100000, local_match_need_amount: 50000 };
const award = { id: "a", awarded_amount: 100000, match_amount: 50000, match_posture: "unfunded" };
const entry: Contribution = {
  id: "one", award_id: "a", amount: "30000.00", received_amount: "20000.00", received_on: "2026-04-01",
  form: "in_kind", contributor: "District", status: "confirmed", currency_code: "USD", evidence: "Agreement",
  reference: null, reason: null, corrects: null, withdrawn: false, recorded_at: "2026-04-02T00:00:00.000Z",
};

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
    [[{ ...entry, status: "proposed", amount: "50000", received_amount: "0" }], 0, "No match committed"],
    [[entry, { ...entry, id: "cad", currency_code: "CAD" }], 30000, "Match gap"],
    [[{ ...entry, amount: "50000" }], 50000, "Match covered"],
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
    expect(q.select).toHaveBeenCalledWith("id, award_id, contributor, form, status, amount::text, received_amount::text, received_on, currency_code, reference, evidence, corrects, withdrawn, reason, recorded_at, funding_awards!inner(project_id)", { count: "exact" });
  });

  it("preserves corrections and withdrawals across pages and dates the last change", async () => {
    const q = query();
    const correction = { ...entry, id: "two", corrects: "one", amount: "50000" };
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
    expect(buildFundingPostureDriftItem(before, after, null)?.detail).toContain("Confirmed contributions $0.");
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
      .map((row, i) => ({ ...row, reference: i ? "A  1" : " a 1 " }));
    q.range.mockResolvedValue({ data, count: 3 });
    const read = await loadMatchEvidence(client(q), "workspace", new Map([["p", [award]], ["q", [{ ...award, id: "b" }]]]));
    expect(q.in).toHaveBeenCalledWith("funding_awards.project_id", ["p", "q"]);
    expect(q.range).toHaveBeenCalledTimes(2);
    expect(q.select).toHaveBeenLastCalledWith("id, award_id, contributor, reference, corrects, withdrawn, funding_awards!inner(project_id)", { count: "exact" });
    expect(snapshot(read)).toMatchObject({ committedMatchAmount: 0, repeatedMatchCount: 2, remainingMatchGap: 50000 });
    expect(lane(snapshot(read))?.detail).toContain("Repeated references excluded");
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
