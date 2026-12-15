import { describe, expect, it, vi } from "vitest";
import { readProjectSafety } from "@/app/(app)/projects/[projectId]/_components/_overview-reads";
import { SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION } from "@/lib/safety/crash-evidence";
import { loadProjectRtpSafetyEvidence } from "@/lib/rtp/safety-evidence";
import { createFakeSupabase } from "./helpers/fake-my-work-tables";

vi.mock("server-only", () => ({}));
// Run the real loader and check that invalid rows never reach it. The loader
// also rejects foreign or unfinished data, which can hide a missing scope check.
vi.mock("@/lib/rtp/safety-evidence", { spy: true });

const project = { workspace_id: "owner", id: "p1" };
const ready = {
  id: "completed", workspace_id: project.workspace_id, project_id: project.id,
  created_at: "2026-12-01T00:00:00.000001Z", status: "ready",
  source_label: "County crash file", source_id: "county", coverage_state: "switrs_legacy_local",
  attribution: "County", years_requested: [2025], severity_completeness: "kabco_full",
  crash_count: 10, geocoded_count: 8, stored_count: 8, truncated: false,
  min_lon: -122, min_lat: 39, max_lon: -121, max_lat: 40,
};
const failed = { ...ready, id: "failed", created_at: "2026-12-13T00:00:00Z", status: "failed", crash_count: 0, geocoded_count: 0 };
const table = "safety_crash_ingests";

function setup(rows: Record<string, unknown>[], alter?: Parameters<typeof createFakeSupabase>[2]) {
  vi.mocked(loadProjectRtpSafetyEvidence).mockClear();
  const db = createFakeSupabase({ [table]: rows }, {}, alter);
  const rpc = vi.fn().mockResolvedValue({ data: [], error: null });
  const client = { ...db.client, rpc } as unknown as Parameters<typeof readProjectSafety>[0];
  return { ...db, rpc, run: () => readProjectSafety(client, project) };
}

describe("The project's latest crash request and completed evidence", () => {
  it("finds the newest completed dataset behind eight later requests without borrowing another project", async () => {
    const db = setup([
      { ...ready, id: "outside", workspace_id: "other", created_at: "2026-12-30T00:00:00Z" },
      { ...ready, id: "neighbor", project_id: "p2", created_at: "2026-12-29T00:00:00Z" },
      { ...ready, id: "a-earlier-tie" }, ready,
      ...Array.from({ length: 8 }, (_, index) => ({ ...failed, id: `failed-${index}` })),
    ]);
    const result = await db.run();
    expect(result).toMatchObject({
      state: "readable", count: 10, latest: { id: "failed-7" },
      latestIssue: "The latest crash data request failed.",
      evidence: { ingestId: "completed", sourceLabel: "County crash file", reportedTotal: 10 },
      notice: "The latest crash data request failed. These records come from the last completed request.",
    });
    expect(loadProjectRtpSafetyEvidence).toHaveBeenCalledOnce();
    expect(db.selects[table]).toBe(`workspace_id, ${SAFETY_CRASH_EVIDENCE_INGEST_PROJECTION}, coverage_state`);
    expect(db.countSelects[table]).toBe("exact");
    expect(db.queries).toEqual([false, true].map((onlyReady) => ({
      table,
      ops: [
        { verb: "eq", args: ["workspace_id", "owner"] },
        { verb: "eq", args: ["project_id", "p1"] },
        ...(onlyReady ? [{ verb: "eq", args: ["status", "ready"] }] : []),
        { verb: "order", args: ["created_at", { ascending: false }] },
        { verb: "order", args: ["id", { ascending: false }] },
        { verb: "limit", args: [1, undefined] },
      ],
    })));
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith("safety_crash_evidence_counts", {
      p_workspace_id: "owner", p_ingest_ids: ["completed"],
    });
  });

  it("does not query again when the newest record is complete", async () => {
    const db = setup([ready, { ...ready, id: "older", created_at: "2025-10-01T00:00:00Z" }]);
    expect(await db.run()).toMatchObject({ count: 2, state: "readable", notice: null, evidence: { ingestId: ready.id } });
    expect(db.queries).toHaveLength(1);
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });

  it("only calls a verified empty list empty", async () => {
    const db = setup([]);
    expect(await db.run()).toEqual({ count: 0, latest: null, latestIssue: null, state: "readable", notice: null, evidence: null });
    expect(db.queries).toHaveLength(1);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it.each([
    ["pending", "waiting to start"], ["fetching", "still running"], ["failed", "request failed"], ["no_coverage", "no source coverage"],
  ])("explains %s without reporting zero crashes or an empty list", async (status, reason) => {
    const db = setup([{ ...failed, status }]);
    const result = await db.run();
    expect(result).toMatchObject({ count: 1, state: "readable", evidence: null });
    expect(result.notice).toContain(reason);
    expect(result.notice).toContain("Crash totals are unknown");
    expect(db.rpc).not.toHaveBeenCalled();
    expect(db.queries).toHaveLength(1);
  });

  it("finds no completed requests across a longer, readable history", async () => {
    const db = setup([failed, { ...failed, id: "older" }]);
    expect(await db.run()).toMatchObject({ count: 2, state: "readable", evidence: null, notice: expect.stringContaining("No completed crash data") });
    expect(db.queries).toHaveLength(2);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it.each([
    "foreign workspace", "foreign project", "empty id", "wrong status", "invalid time", "invalid count", "missing source",
    "absent total", "missing row", "extra row", "error with data", "thrown read", "impossible mapping",
  ])("withholds evidence for %s", async (fault) => {
    const db = setup([ready], (result) => {
      const row = { ...ready };
      switch (fault) {
        case "foreign workspace": row.workspace_id = "foreign"; break;
        case "foreign project": row.project_id = "foreign"; break;
        case "empty id": row.id = " "; break;
        case "wrong status": row.status = "unknown"; break;
        case "invalid time": row.created_at = "no timestamp"; break;
        case "invalid count": row.crash_count = -1; break;
        case "missing source": row.source_label = ""; break;
        case "absent total": return { ...result, count: null };
        case "missing row": return { ...result, data: [] };
        case "extra row": return { ...result, data: [row, row] };
        case "error with data": return { ...result, error: { message: "internal sentinel" } };
        case "thrown read": throw new Error("internal sentinel");
        case "impossible mapping": row.geocoded_count = 11; break;
      }
      return { ...result, data: [row] };
    });
    const result = await db.run();
    expect(result).toMatchObject({ count: null, state: "unavailable", latest: null, evidence: null });
    expect(result.notice).toMatch(/could not be verified/);
    expect(JSON.stringify(result)).not.toContain("internal sentinel");
    expect(loadProjectRtpSafetyEvidence).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("does not show a different project's pending request when no earlier evidence is available", async () => {
    const db = setup([failed], (result) => ({
      ...result, data: [{ ...failed, project_id: "other", status: "pending" }],
    }));
    const result = await db.run();
    expect(result).toMatchObject({ count: null, state: "unavailable", latest: null, latestIssue: null });
    expect(result.notice).not.toContain("waiting to start");
    expect(loadProjectRtpSafetyEvidence).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it.each(["read error", "truncated", "same id", "same count", "wrong status", "foreign", "newer", "higher id"])(
    "refuses a contradictory second read with %s", async (fault) => {
      let query = 0;
      const current = { ...failed, created_at: "2026-12-01T00:00:00.000002Z" };
      const db = setup([current, ready], (result) => {
        if (++query === 1) return result;
        const row = { ...ready };
        switch (fault) {
          case "read error": throw new Error("internal sentinel");
          case "truncated": return { ...result, data: [] };
          case "same id": row.id = current.id; break;
          case "same count": return { ...result, count: 2 };
          case "wrong status": row.status = "failed"; break;
          case "foreign": row.workspace_id = "neighbor"; break;
          case "newer": row.created_at = "2026-12-01T00:00:00.000003Z"; break;
          case "higher id": row.created_at = current.created_at; row.id = "later"; break;
        }
        return { ...result, data: [row] };
      });
      expect(await db.run()).toMatchObject({ count: null, state: "unavailable", latest: null, evidence: null });
      expect(query).toBe(2);
      expect(loadProjectRtpSafetyEvidence).not.toHaveBeenCalled();
      expect(db.rpc).not.toHaveBeenCalled();
    }
  );

  it("distinguishes a missing table from no linked crash history", async () => {
    const db = setup([], () => ({ error: { message: 'relation "safety_crash_ingests" does not exist' }, data: null }));
    const result = await db.run();
    expect(result).toMatchObject({ count: null, state: "pending", evidence: null });
    expect(result.notice).toContain("setup is pending");
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("keeps grouped count errors distinct from a history without collisions", async () => {
    const db = setup([ready]);
    db.rpc.mockResolvedValueOnce({ error: { message: "sentinel" }, data: null });
    const item = await db.run();
    expect(item.evidence).toMatchObject({ ingestId: "completed", reportedTotal: 10, countedTotal: null, fatalCount: null });
    expect(JSON.stringify(item)).not.toContain("sentinel");
    db.rpc.mockRejectedValueOnce(new Error("sentinel"));
    expect(await db.run()).toMatchObject({ state: "unavailable", count: null, evidence: null });
  });
});
