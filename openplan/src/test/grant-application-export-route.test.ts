import { createHash } from "node:crypto";
import { buildSafetySeedPreview } from "@/lib/grants/ss4a-safety-seed";
import { safetySeedFixture, seedId } from "./fixtures/grants/safety-seed";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createClientMock = vi.fn();
const createServiceRoleClientMock = vi.fn();
const createApiAuditLoggerMock = vi.fn();
const authGetUserMock = vi.fn();
const loadFundingOpportunityAccessMock = vi.fn();
const renderReportPdfMock = vi.fn();
const uploadMock = vi.fn();
const downloadMock = vi.fn();
const createSignedUrlMock = vi.fn();
// The service role's Storage client: the only writer of this bucket.
const storageFromMock = vi.fn(() => ({ upload: uploadMock, download: downloadMock, createSignedUrl: createSignedUrlMock }));
// The signed-in member's own Storage client. Migration 20261017000013 removed
// member INSERT on grant-application-exports, so it refuses the way row level
// security does; the route must never write through it.
const memberUploadMock = vi.fn();
const memberStorageFromMock = vi.fn(() => ({ upload: memberUploadMock }));

// The workspace storage limit (storage-quota.ts). Room by default; a test that
// wants a full or unreadable workspace queues it.
const checkWorkspaceStorageRoomMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/workspaces/storage-quota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspaces/storage-quota")>()),
  checkWorkspaceStorageRoom: (...args: unknown[]) =>
    checkWorkspaceStorageRoomMock(...args) ?? Promise.resolve({ status: "room", usedBytes: 0, quotaBytes: 5 * 1024 ** 3 }),
}));

const OPPORTUNITY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const WORKSPACE_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const SECTION_ID = "55555555-5555-4555-8555-555555555555";
const DRAFT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const EXPORT_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const mockAudit = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

vi.mock("@/lib/supabase/server", () => ({
  createClient: (...args: unknown[]) => createClientMock(...args),
  createServiceRoleClient: (...args: unknown[]) => createServiceRoleClientMock(...args),
}));

vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: (...args: unknown[]) => createApiAuditLoggerMock(...args),
}));

vi.mock("@/lib/programs/api", () => ({
  loadFundingOpportunityAccess: (...args: unknown[]) => loadFundingOpportunityAccessMock(...args),
}));

vi.mock("@/lib/reports/pdf", () => ({
  renderReportPdf: (...args: unknown[]) => renderReportPdfMock(...args),
}));

const loadOpportunityPursuitContextMock = vi.fn();
vi.mock("@/lib/grants/pursuit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/grants/pursuit")>("@/lib/grants/pursuit");
  return {
    ...actual,
    loadOpportunityPursuitContext: (...args: unknown[]) => loadOpportunityPursuitContextMock(...args),
  };
});

import { GET as listExports, POST as exportApplication } from "@/app/api/funding-opportunities/[opportunityId]/application/export/route";
import { WORKSPACE_STORAGE_UNREADABLE_MESSAGE, workspaceStorageFullMessage } from "@/lib/workspaces/storage-quota";
import { GET as downloadExport } from "@/app/api/funding-opportunities/[opportunityId]/application/export/[exportId]/download/route";

type QueryResult = { count?: number | null; data: unknown; error: { message: string; code?: string } | null };
type QueryChain = Record<string, ReturnType<typeof vi.fn>> & {
  select: ReturnType<typeof vi.fn<(columns: string, options?: { count?: string }) => QueryChain>>;
  then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => unknown;
};

function makeQuery(result: QueryResult): QueryChain {
  const chain = {} as QueryChain;
  for (const method of ["select", "eq", "neq", "in", "order", "limit", "insert", "update", "delete"]) {
    chain[method] = vi.fn(() => chain);
  }
  chain.maybeSingle = vi.fn(async () => result);
  chain.single = vi.fn(async () => result);
  chain.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  return chain;
}

let seedHistoryChain: QueryChain;
function installTables(handlers: Record<string, () => QueryChain>) {
  createClientMock.mockResolvedValue({
    auth: { getUser: authGetUserMock },
    from: vi.fn((table: string) => {
      const handler = handlers[table];
      if (table === "funding_opportunity_section_drafts") {
        const base = handler ? handler() : makeQuery({ data: [], error: null });
        const originalSelect = base.select;
        base.select = vi.fn((columns: string, options?: { count?: string }) => {
          if (columns === "id, section_id, origin, safety_seed_id, grounding_json") return seedHistoryChain;
          return originalSelect(columns, options);
        });
        return base;
      }
      if (!handler) throw new Error(`Unexpected table: ${table}`);
      return handler();
    }),
    storage: { from: memberStorageFromMock },
  });
}

const baseOpportunity = {
  id: OPPORTUNITY_ID,
  workspace_id: WORKSPACE_ID,
  program_id: null,
  project_id: null,
  title: "Corridor safety package",
  opportunity_status: "open",
  decision_state: "pursue",
  agency_name: "State transportation commission",
  summary: "Corridor summary.",
  expected_award_amount: 500000,
  closes_at: "2026-09-30T00:00:00.000Z",
};

const finalOperatorSection = {
  id: SECTION_ID,
  workspace_id: WORKSPACE_ID,
  opportunity_id: OPPORTUNITY_ID,
  section_key: "project-narrative",
  title: "Project description and scope",
  guidance: null,
  sort_order: 0,
  source: "catalog",
  suggested_evidence: [],
  ai_drafting_enabled: true,
  status: "final",
  final_markdown: "Operator-approved text.",
  finalized_from_draft_id: null,
  finalized_by: USER_ID,
  finalized_at: "2026-07-27T02:00:00.000Z",
  updated_by: USER_ID,
  created_at: "2026-07-27T00:00:00.000Z",
  updated_at: "2026-07-27T02:00:00.000Z",
};

const requiredMissingAttachment = {
  id: "66666666-6666-4666-8666-666666666666",
  workspace_id: WORKSPACE_ID,
  opportunity_id: OPPORTUNITY_ID,
  attachment_key: "letters-of-support",
  title: "Letters of support",
  guidance: null,
  required: true,
  status: "missing",
  kb_document_id: null,
  report_artifact_id: null,
  note: null,
  sort_order: 0,
  updated_by: null,
  created_at: "2026-07-27T00:00:00.000Z",
  updated_at: "2026-07-27T00:00:00.000Z",
};

const flaggedGrounding = {
  mode: "annotated",
  facts: [{ fact_id: "fact_1", claim_text: "The award is documented." }],
  sentences: [
    {
      text: "The award is documented. [fact:fact_1]",
      cited_fact_ids: ["fact_1"],
      is_grounded: true,
      unknown_fact_ids: [],
      unfaithful_claims: [],
    },
    {
      text: "An uncited flourish about outcomes.",
      cited_fact_ids: [],
      is_grounded: false,
      unknown_fact_ids: [],
      unfaithful_claims: [],
    },
  ],
  dropped_sentences: [],
  cited_fact_ids: ["fact_1"],
  unknown_fact_ids: [],
  grounded_sentence_count: 1,
  total_sentence_count: 2,
  is_fully_grounded: false,
  faithfulness_checked: true,
};

const exportRowResult = {
  id: EXPORT_ID,
  workspace_id: WORKSPACE_ID,
  opportunity_id: OPPORTUNITY_ID,
  storage_path: `${WORKSPACE_ID}/${OPPORTUNITY_ID}/${EXPORT_ID}.pdf`,
  pdf_engine: "builtin",
  page_count: 3,
  generated_by: USER_ID,
  generated_at: "2026-07-27T03:00:00.000Z",
};

function postRequest() {
  return new NextRequest(
    `http://localhost/api/funding-opportunities/${OPPORTUNITY_ID}/application/export`,
    { method: "POST" }
  );
}

const postContext = { params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }) };

type ServiceCall = { table: string; method: string; args: unknown[] };

/**
 * A service-role client with the workspace roster: `members` are the
 * workspace's member ids, `emails` the auth records the admin API holds (for
 * anyone, members or not). Records every roster query and auth lookup.
 */
function rosterService(options: {
  members: string[];
  /** Each member's workspace role; "member" when not given. */
  roles?: Record<string, string>;
  emails: Record<string, string>;
  rosterError?: { message: string };
}) {
  const calls: ServiceCall[] = [];
  const getUserById = vi.fn(async (id: string) => ({
    data: { user: options.emails[id] ? { email: options.emails[id] } : null },
  }));
  const from = (table: string) => {
    let columns = "";
    const chain: Record<string, unknown> = {};
    for (const method of ["eq", "order"]) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        return chain;
      };
    }
    chain.select = (value: string) => {
      columns = value;
      calls.push({ table, method: "select", args: [value] });
      return chain;
    };
    // The caller's membership check, then the roster read.
    chain.maybeSingle = async () => ({ data: { user_id: USER_ID }, error: null });
    chain.limit = async () =>
      options.rosterError
        ? { data: null, error: options.rosterError }
        : { data: columns === "user_id, role" ? options.members.map((id) => ({ user_id: id, role: options.roles?.[id] ?? "member" })) : [], error: null };
    return chain;
  };
  return {
    service: { storage: { from: storageFromMock }, from, auth: { admin: { getUserById } } },
    calls,
    getUserById,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  seedHistoryChain = makeQuery({ data: [], error: null, count: 0 });
  createApiAuditLoggerMock.mockReturnValue(mockAudit);
  authGetUserMock.mockResolvedValue({ data: { user: { id: USER_ID } } });
  loadFundingOpportunityAccessMock.mockResolvedValue({
    supabase: null,
    opportunity: baseOpportunity,
    membership: { workspace_id: WORKSPACE_ID, role: "member" },
    error: null,
    allowed: true,
  });
  renderReportPdfMock.mockResolvedValue({
    bytes: new Uint8Array([1, 2, 3]),
    engine: "builtin",
    pageCount: 3,
    disclosure: "Typeset by OpenPlan's built-in PDF writer.",
  });
  loadOpportunityPursuitContextMock.mockResolvedValue({
    context: {
      pursuitKind: "grant",
      solicitationNumber: null,
      submissionFormatNote: null,
      questionsDueAt: null,
      schemaPending: false,
    },
    error: null,
  });
  uploadMock.mockResolvedValue({ error: null });
  memberUploadMock.mockResolvedValue({ error: { message: "new row violates row-level security policy" } });
  checkWorkspaceStorageRoomMock.mockReset();
  createSignedUrlMock.mockResolvedValue({
    data: { signedUrl: "https://storage.example/signed?token=abc" },
    error: null,
  });
  createServiceRoleClientMock.mockReturnValue({
    storage: { from: storageFromMock },
  });
});

describe("POST /api/funding-opportunities/[opportunityId]/application/export", () => {
  it.each([false, true])("exports protected code origin and caveats after operator edits=%s without the AI gate", async (edited) => {
    const provenance = buildSafetySeedPreview(safetySeedFixture()).sections[0].provenance;
    const codeDraft = { id: DRAFT_ID, section_id: SECTION_ID, draft_markdown: "Code-built draft text.", model: null,
      origin: "safety_plan_seed", safety_seed_id: seedId(70), grounding_json: provenance };
    const draftChain = makeQuery({ data: [codeDraft], error: null });
    seedHistoryChain = makeQuery({ data: [codeDraft], error: null, count: 1 });
    let draftReads = 0;
    installTables({
      funding_opportunity_application_sections: () => makeQuery({ data: [{ ...finalOperatorSection, finalized_from_draft_id: DRAFT_ID,
        final_markdown: edited ? "Operator edits, sources retained in appendix." : codeDraft.draft_markdown }], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [requiredMissingAttachment], error: null }),
      funding_opportunity_section_drafts: () => draftReads++ === 0 ? draftChain : makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () => makeQuery({ data: exportRowResult, error: null }),
    });
    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(201);
    const html = renderReportPdfMock.mock.calls[0][0];
    expect(html).toContain(edited ? "Safety plan draft (no AI), changed before it was finalized" : "Safety plan draft (no AI), finalized unedited");
    expect(html).toContain(provenance.snapshotHash); expect(html).toContain(provenance.acquisitionId);
    expect(html).toContain(provenance.caveat); expect(html).toContain("1 required attachment(s) outstanding");
    expect(draftChain.select).toHaveBeenCalledWith("id, section_id, draft_markdown, model, grounding_json, origin, safety_seed_id");
    expect(seedHistoryChain.eq).toHaveBeenCalledWith("workspace_id", WORKSPACE_ID);
    expect(seedHistoryChain.eq).toHaveBeenCalledWith("opportunity_id", OPPORTUNITY_ID);
    expect(seedHistoryChain.eq).toHaveBeenCalledWith("origin", "safety_plan_seed");
  });

  it("refuses incomplete or malformed seed-history provenance instead of dropping caveats", async () => {
    installTables({
      funding_opportunity_application_sections: () => makeQuery({ data: [finalOperatorSection], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
    });
    seedHistoryChain = makeQuery({ data: [], error: null, count: 1 });
    expect((await exportApplication(postRequest(), postContext)).status).toBe(503);
    seedHistoryChain = makeQuery({ data: [{ origin: "safety_plan_seed", safety_seed_id: seedId(70), grounding_json: {} }], error: null, count: 1 });
    expect((await exportApplication(postRequest(), postContext)).status).toBe(422);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it.each(["Mixed draft text.", "Mixed\n\ndraft text."])("refuses when a section was finalized UNEDITED from a non-exportable draft, however it was laid out, listing the offenders: %j", async (finalText) => {
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({
          data: [
            {
              ...finalOperatorSection,
              final_markdown: finalText,
              finalized_from_draft_id: DRAFT_ID,
            },
          ],
          error: null,
        }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_section_drafts: () =>
        makeQuery({
          data: [
            {
              id: DRAFT_ID,
              section_id: SECTION_ID,
              draft_markdown: "Mixed draft text.",
              model: "claude-opus-4-8",
              grounding_json: flaggedGrounding,
            },
          ],
          error: null,
        }),
    });

    const response = await exportApplication(postRequest(), postContext);

    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.offendingSections).toHaveLength(1);
    expect(body.offendingSections[0]).toMatchObject({
      sectionKey: "project-narrative",
      title: "Project description and scope",
    });
    expect(body.offendingSections[0].flaggedSentences[0]).toMatchObject({
      text: "An uncited flourish about outcomes.",
      reason: "missing_citation",
    });
    // Nothing is rendered or stored on a refusal.
    expect(renderReportPdfMock).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("lets an operator-EDITED final through even when its source draft was flagged", async () => {
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({
          data: [
            {
              ...finalOperatorSection,
              final_markdown: "The operator rewrote this text after review.",
              finalized_from_draft_id: DRAFT_ID,
            },
          ],
          error: null,
        }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_section_drafts: () =>
        makeQuery({
          data: [
            {
              id: DRAFT_ID,
              section_id: SECTION_ID,
              draft_markdown: "Mixed draft text.",
              model: "claude-opus-4-8",
              grounding_json: flaggedGrounding,
            },
          ],
          error: null,
        }),
      funding_opportunity_application_exports: () =>
        makeQuery({ data: exportRowResult, error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);

    expect(response.status).toBe(201);
    // The provenance appendix discloses the edit.
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    expect(html).toContain("AI draft, changed before it was finalized");
  });

  it("stamps the document DRAFT for outstanding required attachments without blocking", async () => {
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({ data: [finalOperatorSection], error: null }),
      funding_opportunity_attachments: () =>
        makeQuery({ data: [requiredMissingAttachment], error: null }),
      funding_opportunity_application_exports: () =>
        makeQuery({ data: exportRowResult, error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);

    expect(response.status).toBe(201);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    expect(html).toContain("DRAFT: 1 required attachment(s) outstanding");
    const body = await response.json();
    expect(body.isDraftStamped).toBe(true);
    expect(body.outstandingRequiredCount).toBe(1);
    expect(body.draftStamps).toEqual(["DRAFT: 1 required attachment(s) outstanding"]);
  });

  it("stamps the document DRAFT when a final section still holds [VERIFY] markers, and says why (KI-2026-11-14-061)", async () => {
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({ data: [{ ...finalOperatorSection, final_markdown: "Crashes doubled [VERIFY]. [OPERATOR: Enter the budget.]" }], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () => makeQuery({ data: exportRowResult, error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);

    expect(response.status).toBe(201);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    const stamp = "DRAFT: 1 unverified item, 1 unfilled placeholder remain in 1 section";
    expect(html).toContain(`<div class="draft-stamp">${stamp}</div>`);
    const body = await response.json();
    expect(body.isDraftStamped).toBe(true);
    expect(body.outstandingRequiredCount).toBe(0);
    expect(body.draftStamps).toEqual([stamp]);
  });

  it("stores the PDF under the opportunity's own prefix and registers the export row", async () => {
    const insertChain = makeQuery({ data: exportRowResult, error: null });
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({ data: [finalOperatorSection], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () => insertChain,
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(201);

    expect(storageFromMock).toHaveBeenCalledWith("grant-application-exports");
    const [storagePath, bytes, options] = uploadMock.mock.calls[0];
    expect(storagePath).toMatch(
      new RegExp(`^${WORKSPACE_ID}/${OPPORTUNITY_ID}/[0-9a-f-]{36}\\.pdf$`)
    );
    expect(Buffer.isBuffer(bytes)).toBe(true);
    expect(options).toMatchObject({ contentType: "application/pdf", upsert: false });

    const inserted = insertChain.insert.mock.calls[0][0] as Record<string, unknown>;
    expect(inserted).toMatchObject({
      workspace_id: WORKSPACE_ID,
      opportunity_id: OPPORTUNITY_ID,
      storage_path: storagePath,
      pdf_engine: "builtin",
      page_count: 3,
      generated_by: USER_ID,
    });
    expect(inserted.id).toBe((storagePath as string).split("/")[2].replace(".pdf", ""));

    const body = await response.json();
    // The register row carries the stored bytes' hash; no appendix manifest
    // outside SS4A.
    expect(inserted.sha256).toBe(createHash("sha256").update(bytes as Buffer).digest("hex"));
    expect(inserted.sha256).toBe(body.sha256);
    expect(inserted.appendix_manifest_json).toBeNull();
    expect(body.export).toMatchObject({ id: EXPORT_ID, pdf_engine: "builtin" });
    expect(body.engineDisclosure).toContain("built-in PDF writer");

    // Written with the service role, after the limit was checked for these bytes.
    expect(checkWorkspaceStorageRoomMock).toHaveBeenCalledTimes(1);
    expect(checkWorkspaceStorageRoomMock).toHaveBeenCalledWith(
      createServiceRoleClientMock.mock.results[0]?.value,
      WORKSPACE_ID,
      (bytes as Buffer).byteLength
    );
    expect((bytes as Buffer).byteLength).toBe(3);
    expect(memberStorageFromMock).not.toHaveBeenCalled();
    expect(memberUploadMock).not.toHaveBeenCalled();
  });

  it("refuses an export that would pass the workspace storage limit, naming the limit and current use", async () => {
    const quotaBytes = 5 * 1024 ** 3;
    const usedBytes = quotaBytes - 1;
    checkWorkspaceStorageRoomMock.mockResolvedValueOnce({
      status: "full",
      usedBytes,
      quotaBytes,
      message: workspaceStorageFullMessage(usedBytes, quotaBytes, 3),
    });
    const insertChain = makeQuery({ data: exportRowResult, error: null });
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({ data: [finalOperatorSection], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () => insertChain,
    });

    const response = await exportApplication(postRequest(), postContext);

    expect(response.status).toBe(413);
    const body = await response.json();
    expect(body).toEqual({ error: workspaceStorageFullMessage(usedBytes, quotaBytes, 3), usedBytes, quotaBytes });
    expect(body.error).toContain("5 GiB storage limit (5 GiB used)");
    expect(uploadMock).not.toHaveBeenCalled();
    expect(memberUploadMock).not.toHaveBeenCalled();
    expect(insertChain.insert).not.toHaveBeenCalled();
    expect(mockAudit.warn).toHaveBeenCalledWith(
      "application_export_storage_refused",
      expect.objectContaining({ workspaceId: WORKSPACE_ID, status: "full", usedBytes, quotaBytes })
    );
  });

  it("refuses the export when storage use cannot be read", async () => {
    checkWorkspaceStorageRoomMock.mockResolvedValueOnce({
      status: "unreadable",
      message: WORKSPACE_STORAGE_UNREADABLE_MESSAGE,
      detail: "permission denied for function workspace_storage_bytes",
    });
    const insertChain = makeQuery({ data: exportRowResult, error: null });
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({ data: [finalOperatorSection], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () => insertChain,
    });

    const response = await exportApplication(postRequest(), postContext);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: WORKSPACE_STORAGE_UNREADABLE_MESSAGE });
    expect(uploadMock).not.toHaveBeenCalled();
    expect(insertChain.insert).not.toHaveBeenCalled();
  });

  it("keys the cover on the pursuit kind: a proposal packet leads with the solicitation", async () => {
    loadOpportunityPursuitContextMock.mockResolvedValue({
      context: {
        pursuitKind: "proposal",
        solicitationNumber: "RFP-2026-014",
        submissionFormatNote: null,
        questionsDueAt: null,
        schemaPending: false,
      },
      error: null,
    });
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({ data: [finalOperatorSection], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () =>
        makeQuery({ data: exportRowResult, error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(201);

    const html = renderReportPdfMock.mock.calls[0][0] as string;
    expect(html).toContain("Proposal packet");
    expect(html).toContain("RFP-2026-014");
    expect(html).toContain("Issuing agency");
    expect(html).toContain("Proposals due");
    expect(html).not.toContain("Expected award");

    const pdfOptions = renderReportPdfMock.mock.calls[0][1] as { title: string };
    expect(pdfOptions.title).toBe("Corridor safety package: Proposal packet");
  });

  it("refuses an uninitialized application rather than exporting an empty shell", async () => {
    installTables({
      funding_opportunity_application_sections: () => makeQuery({ data: [], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(422);
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });

  it("answers 503 with the migration to apply when the schema is pending", async () => {
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({
          data: null,
          error: {
            message:
              "Could not find the table 'public.funding_opportunity_application_sections' in the schema cache",
          },
        }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("20260727000014_grant_application_assembly");
  });

  it("names the FINALIZER in the provenance appendix — a reorder AFTER finalize cannot change it", async () => {
    // The misattribution bug this pins: updated_by/updated_at are touch-latest
    // and the reorder PATCH stamps them on every row. Here a teammate
    // reordered the packet after USER finalized — the stored PDF must still
    // credit the finalizer, never the last toucher.
    const REORDERING_TEAMMATE_ID = "77777777-7777-4777-8777-777777777777";
    const roster = rosterService({
      members: [USER_ID, REORDERING_TEAMMATE_ID],
      roles: { [USER_ID]: "admin" },
      emails: { [USER_ID]: "finalizer@example.gov", [REORDERING_TEAMMATE_ID]: "teammate@example.gov" },
    });
    createServiceRoleClientMock.mockReturnValue(roster.service);
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({
          data: [
            {
              ...finalOperatorSection,
              finalized_by: USER_ID,
              finalized_at: "2026-07-27T02:00:00.000Z",
              // The later reorder touch:
              updated_by: REORDERING_TEAMMATE_ID,
              updated_at: "2026-07-27T05:00:00.000Z",
            },
          ],
          error: null,
        }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () =>
        makeQuery({ data: exportRowResult, error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(201);

    const html = renderReportPdfMock.mock.calls[0][0] as string;
    // The finalizer's workspace role, not an id (KI-2026-11-02-044) and not an
    // email address (KI-2026-11-14-100): the PDF goes to a funder.
    expect(html).toContain('<td><span class="nowrap">Workspace admin</span></td>');
    expect(html).not.toContain(USER_ID);
    expect(html).not.toContain("finalizer@example.gov");
    expect(html).not.toContain("teammate@example.gov");
    expect(html).not.toContain(REORDERING_TEAMMATE_ID);
    // No auth record is read; the roster's role is enough.
    expect(roster.getUserById).not.toHaveBeenCalled();
    expect(roster.calls.filter((call) => call.method === "select").map((call) => call.args)).toEqual([["user_id"], ["user_id, role"]]);
    expect(roster.calls.filter((call) => call.method === "eq").map((call) => call.args)).toEqual([
      ["workspace_id", WORKSPACE_ID],
      ["user_id", USER_ID],
      ["workspace_id", WORKSPACE_ID],
    ]);
  });

  it("never looks up or prints a finalizer who is not on this workspace's roster", async () => {
    const OUTSIDER_ID = "88888888-8888-4888-8888-888888888888";
    // The auth admin API would answer for anyone; the export must not ask.
    const roster = rosterService({ members: [USER_ID], emails: { [OUTSIDER_ID]: "someone@other-agency.example" } });
    createServiceRoleClientMock.mockReturnValue(roster.service);
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({ data: [{ ...finalOperatorSection, finalized_by: OUTSIDER_ID }], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () => makeQuery({ data: exportRowResult, error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(201);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    expect(html).toContain("<td>Not on record as a member of this workspace</td>");
    expect(html).not.toContain("someone@other-agency.example");
    expect(html).not.toContain(OUTSIDER_ID);
    expect(roster.getUserById).not.toHaveBeenCalled();
  });

  it("says the name could not be read when the roster read fails, never that the person is not on record", async () => {
    const roster = rosterService({ members: [USER_ID], emails: { [USER_ID]: "finalizer@example.gov" }, rosterError: { message: "timeout" } });
    createServiceRoleClientMock.mockReturnValue(roster.service);
    installTables({
      funding_opportunity_application_sections: () => makeQuery({ data: [finalOperatorSection], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () => makeQuery({ data: exportRowResult, error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(201);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    expect(html).toContain("<td>Not named: the workspace roster could not be read when this package was assembled</td>");
    expect(html).not.toContain(USER_ID);
    expect(mockAudit.warn).toHaveBeenCalledWith("application_export_finalizer_roster_unread", expect.objectContaining({ opportunityId: OPPORTUNITY_ID }));
  });

  it("prints times on the workspace's own calendar, read from the workspace row", async () => {
    const workspaceQuery = makeQuery({ data: { time_zone: "America/Los_Angeles", home_country_code: "US" }, error: null });
    installTables({
      funding_opportunity_application_sections: () => makeQuery({ data: [finalOperatorSection], error: null }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () => makeQuery({ data: exportRowResult, error: null }),
      workspaces: () => workspaceQuery,
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(201);
    const html = renderReportPdfMock.mock.calls[0][0] as string;
    expect(workspaceQuery.select).toHaveBeenCalledWith("time_zone, home_country_code");
    expect(workspaceQuery.eq).toHaveBeenCalledWith("id", WORKSPACE_ID);
    // 00:00 UTC on September 30 is the evening of September 29 in Los Angeles.
    expect(html).toContain("<dt>Closes</dt><dd>September 29, 2026 at 17:00 (America/Los_Angeles)</dd>");
    expect(html).toContain('<td><span class="nowrap">Jul 26, 2026,</span> <span class="nowrap">19:00</span> (America/<wbr>Los_Angeles)</td>');
  });

  it("discloses an unrecorded finalizer honestly instead of falling back to updated_by", async () => {
    const LAST_TOUCHER_ID = "77777777-7777-4777-8777-777777777777";
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({
          data: [
            {
              ...finalOperatorSection,
              // Finalized before migration 20260727000016 added the columns.
              finalized_by: null,
              finalized_at: null,
              updated_by: LAST_TOUCHER_ID,
            },
          ],
          error: null,
        }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
      funding_opportunity_application_exports: () =>
        makeQuery({ data: exportRowResult, error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(201);

    const html = renderReportPdfMock.mock.calls[0][0] as string;
    expect(html).toContain("finalized before finalizer tracking; not recorded");
    expect(html).not.toContain(LAST_TOUCHER_ID);
  });

  it("answers 503 naming the finalizer migration when only those columns are missing", async () => {
    installTables({
      funding_opportunity_application_sections: () =>
        makeQuery({
          data: null,
          error: {
            message:
              "column funding_opportunity_application_sections.finalized_by does not exist",
          },
        }),
      funding_opportunity_attachments: () => makeQuery({ data: [], error: null }),
    });

    const response = await exportApplication(postRequest(), postContext);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("20260727000016_application_section_finalizer");
    expect(renderReportPdfMock).not.toHaveBeenCalled();
  });
});

describe("GET /api/funding-opportunities/[opportunityId]/application/export", () => {
  const listContext = { params: Promise.resolve({ opportunityId: OPPORTUNITY_ID }) };
  const listRequest = () =>
    new NextRequest(`http://localhost/api/funding-opportunities/${OPPORTUNITY_ID}/application/export`, { method: "GET" });

  it("lists each export with its stored hash and appendix manifest", async () => {
    const row = { ...exportRowResult, sha256: "a".repeat(64), appendix_manifest_json: null };
    const listChain = makeQuery({ data: [row], error: null });
    installTables({ funding_opportunity_application_exports: () => listChain });
    const response = await listExports(listRequest(), listContext);
    expect(response.status).toBe(200);
    expect((await response.json()).exports[0].sha256).toBe("a".repeat(64));
    expect(listChain.select).toHaveBeenCalledWith(
      "id, workspace_id, opportunity_id, storage_path, pdf_engine, page_count, generated_by, generated_at, sha256, appendix_manifest_json"
    );
  });

  it("answers 503 naming the custody migration when the columns are missing", async () => {
    installTables({
      funding_opportunity_application_exports: () =>
        makeQuery({ data: null, error: { message: "column funding_opportunity_application_exports.sha256 does not exist", code: "42703" } }),
    });
    const response = await listExports(listRequest(), listContext);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("20261102110100_application_export_custody");
  });
});

describe("GET .../application/export/[exportId]/download", () => {
  function getRequest() {
    return new NextRequest(
      `http://localhost/api/funding-opportunities/${OPPORTUNITY_ID}/application/export/${EXPORT_ID}/download`,
      { method: "GET" }
    );
  }
  const getContext = {
    params: Promise.resolve({ opportunityId: OPPORTUNITY_ID, exportId: EXPORT_ID }),
  };

  const path = `${WORKSPACE_ID}/${OPPORTUNITY_ID}/${EXPORT_ID}.pdf`;
  const original = new Uint8Array([37, 80, 68, 70, 45, 0, 255]);
  const hash = createHash("sha256").update(original).digest("hex");

  function installExportRow(storagePath: string | null, timeZone: string | null = null, sha256: string | null = null) {
    const row = makeQuery({
      data: storagePath
        ? { id: EXPORT_ID, opportunity_id: OPPORTUNITY_ID, storage_path: storagePath, generated_at: "2026-07-27T03:00:00.000Z", sha256 }
        : null,
      error: null,
    });
    installTables({
      workspaces: () => makeQuery({ data: { time_zone: timeZone, home_country_code: null }, error: null }),
      funding_opportunity_application_exports: () => row,
    });
    return row;
  }

  it("returns the exact verified PDF with the workspace date, without signing a second read", async () => {
    const row = installExportRow(path, "America/Los_Angeles", hash);
    downloadMock.mockResolvedValueOnce({ data: { arrayBuffer: async () => original.slice().buffer }, error: null });
    const response = await downloadExport(getRequest(), getContext);
    expect(row.select).toHaveBeenCalledWith("id, opportunity_id, storage_path, generated_at, sha256");
    expect(row.eq).toHaveBeenCalledWith("opportunity_id", OPPORTUNITY_ID);
    expect(storageFromMock).toHaveBeenCalledWith("grant-application-exports");
    expect(downloadMock).toHaveBeenCalledWith(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="corridor-safety-package-2026-07-26.pdf"');
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(original);
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("refuses and logs a one-byte change without offering a signed link", async () => {
    installExportRow(path, null, hash);
    const changed = original.slice();
    changed[6] = 254;
    downloadMock.mockResolvedValueOnce({ data: { arrayBuffer: async () => changed.buffer }, error: null });
    const response = await downloadExport(getRequest(), getContext);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "This file differs from the saved export. Create a new export." });
    expect(mockAudit.warn).toHaveBeenCalledWith("application_export_hash_mismatch", { exportId: EXPORT_ID, opportunityId: OPPORTUNITY_ID });
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("does not fall back to signing when storage cannot supply the saved bytes", async () => {
    installExportRow(path, null, hash);
    downloadMock.mockResolvedValueOnce({ data: null, error: { message: "unavailable" } });
    expect((await downloadExport(getRequest(), getContext)).status).toBe(502);
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("redirects to a short-lived signed URL with a recognisable filename", async () => {
    installExportRow(`${WORKSPACE_ID}/${OPPORTUNITY_ID}/${EXPORT_ID}.pdf`);

    const response = await downloadExport(getRequest(), getContext);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://storage.example/signed?token=abc");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(createSignedUrlMock).toHaveBeenCalledWith(
      `${WORKSPACE_ID}/${OPPORTUNITY_ID}/${EXPORT_ID}.pdf`,
      900,
      { download: "corridor-safety-package-2026-07-27.pdf" }
    );
  });

  it("names the custody migration if the database cannot read hashes", async () => {
    installTables({
      funding_opportunity_application_exports: () =>
        makeQuery({ data: null, error: { message: "column funding_opportunity_application_exports.sha256 does not exist" } }),
    });
    const response = await downloadExport(getRequest(), getContext);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toContain("20261102110100");
    expect(storageFromMock).not.toHaveBeenCalled();
  });

  it("dates the filename on the workspace calendar", async () => {
    // 03:00 UTC July 27 is 8 p.m. July 26 in Los Angeles.
    installExportRow(`${WORKSPACE_ID}/${OPPORTUNITY_ID}/${EXPORT_ID}.pdf`, "America/Los_Angeles");
    expect((await downloadExport(getRequest(), getContext)).status).toBe(307);
    expect(createSignedUrlMock.mock.lastCall?.[2]).toEqual({ download: "corridor-safety-package-2026-07-26.pdf" });
  });

  it("refuses to sign a stored path outside this opportunity's own prefix", async () => {
    installExportRow(`${WORKSPACE_ID}/99999999-9999-4999-8999-999999999999/${EXPORT_ID}.pdf`, null, hash);

    const response = await downloadExport(getRequest(), getContext);

    expect(response.status).toBe(404);
    expect(downloadMock).not.toHaveBeenCalled();
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("checks sign-in and workspace access before it looks up or reads the file", async () => {
    const row = installExportRow(path, null, hash);
    authGetUserMock.mockResolvedValueOnce({ data: { user: null } });
    expect((await downloadExport(getRequest(), getContext)).status).toBe(401);
    loadFundingOpportunityAccessMock.mockResolvedValueOnce({
      supabase: null, opportunity: baseOpportunity, membership: { workspace_id: WORKSPACE_ID, role: "member" }, error: null, allowed: false,
    });
    expect((await downloadExport(getRequest(), getContext)).status).toBe(403);
    loadFundingOpportunityAccessMock.mockResolvedValueOnce({ supabase: null, opportunity: baseOpportunity, membership: null, error: null, allowed: false });
    expect((await downloadExport(getRequest(), getContext)).status).toBe(403);
    expect(row.select).not.toHaveBeenCalled();
    expect(storageFromMock).not.toHaveBeenCalled();
    expect(downloadMock).not.toHaveBeenCalled();
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("returns 404 for an export row that does not exist", async () => {
    installExportRow(null);
    expect((await downloadExport(getRequest(), getContext)).status).toBe(404);
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });
});
