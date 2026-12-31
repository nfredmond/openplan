import { deposit } from "./helpers/request-receipt-rows";
import { pagingFake } from "./helpers/paging-fake";
import { openAward } from "./helpers/funding-rows";
import { describe, expect, it, vi } from "vitest";

import { rebuildProjectRtpPosture } from "@/lib/projects/rtp-posture-writeback";

type ProjectFundingProfileRow = {
  funding_need_amount: number | string | null;
  local_match_need_amount: number | string | null;
  updated_at: string | null;
};

type FundingAwardRow = {
  funding_opportunity_id?: string | null;
  id: string;
  awarded_amount: number | string;
  match_amount: number | string;
  risk_flag: string;
  obligation_due_at: string | null;
  updated_at: string | null;
  created_at: string | null;
};

type FundingOpportunityRow = {
  id: string;
  expected_award_amount: number | string | null;
  decision_state: string;
  opportunity_status: string;
  closes_at: string | null;
  updated_at: string | null;
  created_at: string | null;
};

type BillingInvoiceRow = {
  request_receipts: object[];
  id: string;
  status: string;
  amount: number | string | null;
  retention_percent: number | string | null;
  retention_amount: number | string | null;
  net_amount: number | string | null;
  due_date: string | null;
  invoice_date: string | null;
  created_at: string | null;
};

type CapturedUpdate = {
  values?: {
    rtp_posture: unknown;
    rtp_posture_updated_at: string;
  };
  where: Array<[string, string | number]>;
};

function buildSupabase({
  profile,
  awards,
  opportunities,
  linked = [],
  invoices,
  missingProfileBody,
  profileError,
  awardsError,
  updateError,
  advanceEpochAfterAwardRead = false,
  invalidationResult,
}: {
  profile: ProjectFundingProfileRow | null;
  awards: FundingAwardRow[];
  opportunities?: FundingOpportunityRow[];
  linked?: object[];
  invoices?: BillingInvoiceRow[];
  missingProfileBody?: boolean;
  profileError?: { message: string; code?: string };
  awardsError?: { message: string; code?: string };
  updateError?: { message: string; code?: string };
  advanceEpochAfterAwardRead?: boolean;
  invalidationResult?: { data: { funding_source_epoch: number } | null; error: { code: string; details?: string; message: string } | null };
}) {
  const capturedUpdate: CapturedUpdate = { values: undefined, where: [] };
  let epoch=7; let persisted:unknown=null;
  const projections:Record<string,string>={};

  const from = vi.fn((table: string) => {
    if (table === "project_funding_profiles") {
      return {
        select: vi.fn((projection: string, options?: { count: string }) => {
          projections[table] = projection;
          return { eq: () => ({
            limit: async () => ({
              data: missingProfileBody ? null : profile ? [{ ...profile, project_id: "project-1" }] : [],
              count: !missingProfileBody && options?.count === "exact" ? Number(!!profile) : null,
              error: profileError ?? null,
            }),
          }) };
        }),
      };
    }

    if (table === "funding_awards") {
      return {
        select: vi.fn((projection:string) => { projections[table]=projection; return ({
          eq: vi.fn(() => ({
            eq: vi.fn(async () => ({
              data: (advanceEpochAfterAwardRead ? (epoch++,awards) : awards).map(row => ({ ...openAward, match_posture: "partial", ...row })),
              count:awards.length,
              error: awardsError ?? null,
            })),
          })),
        }); }),
      };
    }

    if (table === "funding_opportunities") {
      return {
        select: vi.fn((projection:string) => { projections[table]=projection; return ({
          in: () => pagingFake(() => ({ data: linked, error: null }), { exactCount: true }).chain,
          eq: vi.fn(() => ({
            eq: vi.fn(async () => ({
              data: (opportunities ?? []).map(row => ({ has_source_backed_issuance: false, ...row })),
              count:(opportunities??[]).length,
              error: null,
            })),
          })),
        }); }),
      };
    }

    if (table === "billing_invoice_records") {
      return {
        select: vi.fn((projection:string) => { projections[table]=projection; return ({
          eq: vi.fn(() => ({
            eq: vi.fn(async () => ({
              data: (invoices ?? []).map(row => ({ funding_award_id: null, currency_code: null,
                award_handoff_revision_id: null, handoff_applicable_revision_id: null, ...row })),
              count:(invoices??[]).length,
              error: null,
            })),
          })),
        }); }),
      };
    }

    if (table === "projects") {
      return {update:vi.fn((values:CapturedUpdate["values"])=>{
        const where:Array<[string,string|number]>=[];
        const isFinal=values?.rtp_posture!==null;
        if(isFinal)capturedUpdate.values=values;
        const query={eq:(column:string,value:string|number)=>{where.push([column,value]);return query;},select:()=>query,maybeSingle:async()=>{
          if(!isFinal){if(invalidationResult)return invalidationResult;persisted=null;return {data:{funding_source_epoch:epoch},error:null};}
          capturedUpdate.where=where;
          const matched=where.some(([column,value])=>column==='funding_source_epoch' && value===epoch);
          if(matched && !updateError)persisted=values?.rtp_posture;
          return {data:matched?{id:'project-1'}:null,error:updateError??null};
        }};return query;
      })};
    }

    throw new Error(`Unexpected table: ${table}`);
  });

  return {
    supabase: { from } as unknown as Parameters<typeof rebuildProjectRtpPosture>[0]["supabase"],
    capturedUpdate, projections, persisted:()=>persisted,
  };
}

describe("rebuildProjectRtpPosture", () => {
  it("writes the award for an unassigned opportunity only in the same workspace", async () => {
    for (const workspace_id of ["workspace-1", "other"]) {
      const { supabase, persisted, projections } = buildSupabase({
        profile: { funding_need_amount: 300000, local_match_need_amount: null, updated_at: openAward.updated_at },
        awards: [{ ...openAward, id: "award", awarded_amount: 200000, match_amount: 0, funding_opportunity_id: "call" }],
        linked: [{ id: "call", workspace_id, project_id: null }],
      });
      const result = await rebuildProjectRtpPosture({ supabase, projectId: "project-1", workspaceId: "workspace-1" });
      if (workspace_id === "workspace-1") {
        expect(result.error).toBeNull();
        expect(persisted()).toMatchObject({ committedFundingAmount: 200000, pursuedOpportunityCount: 0, remainingFundingGap: 100000 });
      } else {
        expect(result.error).toBeTruthy();
        expect(persisted()).toBeNull();
      }
      expect(projections.funding_opportunities).toBe("id, workspace_id, project_id");
    }
  });

  it("marks a project funded when committed awards meet the funding need", async () => {
    const { supabase, capturedUpdate, projections } = buildSupabase({
      profile: {
        funding_need_amount: 1_000_000,
        local_match_need_amount: 100_000,
        updated_at: "2026-04-10T00:00:00Z",
      },
      awards: [
        {
          id: "award-1",
          awarded_amount: 1_250_000,
          match_amount: 150_000,
          risk_flag: "none",
          obligation_due_at: "2026-07-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
          created_at: "2026-04-15T00:00:00Z",
        },
      ],
    });

    const now = new Date("2026-04-16T14:30:00.000Z");
    const result = await rebuildProjectRtpPosture({
      supabase,
      projectId: "project-1",
      workspaceId: "workspace-1",
      now: () => now,
    });

    expect(result.error).toBeNull();
    expect(projections.project_funding_profiles.split(", ")).toContain("local_match_need_amount");
    for (const table of ["funding_awards", "funding_opportunities", "billing_invoice_records"]) {
      expect(projections[table].split(", ")).toContain("id");
    }
    expect(result.posture?.localMatchNeedAmount).toBe(100_000);
    expect(result.posture?.status).toBe("funded");
    expect(result.posture?.pipelineStatus).toBe("funded");
    expect(result.posture?.committedFundingAmount).toBe(1_250_000);
    expect(result.posture?.fundingNeedAmount).toBe(1_000_000);
    expect(result.posture?.remainingFundingGap).toBe(0);
    expect(result.updatedAt).toBe("2026-04-16T14:30:00.000Z");
    expect(capturedUpdate.values?.rtp_posture).toMatchObject({
      status: "funded",
      committedFundingAmount: 1_250_000,
      recordedMatchRequirement: 150_000, committedMatchAmount: null, remainingMatchGap: null,
    });
    expect(capturedUpdate.where).toEqual([
      ["id", "project-1"],
      ["workspace_id", "workspace-1"],
      ["funding_source_epoch",7],
    ]);
  });

  it("marks a project partially funded when committed awards cover part of the need", async () => {
    const { supabase, capturedUpdate } = buildSupabase({
      profile: {
        funding_need_amount: 1_000_000,
        local_match_need_amount: 100_000,
        updated_at: "2026-04-10T00:00:00Z",
      },
      awards: [
        {
          id: "award-1",
          awarded_amount: 400_000,
          match_amount: 40_000,
          risk_flag: "watch",
          obligation_due_at: "2026-08-01T00:00:00Z",
          updated_at: "2026-04-15T00:00:00Z",
          created_at: "2026-04-15T00:00:00Z",
        },
      ],
    });

    const result = await rebuildProjectRtpPosture({
      supabase,
      projectId: "project-1",
      workspaceId: "workspace-1",
      now: () => new Date("2026-04-16T00:00:00.000Z"),
    });

    expect(result.error).toBeNull();
    expect(result.posture?.status).toBe("partially_funded");
    expect(result.posture?.awardRiskCount).toBe(1);
    expect(capturedUpdate.values?.rtp_posture).toMatchObject({
      status: "partially_funded",
      awardCount: 1,
    });
  });

  it("marks a project unfunded when no awards exist for a known need", async () => {
    const { supabase, capturedUpdate } = buildSupabase({
      profile: {
        funding_need_amount: 500_000,
        local_match_need_amount: 0,
        updated_at: "2026-04-10T00:00:00Z",
      },
      awards: [],
    });

    const result = await rebuildProjectRtpPosture({
      supabase,
      projectId: "project-1",
      workspaceId: "workspace-1",
      now: () => new Date("2026-04-16T00:00:00.000Z"),
    });

    expect(result.error).toBeNull();
    expect(result.posture?.status).toBe("unfunded");
    expect(result.posture?.pipelineStatus).toBe("unfunded");
    expect(capturedUpdate.values?.rtp_posture).toMatchObject({
      status: "unfunded",
      awardCount: 0,
    });
  });

  it("credits pursued opportunities in the pipeline status", async () => {
    const { supabase } = buildSupabase({
      profile: {
        funding_need_amount: 1_000_000,
        local_match_need_amount: 0,
        updated_at: "2026-04-10T00:00:00Z",
      },
      awards: [],
      opportunities: [
        {
          id: "call", expected_award_amount: 1_200_000,
          decision_state: "pursue",
          opportunity_status: "open",
          closes_at: "2026-06-01T00:00:00Z",
          updated_at: "2026-04-14T00:00:00Z",
          created_at: "2026-04-14T00:00:00Z",
        },
      ],
    });

    const result = await rebuildProjectRtpPosture({
      supabase,
      projectId: "project-1",
      workspaceId: "workspace-1",
      now: () => new Date("2026-04-16T00:00:00.000Z"),
    });

    expect(result.error).toBeNull();
    expect(result.posture?.status).toBe("unfunded");
    expect(result.posture?.pipelineStatus).toBe("likely_covered");
    expect(result.posture?.pursuedOpportunityCount).toBe(1);
  });

  it("surfaces the update error when the projects write fails", async () => {
    const { supabase } = buildSupabase({
      profile: {
        funding_need_amount: 500_000,
        local_match_need_amount: 0,
        updated_at: "2026-04-10T00:00:00Z",
      },
      awards: [
        {
          id: "award-1",
          awarded_amount: 500_000,
          match_amount: 0,
          risk_flag: "none",
          obligation_due_at: null,
          updated_at: openAward.updated_at,
          created_at: openAward.created_at,
        },
      ],
      updateError: { message: "permission denied", code: "42501" },
    });

    const result = await rebuildProjectRtpPosture({
      supabase,
      projectId: "project-1",
      workspaceId: "workspace-1",
    });

    expect(result.error).toEqual({ message: "permission denied", code: "42501" });
    expect(result.posture).not.toBeNull();
    expect(result.updatedAt).toBeNull();
  });

  it("keeps posture invalidated when the selected deposits do not settle a paid request", async () => {
    const invoice = { id: "invoice", status: "paid", amount: 1000, retention_percent: 0, retention_amount: 0,
      net_amount: 1000, due_date: null, invoice_date: null, created_at: openAward.created_at };
    for (const amount of [deposit.amount, "979.99"]) {
      const later = { ...invoice, id: "later", request_receipts: [{ ...deposit, amount }] };
      const { supabase, capturedUpdate, projections } = buildSupabase({
        profile: null, awards: [], invoices: [{ ...invoice, request_receipts: [] }, later],
      });
      const result = await rebuildProjectRtpPosture({ supabase, projectId: "project-1", workspaceId: "workspace-1" });
      expect(projections.billing_invoice_records).toContain("request_receipts:request_receipt_history");
      expect(Boolean(result.error)).toBe(amount !== deposit.amount);
      expect(Boolean(capturedUpdate.values)).toBe(amount === deposit.amount);
    }
  });

  it.each(["missing profile response", "missing award status", "duplicate awards", "duplicate opportunities", "duplicate invoices"])("keeps the posture invalidated after %s", async fault => {
    const award = { id: "a", awarded_amount: 200000, match_amount: 50000, risk_flag: fault === "missing award status" ? "" : "none",
      obligation_due_at: null, updated_at: openAward.updated_at, created_at: openAward.created_at };
    const opportunity = { id: "call", expected_award_amount: 50000, decision_state: "pursue", opportunity_status: "open",
      closes_at: null, created_at: openAward.created_at, updated_at: openAward.updated_at };
    const invoice = { id: "invoice", request_receipts: [], status: "paid", amount: 100, retention_percent: 0, retention_amount: 0,
      net_amount: 100, due_date: null, invoice_date: null, created_at: openAward.created_at };
    const { supabase, persisted, capturedUpdate } = buildSupabase({
      opportunities: fault === "duplicate opportunities" ? [opportunity, opportunity] : [],
      invoices: fault === "duplicate invoices" ? [invoice, invoice] : [],
      profile: null, missingProfileBody: fault === "missing profile response",
      awards: fault === "duplicate awards" ? [award, award] : [award],
    });
    const result = await rebuildProjectRtpPosture({ supabase, projectId: "project-1", workspaceId: "workspace-1" });
    expect(result.error).toBeTruthy();
    expect(capturedUpdate.values).toBeUndefined();
    expect(persisted()).toBeNull();
  });

  it("returns early with an error when the profile read fails", async () => {
    const { supabase } = buildSupabase({
      profile: null,
      awards: [],
      profileError: { message: "profile read failed" },
    });

    const result = await rebuildProjectRtpPosture({
      supabase,
      projectId: "project-1",
      workspaceId: "workspace-1",
    });

    expect(result.error?.message).toBe("profile read failed");
    expect(result.posture).toBeNull();
    expect(result.updatedAt).toBeNull();
  });
  it("refuses stale funded persistence when a source changes after the award read",async()=>{
    const {supabase,persisted,capturedUpdate,projections}=buildSupabase({profile:{funding_need_amount:100,local_match_need_amount:0,updated_at:"2026-04-10T00:00:00Z"},awards:[{id:"a",awarded_amount:100,match_amount:0,risk_flag:'none',obligation_due_at:null,updated_at:openAward.updated_at,created_at:openAward.created_at}],advanceEpochAfterAwardRead:true});
    const result=await rebuildProjectRtpPosture({supabase,projectId:'project-1',workspaceId:'workspace-1'});
    expect(result.error?.code).toBe('PT409');expect(result.posture).toBeNull();expect(persisted()).toBeNull();
    expect(capturedUpdate.where).toContainEqual(['funding_source_epoch',7]);
    for(const field of ['id','current_handoff_revision_id','latest_handoff_revision_id','currency_code','has_source_backed_issuance'])expect(projections.funding_awards.split(', ')).toContain(field);
  });

  it.each([
    { data: null, error: null },
    { data: null, error: { code: "PGRST116", details: "The result contains 0 rows", message: "No rows" } },
  ])("refuses a zero-row invalidation before reading funding or persisting ($error)", async (invalidationResult) => {
    const { supabase, capturedUpdate, projections } = buildSupabase({ profile: null, awards: [], invalidationResult });
    const result = await rebuildProjectRtpPosture({ supabase, projectId: "project-1", workspaceId: "workspace-1" });
    expect(result).toEqual({ posture: null, updatedAt: null, error: { code: "PT409", message: "No project matched posture invalidation. No rebuild was persisted." } });
    expect(projections).toEqual({});
    expect(capturedUpdate.values).toBeUndefined();
  });

  it("keeps a real invalidation failure distinct from zero matched rows", async () => {
    const { supabase, projections } = buildSupabase({ profile: null, awards: [], invalidationResult: { data: null, error: { code: "42501", message: "Permission denied" } } });
    const result = await rebuildProjectRtpPosture({ supabase, projectId: "project-1", workspaceId: "workspace-1" });
    expect(result.error).toEqual({ code: "42501", message: "Cannot invalidate previous RTP posture before rebuild" });
    expect(projections).toEqual({});
  });

});
