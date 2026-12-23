import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { blankComments } from "./migrations/read-migrations";

// Source contracts only. None of these text checks proves executable SQL,
// concurrency, installed ACLs or a physical Storage bound.
const sql = blankComments(readFileSync(join(process.cwd(), "supabase/migrations/20261019174746_aerial_photo_intakes.sql"), "utf8"));
describe("aerial intake migration source boundaries", () => {
  it("does not seed verified readiness or grant applications a readiness writer", () => {
    expect(sql).not.toMatch(/INSERT\s+INTO\s+openplan_aerial_intake\.readiness/i);
    expect(sql).not.toMatch(/GRANT\s+(?:ALL|INSERT|UPDATE|DELETE)[^;]*openplan_aerial_intake\.(?:readiness|refusals|intakes|keys)/i);
    expect(sql).toContain("DEFAULT 'unassessed'");
    expect(sql).toContain('"raw_unknown_length":true');
  });
  it("accounts for B plus C and exact-key reservation shortfalls without counting actual bytes twice", () => {
    expect(sql).toContain("used::numeric+(ready->>'stagingBound')::numeric+p_app_ceiling::numeric>p_quota::numeric");
    expect(sql).toContain("o.bucket_id=k.bucket AND o.name=k.path");
    expect(sql).toContain("greatest(k.allowance-coalesce((o.metadata->>'size')::bigint,0),0)");
    expect(sql).toContain("RETURN (actual+reserved)::bigint");
    expect(sql).toContain("Workspace storage size is unknown");
  });
  it("retains key ownership without cascading parent links and binds the one-byte marker", () => {
    expect(sql).not.toMatch(/REFERENCES\s+(?:public\.)?(?:workspaces|aerial_missions|aerial_imagery|auth\.users)/i);
    expect(sql).toContain("CHECK (tombstone_hex='30')");
    expect(sql).toContain("CHECK (tombstone_size=1)");
    expect(sql).toContain("aerial_direct_photo_custody BEFORE UPDATE OR DELETE ON public.aerial_imagery");
    expect(sql).toContain("WHERE candidate_id=OLD.id FOR UPDATE NOWAIT");
    expect(sql).toContain("NEW.allowance > OLD.allowance");
  });
  it("fences claims, terminal metadata and exact winner receipts", () => {
    expect(sql).toContain("interval '90 seconds'");
    expect(sql).toContain("i.admission_until<=clock_timestamp()");
    expect(sql).toContain("OLD.pinned IS NOT NULL AND NEW.pinned IS DISTINCT FROM OLD.pinned");
    expect(sql).toContain("OLD.receipt IS NOT NULL AND NEW.receipt IS DISTINCT FROM OLD.receipt");
    expect(sql).toContain("'winnerId',winner.id,'winnerBucket',winner.storage_bucket,'winnerPath',winner.storage_path");
    expect(sql).toContain("k.generation IS DISTINCT FROM p_generation");
    expect(sql).toContain("p_bytes IS DISTINCT FROM 1");
  });
  it("binds no-admission receipts after existing-intake replay and retains refused request identity", () => {
    const start = sql.slice(sql.indexOf("CREATE FUNCTION public.start_aerial_photo_intake"), sql.indexOf("CREATE FUNCTION public.aerial_photo_intake_status"));
    for (const fragment of ["SELECT * INTO i", "SELECT * INTO r", "refusal:=jsonb_build_object", "ready:=public.aerial_photo_intake_readiness"])
      expect(start.indexOf(fragment)).toBeGreaterThanOrEqual(0);
    expect(start.indexOf("SELECT * INTO i")).toBeLessThan(start.indexOf("refusal:=jsonb_build_object"));
    expect(start.indexOf("SELECT * INTO r")).toBeLessThan(start.indexOf("ready:=public.aerial_photo_intake_readiness"));
    expect(start).toContain("'aerial-intake-request:'||p_actor::text||':'||p_request::text");
    expect(start).toContain("IF p_cancel THEN reason:='cancelled'");
    expect(start).toContain("INSERT INTO openplan_aerial_intake.refusals");
    expect(start).toContain("'actorId',p_actor,'missionId',p_mission,'requestId',p_request,'filename',p_filename,'byteSize',p_declared");
    expect(start).not.toContain("DELETE FROM openplan_aerial_intake.refusals");
  });
  it("revokes private defaults, RLS access and public RPC execution before narrow service grants", () => {
    expect(sql).toContain("ALTER DEFAULT PRIVILEGES IN SCHEMA openplan_aerial_intake REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated");
    for (const table of ["readiness", "refusals", "intakes", "keys"]) expect(sql).toContain(`ALTER TABLE openplan_aerial_intake.${table} ENABLE ROW LEVEL SECURITY`);
    expect(sql).toContain("REVOKE ALL ON ALL FUNCTIONS IN SCHEMA openplan_aerial_intake FROM PUBLIC,anon,authenticated,service_role");
    expect(sql).toContain("public.workspace_storage_bytes(uuid) FROM PUBLIC,anon,authenticated,service_role");
    expect(sql).not.toMatch(/GRANT[^;]+TO\s+(?:PUBLIC|anon|authenticated)/i);
  });
});
