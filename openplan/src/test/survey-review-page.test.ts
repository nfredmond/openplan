import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const m = vi.hoisted(() => ({ service: vi.fn(), access: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "staff" } } }) } }),
  createServiceRoleClient: m.service,
}));
vi.mock("@/lib/engagement/api", () => ({ loadCampaignAccess: m.access }));

import { GET } from "@/app/api/engagement/campaigns/[campaignId]/survey/review/route";
import { countWaitingSurveyResponses, loadSurveyReviewPage } from "@/lib/engagement/survey-responses";

type Row = Record<string, unknown>;

/** A small table reader that applies the filters it is given, so a missing one changes the answer. */
function client(tables: Record<string, Row[]>, failing?: string) {
  const from = (table: string) => {
    let rows = tables[table] ?? [];
    let countOnly = false;
    const answer = (data: Row[]) => (failing === table ? { data: null, count: null, error: { message: `${table} failed` } } : { data: countOnly ? null : data, count: rows.length, error: null });
    const builder: Record<string, unknown> = {
      select: (columns: string, options?: { head?: boolean }) => {
        countOnly = Boolean(options?.head);
        if (table === "engagement_survey_response_sessions" && !countOnly) {
          expect(columns.split(/,\s*/)).toEqual(expect.arrayContaining(["source_type", "submitted_by", "created_at", "configuration_version_id"]));
        }
        return builder;
      },
      eq: (column: string, value: unknown) => { rows = rows.filter((row) => row[column] === value); return builder; },
      in: (column: string, values: unknown[]) => { rows = rows.filter((row) => values.includes(row[column])); return builder; },
      order: () => builder,
      range: async (first: number, last: number) => answer(rows.slice(first, last + 1)),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer(rows)).then(resolve),
    };
    return builder;
  };
  return { from } as unknown as SupabaseClient;
}

const session = (id: string, status: string, campaign_id = "camp", configuration_version_id: string | null = "v1") => ({ id, status, campaign_id, configuration_version_id });
const answer = (id: string, session_id: string, question_id: string) => ({ id, session_id, question_id, campaign_id: "camp" });
const tables = (sessions: Row[]) => ({
  engagement_survey_response_sessions: sessions,
  engagement_survey_answers: [answer("a1", "s1", "q-last"), answer("a2", "s1", "q-gone"), answer("a3", "s1", "q-first"), answer("a4", "s2", "q-first")],
  engagement_configuration_versions: [{ id: "v1", campaign_id: "camp", definition_json: { questions: [{ id: "q-first" }, { id: "q-last" }] } }],
});

describe("loadSurveyReviewPage", () => {
  const mixed = [session("s1", "pending"), session("s2", "approved"), session("s3", "flagged"), session("s4", "rejected"), session("other", "pending", "another")];

  it("lists only waiting responses of this campaign when asked, and counts them in either view", async () => {
    const waiting = await loadSurveyReviewPage(client(tables(mixed)), "camp", 0, { waitingOnly: true });
    expect(waiting).toMatchObject({ waitingTotal: 2, receivedTotal: 4, page: 0, pageCount: 1 });
    expect(waiting.sessions?.map((row) => row.id)).toEqual(["s1", "s3"]);
    const all = await loadSurveyReviewPage(client(tables(mixed)), "camp", 0);
    expect(all).toMatchObject({ waitingTotal: 2, receivedTotal: 4 });
    expect(all.sessions?.map((row) => row.id)).toEqual(["s1", "s2", "s3", "s4"]);
  });

  it("returns answers in the order the saved survey asked them, unknown questions last", async () => {
    const result = await loadSurveyReviewPage(client(tables([session("s1", "pending")])), "camp", 0);
    expect(result.answers?.map((row) => row.id)).toEqual(["a3", "a1", "a2"]);
  });

  it("answers a page past the end with the last page", async () => {
    const many = Array.from({ length: 21 }, (_, i) => session(`r${i}`, "pending"));
    const result = await loadSurveyReviewPage(client(tables(many)), "camp", 9);
    expect(result).toMatchObject({ page: 1, pageCount: 2 });
    expect(result.sessions?.map((row) => row.id)).toEqual(["r20"]);
  });

  it.each(["engagement_survey_response_sessions", "engagement_survey_answers", "engagement_configuration_versions"])("reports a failed read of %s", async (table) => {
    const result = await loadSurveyReviewPage(client(tables(mixed), table), "camp", 0);
    expect(result.error).toBe(`${table} failed`);
    expect(result.sessions).toBeUndefined();
  });
});

describe("countWaitingSurveyResponses", () => {
  const mixed = [session("s1", "pending"), session("s2", "approved"), session("s3", "flagged"), session("s4", "rejected"), session("other", "pending", "another")];

  it("counts this campaign's pending and flagged responses only", async () => {
    expect(await countWaitingSurveyResponses(client(tables(mixed)), "camp")).toEqual({ count: 2, error: null });
    expect(await countWaitingSurveyResponses(client(tables(mixed)), "another")).toEqual({ count: 1, error: null });
    expect(await countWaitingSurveyResponses(client(tables([session("s2", "approved")])), "camp")).toEqual({ count: 0, error: null });
  });

  it("answers a failed read with no count", async () => {
    expect(await countWaitingSurveyResponses(client(tables(mixed), "engagement_survey_response_sessions"), "camp")).toEqual({
      count: null,
      error: { message: "engagement_survey_response_sessions failed" },
    });
  });
});

describe("GET survey review", () => {
  const campaignId = "00000000-0000-4000-8000-000000000001";
  const get = (query: string) => GET(new NextRequest(`http://local/review?${query}`), { params: Promise.resolve({ campaignId }) });

  it("passes the waiting filter through, refuses an unknown one, and reads nothing without access", async () => {
    m.access.mockResolvedValue({ allowed: true, error: null });
    m.service.mockImplementation(() => client(tables([session("s1", "pending", campaignId), session("s2", "approved", campaignId)])));
    const ids = async (query: string) => ((await (await get(query)).json()) as { sessions: Row[] }).sessions.map((row) => row.id);
    expect(await ids("page=0&status=waiting")).toEqual(["s1"]);
    expect(await ids("page=0")).toEqual(["s1", "s2"]);
    expect((await get("page=0&status=approved")).status).toBe(400);
    m.service.mockClear();
    m.access.mockResolvedValue({ allowed: false, error: null });
    expect((await get("page=0&status=waiting")).status).toBe(403);
    expect(m.service).not.toHaveBeenCalled();
  });
});
