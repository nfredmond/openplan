import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { loadCampaignAccess } from "@/lib/engagement/api";
import { surveyOptionLabelSchema, surveyQuestionProblem, typedFieldProblem, validateSurveyConditionGraph } from "@/lib/engagement/survey";
import { readSurveyConditionRefs } from "@/lib/engagement/survey-responses";
import { BODY_LIMITS, readJsonOrNullWithLimit } from "@/lib/http/body-limit";
import { classifyRouteReadFailure } from "@/lib/http/read-outcome";
import { isWriteFailure, noRowsMatchedResponse, writeMatchedNoRows } from "@/lib/http/write-outcome";

const paramsSchema = z.object({
  campaignId: z.string().uuid(),
  questionId: z.string().uuid(),
  optionId: z.string().uuid(),
});
const patchOptionSchema = z
  .object({
    label: surveyOptionLabelSchema.optional(),
    value: z.string().trim().min(1).max(200).nullable().optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
    isActive: z.boolean().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, { message: "No fields to update" });

type RouteContext = { params: Promise<{ campaignId: string; questionId: string; optionId: string }> };
const OPTION_SELECT = "id, question_id, campaign_id, label, value, is_active, sort_order, metadata_json, created_at, updated_at";
const DUPLICATE_KEY_CODE = "23505";

async function authorize(request: NextRequest, campaignId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const access = await loadCampaignAccess(supabase, campaignId, user.id, "engagement.write");
  if (access.error) return { response: NextResponse.json({ error: "Failed to verify engagement campaign access" }, { status: 500 }) };
  if (!access.campaign) return { response: NextResponse.json({ error: "Engagement campaign not found" }, { status: 404 }) };
  if (!access.allowed) return { response: NextResponse.json({ error: "Workspace access denied" }, { status: 403 }) };
  return { supabase, campaign: access.campaign };
}

/**
 * AN OPTION CHANGE MAY NOT LEAVE RESIDENTS A QUESTION NOBODY CAN ANSWER, such
 * as one that asks for two choices and has one left, or a full ranking one
 * option longer than it allows. The survey read here holds only questions
 * residents are asked now, so a draft, or one already waiting for a fix, is
 * free to change.
 *
 * TAKING AN OPTION OFF THE SURVEY CAN ALSO SILENCE ANOTHER QUESTION.
 *
 * A question shown only when an earlier answer "is" or "includes" one option
 * names that option by id. Once the option is archived or deleted the public
 * form no longer offers it, the rule can never match, and residents stop being
 * asked the later question with nothing on screen to say why. So both writes
 * are refused while a live question's rule names the option, and the refusal
 * names that question.
 *
 * Decided by the same check the question routes use, on the survey as it would
 * be without this option, so "names an option" has one definition. Problems
 * the survey already had are left out: they are not this edit's doing.
 *
 * The read must have ANSWERED. An unreadable survey has no rules in it, which
 * would read as permission, so a failed read refuses the write.
 */
async function refuseUnsafeOptionChange(
  supabase: Awaited<ReturnType<typeof createClient>>,
  ids: { campaignId: string; questionId: string; optionId: string },
  action: "archive" | "delete" | "restore",
  audit: ReturnType<typeof createApiAuditLogger>
): Promise<NextResponse | null> {
  const conditionGraph = await readSurveyConditionRefs(supabase, ids.campaignId);
  const failure = classifyRouteReadFailure("this campaign's survey", conditionGraph);
  if (failure) {
    audit.error("option_condition_graph_read_failed", { ...ids, message: failure.message });
    return NextResponse.json(failure.body, { status: failure.status });
  }
  const refs = conditionGraph.refs;
  const key = (problem: { code: string; questionId: string }) => `${problem.code}:${problem.questionId}`;
  const already = new Set(validateSurveyConditionGraph(refs).map(key));
  const changed = refs.map((ref) => {
    if (ref.id !== ids.questionId) return ref;
    const others = (ref.optionIds ?? []).filter((id) => id !== ids.optionId);
    return { ...ref, optionIds: action === "restore" ? [...others, ids.optionId] : others };
  });
  const question = changed.find((ref) => ref.id === ids.questionId);
  const problem = question && surveyQuestionProblem(question.question_type, question.config, question.optionIds?.length ?? 0);
  if (problem) {
    return NextResponse.json(
      {
        error: `Residents could not answer this question ${action === "restore" ? "with" : "without"} this option. ${problem} You can also unpublish the question first.`,
        code: "UNANSWERABLE",
      },
      { status: 409 }
    );
  }
  const broken = validateSurveyConditionGraph(changed).filter((problem) => !already.has(key(problem)));
  if (broken.length === 0) return null;
  const dependents = broken.map((problem) => ({
    id: problem.questionId,
    prompt: refs.find((ref) => ref.id === problem.questionId)?.prompt ?? "",
  }));
  return NextResponse.json(
    {
      error: `Another question is shown based on this option, so it would no longer go to the right residents. Change when ${dependents
        .map((dependent) => `“${dependent.prompt}”`)
        .join(", ")} applies first, then ${action} the option.`,
      code: "CONDITION_DEPENDENTS",
      dependents,
    },
    { status: 409 }
  );
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("engagement.survey.options.update", request);
  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) return NextResponse.json({ error: "Invalid parameters" }, { status: 400 });

    const payloadBody = await readJsonOrNullWithLimit(request, BODY_LIMITS.normalJson);
    if (!payloadBody.ok) return payloadBody.response;
    const parsed = patchOptionSchema.safeParse(payloadBody.data);
    if (!parsed.success) return NextResponse.json({ error: typedFieldProblem(parsed.error, ["label"], "Invalid survey option update"), issues: parsed.error.issues }, { status: 400 });

    const auth = await authorize(request, routeParams.data.campaignId);
    if ("response" in auth) return auth.response;
    const { supabase, campaign } = auth;

    const updates: Record<string, unknown> = {};
    if (parsed.data.label !== undefined) updates.label = parsed.data.label;
    if (parsed.data.value !== undefined) updates.value = parsed.data.value;
    if (parsed.data.sortOrder !== undefined) updates.sort_order = parsed.data.sortOrder;
    if (parsed.data.isActive !== undefined) updates.is_active = parsed.data.isActive;
    if (parsed.data.metadata !== undefined) updates.metadata_json = parsed.data.metadata;

    if (parsed.data.isActive !== undefined) {
      const refusal = await refuseUnsafeOptionChange(supabase, { ...routeParams.data, campaignId: campaign.id }, parsed.data.isActive ? "restore" : "archive", audit);
      if (refusal) return refusal;
    }

    const { data: option, error: updateError } = await supabase
      .from("engagement_survey_question_options")
      .update(updates)
      .eq("id", routeParams.data.optionId)
      .eq("campaign_id", campaign.id)
      .eq("question_id", routeParams.data.questionId)
      .select(OPTION_SELECT)
      .single();
    if (updateError?.code === DUPLICATE_KEY_CODE) return NextResponse.json({ error: "An option with that value already exists" }, { status: 409 });
    if (isWriteFailure(updateError)) {
      audit.error("option_update_failed", { optionId: routeParams.data.optionId, message: updateError?.message ?? "not found" });
      return NextResponse.json({ error: "Failed to update survey option" }, { status: 500 });
    }
    // authorize() verified the CAMPAIGN, never this option — the write goes straight
    // at the option id from the path — so nothing matched is the ordinary answer to
    // "does this option exist and may you change it".
    if (writeMatchedNoRows({ data: option, error: updateError })) {
      audit.warn("option_update_matched_no_rows", { campaignId: campaign.id, questionId: routeParams.data.questionId, optionId: routeParams.data.optionId });
      return noRowsMatchedResponse({ subject: "survey option", targetWasVerified: false });
    }
    return NextResponse.json({ option });
  } catch (error) {
    audit.error("unhandled_error", { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "Unexpected error while updating survey option" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const audit = createApiAuditLogger("engagement.survey.options.delete", request);
  try {
    const routeParams = paramsSchema.safeParse(await context.params);
    if (!routeParams.success) return NextResponse.json({ error: "Invalid parameters" }, { status: 400 });

    const auth = await authorize(request, routeParams.data.campaignId);
    if ("response" in auth) return auth.response;
    const { supabase, campaign } = auth;

    const refusal = await refuseUnsafeOptionChange(supabase, { ...routeParams.data, campaignId: campaign.id }, "delete", audit);
    if (refusal) return refusal;

    // Safe hard delete: answers reference option_id inside answer_json (no FK) and
    // snapshot answer_text, so review files and exports render "(removed option)"
    // rather than breaking. The builder offers Archive (isActive=false) as the
    // ordinary action and asks before sending this.
    const { error: deleteError } = await supabase
      .from("engagement_survey_question_options")
      .delete()
      .eq("id", routeParams.data.optionId)
      .eq("campaign_id", campaign.id)
      .eq("question_id", routeParams.data.questionId);
    if (deleteError) {
      audit.error("option_delete_failed", { optionId: routeParams.data.optionId, message: deleteError.message });
      return NextResponse.json({ error: "Failed to delete survey option" }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    audit.error("unhandled_error", { error: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "Unexpected error while deleting survey option" }, { status: 500 });
  }
}
