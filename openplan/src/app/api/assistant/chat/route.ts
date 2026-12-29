import { createPacketReader } from "@/lib/assistant/packet-reader";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { stepCountIs, streamText } from "ai";
import { anthropicModel, hasAnthropicAccess } from "@/lib/integrations/anthropic-access";
import { withWorkspaceIntegrationContext } from "@/lib/integrations/workspace-keys";
import { createClient } from "@/lib/supabase/server";
import { loadWorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { ASSISTANT_TARGET_KINDS } from "@/lib/assistant/catalog";
import { loadAssistantContext } from "@/lib/assistant/context";
import {
  ASSISTANT_CHAT_MAX_KB_EXCERPTS,
  assistantToday,
  buildAssistantChatSystemPrompt,
} from "@/lib/assistant/chat-context";
import { buildAssistantChatTools, createChatToolBudget } from "@/lib/assistant/chat-tools";
import {
  buildAnalysisCostThresholdWarning,
  estimateAnthropicCostUsd,
} from "@/lib/ai/cost-threshold";
import { retrieveKnowledgeBaseExcerpts } from "@/lib/knowledge-base/retrieval";
import { reserveAiUsage } from "@/lib/runtime/ai-rate-limit";
import { defaultClaudeModelId } from "@/lib/ai/model-policy";

const ASSISTANT_CHAT_MAX_BODY_BYTES = BODY_LIMITS.normalJson;
const ASSISTANT_CHAT_DEFAULT_MODEL = defaultClaudeModelId("orchestrator");
const ASSISTANT_CHAT_MAX_OUTPUT_TOKENS = 2000;
const ASSISTANT_CHAT_MAX_HISTORY_ENTRIES = 12;
/** Tool-use loop bound: at most 6 model steps (5 tool rounds + the final reply). */
const ASSISTANT_CHAT_MAX_STEPS = 6;

const historyEntrySchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(4000),
});

const requestSchema = z.object({
  kind: z.enum(ASSISTANT_TARGET_KINDS),
  id: z.string().uuid().nullable().optional(),
  workspaceId: z.string().uuid().nullable().optional(),
  runId: z.string().uuid().nullable().optional(),
  baselineRunId: z.string().uuid().nullable().optional(),
  question: z.string().trim().min(1).max(2000),
  history: z.array(historyEntrySchema).max(ASSISTANT_CHAT_MAX_HISTORY_ENTRIES).nullable().optional(),
  // The browser's IANA zone; validated by Intl before use, never quoted raw.
  timeZone: z.string().max(100).nullable().optional(),
});

function resolveAssistantChatModelId(): string {
  return process.env.OPENPLAN_ASSISTANT_MODEL?.trim() || ASSISTANT_CHAT_DEFAULT_MODEL;
}

export async function POST(request: NextRequest) {
  const audit = createApiAuditLogger("assistant.chat.post", request);
  const startedAt = Date.now();

  try {
    const bodyRead = await readJsonWithLimit(request, ASSISTANT_CHAT_MAX_BODY_BYTES);
    if (!bodyRead.ok) {
      audit.warn("request_body_too_large", {
        byteLength: bodyRead.byteLength,
        maxBytes: ASSISTANT_CHAT_MAX_BODY_BYTES,
      });
      return bodyRead.response;
    }

    const parsed = requestSchema.safeParse(bodyRead.data);
    if (!parsed.success) {
      audit.warn("validation_failed", { issues: parsed.error.issues });
      return NextResponse.json({ error: "Invalid assistant chat request" }, { status: 400 });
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

    const readPackets = createPacketReader(supabase);
    const context = await loadAssistantContext(supabase, user.id, target, readPackets);

    if (!context) {
      audit.warn("context_not_found", {
        kind: target.kind,
        resourceId: target.id,
        workspaceId: target.workspaceId,
        userId: user.id,
      });
      return NextResponse.json({ error: "Assistant context not found" }, { status: 404 });
    }

    return await withWorkspaceIntegrationContext(context.workspace.id ?? "", async () => {
      // Inside the integration context on purpose: a workspace's own key
      // counts as AI access, so the offline gate must see it.
      if (!hasAnthropicAccess()) {
        audit.warn("ai_offline", {
          kind: parsed.data.kind,
          userId: user.id,
          durationMs: Date.now() - startedAt,
        });
        return NextResponse.json({ error: "ai_offline" }, { status: 503 });
      }
      if (context.workspace.id) {
        // Counted before dispatch: the provider bills a stream the planner
        // closes mid-reply, so counting on finish missed those calls.
        const rateLimit = await reserveAiUsage({
          workspaceId: context.workspace.id,
          bucketKey: "assistant_chat",
          eventKey: "assistant_chat_reply",
          sourceRoute: "/api/assistant/chat",
          metadataJson: { model: resolveAssistantChatModelId() },
        });
        if (!rateLimit.allowed) {
          audit.warn("assistant_chat_rate_limited", {
            workspaceId: context.workspace.id,
            userId: user.id,
            recentCount: rateLimit.count,
          });
          return NextResponse.json(
            { error: "Too many AI requests in a short window. Please wait a moment and try again." },
            { status: 429, headers: { "retry-after": String(rateLimit.retryAfterSeconds) } }
          );
        }
      }

      const modelId = resolveAssistantChatModelId();
      // Fold any matching uploaded-document excerpts into the grounding context
      // (best-effort — retrieval returns [] if the KB is unavailable).
      const knowledgeBaseExcerpts = await retrieveKnowledgeBaseExcerpts({
        supabase,
        workspaceId: context.workspace.id,
        query: parsed.data.question,
        limit: ASSISTANT_CHAT_MAX_KB_EXCERPTS,
      });
      // The workspace's own zone first, then the browser's, then UTC.
      const workspaceCalendar = context.workspace.id
        ? await loadWorkspaceCalendar(supabase, context.workspace.id)
        : null;
      if (workspaceCalendar?.readError) {
        audit.warn("workspace_calendar_unreadable", {
          workspaceId: context.workspace.id,
          message: workspaceCalendar.readError,
        });
      }
      const today = assistantToday(new Date(), parsed.data.timeZone, workspaceCalendar);
      const systemPrompt = buildAssistantChatSystemPrompt(context, {
        ...today,
        knowledgeBaseExcerpts,
      });
      // Drop any leading assistant turns so the forwarded conversation always
      // starts with a user message — the Messages API 400s otherwise, and a
      // dropped-reply history window can otherwise begin with an assistant entry.
      let history = parsed.data.history ?? [];
      while (history.length > 0 && history[0].role === "assistant") {
        history = history.slice(1);
      }

      // RLS-scoped read + proposal tools. They close over the USER-SESSION
      // client, and the per-request budget bounds how many lookups one chat
      // turn may spend. The budget's ledger is drained into audit events at
      // each step boundary below.
      const budget = createChatToolBudget();
      const tools = buildAssistantChatTools({
        readPackets,
        supabase,
        context,
        userId: user.id,
        audit,
        budget,
        timeZone: today.timeZone,
      });

      const result = streamText({
        model: anthropicModel(modelId),
        // One cache breakpoint on the system prompt caches the tool
        // definitions and the prompt (about 9,000 tokens), so steps after the
        // first in a question read them at a tenth of the input price. A live
        // test on 2026-10-11 found every step paying full price for them.
        system: {
          role: "system" as const,
          content: systemPrompt,
          providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
        },
        messages: [...history, { role: "user" as const, content: parsed.data.question }],
        tools,
        stopWhen: stepCountIs(ASSISTANT_CHAT_MAX_STEPS),
        maxOutputTokens: ASSISTANT_CHAT_MAX_OUTPUT_TOKENS,
        onError: ({ error }) => {
          audit.error("assistant_chat_stream_error", { error });
        },
        onStepFinish: () => {
          // Steps run sequentially, so every tool execution recorded since the
          // previous boundary belongs to the step that just finished.
          const executed = budget.ledger.splice(0, budget.ledger.length);
          for (const record of executed) {
            audit.info("assistant_chat_tool_called", {
              tool: record.tool,
              ok: record.ok,
              durationMs: record.durationMs,
              kind: context.kind,
              workspaceId: context.workspace.id,
              userId: user.id,
            });
          }
        },
        onFinish: ({ usage }) => {
          audit.info("assistant_chat_stream_finished", {
            kind: context.kind,
            workspaceId: context.workspace.id,
            userId: user.id,
            model: modelId,
            inputTokens: usage?.inputTokens ?? null,
            outputTokens: usage?.outputTokens ?? null,
            toolCallsUsed: budget.usedCalls,
            durationMs: Date.now() - startedAt,
          });
        },
      });

      audit.info("assistant_chat_stream_started", {
        kind: context.kind,
        workspaceId: context.workspace.id,
        userId: user.id,
        model: modelId,
        historyLength: history.length,
        durationMs: Date.now() - startedAt,
      });

      // UI-message protocol (SSE): carries tool activity, proposals, and an
      // explicit error frame — an upstream failure can no longer surface as a
      // silent empty body. Parsed client-side by consumeAssistantChatStream.
      return result.toUIMessageStreamResponse({
        // Attach the single-call cost-threshold warning (when exceeded) to the
        // finish frame so the copilot can surface it as a final annotation.
        messageMetadata: ({ part }) => {
          if (part.type !== "finish") return undefined;
          const costWarning = buildAnalysisCostThresholdWarning(
            estimateAnthropicCostUsd(
              modelId,
              part.totalUsage?.inputTokens ?? null,
              part.totalUsage?.outputTokens ?? null
            )
          );
          if (!costWarning) return undefined;
          audit.warn("assistant_chat_cost_threshold_exceeded", {
            workspaceId: context.workspace.id,
            userId: user.id,
            model: modelId,
            ...costWarning,
          });
          return { costWarning };
        },
        onError: (error) => {
          audit.error("assistant_chat_stream_error_frame", {
            message: error instanceof Error ? error.message : String(error),
          });
          return "The Planner Agent reply failed mid-stream. The model may be busy. Try again.";
        },
      });
    });
  } catch (error) {
    audit.error("assistant_chat_unhandled_error", {
      error,
      durationMs: Date.now() - startedAt,
    });

    return NextResponse.json({ error: "Unexpected error while streaming assistant chat reply" }, { status: 500 });
  }
}
