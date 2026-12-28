import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { loadAssistantContext } from "@/lib/assistant/context";
import { assistantLocalConsoleStateSchema } from "@/lib/assistant/local-console-state";
import { buildAssistantResponse } from "@/lib/assistant/respond";
import { ASSISTANT_TARGET_KINDS, resolveAssistantWorkflowId } from "@/lib/assistant/catalog";

const ASSISTANT_REQUEST_MAX_BODY_BYTES = BODY_LIMITS.normalJson;

const TYPED_QUESTION_NOTE =
  "OpenPlan needs an AI key to answer a typed question. This is the closest built-in summary.";

const requestSchema = z.object({
  kind: z.enum(ASSISTANT_TARGET_KINDS),
  id: z.string().uuid().nullable().optional(),
  workspaceId: z.string().uuid().nullable().optional(),
  runId: z.string().uuid().nullable().optional(),
  baselineRunId: z.string().uuid().nullable().optional(),
  workflowId: z.string().min(1).max(80).nullable().optional(),
  question: z.string().trim().max(1200).nullable().optional(),
  localConsoleState: assistantLocalConsoleStateSchema.nullable().optional(),
});

export async function POST(request: NextRequest) {
  const audit = createApiAuditLogger("assistant.post", request);
  const startedAt = Date.now();

  try {
    const bodyRead = await readJsonWithLimit(request, ASSISTANT_REQUEST_MAX_BODY_BYTES);
    if (!bodyRead.ok) {
      audit.warn("request_body_too_large", {
        byteLength: bodyRead.byteLength,
        maxBytes: ASSISTANT_REQUEST_MAX_BODY_BYTES,
      });
      return bodyRead.response;
    }

    const body = bodyRead.data;
    const parsed = requestSchema.safeParse(body);

    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid assistant request" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      audit.warn("unauthorized", { durationMs: Date.now() - startedAt });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const target = {
      kind: parsed.data.kind,
      id: parsed.data.id ?? parsed.data.runId ?? null,
      workspaceId: parsed.data.workspaceId ?? null,
      runId: parsed.data.runId ?? null,
      baselineRunId: parsed.data.baselineRunId ?? null,
    };

    const context = await loadAssistantContext(supabase, user.id, target);

    if (!context) {
      audit.warn("context_not_found", {
        kind: target.kind,
        resourceId: target.id,
        workspaceId: target.workspaceId,
        userId: user.id,
      });
      return NextResponse.json({ error: "Assistant context not found" }, { status: 404 });
    }

    const workflowId = resolveAssistantWorkflowId(context.kind, parsed.data.workflowId, parsed.data.question);
    const response = buildAssistantResponse(context, workflowId, parsed.data.question, parsed.data.localConsoleState ?? null);
    // A typed question names no workflow. It got the closest summary, not an answer, and the reply says so.
    if (parsed.data.question && !parsed.data.workflowId) response.note = TYPED_QUESTION_NOTE;

    audit.info("assistant_response_built", {
      kind: context.kind,
      workflowId,
      resourceId: target.id,
      workspaceId: context.workspace.id,
      userId: user.id,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ response, contextKind: context.kind }, { status: 200 });
  } catch (error) {
    audit.error("assistant_post_unhandled_error", {
      error,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ error: "Unexpected error while building assistant response" }, { status: 500 });
  }
}
