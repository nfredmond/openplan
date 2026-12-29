import { readSafetySeedOrigin } from "@/lib/grants/safety-seed-origin";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadFundingOpportunityAccess } from "@/lib/programs/api";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { isWriteFailure, noRowsMatchedResponse, writeMatchedNoRows } from "@/lib/http/write-outcome";
import {
  APPLICATION_FINALIZER_PENDING_SCHEMA_ERROR,
  APPLICATION_PENDING_SCHEMA_ERROR,
  APPLICATION_SECTION_SELECT,
  canTransitionSectionStatus,
  looksLikePendingAssemblySchema,
  looksLikePendingFinalizerSchema,
  parseApplicationSectionRow,
  type ApplicationSectionStatus,
} from "@/lib/grants/application";
import {
  isNarrativeExportable,
  listFlaggedNarrativeSentences,
  parseStoredNarrativeGrounding,
  stripFactCitationTokens,
} from "@/lib/grants/narrative-grounding";
import { GRANT_APPLICATION_EVIDENCE_KINDS } from "@/lib/grants/program-catalog";

const paramsSchema = z.object({
  opportunityId: z.string().uuid(),
  sectionId: z.string().uuid(),
});

const EVIDENCE_KINDS = GRANT_APPLICATION_EVIDENCE_KINDS as unknown as [string, ...string[]];

// Finalization contract: status "final" requires the approved text. An
// operator either supplies edited finalMarkdown (their text, their
// responsibility), or commits an UNEDITED stored AI draft by id — and an
// unedited draft may only be committed when its stored grounding passes
// isNarrativeExportable (fully grounded AND faithfulness-checked); otherwise
// the flagged sentences route to human review instead of shipping.
const patchSectionSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    guidance: z.union([z.string().trim().max(4000), z.null()]).optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
    status: z.enum(["not_started", "drafting", "operator_review", "final"]).optional(),
    suggestedEvidence: z.array(z.enum(EVIDENCE_KINDS)).max(EVIDENCE_KINDS.length).optional(),
    aiDraftingEnabled: z.boolean().optional(),
    finalMarkdown: z.string().trim().min(1).max(200000).optional(),
    finalizedFromDraftId: z.string().uuid().optional(),
    // The `updated_at` of the section the person was looking at. A status
    // change needs it, so nobody replaces or reopens text they have not seen.
    expectedUpdatedAt: z.string().max(64).optional(),
  })
  .strict()
  .refine(({ expectedUpdatedAt: _version, ...fields }) => Object.values(fields).some((item) => item !== undefined), {
    message: "At least one field must be updated",
  });

/** Whether two texts differ only in spacing or citation marks, which is not an edit. */
function hasSameWords(left: string, right: string): boolean {
  const words = (text: string) => stripFactCitationTokens(text).replace(/\s+/g, " ");
  return words(left) === words(right);
}

/** The section moved on. It goes back with the refusal, so the page can show it beside the unsaved text. */
function sectionChangedResponse(section: unknown) {
  return NextResponse.json(
    { error: "Someone else changed this section while you were working. Check the saved text, then try again.", section },
    { status: 409 }
  );
}

type RouteContext = {
  params: Promise<{ opportunityId: string; sectionId: string }>;
};

type SectionAccess =
  | { response: NextResponse }
  | {
      response: null;
      supabase: Awaited<ReturnType<typeof createClient>>;
      userId: string;
      opportunity: { id: string; workspace_id: string };
      sectionRow: Record<string, unknown>;
    };

async function loadSectionForWrite(
  context: RouteContext,
  audit: ReturnType<typeof createApiAuditLogger>
): Promise<SectionAccess> {
  const routeParams = await context.params;
  const parsedParams = paramsSchema.safeParse(routeParams);
  if (!parsedParams.success) {
    return { response: NextResponse.json({ error: "Invalid section path" }, { status: 400 }) };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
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
    return {
      response: NextResponse.json({ error: "Failed to load funding opportunity" }, { status: 500 }),
    };
  }

  if (!access.opportunity) {
    return { response: NextResponse.json({ error: "Funding opportunity not found" }, { status: 404 }) };
  }

  if (!access.membership || !access.allowed) {
    return { response: NextResponse.json({ error: "Workspace access denied" }, { status: 403 }) };
  }

  const { data: sectionRow, error: sectionError } = await supabase
    .from("funding_opportunity_application_sections")
    .select(APPLICATION_SECTION_SELECT)
    .eq("id", parsedParams.data.sectionId)
    .eq("opportunity_id", access.opportunity.id)
    .maybeSingle();

  if (sectionError) {
    if (looksLikePendingAssemblySchema(sectionError.message)) {
      return {
        response: NextResponse.json({ error: APPLICATION_PENDING_SCHEMA_ERROR }, { status: 503 }),
      };
    }
    return { response: NextResponse.json({ error: "Failed to load section" }, { status: 500 }) };
  }

  if (!sectionRow) {
    return { response: NextResponse.json({ error: "Section not found" }, { status: 404 }) };
  }

  return {
    response: null,
    supabase,
    userId: user.id,
    opportunity: access.opportunity,
    sectionRow: sectionRow as Record<string, unknown>,
  };
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("funding-opportunities.sections.patch", request);
  const startedAt = Date.now();

  try {
    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);
    if (!payloadBody.ok) return payloadBody.response;

    const parsed = patchSectionSchema.safeParse(payloadBody.data);
    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid section payload" }, { status: 400 });
    }

    const loaded = await loadSectionForWrite(context, audit);
    if (loaded.response) return loaded.response;
    const { supabase, userId, opportunity, sectionRow } = loaded;

    const section = parseApplicationSectionRow(sectionRow);
    if (!section) {
      return NextResponse.json({ error: "Stored section row is malformed" }, { status: 500 });
    }

    if (parsed.data.status !== undefined) {
      if (parsed.data.expectedUpdatedAt === undefined) {
        return NextResponse.json({ error: "Reload this page, then try again." }, { status: 409 });
      }
      if (parsed.data.expectedUpdatedAt !== section.updated_at) return sectionChangedResponse(sectionRow);
      if (!canTransitionSectionStatus(section.status, parsed.data.status as ApplicationSectionStatus)) {
        return NextResponse.json(
          { error: `Cannot move section status from "${section.status}" to "${parsed.data.status}"` },
          { status: 422 }
        );
      }
    }

    // The never-AI rule is a ratchet on catalog-seeded sections: an operator
    // can always tighten a section to non-draftable, but a catalog section
    // pinned non-draftable (budgets, fees, certifications) can never be
    // flipped back to draftable.
    if (
      parsed.data.aiDraftingEnabled === true &&
      section.source === "catalog" &&
      !section.ai_drafting_enabled
    ) {
      return NextResponse.json(
        {
          error:
            "This catalog section is pinned as never AI-drafted (budget, fee, or certification content); it cannot be made draftable.",
        },
        { status: 422 }
      );
    }

    // finalMarkdown / finalizedFromDraftId only mean something as part of a
    // finalization — anywhere else they would silently rewrite approved text.
    const wantsFinal = parsed.data.status === "final";
    if (!wantsFinal && (parsed.data.finalMarkdown !== undefined || parsed.data.finalizedFromDraftId !== undefined)) {
      return NextResponse.json(
        { error: 'finalMarkdown and finalizedFromDraftId require status "final"' },
        { status: 400 }
      );
    }

    const updates: Record<string, unknown> = {
      updated_by: userId,
      updated_at: new Date().toISOString(),
    };
    if (parsed.data.title !== undefined) updates.title = parsed.data.title;
    if (parsed.data.guidance !== undefined) updates.guidance = parsed.data.guidance;
    if (parsed.data.sortOrder !== undefined) updates.sort_order = parsed.data.sortOrder;
    if (parsed.data.status !== undefined) updates.status = parsed.data.status;
    if (parsed.data.suggestedEvidence !== undefined)
      updates.suggested_evidence = parsed.data.suggestedEvidence;
    if (parsed.data.aiDraftingEnabled !== undefined)
      updates.ai_drafting_enabled = parsed.data.aiDraftingEnabled;

    if (wantsFinal) {
      const { finalMarkdown } = parsed.data;
      // Edited text keeps the draft the approved text came from.
      const sourceDraftId =
        parsed.data.finalizedFromDraftId ?? (finalMarkdown === undefined ? null : section.finalized_from_draft_id);
      type StoredDraft = { draft_markdown: string; grounding_json: unknown; origin?: string; safety_seed_id?: string };
      let draft: StoredDraft | null = null;
      if (sourceDraftId) {
        const { data: draftRow, error: draftError } = await supabase
          .from("funding_opportunity_section_drafts")
          .select("id, section_id, draft_markdown, grounding_json, origin, safety_seed_id")
          .eq("id", sourceDraftId)
          .eq("section_id", section.id)
          .eq("opportunity_id", opportunity.id)
          .eq("workspace_id", opportunity.workspace_id)
          .maybeSingle();

        if (draftError) {
          return NextResponse.json({ error: "Failed to load draft to finalize" }, { status: 500 });
        }
        if (!draftRow) {
          return NextResponse.json({ error: "Draft to finalize not found for this section" }, { status: 422 });
        }
        draft = draftRow as unknown as StoredDraft;
      }

      if (finalMarkdown !== undefined && !(draft && hasSameWords(finalMarkdown, draft.draft_markdown))) {
        // Operator-edited text: the human wrote or reviewed-and-edited it, so
        // the human — not a stored validation verdict — is the authority.
        updates.final_markdown = finalMarkdown;
        updates.finalized_from_draft_id = sourceDraftId;
      } else if (draft) {
        // UNEDITED stored AI draft, named by id or sent back word for word:
        // only an exportable draft (fully grounded AND faithfulness-checked)
        // may be committed verbatim. Anything less returns the flagged
        // sentences for human review instead of shipping.
        if (draft.origin === "safety_plan_seed" && !readSafetySeedOrigin(draft)) {
          return NextResponse.json({ error: "Stored Safety seed provenance is malformed. Regenerate and seed again." }, { status: 422 });
        }
        const grounding = parseStoredNarrativeGrounding(draft.grounding_json);
        if (!readSafetySeedOrigin(draft) && (!grounding || !isNarrativeExportable(grounding))) {
          return NextResponse.json(
            {
              error:
                "This draft cannot be finalized unedited: not every sentence is grounded and faithfulness-checked. Review the flagged sentences, edit the text, and finalize your edited version instead.",
              flaggedSentences: grounding ? listFlaggedNarrativeSentences(grounding) : [],
            },
            { status: 422 }
          );
        }

        updates.final_markdown = draft.draft_markdown;
        updates.finalized_from_draft_id = sourceDraftId;
      } else if (!section.final_markdown) {
        // Re-finalizing after a reopen keeps the existing approved text; a
        // section with no text at all has nothing to finalize.
        return NextResponse.json(
          { error: "Finalizing requires finalMarkdown or finalizedFromDraftId" },
          { status: 422 }
        );
      }
    }

    // Finalization is an EVENT, not a touch. updated_by/updated_at cannot
    // carry "who finalized this" — any later edit (the reorder PATCH stamps
    // every row of the opportunity) overwrites them, which misattributed the
    // finalizer in stored export PDFs. finalized_by/finalized_at record the
    // event itself: stamped when the section ENTERS 'final' or re-commits new
    // final text, untouched by an idempotent status:"final" no-op, and
    // cleared when a final section is reopened so the stamp only ever
    // describes the CURRENT final text.
    const commitsFinalText =
      wantsFinal && (section.status !== "final" || updates.final_markdown !== undefined);
    if (commitsFinalText) {
      updates.finalized_by = userId;
      updates.finalized_at = updates.updated_at;
    } else if (
      parsed.data.status !== undefined &&
      parsed.data.status !== "final" &&
      section.status === "final"
    ) {
      updates.finalized_by = null;
      updates.finalized_at = null;
    }

    const { data: updated, error: updateError } =
      parsed.data.status !== undefined
        ? await supabase
            .from("funding_opportunity_application_sections")
            .update(updates)
            .eq("id", section.id)
            .eq("opportunity_id", opportunity.id)
            .eq("updated_at", section.updated_at)
            .select(APPLICATION_SECTION_SELECT)
            .single()
        : await supabase
            .from("funding_opportunity_application_sections")
            .update(updates)
            .eq("id", section.id)
            .eq("opportunity_id", opportunity.id)
            .select(APPLICATION_SECTION_SELECT)
            .single();

    if (isWriteFailure(updateError)) {
      // A finalize (or reopen) against a database that predates the finalizer
      // columns must not silently drop the stamp — the export's provenance
      // depends on it. Name the migration instead.
      if (looksLikePendingFinalizerSchema(updateError?.message)) {
        return NextResponse.json(
          { error: APPLICATION_FINALIZER_PENDING_SCHEMA_ERROR },
          { status: 503 }
        );
      }
      audit.error("section_update_failed", {
        opportunityId: opportunity.id,
        sectionId: section.id,
        userId,
        message: updateError?.message ?? "section_update_returned_no_row",
      });
      return NextResponse.json({ error: "Failed to update section" }, { status: 500 });
    }

    if (writeMatchedNoRows({ data: updated, error: updateError })) {
      if (parsed.data.status !== undefined) {
        const { data: current, error: rereadError } = await supabase
          .from("funding_opportunity_application_sections")
          .select(APPLICATION_SECTION_SELECT)
          .eq("id", section.id)
          .eq("opportunity_id", opportunity.id)
          .maybeSingle();
        if (rereadError) {
          // Nothing was saved, and why is not known.
          audit.error("section_reread_failed", { opportunityId: opportunity.id, sectionId: section.id, message: rereadError.message });
          return NextResponse.json({ error: "Nothing was saved. Reload this page, then try again." }, { status: 500 });
        }
        if (current && current.updated_at !== section.updated_at) return sectionChangedResponse(current);
      }
      // `loadSectionForWrite` read this exact section row through the caller's
      // own client, under the same opportunity and after the write-access gate,
      // so an update that matches nothing is the database refusing what the
      // application allowed — not a missing section.
      audit.error("section_update_matched_no_rows", {
        opportunityId: opportunity.id,
        sectionId: section.id,
        workspaceId: opportunity.workspace_id,
        userId,
      });
      return noRowsMatchedResponse({ subject: "section", targetWasVerified: true });
    }

    audit.info("section_updated", {
      opportunityId: opportunity.id,
      sectionId: section.id,
      userId,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ section: updated });
  } catch (error) {
    audit.error("section_patch_unhandled_error", { error, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: "Unexpected error while updating section" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("funding-opportunities.sections.delete", request);
  const startedAt = Date.now();

  try {
    const loaded = await loadSectionForWrite(context, audit);
    if (loaded.response) return loaded.response;
    const { supabase, userId, opportunity, sectionRow } = loaded;

    const section = parseApplicationSectionRow(sectionRow);
    if (!section) {
      return NextResponse.json({ error: "Stored section row is malformed" }, { status: 500 });
    }

    // Only custom sections are deletable. A catalog-seeded section names part
    // of the program's real application structure — removing it would hide a
    // requirement from review instead of resolving it.
    if (section.source !== "custom") {
      return NextResponse.json(
        { error: "Catalog-seeded sections cannot be deleted; edit them or leave them for review." },
        { status: 422 }
      );
    }

    const { error: deleteError } = await supabase
      .from("funding_opportunity_application_sections")
      .delete()
      .eq("id", section.id)
      .eq("opportunity_id", opportunity.id);

    if (deleteError) {
      audit.error("section_delete_failed", {
        opportunityId: opportunity.id,
        sectionId: section.id,
        userId,
        message: deleteError.message,
      });
      return NextResponse.json({ error: "Failed to delete section" }, { status: 500 });
    }

    audit.info("section_deleted", {
      opportunityId: opportunity.id,
      sectionId: section.id,
      userId,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    audit.error("section_delete_unhandled_error", { error, durationMs: Date.now() - startedAt });
    return NextResponse.json({ error: "Unexpected error while deleting section" }, { status: 500 });
  }
}
