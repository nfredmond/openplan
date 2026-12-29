// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeGtfsHumanCommand, readGtfsAdoptionReview } from "@/lib/gtfs/managed-human-command";
import { cancelGtfsRequest } from "@/lib/gtfs/managed-request-cancellation";
import { managedGtfsHumanDirectory } from "@/lib/gtfs/managed-human-route";
import { POST as cancel } from "@/app/api/gtfs/submissions/[requestId]/cancel/route";
import { GET as review } from "@/app/api/gtfs/versions/[versionId]/review/route";
import { POST as adopt } from "@/app/api/gtfs/versions/[versionId]/adopt/route";
import { createRecordingSupabase, equalityFilters } from "./helpers/fake-supabase-query-recorder";
import { readGtfsClientReview } from "@/lib/gtfs/managed-progress";
import { GTFS_ROUTE_FREQUENCY_COLUMNS } from "@/lib/gtfs/route-frequency-table";
import { toPosixPath } from "./helpers/posix-path";
const id = (n: number) => `e5000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const mocks = vi.hoisted(() => ({ user: "e5000000-0000-4000-8000-000000000002" as string | null, role: "member" as string | null, membershipError: null as { message: string } | null, projections: [] as string[], filters: [] as [string, string][], service: { rpc: vi.fn(), from: vi.fn() } }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user ? { id: mocks.user } : null } }) }, from: () => {
 const query = { select: (value: string) => { mocks.projections.push(value); return query; }, eq: (field: string, value: string) => { mocks.filters.push([field, value]); return query; }, maybeSingle: async () => ({ data: mocks.role === null ? null : { role: mocks.role }, error: mocks.membershipError }) }; return query;
} }), createServiceRoleClient: () => mocks.service }));
vi.mock("@/lib/observability/audit", () => ({ createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }) }));
vi.mock("@/lib/gtfs/managed-human-command", async original => ({ ...await original<typeof import("@/lib/gtfs/managed-human-command")>(), executeGtfsHumanCommand: vi.fn(), readGtfsAdoptionReview: vi.fn() }));
vi.mock("@/lib/gtfs/managed-request-cancellation", () => ({ cancelGtfsRequest: vi.fn() }));
const basis = { feedId: id(6), versionId: id(4), routeCount: 14, stopCount: 287, previousVersionId: null, previousRouteCount: null, previousStopCount: null };
const command = { operation: "adopt" as const, commandId: id(5), basis, acceptMaterialShrinkage: false };
const requestContext = { params: Promise.resolve({ requestId: id(3) }) }, versionContext = { params: Promise.resolve({ versionId: id(4) }) };
const request = (path: string, body?: unknown, headers: Record<string, string> = {}) => new NextRequest(`http://127.0.0.1:3210${path}`, { method: body === undefined ? "GET" : "POST", headers: { "content-type": "application/json", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
function invoke(kind: "cancel" | "review" | "adopt", extra: Record<string, string> = {}) {
 if (kind === "cancel") return cancel(request(`/api/gtfs/submissions/${id(3)}/cancel`, { workspaceId: id(1), commandId: id(5), reason: "Planner cancelled" }, extra), requestContext);
 if (kind === "adopt") return adopt(request(`/api/gtfs/versions/${id(4)}/adopt`, { workspaceId: id(1), command }, extra), versionContext);
 return review(request(`/api/gtfs/versions/${id(4)}/review?workspaceId=${id(1)}`), versionContext);
}
beforeEach(() => {
 mocks.user = id(2); mocks.role = "member"; mocks.membershipError = null; mocks.projections.length = 0; mocks.filters.length = 0;
 vi.stubEnv("OPENPLAN_GTFS_MANAGED_INGESTION", "1"); vi.stubEnv("OPENPLAN_GTFS_INSTALLATION_ID", id(7)); vi.stubEnv("OPENPLAN_GTFS_WORK_DIR", "/private/synthetic/worker"); vi.stubEnv("OPENPLAN_GTFS_PARSER_BUILD", "a".repeat(40)); vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
 vi.mocked(cancelGtfsRequest).mockResolvedValue({ command: id(5), requestId: id(3), workspaceId: id(1), state: "cancelled", versionId: null, versionCancellation: null, cancelledAt: "2026-10-10T12:00:00Z" });
 vi.mocked(readGtfsAdoptionReview).mockResolvedValue({ basis, materialShrinkage: false, isCurrent: false });
 vi.mocked(executeGtfsHumanCommand).mockResolvedValue({ command: id(5), version: id(4), adopted: true, alreadyCurrent: false, basis, adoptedAt: "2026-10-10T12:00:00Z", reviewAccepted: true, humanAcceptShrinkage: false });
});
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); });
function schedules(fault?: "holiday" | "failed" | "short" | "duplicate" | "oversize" | "stale" | "sunday" | "uncounted") {
 const reviewed = { ...basis, routeCount: 202, previousVersionId: id(9), previousRouteCount: 202, previousStopCount: 287 };
 vi.mocked(readGtfsAdoptionReview).mockResolvedValue({ basis: reviewed, materialShrinkage: false, isCurrent: false });
 const db = createRecordingSupabase(query => {
  const filters = equalityFilters(query);
  const old = (filters.id ?? filters.feed_version_id) === id(9);
  if (query.table === "gtfs_feed_versions") return { data: {
   status: "ready", is_current: old && fault !== "stale",
   service_start_date: "2026-12-21", service_end_date: fault === "holiday" && !old ? "2026-12-25" : "2027-01-01", parse_warnings: [],
   route_service_level_rows: fault !== "sunday" && fault !== "uncounted" ? 1006 : old ? 12 : fault === "sunday" ? 7 : 6,
  }, error: null };
  const offset = Number(query.ops.find(op => op.verb === "range")!.args[0]);
  if (offset && !old && fault === "failed") return { data: null, error: { message: "private" } };
  const days = ["monday", "tuesday", "wednesday", "thursday", "friday"];
  const length = fault === "short" && !old ? 1005 : 1006;
  // Six routes run on Sunday now. The proposed schedule keeps it on route 0 only, or counts no Sunday at all.
  if (fault === "sunday" || fault === "uncounted") {
   const rows = [0, 1, 2, 3, 4, 5].flatMap(route => ["monday", ...(old || (route === 0 && fault === "sunday") ? ["sunday"] : [])].map(day => ({
    route_id: String(route), direction_id: 0, route_short_name: null, route_long_name: null, service_day: day,
    representative_date: day === "monday" ? "2026-12-21" : "2026-12-27", trips_per_day: route === 0 && !old ? 8 : 10, span_hours: 10,
    peak_headway_seconds: 600, peak_headway_is_lower_bound: false, derivation_method: "scheduled", route_type: 3, frequency_trips: 0, stops_served: 12,
   })));
   return { data: rows.slice(offset), error: null };
  }
  return { data: Array.from({ length: Math.min(500, length - offset) }, (_, i) => {
   const n = offset + i, day = n % 5;
   return {
    route_id: n === 1005 ? (fault === "duplicate" ? "200" : old ? "old" : "new") : String(Math.floor(n / 5)),
    direction_id: n === 25 && old ? 1 : 0, route_short_name: fault === "oversize" ? "B".repeat(22000) : "Bus", route_long_name: null,
    service_day: days[day], representative_date: "2026-12-" + (21 + day),
    trips_per_day: old || n < 1000 && n !== 4 ? 10 : 6, span_hours: old ? 10 : 8,
    peak_headway_seconds: old ? 600 : 900, peak_headway_is_lower_bound: !old,
    derivation_method: n === 5 && !old ? "frequencies" : "scheduled", route_type: 3, frequency_trips: 0, stops_served: 12,
   };
  }), error: null };
 });
 mocks.service.from.mockImplementation(db.client.from);
 return db;
}

describe("changes before transit adoption", () => {
 it("shows a viewer the weekday cut after 1,000 rows without adopting or pairing changed IDs", async () => {
  mocks.role = "viewer";
  const db = schedules();
  const response = await invoke("review");
  const body = await response.json();
  const changes = compared(body);
  expect(changes.lines).toEqual(expect.arrayContaining([
   expect.objectContaining({ routeId: "200", day: "Weekday", issue: null,
    before: expect.objectContaining({ trips: 10, span: 10, peak: 10 }),
    after: expect.objectContaining({ trips: 6, span: 8, peak: 15, minimum: true }) }),
   expect.objectContaining({ routeId: "0", day: "Friday", after: expect.objectContaining({ trips: 6 }) }),
   expect.objectContaining({ routeId: "1", day: "Monday", issue: "definition" }),
   expect.objectContaining({ routeId: "5", direction: 1, issue: "unpaired" }),
   expect.objectContaining({ routeId: "5", direction: 0, day: "Monday", issue: null, before: expect.objectContaining({ trips: 0 }) }),
   expect.objectContaining({ routeId: "old", issue: "unpaired", after: null }),
   expect.objectContaining({ routeId: "new", issue: "unpaired", before: null }),
  ]));
  expect(changes.previous.dates).toContain("Friday 2026-12-25");
  for (const query of db.queriesFor("gtfs_feed_versions")) {
   const filters = equalityFilters(query);
   expect(filters).toEqual({ workspace_id: id(1), feed_id: id(6), id: expect.stringMatching(new RegExp(id(9) + "|" + id(4))),
   });
   expect(query.projection).toBe("is_current, status, service_start_date, service_end_date, route_service_level_rows, parse_warnings");
  }
  for (const query of db.queriesFor("gtfs_route_service_levels")) {
   expect(equalityFilters(query)).toEqual({ workspace_id: id(1), feed_version_id: expect.stringMatching(new RegExp(id(9) + "|" + id(4))) });
   expect(query.projection).toBe(GTFS_ROUTE_FREQUENCY_COLUMNS + ", derivation_method, route_type, frequency_trips");
   expect(query.ops.filter(op => op.verb === "order").map(op => op.args[0])).toEqual(["route_id", "direction_id", "service_day"]);
  }
  expect(executeGtfsHumanCommand).not.toHaveBeenCalled();
  body.review.changes.previous.versionId = id(80);
  expect(() => readGtfsClientReview(body, basisScope())).toThrow("versions differ");
 });
 function basisScope() { return { feedId: basis.feedId, versionId: basis.versionId }; }
 function compared(body: unknown) {
  const { changes } = readGtfsClientReview(body, basisScope());
  if (!changes || changes === "too_large") throw new Error("No comparison");
  return changes;
 }
 it("keeps a holiday window out of the trip changes", async () => {
  schedules("holiday");
  const changes = compared(await (await invoke("review")).json());
  expect(changes.proposed.limited).toBe(true);
  expect(changes.lines.some(line => !line.issue)).toBe(false);
 });
 it("reports a route that loses its Sunday trips, ahead of smaller cuts", async () => {
  schedules("sunday");
  const changes = compared(await (await invoke("review")).json());
  expect(changes.lines.slice(0, 5)).toEqual(["1", "2", "3", "4", "5"].map(routeId => expect.objectContaining({
   routeId, day: "Sunday", issue: null, before: expect.objectContaining({ trips: 10 }), after: expect.objectContaining({ trips: 0, span: null, peak: null }),
  })));
  expect(changes.lines[5]).toMatchObject({ routeId: "0", after: { trips: 8 } });
 });
 it("does not claim lost trips on a day the proposed schedule never counted", async () => {
  schedules("uncounted");
  const changes = compared(await (await invoke("review")).json());
  const sundays = changes.lines.filter(line => line.day === "Sunday");
  expect(sundays).toHaveLength(6);
  expect(sundays.every(line => line.issue === "day" && line.after === null)).toBe(true);
 });
 it.each(["failed", "short", "duplicate", "oversize", "stale"] as const)("discards a %s route read", async fault => {
  schedules(fault);
  const body = await (await invoke("review")).json();
  expect(body.review.changes).toBe(fault === "oversize" ? "too_large" : null);
  expect(body.review.basis.previousVersionId).toBe(id(9));
  expect(JSON.stringify(body)).not.toContain("private");
  expect(readGtfsClientReview(body, basisScope()).changes).toBe(body.review.changes);
 });
 it("discards the comparison if another version is adopted while it is read", async () => {
  schedules();
  const first = await vi.mocked(readGtfsAdoptionReview)(mocks.service as never, {} as never, new AbortController().signal);
  vi.mocked(readGtfsAdoptionReview).mockResolvedValueOnce(first)
   .mockResolvedValueOnce({ ...first, basis: { ...first.basis, previousVersionId: id(8) } });
  const response = await invoke("review");
  expect(response.status).toBe(409);
  expect(await response.json()).not.toHaveProperty("review");
 });
 it("reads no schedules if the version belongs to a different workspace", async () => {
  const db = schedules();
  vi.mocked(readGtfsAdoptionReview).mockRejectedValue(new Error("different workspace"));
  expect((await invoke("review")).status).toBe(503);
  expect(db.queries).toHaveLength(0);
 });
});

describe("manual transit review and command routes", () => {
 it("binds cancellation to session actor, path request and exact human command", async () => { const response = await invoke("cancel"); expect(response.status).toBe(200); expect((await response.json()).cancellation.versionId).toBeNull(); expect(cancelGtfsRequest).toHaveBeenCalledWith(expect.objectContaining({ service: mocks.service, scope: { workspaceId: id(1), requestId: id(3), actorId: id(2) }, command: { commandId: id(5), reason: "Planner cancelled" }, installationId: id(7) })); expect(mocks.projections).toEqual(["role"]); expect(mocks.filters).toEqual([["workspace_id", id(1)], ["user_id", id(2)]]); });
 it("reads parser counts without issuing adoption", async () => { expect((await invoke("review")).status).toBe(200); expect(readGtfsAdoptionReview).toHaveBeenCalledWith(mocks.service, { workspaceId: id(1), versionId: id(4), actorId: id(2) }, expect.any(AbortSignal)); expect(executeGtfsHumanCommand).not.toHaveBeenCalled(); });
 it("retains exact reviewed adoption under the session actor", async () => { expect((await invoke("adopt")).status).toBe(200); expect(executeGtfsHumanCommand).toHaveBeenCalledWith(expect.objectContaining({ service: mocks.service, scope: { workspaceId: id(1), versionId: id(4), actorId: id(2) }, command, installationId: id(7) })); });
 it.each(["cancel", "review", "adopt"] as const)("refuses unauthenticated %s", async kind => { mocks.user = null; expect((await invoke(kind)).status).toBe(401); expect(cancelGtfsRequest).not.toHaveBeenCalled(); expect(readGtfsAdoptionReview).not.toHaveBeenCalled(); expect(executeGtfsHumanCommand).not.toHaveBeenCalled(); });
 it.each(["cancel", "review", "adopt"] as const)("refuses outsider %s", async kind => { mocks.role = null; expect((await invoke(kind)).status).toBe(404); expect(cancelGtfsRequest).not.toHaveBeenCalled(); expect(readGtfsAdoptionReview).not.toHaveBeenCalled(); expect(executeGtfsHumanCommand).not.toHaveBeenCalled(); });
 it.each(["cancel", "review", "adopt"] as const)("keeps unavailable membership outside %s dispatch", async kind => { mocks.membershipError = { message: "Synthetic unavailable query" }; expect((await invoke(kind)).status).toBe(503); expect(cancelGtfsRequest).not.toHaveBeenCalled(); expect(readGtfsAdoptionReview).not.toHaveBeenCalled(); expect(executeGtfsHumanCommand).not.toHaveBeenCalled(); });
 it.each(["cancel", "adopt"] as const)("refuses viewer %s", async kind => { mocks.role = "viewer"; expect((await invoke(kind)).status).toBe(403); expect(cancelGtfsRequest).not.toHaveBeenCalled(); expect(executeGtfsHumanCommand).not.toHaveBeenCalled(); });
 it("allows a viewer to read the completed review", async () => { mocks.role = "viewer"; expect((await invoke("review")).status).toBe(200); expect(readGtfsAdoptionReview).toHaveBeenCalledOnce(); });
 it.each(["cancel", "adopt"] as const)("refuses Planner Agent %s before command custody", async kind => { expect((await invoke(kind, { "x-openplan-assistant-execution-source": "planner_agent_quick_link" })).status).toBe(403); expect(cancelGtfsRequest).not.toHaveBeenCalled(); expect(executeGtfsHumanCommand).not.toHaveBeenCalled(); });
 it.each(["cancel", "review", "adopt"] as const)("refuses %s when this installation has not enabled managed ingestion", async kind => { vi.stubEnv("OPENPLAN_GTFS_MANAGED_INGESTION", "0"); expect((await invoke(kind)).status).toBe(409); expect(cancelGtfsRequest).not.toHaveBeenCalled(); expect(readGtfsAdoptionReview).not.toHaveBeenCalled(); expect(executeGtfsHumanCommand).not.toHaveBeenCalled(); });
 it.each(["cancel", "adopt"] as const)("keeps missing installation identity outside %s custody", async kind => { vi.stubEnv("OPENPLAN_GTFS_INSTALLATION_ID", "invalid"); expect((await invoke(kind)).status).toBe(503); expect(cancelGtfsRequest).not.toHaveBeenCalled(); expect(executeGtfsHumanCommand).not.toHaveBeenCalled(); });
 it("refuses caller actor overrides and unknown adoption operations", async () => {
  expect((await cancel(request("/api/cancel", { workspaceId: id(1), commandId: id(5), reason: "Planner cancelled", actorId: id(90) }), requestContext)).status).toBe(400);
  expect((await adopt(request("/api/adopt", { workspaceId: id(1), command: { operation: "cancel", commandId: id(5), reason: "Wrong operation" } }), versionContext)).status).toBe(400);
  expect(cancelGtfsRequest).not.toHaveBeenCalled(); expect(executeGtfsHumanCommand).not.toHaveBeenCalled();
 });
 it("refuses invalid path and extra review queries", async () => { expect((await review(request(`/api/review?workspaceId=${id(1)}&actorId=${id(90)}`), versionContext)).status).toBe(400); expect((await cancel(request("/api/cancel", { workspaceId: id(1), commandId: id(5), reason: "Planner cancelled" }), { params: Promise.resolve({ requestId: "invalid" }) })).status).toBe(400); expect(readGtfsAdoptionReview).not.toHaveBeenCalled(); expect(cancelGtfsRequest).not.toHaveBeenCalled(); });
 it.each(["cancel", "adopt"] as const)("bounds %s bodies before command dispatch", async kind => { const valid = kind === "cancel" ? { workspaceId: id(1), commandId: id(5), reason: "Planner cancelled" } : { workspaceId: id(1), command }; const req = new NextRequest("http://127.0.0.1:3210/api/command", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(valid) + " ".repeat(40000) }); const response = kind === "cancel" ? await cancel(req, requestContext) : await adopt(req, versionContext); expect(response.status).toBe(413); expect(cancelGtfsRequest).not.toHaveBeenCalled(); expect(executeGtfsHumanCommand).not.toHaveBeenCalled(); });
 it.each(["cancel", "review", "adopt"] as const)("keeps lost %s replies unconfirmed without leaking private errors", async kind => { const error = new Error("Synthetic private evidence path"); vi.mocked(cancelGtfsRequest).mockRejectedValue(error); vi.mocked(readGtfsAdoptionReview).mockRejectedValue(error); vi.mocked(executeGtfsHumanCommand).mockRejectedValue(error); const response = await invoke(kind); expect(response.status).toBe(503); expect(JSON.stringify(await response.json())).not.toContain("Synthetic private evidence"); });
 it("keeps command files beside the worker namespace and validates command UUID", () => { expect(toPosixPath(managedGtfsHumanDirectory(id(5)).directory)).toMatch(new RegExp(`-human/${id(5)}$`)); expect(() => managedGtfsHumanDirectory("invalid")).toThrow(); });
});
