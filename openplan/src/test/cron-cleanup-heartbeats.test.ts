import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { GET as photos } from "@/app/api/cron/sweep-engagement-photos/route";
import { GET as ingests } from "@/app/api/cron/reap-gtfs-ingests/route";

const run = vi.fn();
const upsert = vi.fn(async () => ({ error: null }));
vi.mock("@/lib/gtfs/persist", () => ({ reapAbandonedGtfsIngests: () => run() }));
vi.mock("@/lib/engagement/photo-sweep", () => ({ sweepUnattachedEngagementPhotos: () => run() }));
vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => ({ from: (table: string) => {
    expect(table).toBe("cron_job_heartbeats");
    return { upsert };
  } }),
}));

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it.each([
  ["sweep-engagement-photos", photos],
  ["reap-gtfs-ingests", ingests],
] as const)("records only successful %s runs", async (name, handler) => {
  vi.stubEnv("CRON_SECRET", "fixture");
  const request = new NextRequest(`http://localhost/api/cron/${name}`, { headers: { authorization: "Bearer fixture" } });
  run.mockRejectedValueOnce(new Error("failed")).mockResolvedValueOnce({ scanned: 0, reaped: [] });
  expect((await handler(request)).status).toBe(500);
  expect(upsert).not.toHaveBeenCalled();
  expect((await handler(request)).status).toBe(200);
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ job_name: name }), { onConflict: "job_name" });
});
