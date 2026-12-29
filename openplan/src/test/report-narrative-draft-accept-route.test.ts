import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();

const REPORT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const DRAFT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "22222222-2222-4222-8222-222222222222";

const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

import { PATCH as patchDraft } from "@/app/api/reports/[reportId]/narrative-draft/[draftId]/route";

const RAW_DRAFT_MARKDOWN =
  "The project is in design. [fact:fact_1] The committed total is $200,000. [fact:fact_2]";

// An annotated grounding summary whose exportability we control per test.
function groundingJson(options: { fullyGrounded: boolean; faithfulnessChecked?: boolean }) {
  return {
    mode: "annotated",
    facts: [
      { fact_id: "fact_1", claim_text: "The project is in design." },
      { fact_id: "fact_2", claim_text: "Committed award dollars: $200,000." },
    ],
    sentences: [
      {
        text: "The project is in design. [fact:fact_1]",
        cited_fact_ids: ["fact_1"],
        is_grounded: true,
        unknown_fact_ids: [],
        unfaithful_claims: [],
      },
      {
        text: "The committed total is $200,000. [fact:fact_2]",
        cited_fact_ids: ["fact_2"],
        is_grounded: options.fullyGrounded,
        unknown_fact_ids: [],
        unfaithful_claims: options.fullyGrounded ? [] : ["200000"],
      },
    ],
    dropped_sentences: [],
    cited_fact_ids: ["fact_1", "fact_2"],
    unknown_fact_ids: [],
    grounded_sentence_count: options.fullyGrounded ? 2 : 1,
    total_sentence_count: 2,
    is_fully_grounded: options.fullyGrounded,
    faithfulness_checked: options.faithfulnessChecked ?? true,
  };
}

function draftRow(overrides?: Record<string, unknown>) {
  return {
    id: DRAFT_ID,
    workspace_id: WORKSPACE_ID,
    target_kind: "report_section",
    target_id: REPORT_ID,
    section_key: "executive_summary",
    draft_markdown: RAW_DRAFT_MARKDOWN,
    model: "claude-opus-4-8",
    grounding_json: groundingJson({ fullyGrounded: true }),
    grounded_sentence_count: 2,
    total_sentence_count: 2,
    facts_hash: "hash-1",
    status: "draft",
    accepted_markdown: null,
    accepted_by: null,
    accepted_at: null,
    created_by: USER_ID,
    created_at: "2026-07-27T00:00:00.000Z",
    ...overrides,
  };
}

const updateSingleMock = vi.fn();
const updateSelectMock = vi.fn(() => ({ single: updateSingleMock }));
const updateEqMock = vi.fn(() => ({ select: updateSelectMock }));
const updateMock = vi.fn(() => ({ eq: updateEqMock }));

function chainable(result: { data: unknown; error: { message: string } | null }) {
  const chain: Record<string, unknown> = {
    maybeSingle: vi.fn(async () => result),
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  for (const method of ["select", "eq", "order", "limit"]) {
    chain[method] = vi.fn(() => chain);
  }
  return chain;
}

function installClient(row: Record<string, unknown> | null, membership: Record<string, unknown> | null = { workspace_id: WORKSPACE_ID, role: "member" }) {
  createClientMock.mockResolvedValue({
    auth: { getUser: authGetUserMock },
    from: vi.fn((table: string) => {
      if (table === "document_narrative_drafts") {
        const lookup = chainable({ data: row, error: null });
        return { ...lookup, update: updateMock };
      }
      if (table === "workspace_members") return chainable({ data: membership, error: null });
      throw new Error(`Unexpected table: ${table}`);
    }),
  });
}

function patchRequest(payload: unknown) {
  return new NextRequest(`http://localhost/api/reports/${REPORT_ID}/narrative-draft/${DRAFT_ID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

function routeContext() {
  return { params: Promise.resolve({ reportId: REPORT_ID, draftId: DRAFT_ID }) };
}

describe("/api/reports/[reportId]/narrative-draft/[draftId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createApiAuditLoggerMock.mockReturnValue(mockAudit);
    authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
    updateSingleMock.mockImplementation(async () => ({
      data: { id: DRAFT_ID, status: "accepted" },
      error: null,
    }));
  });

  it("accepts AS-IS when the stored grounding is exportable, preserving the raw draft", async () => {
    installClient(draftRow());

    const response = await patchDraft(patchRequest({ action: "accept" }), routeContext());

    expect(response.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "accepted",
        accepted_markdown: RAW_DRAFT_MARKDOWN,
        accepted_by: USER_ID,
      })
    );
  });

  it("treats an untouched token-stripped textarea as an as-is acceptance, not an edit", async () => {
    // Not exportable -> as-is must be blocked even though the submitted text
    // differs from the RAW draft (the tokens were stripped for display).
    installClient(draftRow({ grounding_json: groundingJson({ fullyGrounded: false }) }));

    const strippedUnchanged =
      "The project is in design. The committed total is $200,000.";
    const response = await patchDraft(
      patchRequest({ action: "accept", acceptedMarkdown: strippedUnchanged }),
      routeContext()
    );

    expect(response.status).toBe(422);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("blocks as-is acceptance when sentences are flagged, naming the count", async () => {
    installClient(draftRow({ grounding_json: groundingJson({ fullyGrounded: false }) }));

    const response = await patchDraft(patchRequest({ action: "accept" }), routeContext());

    expect(response.status).toBe(422);
    const payload = (await response.json()) as { error: string };
    expect(payload.error).toContain("1 sentence");
    expect(payload.error).toContain("cannot be accepted as-is");
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("blocks as-is acceptance when the faithfulness belt never ran (legacy citation-only pass)", async () => {
    installClient(
      draftRow({ grounding_json: groundingJson({ fullyGrounded: true, faithfulnessChecked: false }) })
    );

    const response = await patchDraft(patchRequest({ action: "accept" }), routeContext());

    expect(response.status).toBe(422);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("accepts operator-EDITED text once the flagged sentence is removed; it becomes operator-authored", async () => {
    installClient(draftRow({ grounding_json: groundingJson({ fullyGrounded: false }) }));

    const edited = "The project is in design. Funding details are being finalized with the board.";
    const response = await patchDraft(
      patchRequest({ action: "accept", acceptedMarkdown: edited }),
      routeContext()
    );

    expect(response.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "accepted",
        accepted_markdown: edited,
        accepted_by: USER_ID,
      })
    );
  });

  describe("each flagged sentence must be reworded or removed", () => {
    // Independent review M-10 (2026-10-11): any change to the text counted as
    // an operator edit, so one changed character anywhere accepted a draft
    // whose flagged sentence still stood word for word.
    async function acceptEdited(edited: string, grounding = groundingJson({ fullyGrounded: false })) {
      installClient(draftRow({ grounding_json: grounding }));
      return patchDraft(patchRequest({ action: "accept", acceptedMarkdown: edited }), routeContext());
    }

    it.each([
      ["a one-character edit to another sentence", "The project is in design! The committed total is $200,000."],
      ["a change of case, spacing and punctuation only", "The project is in design.\n\nthe committed  total is $200,000"],
      ["the flagged sentence joined to another", "The project is in design and the committed total is $200,000, per the board."],
    ])("refuses %s, naming the unchanged sentence", async (_label, edited) => {
      const response = await acceptEdited(edited);

      expect(response.status).toBe(422);
      const payload = (await response.json()) as { error: string; unchangedFlaggedSentences: string[] };
      expect(payload.error).toContain("1 flagged sentence is unchanged");
      expect(payload.unchangedFlaggedSentences).toEqual(["The committed total is $200,000."]);
      expect(updateMock).not.toHaveBeenCalled();
    });

    it("accepts the edit once the flagged sentence is reworded", async () => {
      const edited = "The project is in design. The committed total awaits board action.";
      const response = await acceptEdited(edited);

      expect(response.status).toBe(200);
      expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ status: "accepted", accepted_markdown: edited }));
    });

    it("leaves an edit to a fully grounded draft alone", async () => {
      const edited = "The project is in final design. The committed total is $200,000.";
      const response = await acceptEdited(edited, groundingJson({ fullyGrounded: true }));

      expect(response.status).toBe(200);
      expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ accepted_markdown: edited }));
    });

    it("treats every sentence as unverified when the faithfulness check never ran", async () => {
      const unchecked = groundingJson({ fullyGrounded: true, faithfulnessChecked: false });

      const partly = await acceptEdited("The project is in final design. The committed total is $200,000.", unchecked);
      expect(partly.status).toBe(422);
      expect(((await partly.json()) as { unchangedFlaggedSentences: string[] }).unchangedFlaggedSentences).toEqual([
        "The committed total is $200,000.",
      ]);

      updateMock.mockClear();
      const rewritten = await acceptEdited("The project is in final design. Funding is still being assembled.", unchecked);
      expect(rewritten.status).toBe(200);
    });
  });

  it("dismisses a draft without touching the accepted fields", async () => {
    installClient(draftRow());
    updateSingleMock.mockResolvedValue({ data: { id: DRAFT_ID, status: "dismissed" }, error: null });

    const response = await patchDraft(patchRequest({ action: "dismiss" }), routeContext());

    expect(response.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith({ status: "dismissed" });
  });

  it("answers 409 for a dismissed draft — dismissal is terminal", async () => {
    installClient(draftRow({ status: "dismissed" }));

    const response = await patchDraft(patchRequest({ action: "accept" }), routeContext());

    expect(response.status).toBe(409);
    const payload = (await response.json()) as { error: string };
    expect(payload.error).toContain("terminal");
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("answers 409 for an already-accepted draft", async () => {
    installClient(draftRow({ status: "accepted", accepted_markdown: RAW_DRAFT_MARKDOWN }));

    const response = await patchDraft(patchRequest({ action: "dismiss" }), routeContext());

    expect(response.status).toBe(409);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("says the review was not saved — and why — when the update matches no rows", async () => {
    // The draft and the membership were both read through this same caller
    // client, so a write that changes nothing is the database refusing an
    // allowed write, not a missing draft. It stays a 500, but one that names
    // the cause instead of "Failed to update narrative draft".
    installClient(draftRow());
    updateSingleMock.mockResolvedValue({
      data: null,
      error: { details: "The result contains 0 rows", code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    });

    const response = await patchDraft(patchRequest({ action: "dismiss" }), routeContext());

    expect(response.status).toBe(500);
    const payload = (await response.json()) as { error: string; details: string };
    expect(payload.error).toBe("The narrative draft was not saved");
    expect(payload.details).toContain("not be allowed to make this change");
    expect(mockAudit.error).toHaveBeenCalledWith(
      "draft_review_update_matched_no_rows",
      expect.objectContaining({ draftId: DRAFT_ID, reportId: REPORT_ID })
    );
  });

  it("keeps a genuine update failure a plain 500", async () => {
    installClient(draftRow());
    updateSingleMock.mockResolvedValue({
      data: null,
      error: { code: "57014", message: "canceling statement due to statement timeout" },
    });

    const response = await patchDraft(patchRequest({ action: "dismiss" }), routeContext());

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: "Failed to update narrative draft" });
    expect(mockAudit.error).toHaveBeenCalledWith(
      "draft_review_update_failed",
      expect.objectContaining({ draftId: DRAFT_ID })
    );
  });

  it("returns 404 when the draft does not belong to this report", async () => {
    installClient(null);

    const response = await patchDraft(patchRequest({ action: "dismiss" }), routeContext());

    expect(response.status).toBe(404);
  });

  it("returns 403 for a viewer", async () => {
    installClient(draftRow(), { workspace_id: WORKSPACE_ID, role: "viewer" });

    const response = await patchDraft(patchRequest({ action: "accept" }), routeContext());

    expect(response.status).toBe(403);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("returns 401 when unauthenticated", async () => {
    installClient(draftRow());
    authGetUserMock.mockResolvedValue({ data: { user: null } });

    const response = await patchDraft(patchRequest({ action: "accept" }), routeContext());

    expect(response.status).toBe(401);
  });
});
