import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LIVE_RLS, getLocalSupabaseEnv, liveClient } from "./local-supabase-env";
import { resolveLocalDbContainer } from "./helpers/live-catalog";
import { requireContractVerificationStack } from "./helpers/contract-verification-stack";
import { blankComments, readMigration } from "./migrations/read-migrations";

const sql = blankComments(readMigration("20261215000200_measure_allocation_cap_custody.sql"));

// Source guards establish wiring only. Installed SQL, RLS, snapshots and rollback
// require the explicit live half, which never installs or modifies a migration.
describe("allocation cap custody declaration", () => {
  it("locks the RPC before the period row and every cap-increasing table before rows", () => {
    const rpc = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.replace_measure_period_allocation("));
    const mutex = rpc.search(/PERFORM\s+pg_advisory_xact_lock\s*\(\s*74621\s*,\s*150002\s*\)/i);
    expect(mutex).toBeGreaterThan(-1);
    expect(mutex).toBeLessThan(rpc.indexOf("FOR UPDATE"));
    for (const table of ["measure_period_off_the_top", "measure_fund_periods", "measure_allocation_rules"]) {
      expect(sql).toMatch(new RegExp(`BEFORE INSERT OR UPDATE OF [a-z_,\\s]+ON public\\.${table}\\s+FOR EACH STATEMENT EXECUTE FUNCTION public\\.measure_allocation_cap_write_lock\\(\\)`));
    }
  });

  it("keeps the old RPC defaults, invoker boundary and existing grants", () => {
    expect(sql).toMatch(/p_reserves\s+jsonb DEFAULT '\[\]'::jsonb/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.replace_measure_period_allocation\([\s\S]*?SECURITY INVOKER/);
    expect(sql).not.toMatch(/(?:GRANT|REVOKE)[^;]*replace_measure_period_allocation/i);
    expect(sql).not.toMatch(/(?:DROP|ALTER)\s+(?:TABLE|POLICY|CONSTRAINT)/i);
    for (const fn of ["write_lock", "parent_guard", "take_guard"]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.measure_allocation_cap_${fn}() FROM PUBLIC, anon, authenticated, service_role`);
    }
  });
});

type Fixture = { fund: string; rule: string; amendment: string; periods: string[] };

(LIVE_RLS ? describe : describe.skip)("allocation cap custody, isolated live database", () => {
  let service: SupabaseClient, owner: SupabaseClient, outsider: SupabaseClient;
  let user = "", outsiderUser = "", container = "";
  const workspace = randomUUID();
  const ownedWorkspaces = new Set([workspace]);
  const suffix = randomUUID().slice(0, 10);
  const ruleBody = (cap: number | null = 100, basis = "fiscal_year") => ({
    version: 1,
    offTheTop: [{ id: "admin", label: "Administration", amount: 100,
      ...(cap === null ? {} : { capAmount: cap, capBasis: basis }) }],
    categories: [{ id: "streets", label: "Streets", percentOfAllocable: 100, distribution: { kind: "pooled" } }],
    basisDefinitions: [],
  });
  const native = (statement: string) => execFileSync("docker", ["exec", "-i", container,
    "psql", "-X", "-U", "postgres", "-d", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose"],
  { input: statement, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 10_000 });
  const seed = async (table: string, rows: Record<string, unknown> | Record<string, unknown>[]) => {
    const result = await service.from(table).insert(rows);
    if (result.error) throw new Error(`Seed ${table}: ${result.error.message}`);
  };
  const fixture = async (cap: number | null = 100, basis = "fiscal_year", amendedCap = cap): Promise<Fixture> => {
    const fund = randomUUID(), program = randomUUID(), rule = randomUUID(), amendment = randomUUID();
    const periods = Array.from({ length: 5 }, () => randomUUID());
    await seed("programs", { id: program, workspace_id: workspace, title: `Cap ${fund}`, program_type: "local_measure", cycle_name: "FY2030" });
    await seed("measure_funds", { id: fund, workspace_id: workspace, program_id: program, receipt_cadence: "quarterly", currency_code: "USD" });
    await seed("measure_allocation_rules", [
      { id: rule, workspace_id: workspace, measure_fund_id: fund, rule: ruleBody(cap, basis), effective_from: "2029-07-01", adopted_note: "Initial rule", stated_by: user, stated_on: "2029-07-01" },
      { id: amendment, workspace_id: workspace, measure_fund_id: fund, rule: ruleBody(amendedCap, basis), effective_from: "2029-10-01", adopted_note: "Same clause, amended version", stated_by: user, stated_on: "2029-10-01" },
    ]);
    await seed("measure_fund_periods", periods.map((id, index) => ({
      id, workspace_id: workspace, measure_fund_id: fund, period_label: `Period ${index}`,
      fiscal_year_label: index < 4 ? "FY2030" : "FY2031",
      period_start: ["2029-07-01", "2029-10-01", "2030-01-01", "2030-04-01", "2030-07-01"][index],
      period_end: ["2029-09-30", "2029-12-31", "2030-03-31", "2030-06-30", "2030-09-30"][index],
      received_amount: 1000,
    })));
    return { fund, rule, amendment, periods };
  };
  const take = (f: Fixture, index: number, amount: number, cap: number | null = 100, basis = "fiscal_year") => ({
    workspace_id: workspace, measure_fund_id: f.fund, period_id: f.periods[index],
    allocation_rule_id: index === 0 ? f.rule : f.amendment, off_the_top_id: "admin", label: "Administration",
    amount, uncapped_amount: 100, cap_amount: cap, cap_basis: cap === null ? null : basis,
    cap_status: cap === null ? "no_cap" : amount < 100 ? "capped" : "within_cap", stated_by: user, stated_on: "2030-01-01",
  });
  const replacement = (client: SupabaseClient, f: Fixture, index: number, amount: number, cap: number | null = 100, basis = "fiscal_year") =>
    client.rpc("replace_measure_period_allocation", {
      p_measure_fund_id: f.fund, p_period_id: f.periods[index],
      p_allocations: [{ workspace_id: workspace, measure_fund_id: f.fund, period_id: f.periods[index],
        category_id: "streets", allocation_rule_id: index === 0 ? f.rule : f.amendment,
        amount: 1000 - amount, computation_basis: "descriptor", stated_by: user, stated_on: "2030-01-01" }],
      p_off_the_top: [take(f, index, amount, cap, basis)], p_reserves: [],
    });
  const snapshot = async (f: Fixture) => {
    const rows = await Promise.all(["measure_allocations", "measure_period_off_the_top", "measure_period_reserve"].map(table =>
      service.from(table).select("*").eq("measure_fund_id", f.fund).order("id")));
    for (const result of rows) expect(result.error).toBeNull();
    return rows.map(result => result.data);
  };

  beforeAll(async () => {
    if (!isAbsolute(process.env.OPENPLAN_SUPABASE_WORKDIR?.trim() ?? "")) {
      throw new Error("Select an explicit isolated Supabase workdir for allocation cap tests.");
    }
    const env = getLocalSupabaseEnv();
    container = resolveLocalDbContainer();
    requireContractVerificationStack(container);
    service = liveClient(env.API_URL, env.SERVICE_ROLE_KEY, "cap-service");
    owner = liveClient(env.API_URL, env.ANON_KEY, "cap-owner");
    outsider = liveClient(env.API_URL, env.ANON_KEY, "cap-outsider");
    const password = `Cap-${randomUUID()}-Aa9!`;
    for (const [client, label] of [[owner, "owner"], [outsider, "outsider"]] as const) {
      const email = `allocation-cap-${label}-${suffix}@example.test`;
      const created = await service.auth.admin.createUser({ email, password, email_confirm: true });
      if (created.error || !created.data.user) throw new Error("Could not create isolated cap actor");
      if (label === "owner") user = created.data.user.id;
      else outsiderUser = created.data.user.id;
      const memberships = await service.from("workspace_members").select("workspace_id")
        .eq("user_id", created.data.user.id).eq("role", "owner");
      expect(memberships.error).toBeNull();
      for (const membership of memberships.data ?? []) ownedWorkspaces.add(membership.workspace_id);
      expect((await client.auth.signInWithPassword({ email, password })).error).toBeNull();
    }
    await seed("workspaces", { id: workspace, name: `Cap custody ${suffix}`, slug: `cap-custody-${suffix}` });
    await seed("workspace_members", { workspace_id: workspace, user_id: user, role: "owner" });
  }, 90_000);

  afterAll(async () => {
    if (service) {
      // Remove financial children before RESTRICTed rule references. Include
      // the two signup-trigger workspaces owned by these unique probe actors.
      for (const table of ["measure_period_reserve", "measure_period_off_the_top", "measure_allocations", "measure_allocation_rules"]) {
        expect((await service.from(table).delete().eq("workspace_id", workspace)).error).toBeNull();
      }
      for (const workspaceId of ownedWorkspaces) {
        expect((await service.from("workspaces").delete().eq("id", workspaceId)).error).toBeNull();
      }
      if (user) expect((await service.auth.admin.deleteUser(user)).error).toBeNull();
      if (outsiderUser) expect((await service.auth.admin.deleteUser(outsiderUser)).error).toBeNull();
    }
  }, 90_000);

  it("requires reconciliation if a lower annual cap is already exceeded, even for a zero take", async () => {
    const f = await fixture(100, "fiscal_year", 79.99);
    expect((await replacement(owner, f, 0, 80)).error).toBeNull();
    const before = await snapshot(f);
    expect((await replacement(owner, f, 1, 0, 79.99)).error?.code).toBe("P0CAP");
    expect(await snapshot(f)).toEqual(before);
    expect((await replacement(owner, f, 0, 79.99)).error).toBeNull();
    expect((await replacement(owner, f, 1, 0, 79.99)).error).toBeNull();
    expect((await replacement(owner, f, 1, 0.01, 79.99)).error?.code).toBe("P0CAP");
  });

  it("honors only the increase when an amendment raises the cap", async () => {
    const f = await fixture(100, "fiscal_year", 130.01);
    expect((await replacement(owner, f, 0, 100)).error).toBeNull();
    expect((await replacement(owner, f, 1, 30.02, 130.01)).error?.code).toBe("P0CAP");
    expect((await replacement(owner, f, 1, 30.01, 130.01)).error).toBeNull();
  });

  it("refuses a stale request and restores its allocations, deductions and reserves", async () => {
    const f = await fixture();
    expect((await replacement(owner, f, 0, 20)).error).toBeNull();
    expect((await replacement(owner, f, 1, 30)).error).toBeNull();
    await seed("measure_period_reserve", { workspace_id: workspace, measure_fund_id: f.fund,
      period_id: f.periods[1], reserve_id: "history", label: "Previous reserve", basis_kind: "gross",
      basis_amount: 1000, percent: 1, amount: 10, computed_amount: 10, allocation_rule_id: f.amendment });
    const before = await snapshot(f);
    expect(before[2]).toHaveLength(1);
    const refused = await replacement(owner, f, 1, 100);
    expect(refused.error?.code).toBe("P0CAP");
    expect(await snapshot(f)).toEqual(before);
    // A real recomputation excludes this period's previous 30, leaving 80.
    expect((await replacement(owner, f, 1, 80)).error).toBeNull();
    expect((await replacement(owner, f, 2, 0)).error).toBeNull();
  });

  it.each(["RPC", "direct table"])("queues stale writes on different periods and admits only one (%s)", async (writer) => {
    const f = await fixture();
    expect((await replacement(owner, f, 0, 20)).error).toBeNull();
    // Both callers read the same committed prior take before either writes.
    const prior = await owner.from("measure_period_off_the_top").select("amount").eq("measure_fund_id", f.fund);
    expect(prior.error).toBeNull();
    expect(prior.data?.map(row => Number(row.amount))).toEqual([20]);
    await seed("measure_allocations", [1, 2].map(index => ({ workspace_id: workspace, measure_fund_id: f.fund,
      period_id: f.periods[index], category_id: "streets", amount: 7, computation_basis: "manual", rationale: "Previous entry" })));

    const holder = spawn("docker", ["exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-qAt", "-v", "ON_ERROR_STOP=1"],
      { stdio: ["pipe", "pipe", "pipe"] });
    const lines = createInterface({ input: holder.stdout });
    let diagnostics = "";
    holder.stderr.on("data", chunk => { diagnostics += String(chunk); });
    const ended = new Promise<void>((resolve, reject) => {
      holder.once("error", reject);
      holder.once("close", code => code === 0 ? resolve() : reject(new Error(`Cap mutex holder failed: ${diagnostics}`)));
    });
    void ended.catch(() => undefined);
    let pending: PromiseLike<unknown>[] = [];
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Cap mutex holder did not become ready")), 5000);
        lines.on("line", line => { if (line === "cap-ready") { clearTimeout(timer); resolve(); } });
        void ended.catch(error => { clearTimeout(timer); reject(error); });
        holder.stdin.write("BEGIN; SELECT pg_advisory_xact_lock(74621,150002);\n\\echo cap-ready\n");
      });
      const first = replacement(owner, f, 1, 80).then(result => result);
      const second = writer === "RPC"
        ? replacement(service, f, 2, 80).then(result => result)
        : service.from("measure_period_off_the_top").insert(take(f, 2, 80)).then(result => result);
      pending = [first, second];
      const deadline = Date.now() + 6000;
      let waiters = 0;
      while (waiters < 2 && Date.now() < deadline) {
        waiters = Number(native("SELECT count(*) FROM pg_locks WHERE locktype='advisory' AND classid=74621 AND objid=150002 AND objsubid=2 AND NOT granted;" ).trim());
        if (waiters < 2) await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waiters, "Both transactions must actually wait on cap custody").toBe(2);
      holder.stdin.end("COMMIT;\n\\q\n");
      await ended;
      const results = await Promise.all([first, second]);
      expect(results.filter(result => !result.error)).toHaveLength(1);
      expect(results.find(result => result.error)?.error?.code).toBe("P0CAP");
      const deductions = await service.from("measure_period_off_the_top").select("amount").eq("measure_fund_id", f.fund);
      expect(deductions.error).toBeNull();
      expect(deductions.data?.reduce((total, row) => total + Number(row.amount), 0)).toBe(100);
      const winner = results[0].error ? 2 : 1, loser = winner === 1 ? 2 : 1;
      const rows = await service.from("measure_allocations").select("period_id,amount").eq("measure_fund_id", f.fund);
      expect(rows.error).toBeNull();
      expect(Number(rows.data?.find(row => row.period_id === f.periods[winner])?.amount)).toBe(winner === 2 && writer === "direct table" ? 7 : 920);
      expect(Number(rows.data?.find(row => row.period_id === f.periods[loser])?.amount)).toBe(7);
    } finally {
      if (!holder.stdin.writableEnded) holder.stdin.end("ROLLBACK;\n\\q\n");
      await ended;
      lines.close();
      await Promise.allSettled(pending);
    }
  }, 30_000);

  it("checks an earlier correction against a later lower limit, including a zero deduction", async () => {
    const f = await fixture(100, "fiscal_year", 80);
    expect((await replacement(owner, f, 0, 80)).error).toBeNull();
    expect((await replacement(owner, f, 1, 0, 80)).error).toBeNull();
    const before = await snapshot(f);
    expect((await replacement(owner, f, 0, 80.01)).error?.code).toBe("P0CAP");
    expect((await service.from("measure_period_off_the_top").update({ amount: 80.01 })
      .eq("period_id", f.periods[0])).error?.code).toBe("P0CAP");
    expect(await snapshot(f)).toEqual(before);
    expect((await replacement(owner, f, 0, 79.99)).error).toBeNull();
    expect((await replacement(owner, f, 1, 0.01, 80)).error).toBeNull();
    expect((await replacement(owner, f, 0, 80)).error?.code).toBe("P0CAP");
    expect((await replacement(owner, f, 4, 80, 80)).error).toBeNull();
  });

  it("preserves the earlier cap and checks all later totals when a limit increases", async () => {
    const f = await fixture(80, "fiscal_year", 130);
    expect((await replacement(owner, f, 0, 79, 80)).error).toBeNull();
    expect((await replacement(owner, f, 1, 50, 130)).error).toBeNull();
    // The later $50 must not be subtracted from Q1's $80 cap.
    expect((await replacement(owner, f, 0, 80, 80)).error).toBeNull();
    expect((await replacement(owner, f, 1, 49, 130)).error).toBeNull();
    expect((await replacement(owner, f, 0, 80.01, 80)).error?.code).toBe("P0CAP");
    expect((await replacement(owner, f, 2, 1, 130)).error).toBeNull();
    const before = await snapshot(f);
    expect((await replacement(owner, f, 1, 49.01, 130)).error?.code).toBe("P0CAP");
    expect(await snapshot(f)).toEqual(before);
  });

  it("retains a later annual limit when a prior uncapped deduction is corrected", async () => {
    const f = await fixture(null, "fiscal_year", 80);
    expect((await replacement(owner, f, 0, 60, null)).error).toBeNull();
    expect((await replacement(owner, f, 1, 20, 80)).error).toBeNull();
    expect((await replacement(owner, f, 0, 60.01, null)).error?.code).toBe("P0CAP");
    expect((await service.from("measure_period_off_the_top").update({ amount: 59.99 })
      .eq("period_id", f.periods[0]).select("amount")).data).toEqual([{ amount: 59.99 }]);
  });

  it("holds the same annual clause across vintages, resets by fiscal year, and separates funds", async () => {
    const f = await fixture(), other = await fixture();
    expect((await replacement(owner, f, 0, 100)).error).toBeNull();
    expect((await replacement(owner, f, 1, 1)).error?.code).toBe("P0CAP");
    expect((await replacement(owner, f, 4, 100)).error).toBeNull();
    expect((await replacement(owner, other, 0, 100)).error).toBeNull();
  });

  it("permits uncapped periods and independent per-period caps", async () => {
    for (const [cap, basis] of [[null, "fiscal_year"], [100, "per_period"]] as const) {
      const f = await fixture(cap, basis);
      expect((await replacement(owner, f, 0, 100, cap, basis)).error).toBeNull();
      expect((await replacement(owner, f, 1, 100, cap, basis)).error).toBeNull();
    }
  });

  it("blocks direct inserts, forged caps and cross-fund or stale rule identities", async () => {
    const f = await fixture(), other = await fixture();
    expect((await replacement(owner, f, 0, 100)).error).toBeNull();
    const before = await snapshot(f);
    type Candidate = Omit<ReturnType<typeof take>, "allocation_rule_id"> & { allocation_rule_id: string | null };
    const candidates: Candidate[] = [
      take(f, 1, 1),
      { ...take(f, 1, 100), cap_amount: null, cap_basis: null, cap_status: "no_cap" },
      { ...take(f, 1, 100), cap_amount: 1000 },
      { ...take(f, 1, 0), allocation_rule_id: other.amendment },
      { ...take(f, 1, 0), allocation_rule_id: f.rule },
      { ...take(f, 1, 0), allocation_rule_id: null },
      { ...take(f, 1, 0), off_the_top_id: "invented" },
    ];
    for (const candidate of candidates) {
      expect((await service.from("measure_period_off_the_top").insert(candidate)).error?.code).toBe("P0CAP");
    }
    expect((await owner.from("measure_period_off_the_top").insert(take(f, 1, 1))).error?.code).toBe("P0CAP");
    expect(await snapshot(f)).toEqual(before);
  });

  it("blocks service-role updates and period or rule edits that escape the cap window", async () => {
    const f = await fixture();
    expect((await replacement(owner, f, 0, 60)).error).toBeNull();
    expect((await replacement(owner, f, 1, 40)).error).toBeNull();
    const before = await snapshot(f);
    expect((await service.from("measure_period_off_the_top").update({ amount: 41 }).eq("period_id", f.periods[1])).error?.code).toBe("P0CAP");
    expect((await service.from("measure_fund_periods").update({ fiscal_year_label: "FY2031" }).eq("id", f.periods[0])).error?.code).toBe("P0CAP");
    expect((await service.from("measure_fund_periods").update({ period_start: "2029-08-01" }).eq("id", f.periods[0])).error?.code).toBe("P0CAP");
    expect((await service.from("measure_allocation_rules").update({ rule: ruleBody(1000) }).eq("id", f.rule)).error?.code).toBe("P0CAP");
    expect((await service.from("measure_fund_periods").update({ receipt_source_note: "Harmless corrected note" }).eq("id", f.periods[0])).error).toBeNull();
    expect(await snapshot(f)).toEqual(before);
  });

  it("keeps nonmembers outside the RPC and rejects fixed snapshots", async () => {
    const f = await fixture();
    const before = await snapshot(f);
    expect((await replacement(outsider, f, 0, 100)).error).not.toBeNull();
    expect(await snapshot(f)).toEqual(before);
    try {
      native(`BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL ROLE service_role;
        SELECT public.replace_measure_period_allocation('${f.fund}', '${f.periods[0]}', '[]', '[]'); COMMIT;`);
      throw new Error("A fixed-snapshot allocation unexpectedly succeeded");
    } catch (error) {
      expect(String((error as { stderr?: unknown }).stderr ?? error)).toContain("40001");
    }
  });

  it("retains the RPC and table privilege boundaries", () => {
    const signature = "public.replace_measure_period_allocation(uuid,uuid,jsonb,jsonb,jsonb)";
    const privileges = JSON.parse(native(`SELECT json_build_object(
      'owner_rpc', has_function_privilege('authenticated','${signature}','EXECUTE'),
      'service_rpc', has_function_privilege('service_role','${signature}','EXECUTE'),
      'anon_rpc', has_function_privilege('anon','${signature}','EXECUTE'),
      'owner_update', has_table_privilege('authenticated','public.measure_period_off_the_top','UPDATE'),
      'service_update', has_table_privilege('service_role','public.measure_period_off_the_top','UPDATE'),
      'owner_guard', has_function_privilege('authenticated','public.measure_allocation_cap_take_guard()','EXECUTE'),
      'service_guard', has_function_privilege('service_role','public.measure_allocation_cap_take_guard()','EXECUTE'),
      'invoker', NOT p.prosecdef, 'defaults', p.pronargdefaults
    ) FROM pg_proc p WHERE p.oid='${signature}'::regprocedure;`).trim());
    expect(privileges).toEqual({ owner_rpc: true, service_rpc: true, anon_rpc: false,
      owner_update: false, service_update: true, owner_guard: false, service_guard: false, invoker: true, defaults: 1 });
  });
});
