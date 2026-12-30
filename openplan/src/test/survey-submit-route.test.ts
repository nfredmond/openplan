import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createServiceRoleClientMock = vi.fn();
const loadSurveyDefinitionMock = vi.fn();
const loadRecentFingerprintSessionsMock = vi.fn();
const insertSurveyResponseMock = vi.fn();
const receiptMock=vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: () => createServiceRoleClientMock(),
}));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/lib/engagement/survey-responses", () => ({
  loadSurveyRequestReceipt: (...args: unknown[]) => receiptMock(...args),
  loadSurveyDefinition: (...args: unknown[]) => loadSurveyDefinitionMock(...args),
  loadRecentFingerprintSessions: (...args: unknown[]) => loadRecentFingerprintSessionsMock(...args),
  insertRetryableSurveyResponse: (...args: unknown[]) => insertSurveyResponseMock(...args),
  surveyDraftRevision: async () => ({ ok: true, savedAt: "2026-12-29T12:00:00.123456+00:00" }),
  deleteSurveyDraftByTokenHash: async () => ({ ok: true, outcome: "removed" }),
}));

import { surveyQuestionProblem } from "@/lib/engagement/survey";
import { PUBLIC_SUBMISSION_MAX_PER_WINDOW } from "@/lib/engagement/public-submit";
import { POST } from "@/app/api/engage/[shareToken]/survey/submit/route";

const Q_ID = "11111111-1111-4111-8111-111111111111";
const OPT_ID = "22222222-2222-4222-8222-222222222222";
const SHARE_TOKEN = "tok123456";

function question(overrides: Record<string, unknown> = {}) {
  return { id: Q_ID, question_type: "single_choice", prompt: "Pick one", help_text: null, required: true, sort_order: 0, config_json: {}, category_id: null, ...overrides };
}
function stubCampaign(campaign: Record<string, unknown> | null) {
  return {
    from: (table: string) => {
      if (table === "engagement_campaigns") {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: campaign, error: null }) }) }) };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
}
function req(body: unknown) {
  return new NextRequest(`http://localhost/api/engage/${SHARE_TOKEN}/survey/submit`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7" },
    body: JSON.stringify(body),
  });
}
const params = { params: Promise.resolve({ shareToken: SHARE_TOKEN }) };
const OK_CAMPAIGN = { id: "camp-1", status: "active", allow_public_submissions: true, submissions_closed_at: null, survey_one_response_per_fingerprint: false };

describe("POST /api/engage/[shareToken]/survey/submit", () => {
  beforeEach(() => {
    vi.clearAllMocks();receiptMock.mockResolvedValue({data:null,error:null});
    createServiceRoleClientMock.mockReturnValue(stubCampaign(OK_CAMPAIGN));
    loadSurveyDefinitionMock.mockResolvedValue({ questions: [question()], optionsByQuestion: new Map([[Q_ID, [{ id: OPT_ID, question_id: Q_ID, label: "A", value: null, sort_order: 0, metadata_json: {} }]]]) });
    loadRecentFingerprintSessionsMock.mockResolvedValue([]);
    insertSurveyResponseMock.mockResolvedValue({ ok: true, sessionId: "sess-1" });
  });

  it("honeypot cannot manufacture a receipt without valid stored answers", async () => {
    const res = await POST(req({ answers: [], website: "spam" }), params);
    expect(res.status).toBe(400);
    expect(await res.json()).not.toHaveProperty("success", true);
    expect(insertSurveyResponseMock).not.toHaveBeenCalled();
  });

  it("404 when campaign not found", async () => {
    createServiceRoleClientMock.mockReturnValue(stubCampaign(null));
    const res = await POST(req({ answers: [{ questionId: Q_ID, answer: { option_id: OPT_ID } }] }), params);
    expect(res.status).toBe(404);
  });

  it("403 when not accepting submissions", async () => {
    createServiceRoleClientMock.mockReturnValue(stubCampaign({ ...OK_CAMPAIGN, allow_public_submissions: false }));
    const res = await POST(req({ answers: [{ questionId: Q_ID, answer: { option_id: OPT_ID } }] }), params);
    expect(res.status).toBe(403);
  });

  // The form keeps the typed answers on a 403 and loads the page again on a 409, which a closed campaign answers without a form.
  it.each([{ participation_ends_at: "2026-01-01T00:00:00Z" }, { submissions_closed_at: "2026-01-01T00:00:00Z" }, { allow_public_submissions: false }])(
    "says closed, not changed, when closing also changed the survey's version: %j", async (closing) => {
      createServiceRoleClientMock.mockReturnValue(stubCampaign({ ...OK_CAMPAIGN, ...closing, configuration_version_id: "55555555-5555-4555-8555-555555555555" }));
      const res = await POST(req({ configurationVersionId: "66666666-6666-4666-8666-666666666666", answers: [{ questionId: Q_ID, answer: { option_id: OPT_ID } }] }), params);
      expect(res.status).toBe(403);
      expect(insertSurveyResponseMock).not.toHaveBeenCalled();
    });

  it("429 when the fingerprint is rate-limited", async () => {
    const now = new Date().toISOString();
    loadRecentFingerprintSessionsMock.mockResolvedValue(
      Array.from({ length: PUBLIC_SUBMISSION_MAX_PER_WINDOW }, (_, index) => ({ id: `s${index}`, created_at: now }))
    );
    const res = await POST(req({ answers: [{ questionId: Q_ID, answer: { option_id: OPT_ID } }] }), params);
    expect(res.status).toBe(429);
  });

  it("409 when answering an unknown/stale question", async () => {
    const res = await POST(req({ answers: [{ questionId: "33333333-3333-4333-8333-333333333333", answer: { option_id: OPT_ID } }] }), params);
    expect(res.status).toBe(409);
  });

  it("400 with the validation code for an invalid answer", async () => {
    const res = await POST(req({ answers: [{ questionId: Q_ID, answer: { option_id: "99999999-9999-4999-8999-999999999999" } }] }), params);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("UNKNOWN_OPTION");
  });

  it("400 when a required question is unanswered", async () => {
    const res = await POST(req({ answers: [] }), params);
    expect(res.status).toBe(400);
  });

  it("201 pending on a valid submission; inserts the validated answer", async () => {
    const res = await POST(req({ answers: [{ questionId: Q_ID, answer: { option_id: OPT_ID } }], submittedBy: "Jo" }), params);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ success: true, reviewStatus: "pending", sessionId: "sess-1", receivedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) });
    const call = insertSurveyResponseMock.mock.calls[0][1];
    expect(call.status).toBe("pending");
    expect(call.respondentFingerprint).toEqual(expect.any(String));
    expect(call.answers).toHaveLength(1);
    expect(call.answers[0]).toMatchObject({ questionId: Q_ID, questionType: "single_choice", answerText: "A" });
  });

  it("flags (not rejects) a repeat fingerprint when one-response-per-fingerprint is on", async () => {
    createServiceRoleClientMock.mockReturnValue(stubCampaign({ ...OK_CAMPAIGN, survey_one_response_per_fingerprint: true }));
    loadRecentFingerprintSessionsMock.mockResolvedValue([{ id: "old", created_at: "2026-01-01T00:00:00.000Z" }]);
    const res = await POST(req({ answers: [{ questionId: Q_ID, answer: { option_id: OPT_ID } }] }), params);
    expect(res.status).toBe(201);
    expect(insertSurveyResponseMock.mock.calls[0][1].status).toBe("flagged");
  });

  it("accepts a complete ranking of the most options the builder publishes, and no route takes more", async () => {
    const config_json = { require_full: true };
    const most = Array.from({ length: 1001 }, (_, n) => n).findLast((n) => n > 0 && surveyQuestionProblem("ranking", config_json, n) === null)!;
    const send = (count: number) => {
      const ranking = Array.from({ length: count }, (_, n) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`);
      loadSurveyDefinitionMock.mockResolvedValue({
        questions: [question({ question_type: "ranking", config_json })],
        optionsByQuestion: new Map([[Q_ID, ranking.map((id) => ({ id, question_id: Q_ID, label: "A", value: null, sort_order: 0, metadata_json: {} }))]]),
      });
      return POST(req({
        requestId: OPT_ID, answers: [{ questionId: Q_ID, answer: { ranking } }],
        submittedBy: "\u4e2d".repeat(200), resumeToken: "t".repeat(43), savedAt: "2026-12-29T12:00:00.123456+00:00", website: "",
      }), params);
    };
    expect((await send(most)).status).toBe(201);
    expect(insertSurveyResponseMock.mock.calls[0][1].answers[0].answerJson.ranking).toHaveLength(most);
    expect((await send(1001)).status).toBe(413);
  });

  it("skips optional-empty answers (writes no row) while inserting answered ones", async () => {
    const Q2 = "44444444-4444-4444-8444-444444444444";
    loadSurveyDefinitionMock.mockResolvedValue({
      questions: [question(), question({ id: Q2, required: false, question_type: "free_text" })],
      optionsByQuestion: new Map([[Q_ID, [{ id: OPT_ID, question_id: Q_ID, label: "A", value: null, sort_order: 0, metadata_json: {} }]]]),
    });
    const res = await POST(req({ answers: [{ questionId: Q_ID, answer: { option_id: OPT_ID } }, { questionId: Q2, answer: null }] }), params);
    expect(res.status).toBe(201);
    // the empty optional free-text answer is skipped; only the answered question is stored.
    expect(insertSurveyResponseMock.mock.calls[0][1].answers).toHaveLength(1);
  });

  it("rejects a duplicate answer for the same question", async () => {
    const res = await POST(req({ answers: [{ questionId: Q_ID, answer: { option_id: OPT_ID } }, { questionId: Q_ID, answer: { option_id: OPT_ID } }] }), params);
    expect(res.status).toBe(400);
  });
  it("replays the original receipt without interpreting a changed draft revision as new answers", async () => {
    const body = { requestId: OPT_ID, answers: [{ questionId: Q_ID, answer: { option_id: OPT_ID } }], resumeToken: "t".repeat(43) };
    receiptMock.mockResolvedValue({ data: {
      id: "original", created_at: "2026-12-29", request_sha256: createHash("sha256").update(JSON.stringify(body)).digest("hex"),
    }, error: null });
    const response = await POST(req({ ...body, savedAt: "2026-12-29T00:00:00.123456+00:00" }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sessionId: "original", replayed: true, draftCleanup: "unchecked" });
    expect(insertSurveyResponseMock).not.toHaveBeenCalled();
  });

  for(const status of ["closed","archived"])it(`recovers the saved survey receipt after ${status} without accepting new answers`,async()=>{
    createServiceRoleClientMock.mockReturnValue(stubCampaign({...OK_CAMPAIGN,status,allow_public_submissions:false}));
    const body={requestId:"77777777-7777-4777-8777-777777777777",answers:[{questionId:Q_ID,answer:{option_id:OPT_ID}}]};receiptMock.mockResolvedValue({data:{id:"saved-survey",created_at:"2026-09-06",request_sha256:createHash("sha256").update(JSON.stringify(body)).digest("hex")},error:null});
    const response=await POST(req(body),params);expect(response.status).toBe(200);expect(await response.json()).toMatchObject({sessionId:"saved-survey",replayed:true});expect(insertSurveyResponseMock).not.toHaveBeenCalled();
    const edited=await POST(req({...body,answers:[]}),params);expect(edited.status).toBe(409);expect(await edited.json()).toMatchObject({previousReceipt:{submissionId:"saved-survey"}});
    receiptMock.mockResolvedValue({data:null,error:null});expect((await POST(req(body),params)).status).toBe(404);expect(insertSurveyResponseMock).not.toHaveBeenCalled();
  });

  for (const version of [undefined, "66666666-6666-4666-8666-666666666666", "55555555-5555-4555-8555-555555555555"]) {
    it(`requires the current published configuration for new survey answers: ${version ?? "missing"}`,async()=>{
      const select=vi.fn(()=>({eq:()=>({maybeSingle:async()=>({data:{...OK_CAMPAIGN,configuration_version_id:"55555555-5555-4555-8555-555555555555"},error:null})})}));
      createServiceRoleClientMock.mockReturnValue({from:()=>({select})});
      const response=await POST(req({configurationVersionId:version,answers:[{questionId:Q_ID,answer:{option_id:OPT_ID}}]}),params);
      expect(response.status).toBe(version==="55555555-5555-4555-8555-555555555555"?201:409);
      expect(select).toHaveBeenCalledWith(expect.stringContaining("configuration_version_id"));
      if(version!=="55555555-5555-4555-8555-555555555555")expect(insertSurveyResponseMock).not.toHaveBeenCalled();
    });
  }

});
