import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createApiAuditLogger } from "@/lib/observability/audit";
import { BODY_LIMITS, readJsonWithLimit } from "@/lib/http/body-limit";
import { loadAssistantContext } from "@/lib/assistant/context";
import { assistantLocalConsoleStateSchema } from "@/lib/assistant/local-console-state";
import { buildAssistantResponse } from "@/lib/assistant/respond";
import { ASSISTANT_TARGET_KINDS, builtInAnswer, resolveAssistantWorkflowId } from "@/lib/assistant/catalog";

// A narrow grammar keeps qualifiers such as "active" or "last year" from
// being silently dropped. A question never supplies a table name. A word a
// planner uses for several kinds of record lists every kind, each counted and
// named on its own, so one module's total is never given as the workspace's.
const countable = {
  projects: [["projects", "project", "projects"]],
  programs: [["programs", "programming cycle", "programming cycles"]],
  plans: [
    ["plans", "record in Plans", "records in Plans"],
    ["land_use_plans", "land use plan", "land use plans"],
    ["rtp_cycles", "regional plan", "regional plans"],
  ],
  grants: [["funding_opportunities", "funding opportunity", "funding opportunities"], ["funding_awards", "funding award", "funding awards"]],
  reports: [["reports", "report", "reports"]],
  runs: [["runs", "corridor analysis run", "corridor analysis runs"], ["model_runs", "model run", "model runs"]],
  campaigns: [["engagement_campaigns", "engagement campaign", "engagement campaigns"]],
} as const;

/** "a", "a and b", "a, b and c". */
function listed(parts: readonly string[]) {
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join("");
}

function countedRecord(question: string) {
  const text = question.toLowerCase().replace(/\s+/g, " ").replace(/[?.!]$/, "").trim();
  const match = /^how many (?:engagement )?([a-z]+)(?: (?:does (?:this|the|our) workspace have|do we have|are there|are (?:there )?in (?:this|the|our) workspace|in (?:this|the|our) workspace))?$/.exec(text);
  if (!match || (text.startsWith("how many engagement ") && match[1] !== "campaigns")) return null;
  return Object.hasOwn(countable, match[1]) ? match[1] as keyof typeof countable : null;
}

const ASSISTANT_REQUEST_MAX_BODY_BYTES = BODY_LIMITS.normalJson;

const TYPED_QUESTION_NOTE =
  "OpenPlan needs an AI key to answer that question. This is the closest built-in summary.";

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

    const question = parsed.data.workflowId ? null : parsed.data.question;
    const record = question ? countedRecord(question) : null;
    if (record && context.workspace.id) {
      // The preview contains only recent rows. Count as this member in the
      // workspace resolved by the authorized context, even on a project page.
      const workspaceId = context.workspace.id;
      const kinds: readonly (readonly [table: string, one: string, many: string])[] = countable[record];
      const counts = await Promise.all(kinds.map(async ([table]) => {
        const { count, error } = await supabase.from(table)
          .select("*", { count: "exact", head: true })
          .eq("workspace_id", workspaceId);
        return !error && count !== null && Number.isSafeInteger(count) && count >= 0 ? count : null;
      }));
      const counted = kinds.flatMap(([, one, many], index) => {
        const count = counts[index];
        return count === null ? [] : [`${count.toLocaleString("en-US")} ${count === 1 ? one : many}`];
      });
      const uncounted = kinds.flatMap(([, , many], index) => counts[index] === null ? [many] : []);
      const known = uncounted.length === 0;
      const response = {
        workflowId: "workspace-count",
        label: "Workspace records",
        title: (kinds.length === 1 ? kinds[0][2] : record).replace(/^./, (letter) => letter.toUpperCase()),
        // A kind that could not be read is named, never left out of a total.
        summary: [
          counted.length ? `This workspace has ${listed(counted)}.` : "",
          known ? "" : `OpenPlan could not count the ${listed(uncounted)}. Try again in a few minutes.`,
        ].filter(Boolean).join(" "),
        findings: [],
        nextSteps: [],
        evidence: [],
      };
      audit.info("assistant_response_built", {
        kind: context.kind, workflowId: response.workflowId, record, known,
        workspaceId, userId: user.id, durationMs: Date.now() - startedAt,
      });
      return NextResponse.json({ response, contextKind: context.kind });
    }

    const answer = question && builtInAnswer(context.kind, question);
    const workflowId = answer || resolveAssistantWorkflowId(context.kind, parsed.data.workflowId, parsed.data.question);
    const response = buildAssistantResponse(context, workflowId, parsed.data.localConsoleState ?? null);
    if (question && !answer) response.note = TYPED_QUESTION_NOTE;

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
