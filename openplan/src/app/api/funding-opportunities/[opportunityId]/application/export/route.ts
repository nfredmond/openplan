import { readSafetySeedOrigin, type SafetySeedProvenance } from "@/lib/grants/safety-seed-origin";
import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { identifySeededTemplate } from "@/lib/grants/atp-packet";
import { ifApplicableAttachmentKeys } from "@/lib/grants/application-templates";
import { loadFinalizerNames, type FinalizerNames } from "@/lib/grants/application-finalizers";
import { evidenceAppendixProgramFor, evidenceAppendixSelectionSchema } from "@/lib/grants/evidence-appendix-keys";
import { summarizeEvidenceAppendices } from "@/lib/grants/evidence-appendices";
import { assembleEvidenceAppendices, type AssembledEvidenceAppendices } from "@/lib/grants/evidence-appendix-programs";
import { loadApplicationApplicant } from "@/lib/grants/application-applicant";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { classifyRouteReadFailure } from "@/lib/http/read-outcome";
import { loadFundingOpportunityAccess } from "@/lib/programs/api";
import { renderReportPdf } from "@/lib/reports/pdf";
import { checkWorkspaceStorageRoom, workspaceStorageRefusal } from "@/lib/workspaces/storage-quota";
import {
  APPLICATION_ATTACHMENT_SELECT,
  APPLICATION_EXPORT_CUSTODY_PENDING_SCHEMA_ERROR,
  APPLICATION_FINALIZER_PENDING_SCHEMA_ERROR,
  APPLICATION_PENDING_SCHEMA_ERROR,
  APPLICATION_SECTION_PROVENANCE_SELECT,
  looksLikePendingAssemblySchema,
  looksLikePendingExportCustodySchema,
  looksLikePendingFinalizerSchema,
  parseApplicationAttachmentRow,
  parseApplicationSectionRow,
  type ApplicationAttachmentRow,
  type ApplicationSectionRow,
} from "@/lib/grants/application";
import { applicationDraftStamps, countOutstandingRequiredAttachments } from "@/lib/grants/application-draft-stamps";
import {
  applicationExportPacketLabel,
  buildGrantApplicationHtml,
  type GrantApplicationExportSection,
  type GrantApplicationSectionProvenance,
} from "@/lib/grants/application-html";
import { loadOpportunityPursuitContext } from "@/lib/grants/pursuit";
import {
  hasSameWords,
  isNarrativeExportable,
  listFlaggedNarrativeSentences,
  parseStoredNarrativeGrounding,
  type FlaggedNarrativeSentence,
} from "@/lib/grants/narrative-grounding";

/**
 * Package this opportunity's application into one PDF: cover + every section
 * (final text, or a disclosed outstanding-item block) + attachment checklist +
 * provenance appendix — rendered through the one report PDF pipeline, stored
 * in the grant-application-exports bucket, and registered append-only with the
 * PDF's SHA-256 and, for SS4A, the evidence appendix manifest.
 *
 * The grounding gate here is DEFENSE IN DEPTH on top of the finalize gate: a
 * section finalized UNEDITED from a stored AI draft whose grounding does not
 * pass `isNarrativeExportable` refuses the whole export with the offending
 * sections and their flagged sentences. (An operator-EDITED final text is the
 * operator's own work product and is never re-judged by a stored verdict.)
 * Missing required attachments do NOT block — the document is stamped DRAFT
 * prominently instead, because packaging a work in progress is legitimate as
 * long as no reader can mistake it for submittable. Final section text that
 * still holds `[VERIFY]` markers or unfilled Safety seed placeholders stamps it
 * DRAFT the same way, and the response lists every stamp reason.
 *
 * An application seeded from a program that declares evidence appendices
 * (SS4A, California ATP; `evidence-appendix-keys.ts`) also carries appendices
 * drawn from the linked project's saved records. The optional JSON body
 * `{ appendices: [...] }` chooses which; no body means all of them. A
 * deselected or missing appendix is still listed in the document, never
 * dropped. Finalizers print as workspace roles, never email addresses, and
 * times print on the workspace calendar.
 */

const EXPORT_BUCKET = "grant-application-exports";

// Not exported: Next.js route files may only export route handlers/config.
const APPLICATION_EXPORT_SELECT =
  "id, workspace_id, opportunity_id, storage_path, pdf_engine, page_count, generated_by, generated_at, sha256, appendix_manifest_json";

// The custody columns (migration 20261102110100), probed before anything is
// rendered or stored.
const APPLICATION_EXPORT_CUSTODY_PROBE = "id, sha256, appendix_manifest_json";

const paramsSchema = z.object({
  opportunityId: z.string().uuid(),
});

type RouteContext = {
  params: Promise<{ opportunityId: string }>;
};

type DraftRowLite = {
  id: string;
  section_id: string;
  draft_markdown: string;
  model: string | null;
  grounding_json: unknown;
  origin?: string;
  safety_seed_id?: string;
};

type OffendingSection = {
  sectionId: string;
  sectionKey: string;
  title: string;
  flaggedSentences: FlaggedNarrativeSentence[];
};

/**
 * The honest disclosure for a final section whose finalizer was never
 * recorded (finalized before migration 20260727000016 added the columns).
 * updated_by is NEVER an acceptable substitute: it is touch-latest, and the
 * reorder PATCH stamps it on every row, so it can name the wrong person.
 */
const FINALIZER_NOT_RECORDED_DISCLOSURE =
  "finalized before finalizer tracking; not recorded";

function resolveSectionProvenance(
  section: ApplicationSectionRow,
  draft: DraftRowLite | null,
  finalizers: FinalizerNames
): GrantApplicationSectionProvenance {
  const finalizedAt = section.status === "final" ? section.finalized_at : null;
  const finalizedBy =
    section.status === "final"
      ? section.finalized_by
        ? finalizers.nameFor(section.finalized_by)
        : FINALIZER_NOT_RECORDED_DISCLOSURE
      : null;

  if (!section.final_markdown) {
    return {
      origin: "none",
      model: null,
      groundedSentenceCount: null,
      totalSentenceCount: null,
      finalizedBy: null,
      finalizedAt: null,
    };
  }

  if (!section.finalized_from_draft_id || !draft) {
    return {
      origin: "operator_authored",
      model: null,
      groundedSentenceCount: null,
      totalSentenceCount: null,
      finalizedBy,
      finalizedAt,
    };
  }

  const safetySeed = readSafetySeedOrigin(draft);
  const grounding = parseStoredNarrativeGrounding(draft.grounding_json);
  if (safetySeed) return {
    origin: hasSameWords(draft.draft_markdown, section.final_markdown) ? "safety_seed_unedited" : "safety_seed_operator_edited",
    model: null, groundedSentenceCount: null, totalSentenceCount: null, finalizedBy, finalizedAt, safetySeed,
  };
  return {
    origin: hasSameWords(draft.draft_markdown, section.final_markdown) ? "ai_draft_unedited" : "ai_draft_edited",
    model: draft.model,
    groundedSentenceCount: grounding?.grounded_sentence_count ?? null,
    totalSentenceCount: grounding?.total_sentence_count ?? null,
    finalizedBy,
    finalizedAt,
    sourceDraftText: draft.draft_markdown,
  };
}

export async function POST(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("funding-opportunities.application.export", request);
  const startedAt = Date.now();

  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);
    if (!parsedParams.success) {
      return NextResponse.json({ error: "Invalid funding opportunity id" }, { status: 400 });
    }

    const body = await readJsonWithLimit(request, BODY_LIMITS.smallJson);
    if (!body.ok) return body.response;
    const selection = body.data === null && !body.parseError ? null : evidenceAppendixSelectionSchema.safeParse(body.data);
    if (selection && !selection.success) {
      return NextResponse.json({ error: "Invalid export request" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await loadFundingOpportunityAccess(
      supabase,
      parsedParams.data.opportunityId,
      user.id,
      "programs.write"
    );

    if (access.error) {
      audit.error("funding_opportunity_access_failed", {
        opportunityId: parsedParams.data.opportunityId,
        userId: user.id,
        message: access.error.message,
      });
      return NextResponse.json({ error: "Failed to load funding opportunity" }, { status: 500 });
    }
    if (!access.opportunity) {
      return NextResponse.json({ error: "Funding opportunity not found" }, { status: 404 });
    }
    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    const opportunity = access.opportunity;

    const [sectionsResult, attachmentsResult] = await Promise.all([
      supabase
        .from("funding_opportunity_application_sections")
        // The provenance select carries finalized_by/finalized_at — the
        // export appendix names the FINALIZER, never the last toucher.
        .select(APPLICATION_SECTION_PROVENANCE_SELECT)
        .eq("opportunity_id", opportunity.id)
        .order("sort_order", { ascending: true }),
      supabase
        .from("funding_opportunity_attachments")
        .select(APPLICATION_ATTACHMENT_SELECT)
        .eq("opportunity_id", opportunity.id)
        .order("sort_order", { ascending: true }),
    ]);

    const pendingMessage = [sectionsResult.error?.message, attachmentsResult.error?.message].find(
      (message) => looksLikePendingAssemblySchema(message)
    );
    if (pendingMessage) {
      return NextResponse.json({ error: APPLICATION_PENDING_SCHEMA_ERROR }, { status: 503 });
    }
    // The tables exist but the finalizer columns do not: refuse with the
    // migration to apply rather than exporting provenance without them.
    if (looksLikePendingFinalizerSchema(sectionsResult.error?.message)) {
      return NextResponse.json(
        { error: APPLICATION_FINALIZER_PENDING_SCHEMA_ERROR },
        { status: 503 }
      );
    }
    if (sectionsResult.error || attachmentsResult.error) {
      return NextResponse.json({ error: "Failed to load the application" }, { status: 500 });
    }

    const sections = ((sectionsResult.data ?? []) as unknown[])
      .map(parseApplicationSectionRow)
      .filter((row): row is ApplicationSectionRow => row !== null);
    const attachments = ((attachmentsResult.data ?? []) as unknown[])
      .map(parseApplicationAttachmentRow)
      .filter((row): row is ApplicationAttachmentRow => row !== null);

    if (sections.length === 0 && attachments.length === 0) {
      return NextResponse.json(
        { error: "No application is initialized for this opportunity. Nothing to export." },
        { status: 422 }
      );
    }

    // Load the drafts that finalized sections point at, for the gate and the
    // provenance appendix.
    const finalizedDraftIds = sections
      .map((section) => section.finalized_from_draft_id)
      .filter((value): value is string => Boolean(value));

    const draftById = new Map<string, DraftRowLite>();
    if (finalizedDraftIds.length > 0) {
      const { data: draftRows, error: draftsError } = await supabase
        .from("funding_opportunity_section_drafts")
        .select("id, section_id, draft_markdown, model, grounding_json, origin, safety_seed_id")
        .in("id", finalizedDraftIds).eq("opportunity_id", opportunity.id).eq("workspace_id", opportunity.workspace_id);

      if (draftsError) {
        audit.error("application_export_drafts_load_failed", {
          opportunityId: opportunity.id,
          userId: user.id,
          message: draftsError.message,
        });
        return NextResponse.json(
          { error: "Failed to load section draft provenance" },
          { status: 500 }
        );
      }
      for (const row of (draftRows ?? []) as DraftRowLite[]) {
        draftById.set(row.id, row);
      }
    }

    // Defense in depth on the finalize gate: a section finalized UNEDITED from
    // a draft that is not exportable (not fully grounded, or never
    // faithfulness-checked) refuses the export with the offenders listed.
    const offendingSections: OffendingSection[] = [];
    for (const section of sections) {
      if (!section.final_markdown || !section.finalized_from_draft_id) continue;
      const draft = draftById.get(section.finalized_from_draft_id);
      if (!draft || draft.section_id !== section.id) {
        return NextResponse.json({ error: "Finalized draft provenance is missing or belongs to another section; export refused." }, { status: 422 });
      }
      if (draft.origin === "safety_plan_seed" && !readSafetySeedOrigin(draft)) {
        return NextResponse.json({ error: "Safety seed provenance is malformed; export refused." }, { status: 422 });
      }
      if (readSafetySeedOrigin(draft)) continue;
      if (!hasSameWords(draft.draft_markdown, section.final_markdown)) continue; // operator-edited: human authority
      const grounding = parseStoredNarrativeGrounding(draft.grounding_json);
      if (!grounding || !isNarrativeExportable(grounding)) {
        offendingSections.push({
          sectionId: section.id,
          sectionKey: section.section_key,
          title: section.title,
          flaggedSentences: grounding ? listFlaggedNarrativeSentences(grounding) : [],
        });
      }
    }

    if (offendingSections.length > 0) {
      audit.warn("application_export_gate_refused", {
        opportunityId: opportunity.id,
        userId: user.id,
        offendingSectionKeys: offendingSections.map((section) => section.sectionKey),
      });
      return NextResponse.json(
        {
          error:
            "This application cannot be exported: some sections were finalized unedited from AI drafts that are not fully grounded and faithfulness-checked. Review the flagged sentences, edit the text, and re-finalize.",
          offendingSections,
        },
        { status: 422 }
      );
    }

    // Program metadata for the cover. This was written as best-effort, on the
    // reasoning that a null title "discloses" the gap — but the cover renders
    // null as "Not linked", and this PDF goes to a funder. An opportunity whose
    // `program_id` is set is program-linked as a matter of record; printing
    // "Not linked" over it because a read failed is the document stating the
    // opposite of the truth under the agency's name, in the one artifact nobody
    // downstream can check against the database. There is no honest cover to
    // build without this row, so the export refuses instead.
    let programTitle: string | null = null;
    if (opportunity.program_id) {
      const programResult = await supabase
        .from("programs")
        .select("id, title")
        .eq("id", opportunity.program_id)
        .maybeSingle();

      const programFailure = classifyRouteReadFailure("the linked program", programResult);
      if (programFailure) {
        audit.error("application_export_program_load_failed", {
          opportunityId: opportunity.id,
          userId: user.id,
          programId: opportunity.program_id,
          message: programFailure.message,
        });
        return NextResponse.json(programFailure.body, { status: programFailure.status });
      }

      const title = (programResult.data as { title?: unknown } | null)?.title;
      programTitle = typeof title === "string" ? title : null;
    }

    const generatedAt = new Date().toISOString();
    const opportunityTitle =
      typeof opportunity.title === "string" && opportunity.title.trim()
        ? opportunity.title
        : "Funding opportunity";

    // The cover keys on the pursuit kind: a proposal packet leads with the
    // solicitation number, issuing agency, and due date. A pending pursuit
    // schema truthfully labels the packet a grant application.
    const pursuit = await loadOpportunityPursuitContext(supabase, opportunity.id);
    if (pursuit.error) {
      audit.error("application_export_pursuit_context_failed", {
        opportunityId: opportunity.id,
        userId: user.id,
        message: pursuit.error.message,
      });
      return NextResponse.json(
        { error: "Failed to load the opportunity's pursuit kind" },
        { status: 500 }
      );
    }
    const packetLabel = applicationExportPacketLabel(pursuit.context.pursuitKind);
    const seedHistoryResult = await supabase.from("funding_opportunity_section_drafts")
      .select("id, section_id, origin, safety_seed_id, grounding_json", { count: "exact" })
      .eq("opportunity_id", opportunity.id).eq("workspace_id", opportunity.workspace_id)
      .eq("origin", "safety_plan_seed").order("id").limit(1001);
    if (seedHistoryResult.error || !seedHistoryResult.data || seedHistoryResult.count === null || seedHistoryResult.count !== seedHistoryResult.data.length || seedHistoryResult.data.length > 1000) {
      return NextResponse.json({ error: "Safety seed provenance history could not be read completely; export refused." }, { status: 503 });
    }
    const safetySeedHistory: SafetySeedProvenance[] = [];
    for (const row of seedHistoryResult.data ?? []) {
      const provenance = readSafetySeedOrigin(row);
      if (!provenance) return NextResponse.json({ error: "Safety seed provenance history is malformed; export refused." }, { status: 422 });
      if (!safetySeedHistory.some((entry) => entry.artifactId === provenance.artifactId && entry.snapshotHash === provenance.snapshotHash)) safetySeedHistory.push(provenance);
    }

    // Every time in the document prints on the workspace calendar; a failed read is UTC, said so.
    const calendar = await loadWorkspaceCalendar(supabase, opportunity.workspace_id);

    // The evidence appendices of a program that declares them, read from the
    // linked project's saved records. Other programs keep the packet they had.
    const seededTemplate = pursuit.context.pursuitKind === "grant" ? identifySeededTemplate(sections) : null;
    const catalogKey = seededTemplate?.catalogKey ?? null;
    const appendixProgram = evidenceAppendixProgramFor(catalogKey);
    let assembled: AssembledEvidenceAppendices | null = null;
    if (appendixProgram) {
      const requested = selection ? selection.data.appendices : appendixProgram.keys;
      // A key another program declares is not this application's appendix.
      if (requested.some((key) => !appendixProgram.keys.includes(key))) {
        return NextResponse.json({ error: "Invalid export request" }, { status: 400 });
      }
      assembled = await assembleEvidenceAppendices(appendixProgram.catalogKey, supabase, {
        workspaceId: opportunity.workspace_id,
        projectId: typeof opportunity.project_id === "string" ? opportunity.project_id : null,
        seedHistory: safetySeedHistory,
        selected: new Set(requested),
        generatedAt,
        timeZone: calendar.timeZone,
      });
    }
    const evidenceAppendices = assembled?.appendices;
    // The cover names the project and the workspace. The appendix loader's
    // project read is reused when it found the name.
    const applicant = await loadApplicationApplicant(supabase, {
      workspaceId: opportunity.workspace_id,
      projectId: typeof opportunity.project_id === "string" ? opportunity.project_id : null,
      projectName: assembled?.projectName,
    });

    // Finalizers print as this workspace's roles, never as user ids or emails. The
    // roster is read with the service role behind its own membership check.
    const finalizers = await loadFinalizerNames(
      createServiceRoleClient(),
      user.id,
      opportunity.workspace_id,
      sections.flatMap((section) => (section.status === "final" && section.finalized_by ? [section.finalized_by] : []))
    );
    if (!finalizers.rosterRead) {
      audit.warn("application_export_finalizer_roster_unread", { opportunityId: opportunity.id, userId: user.id });
    }

    // The checklist names each attached Knowledge Base document by its title.
    // A failed read leaves the map short, and the document prints as one whose
    // title could not be read: never a guessed title, and never a refusal of
    // an export over a label.
    const attachedDocumentIds = [...new Set(attachments.flatMap((attachment) => (attachment.kb_document_id ? [attachment.kb_document_id] : [])))];
    const attachmentDocumentTitles = new Map<string, string>();
    if (attachedDocumentIds.length > 0) {
      const titlesResult = await supabase
        .from("kb_documents")
        .select("id, title")
        .eq("workspace_id", opportunity.workspace_id)
        .in("id", attachedDocumentIds);
      if (titlesResult.error) {
        audit.warn("application_export_attachment_titles_unread", { opportunityId: opportunity.id, userId: user.id, message: titlesResult.error.message });
      }
      for (const row of (titlesResult.data ?? []) as Array<{ id?: unknown; title?: unknown }>) {
        if (typeof row.id === "string" && typeof row.title === "string" && row.title.trim()) {
          attachmentDocumentTitles.set(row.id, row.title.trim());
        }
      }
    }

    const exportSections: GrantApplicationExportSection[] = sections.map((section) => ({
      section,
      provenance: resolveSectionProvenance(
        section,
        section.finalized_from_draft_id ? draftById.get(section.finalized_from_draft_id) ?? null : null,
        finalizers
      ),
    }));

    const html = buildGrantApplicationHtml({
      safetySeedHistory,
      opportunity: {
        id: opportunity.id,
        title: opportunityTitle,
        agency_name: opportunity.agency_name ?? null,
        summary: opportunity.summary ?? null,
        expected_award_amount: opportunity.expected_award_amount ?? null,
        closes_at: opportunity.closes_at ?? null,
        opportunity_status: opportunity.opportunity_status ?? null,
        decision_state: opportunity.decision_state ?? null,
        pursuit_kind: pursuit.context.pursuitKind,
        solicitation_number: pursuit.context.solicitationNumber,
      },
      programTitle,
      sections: exportSections,
      attachments,
      ifApplicableAttachmentKeys: ifApplicableAttachmentKeys(seededTemplate),
      attachmentDocumentTitles,
      coverLines: assembled?.coverLines,
      generatedAt,
      evidenceAppendices,
      evidenceAppendixFrame: assembled?.frame,
      calendar,
      applicant,
    });

    // The register row records the PDF's hash and appendix manifest. Ask for
    // those columns before rendering or storing anything, so a database behind
    // the custody migration refuses here, naming it, instead of after the PDF
    // is uploaded. Any other probe error recurs at the insert below and is
    // handled there.
    const custodyProbe = await supabase
      .from("funding_opportunity_application_exports")
      .select(APPLICATION_EXPORT_CUSTODY_PROBE)
      .eq("opportunity_id", opportunity.id)
      .limit(1);
    if (looksLikePendingExportCustodySchema(custodyProbe.error?.message)) {
      return NextResponse.json({ error: APPLICATION_EXPORT_CUSTODY_PENDING_SCHEMA_ERROR }, { status: 503 });
    }

    const pdf = await renderReportPdf(html, {
      title: `${opportunityTitle}: ${packetLabel}`,
      generatedAt,
      footerLabel: opportunityTitle,
    });

    const exportId = crypto.randomUUID();
    const storagePath = `${opportunity.workspace_id}/${opportunity.id}/${exportId}.pdf`;
    const pdfBytes = Buffer.from(pdf.bytes);
    const sha256 = createHash("sha256").update(pdfBytes).digest("hex");
    const appendixSummary = evidenceAppendices ? summarizeEvidenceAppendices(evidenceAppendices) : null;

    // Members have no direct INSERT on this bucket (migration
    // 20261017000013): the export is stored with the service role, after the
    // programs.write check above and the workspace storage limit here.
    const service = createServiceRoleClient();
    const room = await checkWorkspaceStorageRoom(service, opportunity.workspace_id, pdfBytes.byteLength);
    if (room.status !== "room") {
      audit.warn("application_export_storage_refused", {
        opportunityId: opportunity.id,
        workspaceId: opportunity.workspace_id,
        userId: user.id,
        incomingBytes: pdfBytes.byteLength,
        status: room.status,
        ...(room.status === "full"
          ? { usedBytes: room.usedBytes, quotaBytes: room.quotaBytes }
          : { detail: room.detail }),
      });
      return workspaceStorageRefusal(room);
    }

    const { error: uploadError } = await service.storage
      .from(EXPORT_BUCKET)
      .upload(storagePath, pdfBytes, {
        contentType: "application/pdf",
        upsert: false,
      });

    if (uploadError) {
      audit.error("application_export_upload_failed", {
        opportunityId: opportunity.id,
        userId: user.id,
        message: uploadError.message,
      });
      return NextResponse.json({ error: "Failed to store the exported PDF" }, { status: 500 });
    }

    const { data: exportRow, error: insertError } = await supabase
      .from("funding_opportunity_application_exports")
      .insert({
        id: exportId,
        workspace_id: opportunity.workspace_id,
        opportunity_id: opportunity.id,
        storage_path: storagePath,
        pdf_engine: pdf.engine,
        page_count: pdf.pageCount,
        generated_by: user.id,
        sha256,
        appendix_manifest_json: appendixSummary,
      })
      .select(APPLICATION_EXPORT_SELECT)
      .single();

    if (insertError || !exportRow) {
      audit.error("application_export_register_failed", {
        opportunityId: opportunity.id,
        userId: user.id,
        storagePath,
        message: insertError?.message ?? "export_insert_returned_no_row",
      });
      return NextResponse.json(
        { error: "The PDF was stored but its export record could not be registered" },
        { status: 500 }
      );
    }

    const outstandingRequiredCount = countOutstandingRequiredAttachments(attachments);
    const draftStamps = applicationDraftStamps(sections, attachments);

    audit.info("application_exported", {
      opportunityId: opportunity.id,
      workspaceId: opportunity.workspace_id,
      userId: user.id,
      exportId,
      pdfEngine: pdf.engine,
      pageCount: pdf.pageCount,
      sha256,
      byteLength: pdfBytes.byteLength,
      appendices: appendixSummary,
      outstandingRequiredCount,
      draftStamps,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json(
      {
        export: exportRow,
        pdfEngine: pdf.engine,
        pageCount: pdf.pageCount,
        // Non-null only when the built-in writer produced the PDF — disclosed
        // to the caller exactly as it is disclosed inside the document.
        engineDisclosure: pdf.disclosure,
        outstandingRequiredCount,
        isDraftStamped: draftStamps.length > 0,
        draftStamps,
        sha256,
        byteLength: pdfBytes.byteLength,
        appendices: appendixSummary,
      },
      { status: 201 }
    );
  } catch (error) {
    audit.error("application_export_unhandled_error", { error, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: "Unexpected error while exporting application" }, { status: 500 });
  }
}

export async function GET(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("funding-opportunities.application.exports.list", request);

  try {
    const routeParams = await context.params;
    const parsedParams = paramsSchema.safeParse(routeParams);
    if (!parsedParams.success) {
      return NextResponse.json({ error: "Invalid funding opportunity id" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const access = await loadFundingOpportunityAccess(
      supabase,
      parsedParams.data.opportunityId,
      user.id,
      "programs.read"
    );

    if (access.error) {
      return NextResponse.json({ error: "Failed to load funding opportunity" }, { status: 500 });
    }
    if (!access.opportunity) {
      return NextResponse.json({ error: "Funding opportunity not found" }, { status: 404 });
    }
    if (!access.membership || !access.allowed) {
      return NextResponse.json({ error: "Workspace access denied" }, { status: 403 });
    }

    const { data: exports, error: exportsError } = await supabase
      .from("funding_opportunity_application_exports")
      .select(APPLICATION_EXPORT_SELECT)
      .eq("opportunity_id", access.opportunity.id)
      .order("generated_at", { ascending: false })
      .limit(50);

    if (exportsError) {
      if (looksLikePendingAssemblySchema(exportsError.message)) {
        return NextResponse.json({ error: APPLICATION_PENDING_SCHEMA_ERROR }, { status: 503 });
      }
      if (looksLikePendingExportCustodySchema(exportsError.message)) {
        return NextResponse.json({ error: APPLICATION_EXPORT_CUSTODY_PENDING_SCHEMA_ERROR }, { status: 503 });
      }
      audit.error("application_exports_list_failed", {
        opportunityId: access.opportunity.id,
        message: exportsError.message,
      });
      return NextResponse.json({ error: "Failed to load stored exports" }, { status: 500 });
    }

    return NextResponse.json({ exports: exports ?? [] });
  } catch (error) {
    audit.error("application_exports_list_unhandled_error", { error });
    return NextResponse.json({ error: "Unexpected error while listing exports" }, { status: 500 });
  }
}
