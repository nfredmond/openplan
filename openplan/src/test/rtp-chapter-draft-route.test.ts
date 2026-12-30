import { pagingFake } from "./helpers/paging-fake";
import { sortedSelectColumns } from "./helpers/sorted-select-columns";
import { createAiUsageMeterFake, reserveThroughFakeMeter } from "./helpers/ai-usage-meter-fake";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { ENGAGEMENT_NARRATIVE_CAVEAT } from "@/lib/grants/engagement-evidence";
import { KB_NARRATIVE_CAVEAT } from "@/lib/grants/kb-evidence";
import { PUBLIC_COMMENT_FIELDS } from "@/lib/rtp/comment-response";

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const generateTextMock = vi.fn();
const anthropicMock = vi.fn((..._args: unknown[]) => "mock-anthropic-model");
const reserveAiUsageMock = vi.fn();
const keySourceMock = vi.fn();
const meter = createAiUsageMeterFake();
const loadCountyRunModelingEvidenceMock = vi.fn();
const loadKnowledgeBaseExcerptsMock = vi.fn();

const CYCLE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHAPTER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const DRAFT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const draftSingleMock = vi.fn();
const draftSelectMock = vi.fn(() => ({ single: draftSingleMock }));
const draftInsertMock = vi.fn(() => ({ select: draftSelectMock }));

const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

vi.mock("ai", () => ({
  generateText: (...args: unknown[]) => generateTextMock(...args),
  wrapLanguageModel: ({ model }: { model: unknown }) => model,
}));

vi.mock("@ai-sdk/anthropic", () => ({
  anthropic: (...args: unknown[]) => anthropicMock(...args),
  createAnthropic: () => (...args: unknown[]) => anthropicMock(...args),
}));

vi.mock("@/lib/runtime/ai-rate-limit", () => ({
  reserveAiUsage: (...args: unknown[]) => reserveAiUsageMock(...args),
}));

// Who pays for the call, as the AI limiter sees it (the shared key unless a
// test says otherwise). Everything else in the module is real.
vi.mock("@/lib/integrations/anthropic-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/integrations/anthropic-access")>()),
  anthropicKeySource: () => keySourceMock(),
}));

vi.mock("@/lib/models/evidence-backbone", () => ({
  loadCountyRunModelingEvidence: (...args: unknown[]) => loadCountyRunModelingEvidenceMock(...args),
}));

vi.mock("@/lib/knowledge-base/retrieval", () => ({
  loadKnowledgeBaseExcerpts: (...args: unknown[]) => loadKnowledgeBaseExcerptsMock(...args),
  excerptPageLabel: (pageFrom: number | null, pageTo: number | null) =>
    pageFrom == null ? "" : pageTo == null || pageTo === pageFrom ? `p. ${pageFrom}` : `pp. ${pageFrom}-${pageTo}`,
}));

import { POST as postChapterDraft, PATCH as patchChapterDraft } from "@/app/api/rtp-cycles/[rtpCycleId]/chapters/[chapterId]/draft/route";

function jsonRequest(method: string, payload: unknown = {}) {
  return new NextRequest(
    `http://localhost/api/rtp-cycles/${CYCLE_ID}/chapters/${CHAPTER_ID}/draft`,
    {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
}

function routeContext() {
  return { params: Promise.resolve({ rtpCycleId: CYCLE_ID, chapterId: CHAPTER_ID }) };
}

const baseChapter = {
  id: CHAPTER_ID,
  workspace_id: WORKSPACE_ID,
  rtp_cycle_id: CYCLE_ID,
  title: "Financial Element",
  section_type: "financial",
  status: "drafting",
  summary: "How the constrained plan is paid for.",
  guidance: "Lead with the constrained portfolio and its committed dollars.",
};

const baseCycle = {
  id: CYCLE_ID,
  title: "2050 Regional Transportation Plan",
  status: "draft",
  geography_label: "Example County",
  horizon_start_year: 2026,
  horizon_end_year: 2050,
  adoption_target_date: "2027-06-01",
  public_review_open_at: null,
  public_review_close_at: null,
};

const comment = (overrides: Record<string, unknown> = {}) => ({
  id: "item-1", campaign_id: "camp-1", category_id: null, status: "approved", source_type: "public",
  created_at: "2026-07-01T00:00:00.000Z", updated_at: "2026-07-01T00:00:00.000Z",
  visibility: null, private_note: null, internal_note: null, ...overrides,
});

type ReadFixture = { data: unknown; error: { message: string } | null };
type FinancialTable = "funding_awards" | "funding_opportunities" | "billing_invoice_records";
type FinancialSelect = { table: FinancialTable; columns: string };

function chainable(fixture: ReadFixture, onSelect?: (columns: string) => void) {
  const result = fixture;
  const chain: Record<string, unknown> = {
    maybeSingle: vi.fn(async () => result),
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
    /**
     * SLICES, the way PostgREST does. The engagement-comment read pages,
     * because its counts are printed in a chapter that goes to a funder and a
     * capped read reports no error. A `range` that ignored its arguments and
     * returned the whole fixture would model a server with no row cap — the one
     * server on which that defect cannot appear.
     */
    range: vi.fn(pagingFake(() => result, { serverCap: 1000, exactCount: true }).range),
  };
  chain.select = vi.fn((columns: string) => {
    onSelect?.(columns);
    return chain;
  });
  for (const method of ["eq", "in", "order", "limit"]) {
    chain[method] = vi.fn(() => chain);
  }
  return chain;
}

function installClient(overrides?: {
  chapter?: Record<string, unknown> | null;
  membership?: Record<string, unknown> | null;
  storedDraft?: Record<string, unknown> | null;
  /**
   * Table name -> the error that table's read answers with. Without this the
   * harness hands back its fixture no matter what the route asks for, so the
   * failure path the route now has is unreachable and a test over it proves
   * nothing.
   */
  readErrors?: Record<string, { message: string }>;
  financialReads?: Partial<Record<FinancialTable, ReadFixture>>;
  comments?: Array<Record<string, unknown>>;
}) {
  const financialSelects: FinancialSelect[] = [];
  const chapter = overrides?.chapter === undefined ? baseChapter : overrides.chapter;
  const membership =
    overrides?.membership === undefined
      ? { workspace_id: WORKSPACE_ID, role: "member" }
      : overrides.membership;

  createClientMock.mockResolvedValue({
    auth: { getUser: authGetUserMock },
    from: vi.fn((table: string) => {
      const readError = overrides?.readErrors?.[table] ?? null;
      if (table === "document_narrative_drafts") {
        const lookup = chainable({
          data: readError ? null : (overrides?.storedDraft ?? null),
          error: readError,
        });
        return { ...lookup, insert: draftInsertMock, update: updateMock };
      }
      if (readError) return chainable({ data: null, error: readError });
      if (table === "funding_awards" || table === "funding_opportunities" || table === "billing_invoice_records") {
        return chainable(overrides?.financialReads?.[table] ?? { data: [], error: null }, (columns) => {
          financialSelects.push({ table, columns });
        });
      }
      if (table === "rtp_cycle_chapters") return chainable({ data: chapter, error: null });
      if (table === "workspace_members") return chainable({ data: membership, error: null });
      if (table === "rtp_cycles") return chainable({ data: baseCycle, error: null });
      if (table === "project_rtp_cycle_links") {
        return chainable({
          data: [
            {
              id: "link-1",
              project_id: "44444444-4444-4444-8444-444444444444",
              portfolio_role: "constrained",
              projects: { id: "44444444-4444-4444-8444-444444444444", name: "Main St Bridge", status: "active", updated_at: null },
            },
          ],
          error: null,
        });
      }
      if (table === "engagement_campaigns") {
        return chainable({ data: [{ id: "camp-1", rtp_cycle_chapter_id: null }], error: null });
      }
      if (table === "engagement_items") {
        // Asked for only what the shared count reads, so the fixture answers only that.
        return chainable({ data: overrides?.comments ?? [comment()], error: null }, (columns) => expect(columns).toBe(PUBLIC_COMMENT_FIELDS));
      }
      if (table === "county_runs") {
        return chainable({
          data: [
            {
              id: "county-1",
              workspace_id: WORKSPACE_ID,
              run_name: "Countywide screening",
              geography_label: "Example County",
              stage: "validated-screening",
              updated_at: "2026-07-10T00:00:00.000Z",
            },
          ],
          error: null,
        });
      }
      if (table === "project_funding_profiles") {
        return chainable({
          data: [
            {
              project_id: "44444444-4444-4444-8444-444444444444",
              funding_need_amount: 500000,
              local_match_need_amount: 0,
              updated_at: null,
            },
          ],
          error: null,
        });
      }
      return chainable({ data: [], error: null });
    }),
  });
  return financialSelects;
}

const FINANCIAL_PROJECTIONS: Record<FinancialTable, string> = {
  funding_awards: "project_id, awarded_amount, match_amount, match_posture, risk_flag, obligation_due_at, obligated_on, updated_at, created_at, id, latest_handoff_revision_id, current_handoff_revision_id, currency_code, has_source_backed_issuance, funding_opportunity_id",
  funding_opportunities: "id, project_id, expected_award_amount, decision_state, opportunity_status, closes_at, updated_at, created_at, has_source_backed_issuance",
  billing_invoice_records: "id, project_id, status, amount, retention_percent, retention_amount, net_amount, due_date, invoice_date, created_at, funding_award_id, award_handoff_revision_id, currency_code, handoff_applicable_revision_id",
};
const FINANCIAL_TABLES = Object.keys(FINANCIAL_PROJECTIONS) as FinancialTable[];

/** One award, one opportunity and one invoice on the linked project. */
function financialReads(): Record<FinancialTable, ReadFixture> {
  const projectId = "44444444-4444-4444-8444-444444444444";
  const awardId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  return {
    funding_awards: { data: [{ project_id: projectId, id: awardId, awarded_amount: "100.01", match_amount: "0.00", match_posture: "not_required", risk_flag: "none", obligation_due_at: null, updated_at: null, created_at: null, latest_handoff_revision_id: null, current_handoff_revision_id: null, currency_code: null, has_source_backed_issuance: false }], error: null },
    funding_opportunities: { data: [{ id: "call", project_id: projectId, expected_award_amount: "25.01", decision_state: "pursue", opportunity_status: "open", closes_at: null, updated_at: "2026-01-01T00:00:00Z", created_at: "2026-01-01T00:00:00Z", has_source_backed_issuance: false }], error: null },
    billing_invoice_records: { data: [{ id: "invoice", project_id: projectId, status: "paid", amount: "10.01", retention_percent: "0", retention_amount: "0.00", net_amount: "10.01", due_date: null, invoice_date: null, created_at: "2026-01-01T00:00:00Z", request_receipts: [], funding_award_id: awardId, award_handoff_revision_id: null, currency_code: null, handoff_applicable_revision_id: null }], error: null },
  };
}

function expectFinancialSelects(selects: FinancialSelect[]) {
  for (const table of FINANCIAL_TABLES) {
    const asked = selects.filter((select) => select.table === table);
    expect(asked.length).toBeGreaterThan(0);
    for (const { columns } of asked) {
      expect(sortedSelectColumns(columns)).toEqual(expect.arrayContaining(sortedSelectColumns(FINANCIAL_PROJECTIONS[table])));
    }
  }
}

const updateSingleMock = vi.fn();
const updateSelectMock = vi.fn(() => ({ single: updateSingleMock }));
const updateEqMock = vi.fn(() => ({ select: updateSelectMock }));
const updateMock = vi.fn(() => ({ eq: updateEqMock }));

describe("/api/rtp-cycles/[rtpCycleId]/chapters/[chapterId]/draft POST", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    vi.stubEnv("OPENPLAN_ASSISTANT_MODEL", "");

    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    keySourceMock.mockReturnValue("env");
    meter.count.mockResolvedValue({ count: 0, error: null });
    meter.insert.mockResolvedValue({ error: null });
    reserveAiUsageMock.mockImplementation(await reserveThroughFakeMeter(meter));
    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    loadCountyRunModelingEvidenceMock.mockResolvedValue({ evidence: null, error: null });
    loadKnowledgeBaseExcerptsMock.mockResolvedValue({
      excerpts: [
        {
          chunkId: "chunk-1",
          documentId: "doc-1",
          documentTitle: "Adopted 2045 RTP",
          docKind: "plan",
          pageFrom: 12,
          pageTo: 12,
          chunkIndex: 0,
          snippet: "The financial element totals were updated in the prior cycle.",
          rank: 1,
          extractionSource: "text_layer",
        },
      ],
      error: null,
      searched: true,
    });

    draftSingleMock.mockResolvedValue({
      data: {
        id: DRAFT_ID,
        target_kind: "rtp_chapter",
        target_id: CHAPTER_ID,
        section_key: null,
        draft_markdown: "Drafted chapter narrative.",
        model: "claude-opus-4-8",
        status: "draft",
      },
      error: null,
    });

    generateTextMock.mockResolvedValue({
      text: 'The chapter is drafting. [fact:fact_1] Uncited filler sentence here.',
      usage: { inputTokens: 1500, outputTokens: 900, totalTokens: 2400 },
    });

    installClient();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 401 when unauthenticated", async () => {
    authGetUserMock.mockResolvedValue({ data: { user: null } });
    const response = await postChapterDraft(jsonRequest("POST"), routeContext());
    expect(response.status).toBe(401);
    expect(generateTextMock).not.toHaveBeenCalled();
  });

  it("returns a typed 503 ai_offline error when ANTHROPIC_API_KEY is empty", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "  ");
    const response = await postChapterDraft(jsonRequest("POST"), routeContext());
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "ai_offline" });
  });

  it("returns 429 without a model call when the workspace AI allowance is exhausted", async () => {
    meter.count.mockResolvedValue({ count: 20, error: null });

    const response = await postChapterDraft(jsonRequest("POST"), routeContext());

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("300");
    expect(generateTextMock).not.toHaveBeenCalled();
    expect(meter.insert).not.toHaveBeenCalled();
  });

  it("counts the call before making it, with this route's bucket and event keys", async () => {
    const response = await postChapterDraft(jsonRequest("POST"), routeContext());

    expect(response.status).toBe(201);
    expect(reserveAiUsageMock).toHaveBeenCalledTimes(1);
    expect(reserveAiUsageMock).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      bucketKey: "document_narrative_draft",
      eventKey: "rtp_chapter_narrative_draft",
      sourceRoute: "/api/rtp-cycles/[rtpCycleId]/chapters/[chapterId]/draft",
      metadataJson: { model: "claude-opus-5-6", chapterId: CHAPTER_ID },
    });
    expect(meter.insert).toHaveBeenCalledTimes(1);
    expect(meter.insert.mock.invocationCallOrder[0]).toBeLessThan(generateTextMock.mock.invocationCallOrder[0]);
  });

  it.each([
    ["the usage lookup", () => meter.count.mockResolvedValue({ count: null, error: { message: "SYNTHETIC count failure" } })],
    ["the usage record", () => meter.insert.mockResolvedValue({ error: { message: "SYNTHETIC insert failure" } })],
  ])("makes no call when %s fails and the deployment's shared key pays", async (_label, breakMeter) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    breakMeter();

    const response = await postChapterDraft(jsonRequest("POST"), routeContext());

    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("SYNTHETIC");
    expect(generateTextMock).not.toHaveBeenCalled();
    expect(draftInsertMock).not.toHaveBeenCalled();
  });

  it("still calls the model on the workspace's own key when the usage meter fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    keySourceMock.mockReturnValue("workspace");
    meter.count.mockResolvedValue({ count: null, error: { message: "SYNTHETIC count failure" } });
    meter.insert.mockResolvedValue({ error: { message: "SYNTHETIC insert failure" } });

    const response = await postChapterDraft(jsonRequest("POST"), routeContext());

    expect(response.status).toBe(201);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
  });

  it("returns 403 for a viewer", async () => {
    installClient({ membership: { workspace_id: WORKSPACE_ID, role: "viewer" } });
    const response = await postChapterDraft(jsonRequest("POST"), routeContext());
    expect(response.status).toBe(403);
    expect(generateTextMock).not.toHaveBeenCalled();
  });

  it.each([
    ["only a staff note", [comment({ category_id: "topic", source_type: "internal" })], "0 submitted comments: 0 approved, 0 ready for handoff, 0 pending moderation."],
    ["only a private comment", [comment({ category_id: "topic", private_note: "true" })], "0 submitted comments: 0 approved, 0 ready for handoff, 0 pending moderation."],
    ["a sorted and a waiting comment beside a staff note", [
      comment({ category_id: "topic" }), comment({ id: "item-2", status: "pending" }), comment({ id: "item-3", source_type: "internal" }),
    ], "2 submitted comments: 1 approved, 1 ready for handoff, 1 pending moderation."],
  ])("counts comments as the packet does with %s", async (_case, comments, sentence) => {
    installClient({ comments });
    expect((await postChapterDraft(jsonRequest("POST"), routeContext())).status).toBe(201);
    const { prompt } = generateTextMock.mock.calls[0][0] as { prompt: string };
    expect(prompt).toContain(sentence);
  });

  it("grounds the prompt in cycle facts and stores the validated draft", async () => {
    const response = await postChapterDraft(jsonRequest("POST"), routeContext());
    expect(response.status).toBe(201);

    const generationArgs = generateTextMock.mock.calls[0][0] as { prompt: string };
    // Chapter + cycle metadata as citable facts, with real recorded values.
    expect(generationArgs.prompt).toContain('The RTP chapter "Financial Element"');
    expect(generationArgs.prompt).toContain("2050 Regional Transportation Plan");
    expect(generationArgs.prompt).toContain("planning horizon 2026–2050");
    expect(generationArgs.prompt).toContain("1 project is linked to this RTP cycle: 1 constrained.");
    // The engagement caveat contract and the KB caveat contract ship verbatim.
    expect(generationArgs.prompt).toContain(ENGAGEMENT_NARRATIVE_CAVEAT);
    expect(generationArgs.prompt).toContain(KB_NARRATIVE_CAVEAT);
    expect(generationArgs.prompt).toContain('"Adopted 2045 RTP"');
    expect(generationArgs.prompt).toContain("CITATIONS ARE MANDATORY");
    expect(generationArgs.prompt).toContain("NEVER upgrade a claim");

    // Knowledge Base retrieval is workspace-scoped and queried with THIS
    // chapter's own words (title, summary, guidance) plus the cycle title —
    // fixture-distinct values, so a hardcoded query could not pass.
    expect(loadKnowledgeBaseExcerptsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WORKSPACE_ID,
        query:
          "Financial Element. How the constrained plan is paid for.. " +
          "Lead with the constrained portfolio and its committed dollars.. " +
          "2050 Regional Transportation Plan",
      })
    );

    // The stored row is chapter-targeted with grounding stats + facts hash.
    const insertPayload = (draftInsertMock.mock.calls[0] as unknown[])[0] as {
      workspace_id: string;
      target_kind: string;
      target_id: string;
      section_key: string | null;
      status: string;
      facts_hash: string;
      grounded_sentence_count: number;
      total_sentence_count: number;
      grounding_json: { mode: string; is_fully_grounded: boolean; knowledge_base: unknown };
    };
    expect(insertPayload.workspace_id).toBe(WORKSPACE_ID);
    expect(insertPayload.target_kind).toBe("rtp_chapter");
    expect(insertPayload.target_id).toBe(CHAPTER_ID);
    expect(insertPayload.section_key).toBeNull();
    expect(insertPayload.status).toBe("draft");
    expect(insertPayload.facts_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(insertPayload.grounded_sentence_count).toBe(1);
    expect(insertPayload.total_sentence_count).toBe(2);
    expect(insertPayload.grounding_json.is_fully_grounded).toBe(false);
    // The stored record says the uploaded-document search ran and matched one.
    expect(insertPayload.grounding_json.knowledge_base).toEqual({
      searched: true,
      excerpt_count: 1,
      error: null,
    });

    // Metered into the shared document-narrative bucket after success.
    expect(reserveAiUsageMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WORKSPACE_ID,
        bucketKey: "document_narrative_draft",
        eventKey: "rtp_chapter_narrative_draft",
      })
    );
  });

  it("drafts from the linked projects' awards, opportunities and invoices", async () => {
    const selects = installClient({ financialReads: financialReads() });
    const response = await postChapterDraft(jsonRequest("POST"), routeContext());
    expect(response.status).toBe(201);
    expectFinancialSelects(selects);
    expect(generateTextMock).toHaveBeenCalledTimes(1);
    expect(anthropicMock).toHaveBeenCalledTimes(1);
    expect(meter.insert).toHaveBeenCalledTimes(1);
    expect(draftInsertMock).toHaveBeenCalledTimes(1);
    expect(mockAudit.error).not.toHaveBeenCalled();
  });

  it.each(FINANCIAL_TABLES)("does not draft from an unfinished %s read", async (table) => {
    const reads = financialReads();
    // More rows than the read will page through: it reports the read as unfinished.
    const [row] = reads[table].data as unknown[];
    reads[table] = { data: Array.from({ length: 100_001 }, () => row), error: null };
    installClient({ financialReads: reads });
    const response = await postChapterDraft(jsonRequest("POST"), routeContext());
    expect(response.status).toBe(500);
    expect(generateTextMock).not.toHaveBeenCalled();
    expect(anthropicMock).not.toHaveBeenCalled();
    expect(meter.insert).not.toHaveBeenCalled();
    expect(draftInsertMock).not.toHaveBeenCalled();
  });

  it("respects the OPENPLAN_ASSISTANT_MODEL override", async () => {
    vi.stubEnv("OPENPLAN_ASSISTANT_MODEL", "claude-haiku-4-5");
    const response = await postChapterDraft(jsonRequest("POST"), routeContext());
    expect(response.status).toBe(201);
    expect(anthropicMock).toHaveBeenCalledWith("claude-haiku-4-5");
  });

  it("still drafts when the knowledge base cannot be searched — but DISCLOSES the failure", async () => {
    // A missing KB excerpt never becomes an absence claim in the prose, so the
    // draft proceeds (unlike the evidence reads below, which refuse). What it
    // may NOT do is store the same record as a corpus that matched nothing.
    loadKnowledgeBaseExcerptsMock.mockResolvedValue({
      excerpts: [],
      error: { message: "canceling statement due to statement timeout", schemaPending: false },
      searched: true,
    });

    const response = await postChapterDraft(jsonRequest("POST"), routeContext());

    expect(response.status).toBe(201);
    const prompt = (generateTextMock.mock.calls[0][0] as { prompt: string }).prompt;
    expect(prompt).not.toContain("An uploaded document");

    const insertPayload = (draftInsertMock.mock.calls[0] as unknown[])[0] as {
      grounding_json: { knowledge_base: unknown };
    };
    expect(insertPayload.grounding_json.knowledge_base).toEqual({
      searched: true,
      excerpt_count: 0,
      error: { message: "canceling statement due to statement timeout", schema_pending: false },
    });
    expect(mockAudit.warn).toHaveBeenCalledWith(
      "chapter_draft_kb_search_failed",
      expect.objectContaining({
        chapterId: CHAPTER_ID,
        workspaceId: WORKSPACE_ID,
        message: expect.stringContaining("statement timeout"),
      })
    );
  });

  it("records a corpus that matched nothing as searched-and-empty, with no failure logged", async () => {
    loadKnowledgeBaseExcerptsMock.mockResolvedValue({ excerpts: [], error: null, searched: true });

    const response = await postChapterDraft(jsonRequest("POST"), routeContext());

    expect(response.status).toBe(201);
    const insertPayload = (draftInsertMock.mock.calls[0] as unknown[])[0] as {
      grounding_json: { knowledge_base: unknown };
    };
    expect(insertPayload.grounding_json.knowledge_base).toEqual({
      searched: true,
      excerpt_count: 0,
      error: null,
    });
    expect(mockAudit.warn).not.toHaveBeenCalledWith(
      "chapter_draft_kb_search_failed",
      expect.anything()
    );
  });

  it("returns 502 without persisting when generation fails, keeping the reservation", async () => {
    generateTextMock.mockRejectedValue(new Error("model unavailable"));
    const response = await postChapterDraft(jsonRequest("POST"), routeContext());
    expect(response.status).toBe(502);
    expect(draftInsertMock).not.toHaveBeenCalled();
    // The call was counted before it was made, and a failed call keeps
    // its reservation (ai-rate-limit.ts, reserveAiUsage).
    expect(meter.insert).toHaveBeenCalledTimes(1);
  });

  it("reads a missing drafts TABLE as a pending migration, not a server fault", async () => {
    // The classifier this route used to carry itself matched only `column …
    // does not exist`, `relation … does not exist` and `schema cache`, so
    // PostgREST's table-not-found wording fell through to a bare 500 that told
    // the operator nothing about the migration they had not applied.
    draftSingleMock.mockResolvedValue({
      data: null,
      error: { message: "Could not find the table 'public.document_narrative_drafts'" },
    });

    const response = await postChapterDraft(jsonRequest("POST"), routeContext());

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      hint: expect.stringContaining("20260727000013_document_narrative_drafts"),
    });
  });

  describe("a failed evidence read never becomes an absence in the chapter", () => {
    /**
     * Each of these feeds the numbered fact list the model may cite. A read that
     * came back empty because it FAILED is indistinguishable from a cycle that
     * genuinely has none of the thing, so the draft states the absence as
     * settled fact in a chapter that goes out under the agency's name.
     */
    const EVIDENCE_READS: Array<[table: string, subject: string]> = [
      ["project_rtp_cycle_links", "linked projects"],
      ["engagement_campaigns", "engagement campaigns"],
      ["county_runs", "model runs"],
      ["project_funding_profiles", "project funding profiles"],
      ["funding_awards", "funding awards"],
      ["funding_opportunities", "funding opportunities"],
      ["billing_invoice_records", "grant reimbursement invoices"],
      ["engagement_items", "engagement comments"],
    ];

    function promptsSent(): string {
      return generateTextMock.mock.calls
        .map((call) => (call[0] as { prompt: string }).prompt)
        .join("\n");
    }

    it.each(EVIDENCE_READS)("refuses to draft when %s cannot be read", async (table, subject) => {
      installClient({ readErrors: { [table]: { message: `permission denied for table ${table}` } } });

      const response = await postChapterDraft(jsonRequest("POST"), routeContext());

      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: `Failed to load ${subject}`,
        hint: "This is a read failure, not an empty result.",
      });
      expect(generateTextMock).not.toHaveBeenCalled();
      expect(draftInsertMock).not.toHaveBeenCalled();
      expect(meter.insert).not.toHaveBeenCalled();
      expect(mockAudit.error).toHaveBeenCalledWith(
        "chapter_draft_evidence_load_failed",
        expect.objectContaining({
          chapterId: CHAPTER_ID,
          subject,
          message: `permission denied for table ${table}`,
          pendingSchema: false,
        })
      );
    });

    it("never tells the model the cycle has no linked projects on a failed link read", async () => {
      installClient({
        readErrors: { project_rtp_cycle_links: { message: "permission denied for table project_rtp_cycle_links" } },
      });

      const response = await postChapterDraft(jsonRequest("POST"), routeContext());

      expect(response.status).toBe(500);
      expect(promptsSent()).not.toContain("No projects are linked to this RTP cycle yet.");
    });

    it("never tells the model the cycle drew zero comments on a failed comment read", async () => {
      installClient({
        readErrors: { engagement_items: { message: "permission denied for table engagement_items" } },
      });

      const response = await postChapterDraft(jsonRequest("POST"), routeContext());

      expect(response.status).toBe(500);
      expect(promptsSent()).not.toContain("0 submitted comment");
    });

    it("never tells the model no claim decision is recorded when the evidence loader failed", async () => {
      // The loader hands its failure back rather than deciding it, and the route
      // used to drop it — turning a modelling read it could not perform into a
      // statement that the agency has recorded no claim decision.
      loadCountyRunModelingEvidenceMock.mockResolvedValue({
        evidence: null,
        error: {
          message: "permission denied for table modeling_claim_decisions",
          code: "42501",
          missingSchema: false,
        },
      });

      const response = await postChapterDraft(jsonRequest("POST"), routeContext());

      expect(response.status).toBe(500);
      expect(await response.json()).toMatchObject({ error: "Failed to load modeling evidence" });
      expect(generateTextMock).not.toHaveBeenCalled();
      expect(promptsSent()).not.toContain("no structured claim decision is recorded");
    });

    it("answers 503 when an evidence table is a migration behind", async () => {
      installClient({
        readErrors: { funding_awards: { message: 'relation "public.funding_awards" does not exist' } },
      });

      const response = await postChapterDraft(jsonRequest("POST"), routeContext());

      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: "Funding awards schema is not available yet",
        hint: "This part is not set up on this installation yet. Whoever runs this OpenPlan can turn it on.",
        operatorDetail: "Apply the latest Supabase migrations, then try again.",
      });
      expect(generateTextMock).not.toHaveBeenCalled();
    });
  });
});

describe("/api/rtp-cycles/[rtpCycleId]/chapters/[chapterId]/draft PATCH", () => {
  const storedDraft = {
    id: DRAFT_ID,
    workspace_id: WORKSPACE_ID,
    target_kind: "rtp_chapter",
    target_id: CHAPTER_ID,
    section_key: null,
    draft_markdown: "Drafted chapter narrative. [fact:fact_1]",
    model: "claude-opus-4-8",
    grounding_json: { mode: "annotated" },
    grounded_sentence_count: 1,
    total_sentence_count: 1,
    facts_hash: "hash",
    status: "draft",
    accepted_markdown: null,
    accepted_by: null,
    accepted_at: null,
    created_by: USER_ID,
    created_at: "2026-07-27T00:00:00.000Z",
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    updateSingleMock.mockResolvedValue({ data: { id: DRAFT_ID, status: "accepted" }, error: null });
    installClient({ storedDraft });
  });

  it("flips the draft to accepted as provenance of an editor insert", async () => {
    const response = await patchChapterDraft(
      jsonRequest("PATCH", {
        action: "accept",
        draftId: DRAFT_ID,
        acceptedMarkdown: "Drafted chapter narrative.",
      }),
      routeContext()
    );

    expect(response.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "accepted",
        accepted_markdown: "Drafted chapter narrative.",
        accepted_by: USER_ID,
      })
    );
  });

  it("reports a refused write, not a bare 500, when the update matches no rows", async () => {
    // PostgREST's `.single()` spelling of "your UPDATE changed nothing": PGRST116
    // with a null row, which is not a server fault. Both the chapter and the
    // draft row itself were read through this caller's client first, so the
    // honest answer names the refusal instead of "Failed to update".
    updateSingleMock.mockResolvedValue({
      data: null,
      error: { details: "The result contains 0 rows", code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    });

    const response = await patchChapterDraft(
      jsonRequest("PATCH", { action: "accept", draftId: DRAFT_ID }),
      routeContext()
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: "The chapter draft was not saved",
      details: expect.stringContaining("not be allowed to make this change"),
    });
    expect(mockAudit.error).toHaveBeenCalledWith(
      "draft_review_update_matched_no_rows",
      expect.objectContaining({ draftId: DRAFT_ID, chapterId: CHAPTER_ID, workspaceId: WORKSPACE_ID })
    );
    expect(mockAudit.error).not.toHaveBeenCalledWith("draft_review_update_failed", expect.anything());
  });

  it("keeps the original 500 and audit code when the update genuinely fails", async () => {
    updateSingleMock.mockResolvedValue({ data: null, error: { code: "42501", message: "permission denied" } });

    const response = await patchChapterDraft(
      jsonRequest("PATCH", { action: "dismiss", draftId: DRAFT_ID }),
      routeContext()
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: "Failed to update chapter draft" });
    expect(mockAudit.error).toHaveBeenCalledWith(
      "draft_review_update_failed",
      expect.objectContaining({ draftId: DRAFT_ID, message: "permission denied" })
    );
  });

  it("answers 409 for a dismissed draft — dismissal is terminal", async () => {
    installClient({ storedDraft: { ...storedDraft, status: "dismissed" } });

    const response = await patchChapterDraft(
      jsonRequest("PATCH", { action: "accept", draftId: DRAFT_ID }),
      routeContext()
    );

    expect(response.status).toBe(409);
    expect(updateMock).not.toHaveBeenCalled();
  });
});
