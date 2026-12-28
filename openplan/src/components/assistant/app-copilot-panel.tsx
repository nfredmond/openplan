"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ModalDialog } from "@/components/ui/modal-dialog";
import { ArrowUpRight, Bot, ChevronDown, ChevronRight, Eye, EyeOff, Loader2, Pin, Send, Sparkles, User, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  formatAssistantOperationActionClass,
  formatAssistantOperationExecutionMode,
  groupAssistantOperations,
  resolveAssistantOperationTone,
  resolveAssistantOperationUrgency,
  resolveAssistantTarget,
  summarizeAssistantOperationExecution,
  summarizeAssistantOperations,
  type AssistantBoardStateCue,
  type AssistantPreview,
  type AssistantQuickLink,
  type AssistantResponse,
  type AssistantAction,
  type AssistantTarget,
  type AssistantOperationGroupKey,
} from "@/lib/assistant/catalog";
import {
  applyLocalConsoleStateToPreview,
  describeConsoleFilter,
  type AssistantLocalConsoleFilter,
  type AssistantLocalConsoleState,
  type AssistantLocalConsoleViewMode,
} from "@/lib/assistant/local-console-state";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { ActionFollowUpError, executeAction as dispatchRegistryAction } from "@/lib/runtime/action-registry";
import type { AssistantQuickLinkExecuteAction } from "@/lib/assistant/catalog";
import { getActionMetadata, resolveQuickLinkApproval } from "@/lib/runtime/action-metadata";
import { renderChapterMarkdownToHtml } from "@/lib/markdown/render";
import type { AssistantActionApprovalEvidence } from "@/lib/runtime/action-registry";
import {
  ChatReviewCancelled,
  consumeAssistantChatStream,
  describeAssistantChatToolActivity,
} from "@/lib/assistant/chat-stream";
import type { AssistantChatProposal } from "@/lib/assistant/chat-tools";
import type { AnalysisCostThresholdWarning } from "@/lib/ai/cost-threshold";
import { ProjectProviderPanel, type ProviderProposalReview } from "./project-provider-panel";
import { ProviderChatPanel } from "./provider-chat-panel";
import type { ChatApprovalBinding, ChatIntentReview } from "@/lib/assistant/provider-chat-intents";

export type AppCopilotPanelProps = {
  workspaceId: string | null;
  workspaceName: string;
  /** The launcher owns this. The panel stays mounted while closed so the conversation survives. */
  open: boolean;
  onClose: () => void;
};

type ChatToolActivity = {
  toolCallId: string;
  toolName: string;
  status: "running" | "done" | "failed";
  summary: string;
};

type ChatProposalEntry = {
  id: string;
  proposal: AssistantChatProposal;
  state: "pending" | "executing" | "executed" | "failed" | "dismissed";
  error?: string;
  followUpWarning?: string;
};

type ConversationEntry =
  | { id: string; role: "assistant"; type: "intro"; preview: AssistantPreview }
  | { id: string; role: "assistant"; type: "response"; response: AssistantResponse }
  | {
      id: string;
      role: "assistant";
      type: "chat";
      text: string;
      status: "streaming" | "complete" | "error";
      error?: string;
      question: string;
      toolEvents: ChatToolActivity[];
      proposals: ChatProposalEntry[];
      costWarning?: AnalysisCostThresholdWarning | null;
    }
  | {
      id: string;
      role: "user";
      type: "prompt";
      text: string;
      operation?: {
        label: string;
        workflowId?: string;
        auditEvent?: string;
      };
    };

/** What the context route sends. `chatAvailable` is false when no AI key can answer a typed question. */
type AssistantContextPayload = { preview: AssistantPreview; chatAvailable?: boolean };

function assistantContextUrl(target: AssistantTarget, workspaceId: string | null) {
  const params = new URLSearchParams();
  params.set("kind", target.kind);
  if (target.id) params.set("id", target.id);
  if (target.runId) params.set("runId", target.runId);
  if (target.baselineRunId) params.set("baselineRunId", target.baselineRunId);
  if (target.workspaceId ?? workspaceId) params.set("workspaceId", target.workspaceId ?? workspaceId ?? "");
  return `/api/assistant/context?${params.toString()}`;
}

type ChatHistoryEntry = { role: "user" | "assistant"; content: string };

type PendingApprovalState = {
  label: string;
  action: AssistantQuickLinkExecuteAction;
  resolve: () => void;
  reject: (error: Error) => void;
};

const CHAT_HISTORY_LIMIT = 12;
const CHAT_HISTORY_ENTRY_MAX_CHARS = 4000;

function buildChatHistory(messages: ConversationEntry[]): ChatHistoryEntry[] {
  const history: ChatHistoryEntry[] = [];
  for (const entry of messages) {
    if (entry.type === "prompt" && entry.text.trim()) {
      history.push({ role: "user", content: entry.text.slice(0, CHAT_HISTORY_ENTRY_MAX_CHARS) });
    } else if (entry.type === "chat" && entry.status === "complete" && entry.text.trim()) {
      history.push({ role: "assistant", content: entry.text.slice(0, CHAT_HISTORY_ENTRY_MAX_CHARS) });
    }
  }
  return history.slice(-CHAT_HISTORY_LIMIT);
}

type OperationInvocationState = {
  linkId: string;
  label: string;
  workflowId?: string;
  auditEvent?: string;
  status: "running" | "completed" | "failed";
  startedAt: number;
  finishedAt?: number;
  error?: string;
  followUpWarning?: string;
};

const OPERATION_FILTER_STORAGE_KEY = "openplan:planner-agent:operation-filter";
const OPERATION_GROUP_STATE_STORAGE_KEY = "openplan:planner-agent:operation-group-state";
const OPERATION_VIEW_MODE_STORAGE_KEY = "openplan:planner-agent:operation-view-mode";
const OPERATION_PINNED_STORAGE_KEY = "openplan:planner-agent:operation-pinned-state";
const OPERATION_SNOOZED_STORAGE_KEY = "openplan:planner-agent:operation-snoozed-state";
const OPERATION_SESSION_SNOOZED_STORAGE_KEY = "openplan:planner-agent:operation-session-snoozed";
const OPERATION_SHOW_SNOOZED_STORAGE_KEY = "openplan:planner-agent:operation-show-snoozed";
const OPERATION_NOTE_STORAGE_KEY = "openplan:planner-agent:operation-notes";
const RETURNING_SOON_WINDOW_MS = 1000 * 60 * 60 * 6;
const OPERATION_HISTORY_LIMIT = 6;

type OperationFilter = AssistantLocalConsoleFilter;
type OperationViewMode = AssistantLocalConsoleViewMode;
type OperationGroupState = Record<AssistantOperationGroupKey, boolean>;
type OperationPreferenceState = Record<string, boolean>;
type OperationSessionSnoozeState = Record<string, boolean>;
type OperationSnoozeRecord = {
  mode: "until_reopened" | "until_tomorrow";
  until: string | null;
};
type OperationPersistentSnoozeState = Record<string, OperationSnoozeRecord>;
type OperationNotesState = Record<string, string>;
const DEFAULT_OPERATION_GROUP_STATE: OperationGroupState = {
  act_now: true,
  review_soon: true,
  support_context: false,
};

function isOperationFilter(value: string | null): value is OperationFilter {
  return value === "all" || value === "act_now" || value === "review_soon" || value === "support_context";
}

function parseOperationGroupState(value: string | null): OperationGroupState {
  if (!value) return DEFAULT_OPERATION_GROUP_STATE;

  try {
    const parsed = JSON.parse(value) as Partial<Record<AssistantOperationGroupKey, unknown>>;
    return {
      act_now: typeof parsed.act_now === "boolean" ? parsed.act_now : DEFAULT_OPERATION_GROUP_STATE.act_now,
      review_soon: typeof parsed.review_soon === "boolean" ? parsed.review_soon : DEFAULT_OPERATION_GROUP_STATE.review_soon,
      support_context:
        typeof parsed.support_context === "boolean" ? parsed.support_context : DEFAULT_OPERATION_GROUP_STATE.support_context,
    };
  } catch {
    return DEFAULT_OPERATION_GROUP_STATE;
  }
}

function isOperationViewMode(value: string | null): value is OperationViewMode {
  return value === "full" || value === "triage";
}

function parseOperationPreferenceState(value: string | null): OperationPreferenceState {
  if (!value) return {};

  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
  } catch {
    return {};
  }
}

function parseOperationSessionSnoozeState(value: string | null): OperationSessionSnoozeState {
  return parseOperationPreferenceState(value);
}

function parseOperationPersistentSnoozeState(value: string | null): OperationPersistentSnoozeState {
  if (!value) return {};

  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    const now = Date.now();
    const next: OperationPersistentSnoozeState = {};

    for (const [key, raw] of Object.entries(parsed)) {
      if (!raw || typeof raw !== "object") continue;
      const candidate = raw as { mode?: unknown; until?: unknown };
      if (candidate.mode === "until_reopened") {
        next[key] = { mode: "until_reopened", until: null };
        continue;
      }
      if (candidate.mode === "until_tomorrow" && typeof candidate.until === "string") {
        const expiresAt = Date.parse(candidate.until);
        if (!Number.isNaN(expiresAt) && expiresAt > now) {
          next[key] = { mode: "until_tomorrow", until: candidate.until };
        }
      }
    }

    return next;
  } catch {
    return {};
  }
}

function parseOperationNotesState(value: string | null): OperationNotesState {
  if (!value) return {};

  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  } catch {
    return {};
  }
}

function getOperationStorageKey(link: AssistantQuickLink): string {
  return `${link.id}::${link.href}`;
}

function buildTomorrowBoundaryIso(): string {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(0, 0, 0, 0);
  return tomorrow.toISOString();
}

function resolveSnoozeLabel(
  operationKey: string,
  sessionSnoozeState: OperationSessionSnoozeState,
  persistentSnoozeState: OperationPersistentSnoozeState
): string | null {
  if (sessionSnoozeState[operationKey]) return "This session";
  const record = persistentSnoozeState[operationKey];
  if (!record) return null;
  return record.mode === "until_tomorrow" ? "Until tomorrow" : "Until reopened";
}

function resolveSnoozeReturnDetail(
  operationKey: string,
  sessionSnoozeState: OperationSessionSnoozeState,
  persistentSnoozeState: OperationPersistentSnoozeState
): string | null {
  if (sessionSnoozeState[operationKey]) return "Returns when this browser session closes.";
  const record = persistentSnoozeState[operationKey];
  if (!record) return null;
  if (record.mode === "until_tomorrow") return "Returns at the next day boundary.";
  return "Returns only after you explicitly reopen it.";
}

function resolveSnoozeReturnTimestamp(
  operationKey: string,
  persistentSnoozeState: OperationPersistentSnoozeState
): number | null {
  const record = persistentSnoozeState[operationKey];
  if (!record?.until) return null;
  const parsed = Date.parse(record.until);
  return Number.isNaN(parsed) ? null : parsed;
}

function isReturningSoon(
  operationKey: string,
  persistentSnoozeState: OperationPersistentSnoozeState,
  nowMs = Date.now()
): boolean {
  const record = persistentSnoozeState[operationKey];
  if (!record || record.mode !== "until_tomorrow") return false;
  const returnAt = resolveSnoozeReturnTimestamp(operationKey, persistentSnoozeState);
  if (!returnAt) return false;
  const remainingMs = returnAt - nowMs;
  return remainingMs > 0 && remainingMs <= RETURNING_SOON_WINDOW_MS;
}

function formatRemainingSnoozeTime(returnAtMs: number | null, nowMs = Date.now()): string | null {
  if (!returnAtMs) return null;
  const remainingMs = returnAtMs - nowMs;
  if (remainingMs <= 0) return "Returning now";
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / (1000 * 60)));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

async function requestActionExecutionFingerprint(args: {
  workspaceId: string | null;
  action: AssistantQuickLinkExecuteAction;
  requireApproval?: boolean;
  chatBinding?: ChatApprovalBinding;
}): Promise<AssistantActionApprovalEvidence & { replayed?: boolean }> {
  const response = await fetch("/api/assistant/actions/approvals", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      workspaceId: args.workspaceId,
      action: args.action,
      requireApproval: Boolean(args.requireApproval),
      ...(args.chatBinding ? { chatBinding: args.chatBinding } : {}),
    }),
  });
  const payload = (await response.json().catch(() => null)) as
    | { approvalId?: string | null; inputHash?: string; error?: string; replayed?: boolean }
    | null;
  if (!response.ok || !payload?.inputHash) {
    throw new Error(payload?.error ?? "Failed to prepare Planner Agent approval evidence");
  }
  return {
    approvalId: payload.approvalId ?? null,
    inputHash: payload.inputHash,
    executionSource: "planner_agent_quick_link",
    ...(payload.replayed !== undefined ? { replayed: payload.replayed } : {}),
  };
}

function buildBoardStateNarrative(args: {
  viewMode: OperationViewMode;
  filter: OperationFilter;
  shapedCount: number;
  snoozedCount: number;
  returningSoonCount: number;
  hiddenSnoozedCount: number;
  showSnoozed: boolean;
}): { title: string; detail: string } {
  // One definition, in local-console-state.ts. This was a second copy of the
  // same four labels and had already drifted from it once.
  const filterLabel = describeConsoleFilter(args.filter);

  if (args.viewMode === "triage") {
    return {
      title: "Immediate actions",
      detail:
        args.returningSoonCount > 0
          ? `Narrowed to what needs doing now. ${args.returningSoonCount} snoozed suggestion${args.returningSoonCount === 1 ? "" : "s"} will come back soon.`
          : `Narrowed to what needs doing now. Switch to the full view to see ${filterLabel}.`,
    };
  }

  if (args.returningSoonCount > 0) {
    return {
      title: "Suggestions returning soon",
      detail: `${args.returningSoonCount} snoozed suggestion${args.returningSoonCount === 1 ? " is" : "s are"} due back shortly, and ${args.shapedCount} ${args.shapedCount === 1 ? "is" : "are"} still pinned or snoozed by you.`,
    };
  }

  if (args.hiddenSnoozedCount > 0 && !args.showSnoozed) {
    return {
      title: "Snoozed suggestions",
      detail: `${args.hiddenSnoozedCount} snoozed suggestion${args.hiddenSnoozedCount === 1 ? " is" : "s are"} hidden right now. You are looking at ${filterLabel}.`,
    };
  }

  if (args.shapedCount > 0) {
    return {
      title: "Pinned and snoozed suggestions",
      detail: `${args.shapedCount} suggestion${args.shapedCount === 1 ? " is" : "s are"} pinned or snoozed, and you are looking at ${filterLabel}.`,
    };
  }

  return {
    title: "No pinned or snoozed suggestions",
    detail: `You are seeing ${filterLabel}, in the order OpenPlan ranked it.`,
  };
}

function buildLocalConsoleStateSnapshot(
  links: AssistantQuickLink[] | undefined,
  options?: {
    nowMs?: number;
    filter?: OperationFilter;
    viewMode?: OperationViewMode;
    pinnedState?: OperationPreferenceState;
    sessionSnoozeState?: OperationSessionSnoozeState;
    persistentSnoozeState?: OperationPersistentSnoozeState;
    showSnoozed?: boolean;
  }
): AssistantLocalConsoleState | null {
  if (!links?.length || typeof window === "undefined") return null;

  const nowMs = options?.nowMs ?? Date.now();
  const filterSaved = window.localStorage.getItem(OPERATION_FILTER_STORAGE_KEY);
  const filter = options?.filter ?? (isOperationFilter(filterSaved) ? filterSaved : "all");
  const viewModeSaved = window.localStorage.getItem(OPERATION_VIEW_MODE_STORAGE_KEY);
  const viewMode = options?.viewMode ?? (isOperationViewMode(viewModeSaved) ? viewModeSaved : "full");
  const pinnedState = options?.pinnedState ?? parseOperationPreferenceState(window.localStorage.getItem(OPERATION_PINNED_STORAGE_KEY));
  const sessionSnoozeState =
    options?.sessionSnoozeState ?? parseOperationSessionSnoozeState(window.sessionStorage.getItem(OPERATION_SESSION_SNOOZED_STORAGE_KEY));
  const persistentSnoozeState =
    options?.persistentSnoozeState ?? parseOperationPersistentSnoozeState(window.localStorage.getItem(OPERATION_SNOOZED_STORAGE_KEY));
  const showSnoozed = options?.showSnoozed ?? (window.localStorage.getItem(OPERATION_SHOW_SNOOZED_STORAGE_KEY) === "true");

  const snoozedCount = links.filter((link) => resolveSnoozeLabel(getOperationStorageKey(link), sessionSnoozeState, persistentSnoozeState)).length;
  const returningSoonCount = links.filter((link) => isReturningSoon(getOperationStorageKey(link), persistentSnoozeState, nowMs)).length;
  const shapedCount = links.filter(
    (link) => pinnedState[getOperationStorageKey(link)] || resolveSnoozeLabel(getOperationStorageKey(link), sessionSnoozeState, persistentSnoozeState)
  ).length;
  const hiddenSnoozedCount = showSnoozed ? 0 : snoozedCount;
  const narrative = buildBoardStateNarrative({
    viewMode,
    filter,
    shapedCount,
    snoozedCount,
    returningSoonCount,
    hiddenSnoozedCount,
    showSnoozed,
  });

  return {
    title: narrative.title,
    detail: narrative.detail,
    shapedCount,
    snoozedCount,
    returningSoonCount,
    viewMode,
    filter,
  };
}

function actionLabel(action: AssistantAction) {
  return action.label;
}

function quickLinkBadge(link: AssistantQuickLink) {
  switch (resolveQuickLinkApproval(link)) {
    case "approval_required":
      return { label: "Approval", className: "border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] text-[color:var(--status-warn)]" };
    case "review":
      return { label: "Review", className: "border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] text-[color:var(--status-info)]" };
    case "safe":
    default:
      return { label: "Open", className: "border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] text-[color:var(--accent-2)]" };
  }
}

function quickLinkPriorityBadge(link: AssistantQuickLink) {
  switch (link.priority) {
    case "primary":
      return { label: "Primary", className: "border-foreground/30 bg-foreground/[0.06] text-foreground" };
    case "secondary":
      return { label: "Secondary", className: "border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] text-[color:var(--primary)]" };
    case "supporting":
    default:
      return { label: "Supporting", className: "border-border bg-foreground/[0.04] text-foreground" };
  }
}

function quickLinkExecutionBadge(link: AssistantQuickLink) {
  if (link.executionMode !== "future_agent_action") {
    return { label: "Navigate only", className: "border-border bg-foreground/[0.04] text-foreground" };
  }

  return link.executeAction
    ? { label: "Execute action", className: "border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] text-[color:var(--primary)]" }
    : { label: "Agent action", className: "border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] text-[color:var(--primary)]" };
}

function operationCardClasses(link: AssistantQuickLink) {
  const tone = resolveAssistantOperationTone(link);
  const urgency = resolveAssistantOperationUrgency(link);

  if (tone === "danger") {
    return "border-[color:color-mix(in_srgb,var(--status-urgent)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-urgent)_12%,transparent)] hover:border-[color:color-mix(in_srgb,var(--status-urgent)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-urgent)_12%,transparent)]";
  }
  if (tone === "warning") {
    return urgency === "high"
      ? "border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] hover:border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)]"
      : "border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] hover:border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)]";
  }
  if (tone === "info") {
    return "border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] hover:border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)]";
  }
  if (tone === "success") {
    return "border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] hover:border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)]";
  }
  return "border-border bg-foreground/[0.04] hover:border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)]";
}

function BoardStateCueCard({ cue }: { cue: AssistantBoardStateCue }) {
  return (
    <div className="rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] px-4 py-3">
      <p className="text-label font-semibold text-[color:var(--status-info)]">{cue.label}</p>
      <p className="mt-2 text-sm font-semibold text-foreground">{cue.title}</p>
      <p className="mt-1 text-sm leading-relaxed text-foreground">{cue.detail}</p>
      {cue.items?.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {cue.items.map((item) => (
            <StatusBadge key={item} tone="neutral" className="border-border bg-foreground/[0.04] text-foreground">
              {item}
            </StatusBadge>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function formatOperationTimestamp(timestamp: number | undefined): string | null {
  if (!timestamp) return null;
  return new Date(timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function humanizeProposalKind(kind: string): string {
  return kind.replace(/_/g, " ");
}

/**
 * Every payload field a proposed/approved action carries, stringified for
 * display. `kind` is omitted (it is already the card/sheet headline); nothing
 * else may be — the planner approves these exact values.
 */
function actionPayloadFields(payload: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(payload)
    .filter(([key, value]) => key !== "kind" && value !== undefined && value !== null)
    .map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)] as [string, string]);
}

function proposalPayloadFields(proposal: AssistantChatProposal): Array<[string, string]> {
  return actionPayloadFields(proposal.payload as Record<string, unknown>);
}

/**
 * Short single-line values (ids, dates, enum states) read well as chips; any
 * longer or multi-line value is model-authored free text and must render as a
 * full, unclamped block — a truncated chip would let a planner approve
 * sentences they never saw.
 */
const PROPOSAL_CHIP_MAX_CHARS = 72;

function isCompactPayloadValue(value: string): boolean {
  return value.length <= PROPOSAL_CHIP_MAX_CHARS && !value.includes("\n");
}

/**
 * The full payload echo inside the approval sheet: every field, untruncated,
 * shown BEFORE the Approve button. The chat proposal path is the first place
 * the MODEL authors stored strings (titles, notes), so approval must disclose
 * exactly what will be written, not just the action's label and audit event.
 */
function ApprovalPayloadDisclosure({ action }: { action: AssistantQuickLinkExecuteAction }) {
  const fields = actionPayloadFields(action as unknown as Record<string, unknown>);
  if (fields.length === 0) return null;
  return (
    <div className="mt-3 rounded-[0.5rem] border border-border bg-foreground/[0.04]">
      <p className="border-b border-border px-3 py-2 text-label font-semibold text-muted-foreground">
        Approval details
      </p>
      <dl tabIndex={0} aria-label="Full action payload" className="max-h-56 space-y-2.5 overflow-y-auto px-3 py-2.5">
        {fields.map(([key, value]) => (
          <div key={key}>
            <dt className="text-label font-semibold text-muted-foreground">{key}</dt>
            <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function proposalApprovalBadge(proposal: AssistantChatProposal) {
  switch (proposal.approval) {
    case "approval_required":
      return { label: "Approval required", className: "border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] text-[color:var(--status-warn)]" };
    case "review":
      return { label: "Review", className: "border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] text-[color:var(--status-info)]" };
    case "safe":
    default:
      return { label: "Safe", className: "border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] text-[color:var(--accent-2)]" };
  }
}

function ChatProposalCard({
  entry,
  onApprove,
  onDismiss,
  busy,
}: {
  entry: ChatProposalEntry;
  onApprove?: (entry: ChatProposalEntry) => void;
  onDismiss?: (entry: ChatProposalEntry) => void;
  busy?: boolean;
}) {
  const badge = proposalApprovalBadge(entry.proposal);
  const kindLabel = humanizeProposalKind(entry.proposal.kind);
  const payloadFields = proposalPayloadFields(entry.proposal);
  const compactFields = payloadFields.filter(([, value]) => isCompactPayloadValue(value));
  const freeTextFields = payloadFields.filter(([, value]) => !isCompactPayloadValue(value));
  return (
    <div
      className="rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] px-3.5 py-3"
      role="group"
      aria-label={`Proposed action: ${kindLabel}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-label font-semibold text-[color:var(--primary)]">
          Proposed action · {kindLabel}
        </p>
        <span
          className={`inline-flex items-center rounded-full border px-2 py-0.5 text-label font-semibold ${badge.className}`}
        >
          {badge.label}
        </span>
      </div>
      <p className="mt-2 text-sm leading-relaxed text-foreground">{entry.proposal.description}</p>
      {compactFields.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {compactFields.map(([key, value]) => (
            <span
              key={key}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-label font-semibold text-foreground"
            >
              <span className="text-muted-foreground">{key}</span>
              <span className="break-all normal-case">{value}</span>
            </span>
          ))}
        </div>
      ) : null}
      {/* Model-authored free text renders in full — never clamped — so the
          planner reads every sentence they are being asked to approve. */}
      {freeTextFields.length > 0 ? (
        <dl className="mt-2 space-y-2">
          {freeTextFields.map(([key, value]) => (
            <div key={key} className="rounded-[0.5rem] border border-border bg-foreground/[0.04] px-3 py-2">
              <dt className="text-label font-semibold text-muted-foreground">{key}</dt>
              <dd className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {entry.state === "pending" ? (
        <>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Nothing has changed yet. This is a proposal awaiting your explicit approval.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              className="bg-primary text-primary-foreground hover:bg-primary/90"
              onClick={() => onApprove?.(entry)}
              disabled={busy}
            >
              Approve &amp; run
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-border bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.04] hover:text-foreground"
              onClick={() => onDismiss?.(entry)}
              disabled={busy}
            >
              Dismiss
            </Button>
          </div>
        </>
      ) : null}
      {entry.state === "executing" ? (
        <p className="mt-2 inline-flex items-center gap-2 text-xs leading-relaxed text-[color:var(--primary)]">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          Waiting for approval, then running…
        </p>
      ) : null}
      {entry.state === "executed" ? (
        <p className="mt-2 text-xs font-semibold leading-relaxed text-[color:var(--accent-2)]">
          Approved and executed. Open the result page to check any background job.
        </p>
      ) : null}
      {entry.followUpWarning ? (
        <p role="status" className="mt-2 text-xs leading-relaxed text-[color:var(--status-warn)]">{entry.followUpWarning}</p>
      ) : null}
      {entry.state === "failed" ? (
        <div className="mt-2 space-y-2 text-xs leading-relaxed text-[color:var(--status-urgent)]">
          <p>{entry.error ?? "The action response could not be confirmed."} Check the saved record before trying again.</p>
          {entry.proposal.kind === "record_stage_gate_hold" ? (
            <a href="/assistant-activity#approved-holds" className="font-semibold underline">Check approved HOLD result</a>
          ) : entry.proposal.kind === "create_project_record" ? (
            <a href="/assistant-activity#approved-submittals" className="font-semibold underline">Check approved submittal result</a>
          ) : null}
        </div>
      ) : null}
      {entry.state === "dismissed" ? (
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Dismissed. No change was made.</p>
      ) : null}
    </div>
  );
}

function upsertOperationHistory(
  current: OperationInvocationState[],
  nextEntry: OperationInvocationState
): OperationInvocationState[] {
  const nextKey = `${nextEntry.linkId}:${nextEntry.startedAt}`;
  const filtered = current.filter((entry) => `${entry.linkId}:${entry.startedAt}` !== nextKey);
  return [nextEntry, ...filtered].slice(0, OPERATION_HISTORY_LIMIT);
}

function QuickLinkGrid({
  links,
  onConsoleStateChange,
  onRunOperation,
  runningOperationId,
}: {
  links: AssistantQuickLink[];
  onConsoleStateChange?: (state: AssistantLocalConsoleState | null) => void;
  onRunOperation?: (link: AssistantQuickLink) => void;
  runningOperationId?: string | null;
}) {
  const [filter, setFilter] = useState<OperationFilter>(() => {
    if (typeof window === "undefined") return "all";
    const saved = window.localStorage.getItem(OPERATION_FILTER_STORAGE_KEY);
    return isOperationFilter(saved) ? saved : "all";
  });
  const [viewMode, setViewMode] = useState<OperationViewMode>(() => {
    if (typeof window === "undefined") return "full";
    const saved = window.localStorage.getItem(OPERATION_VIEW_MODE_STORAGE_KEY);
    return isOperationViewMode(saved) ? saved : "full";
  });
  const [groupState, setGroupState] = useState<OperationGroupState>(() => {
    if (typeof window === "undefined") return DEFAULT_OPERATION_GROUP_STATE;
    return parseOperationGroupState(window.localStorage.getItem(OPERATION_GROUP_STATE_STORAGE_KEY));
  });
  const [pinnedState, setPinnedState] = useState<OperationPreferenceState>(() => {
    if (typeof window === "undefined") return {};
    return parseOperationPreferenceState(window.localStorage.getItem(OPERATION_PINNED_STORAGE_KEY));
  });
  const [sessionSnoozeState, setSessionSnoozeState] = useState<OperationSessionSnoozeState>(() => {
    if (typeof window === "undefined") return {};
    return parseOperationSessionSnoozeState(window.sessionStorage.getItem(OPERATION_SESSION_SNOOZED_STORAGE_KEY));
  });
  const [persistentSnoozeState, setPersistentSnoozeState] = useState<OperationPersistentSnoozeState>(() => {
    if (typeof window === "undefined") return {};
    return parseOperationPersistentSnoozeState(window.localStorage.getItem(OPERATION_SNOOZED_STORAGE_KEY));
  });
  const [operationNotes, setOperationNotes] = useState<OperationNotesState>(() => {
    if (typeof window === "undefined") return {};
    return parseOperationNotesState(window.localStorage.getItem(OPERATION_NOTE_STORAGE_KEY));
  });
  const [showSnoozed, setShowSnoozed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(OPERATION_SHOW_SNOOZED_STORAGE_KEY) === "true";
  });
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const groups = groupAssistantOperations(links).map((group) => {
    const sortedItems = [...group.items].sort((a, b) => {
      const aPinned = pinnedState[getOperationStorageKey(a)] ? 1 : 0;
      const bPinned = pinnedState[getOperationStorageKey(b)] ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      return 0;
    });
    const visibleItems = sortedItems.filter((link) => {
      if (showSnoozed) return true;
      return !resolveSnoozeLabel(getOperationStorageKey(link), sessionSnoozeState, persistentSnoozeState);
    });
    return {
      ...group,
      totalItems: sortedItems.length,
      snoozedCount: sortedItems.length - visibleItems.length,
      items: visibleItems,
    };
  });
  const summary = summarizeAssistantOperations(links);
  const executionSummary = summarizeAssistantOperationExecution(links);
  const pinnedCount = links.filter((link) => pinnedState[getOperationStorageKey(link)]).length;
  const snoozedCount = links.filter((link) => resolveSnoozeLabel(getOperationStorageKey(link), sessionSnoozeState, persistentSnoozeState)).length;
  const sessionSnoozedCount = links.filter((link) => sessionSnoozeState[getOperationStorageKey(link)]).length;
  const tomorrowSnoozedCount = links.filter(
    (link) => persistentSnoozeState[getOperationStorageKey(link)]?.mode === "until_tomorrow"
  ).length;
  const reopenedSnoozedCount = links.filter(
    (link) => persistentSnoozeState[getOperationStorageKey(link)]?.mode === "until_reopened"
  ).length;
  const returningSoonOperations = links.filter((link) => isReturningSoon(getOperationStorageKey(link), persistentSnoozeState, nowMs));
  const returningSoonCount = returningSoonOperations.length;
  const shapedOperations = links
    .filter(
      (link) =>
        pinnedState[getOperationStorageKey(link)] ||
        resolveSnoozeLabel(getOperationStorageKey(link), sessionSnoozeState, persistentSnoozeState)
    )
    .sort((a, b) => {
      const aPinned = pinnedState[getOperationStorageKey(a)] ? 1 : 0;
      const bPinned = pinnedState[getOperationStorageKey(b)] ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      const aReturningSoon = isReturningSoon(getOperationStorageKey(a), persistentSnoozeState, nowMs) ? 1 : 0;
      const bReturningSoon = isReturningSoon(getOperationStorageKey(b), persistentSnoozeState, nowMs) ? 1 : 0;
      if (aReturningSoon !== bReturningSoon) return bReturningSoon - aReturningSoon;
      const aSnoozed = resolveSnoozeLabel(getOperationStorageKey(a), sessionSnoozeState, persistentSnoozeState) ? 1 : 0;
      const bSnoozed = resolveSnoozeLabel(getOperationStorageKey(b), sessionSnoozeState, persistentSnoozeState) ? 1 : 0;
      if (aSnoozed !== bSnoozed) return bSnoozed - aSnoozed;
      return a.label.localeCompare(b.label);
    });
  const hiddenSnoozedCount = showSnoozed ? 0 : snoozedCount;
  const boardNarrative = buildBoardStateNarrative({
    viewMode,
    filter,
    shapedCount: shapedOperations.length,
    snoozedCount,
    returningSoonCount,
    hiddenSnoozedCount,
    showSnoozed,
  });
  const liveConsoleState = useMemo(
    () =>
      buildLocalConsoleStateSnapshot(links, {
        nowMs,
        filter,
        viewMode,
        pinnedState,
        sessionSnoozeState,
        persistentSnoozeState,
        showSnoozed,
      }),
    [links, nowMs, filter, viewMode, pinnedState, sessionSnoozeState, persistentSnoozeState, showSnoozed]
  );
  const filteredGroups = (filter === "all" ? groups : groups.filter((group) => group.key === filter)).filter(
    (group) => group.items.length > 0
  );
  const visibleGroups = viewMode === "triage" ? filteredGroups.filter((group) => group.key === "act_now") : filteredGroups;
  const hasActNowGroup = groups.some((group) => group.key === "act_now");

  function clearOperationSnooze(operationKey: string) {
    setSessionSnoozeState((current) => {
      if (!current[operationKey]) return current;
      const next = { ...current };
      delete next[operationKey];
      return next;
    });
    setPersistentSnoozeState((current) => {
      if (!current[operationKey]) return current;
      const next = { ...current };
      delete next[operationKey];
      return next;
    });
  }

  function setOperationSnoozeMode(operationKey: string, mode: "session" | "until_tomorrow" | "until_reopened") {
    if (mode === "session") {
      setSessionSnoozeState((current) => ({ ...current, [operationKey]: true }));
      setPersistentSnoozeState((current) => {
        if (!current[operationKey]) return current;
        const next = { ...current };
        delete next[operationKey];
        return next;
      });
      return;
    }

    setSessionSnoozeState((current) => {
      if (!current[operationKey]) return current;
      const next = { ...current };
      delete next[operationKey];
      return next;
    });
    setPersistentSnoozeState((current) => ({
      ...current,
      [operationKey]: {
        mode,
        until: mode === "until_tomorrow" ? buildTomorrowBoundaryIso() : null,
      },
    }));
  }

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(OPERATION_FILTER_STORAGE_KEY, filter);
  }, [filter]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(OPERATION_VIEW_MODE_STORAGE_KEY, viewMode);
  }, [viewMode]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(OPERATION_GROUP_STATE_STORAGE_KEY, JSON.stringify(groupState));
  }, [groupState]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(OPERATION_PINNED_STORAGE_KEY, JSON.stringify(pinnedState));
  }, [pinnedState]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(OPERATION_SNOOZED_STORAGE_KEY, JSON.stringify(persistentSnoozeState));
  }, [persistentSnoozeState]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.sessionStorage.setItem(OPERATION_SESSION_SNOOZED_STORAGE_KEY, JSON.stringify(sessionSnoozeState));
  }, [sessionSnoozeState]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(OPERATION_NOTE_STORAGE_KEY, JSON.stringify(operationNotes));
  }, [operationNotes]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(OPERATION_SHOW_SNOOZED_STORAGE_KEY, String(showSnoozed));
  }, [showSnoozed]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000 * 60);

    return () => {
      window.clearInterval(intervalId);
    };
  }, []);

  useEffect(() => {
    onConsoleStateChange?.(liveConsoleState);
  }, [liveConsoleState, onConsoleStateChange]);

  return (
    <div className="space-y-4">
      <div className="rounded-[0.5rem] border border-border bg-foreground/[0.04] px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-label font-semibold text-muted-foreground">Operations summary</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {summary.total} tracked operation{summary.total === 1 ? "" : "s"}
            </p>
            {summary.leadOperation ? (
              <p className="mt-2 text-sm leading-relaxed text-foreground">
                <span className="font-semibold text-foreground">Lead move:</span> {summary.leadOperation.label}.
                <span className="text-muted-foreground"> {summary.leadOperation.detail}</span>
              </p>
            ) : null}
          </div>
          <StatusBadge tone={summary.actNow > 0 ? "warning" : "neutral"} className="border-border bg-foreground/[0.04] text-foreground">
            {summary.leadOperation?.statusLabel ?? "Act now"} · {summary.actNow}
          </StatusBadge>
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <div className="rounded-[0.5rem] border border-border bg-foreground/[0.03] px-3 py-2.5">
            <p className="text-label font-semibold text-muted-foreground">Review soon</p>
            <p className="mt-1 text-lg font-semibold text-foreground">{summary.reviewSoon}</p>
          </div>
          <div className="rounded-[0.5rem] border border-border bg-foreground/[0.03] px-3 py-2.5">
            <p className="text-label font-semibold text-muted-foreground">Support context</p>
            <p className="mt-1 text-lg font-semibold text-foreground">{summary.supportContext}</p>
          </div>
          <div className="rounded-[0.5rem] border border-border bg-foreground/[0.03] px-3 py-2.5">
            <p className="text-label font-semibold text-muted-foreground">Approval required</p>
            <p className="mt-1 text-lg font-semibold text-foreground">{summary.approvalRequired}</p>
          </div>
        </div>

        <div className="mt-3 rounded-[0.5rem] border border-border bg-foreground/[0.03] px-3.5 py-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-label font-semibold text-muted-foreground">Execution status</p>
              <p className="mt-2 text-sm font-semibold text-foreground">
                {executionSummary.futureAgentAction > 0
                  ? `${executionSummary.futureAgentAction} tracked agent action${executionSummary.futureAgentAction === 1 ? " is" : "s are"} available.`
                  : "All current operations are tracked navigation surfaces."}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                {executionSummary.futureAgentAction > 0
                  ? `${executionSummary.navigateOnly} navigation surface${executionSummary.navigateOnly === 1 ? " remains" : "s remain"} alongside agent-ready operations, with ${executionSummary.review} review-gated and ${executionSummary.approvalRequired} approval-required item${executionSummary.approvalRequired === 1 ? "" : "s"}.`
                  : `No record-mutating agent actions are armed yet. ${executionSummary.review} operation${executionSummary.review === 1 ? " is" : "s are"} review-gated and ${executionSummary.safe} are safe navigation-only hops.`}
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap gap-2 text-label font-semibold text-muted-foreground">
            <span className="inline-flex items-center rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-foreground">
              Navigate only · {executionSummary.navigateOnly}
            </span>
            <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] px-2 py-0.5 text-[color:var(--primary)]">
              Agent actions · {executionSummary.futureAgentAction}
            </span>
            <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] px-2 py-0.5 text-[color:var(--status-info)]">
              Review gated · {executionSummary.review}
            </span>
            <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] px-2 py-0.5 text-[color:var(--status-warn)]">
              Approval required · {executionSummary.approvalRequired}
            </span>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setViewMode((current) => (current === "triage" ? "full" : "triage"))}
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
              viewMode === "triage"
                ? "border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] text-foreground"
                : "border-border bg-foreground/[0.04] text-foreground hover:border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)]"
            }`}
          >
            {viewMode === "triage" ? "Triage mode" : "Full board"}
            <span className="rounded-full bg-foreground/[0.03] px-1.5 py-0.5 text-label text-foreground">
              {hasActNowGroup ? summary.actNow : 0}
            </span>
          </button>

          {[
            { key: "all", label: "All operations", count: summary.total },
            { key: "act_now", label: "Act now", count: summary.actNow },
            { key: "review_soon", label: "Review soon", count: summary.reviewSoon },
            { key: "support_context", label: "Support context", count: summary.supportContext },
          ].map((option) => {
            const active = filter === option.key;
            return (
              <button
                key={option.key}
                type="button"
                onClick={() => setFilter(option.key as OperationFilter)}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] text-foreground"
                    : "border-border bg-foreground/[0.04] text-foreground hover:border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)]"
                }`}
              >
                {option.label}
                <span className="rounded-full bg-foreground/[0.03] px-1.5 py-0.5 text-label text-foreground">{option.count}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setShowSnoozed((current) => !current)}
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
              showSnoozed
                ? "border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] text-foreground"
                : "border-border bg-foreground/[0.04] text-foreground hover:border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)]"
            }`}
          >
            {showSnoozed ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            {showSnoozed ? "Snoozed visible" : "Snoozed hidden"}
            <span className="rounded-full bg-foreground/[0.03] px-1.5 py-0.5 text-label text-foreground">{snoozedCount}</span>
          </button>
        </div>

        <p className="mt-2 text-label font-semibold text-muted-foreground">
          {viewMode === "triage"
            ? hasActNowGroup
              ? "Immediate actions."
              : "Nothing needs doing right now, so this view is empty."
            : "Showing everything, including background context."}
        </p>

        <div className="mt-2 flex flex-wrap gap-2 text-label font-semibold text-muted-foreground">
          <span className="inline-flex items-center rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-foreground">
            Pinned · {pinnedCount}
          </span>
          <span className="inline-flex items-center rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-foreground">
            Snoozed · {snoozedCount}
          </span>
          <span className="inline-flex items-center rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-foreground">
            Session · {sessionSnoozedCount}
          </span>
          <span className="inline-flex items-center rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-foreground">
            Tomorrow · {tomorrowSnoozedCount}
          </span>
          <span className="inline-flex items-center rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-foreground">
            Reopen · {reopenedSnoozedCount}
          </span>
          {returningSoonCount > 0 ? (
            <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] px-2 py-0.5 text-[color:var(--status-warn)]">
              Returning soon · {returningSoonCount}
            </span>
          ) : null}
        </div>

        {snoozedCount > 0 ? (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Snooze timing: {sessionSnoozedCount} this session, {tomorrowSnoozedCount} until tomorrow, {reopenedSnoozedCount} until manually reopened.
          </p>
        ) : null}
        {returningSoonCount > 0 ? (
          <p className="mt-1 text-xs leading-relaxed text-[color:var(--status-warn)]">
            {returningSoonCount} tomorrow-snoozed operation{returningSoonCount === 1 ? " is" : "s are"} approaching the return window.
          </p>
        ) : null}

        <div className="mt-3 rounded-[0.5rem] border border-border bg-foreground/[0.03] px-3.5 py-3">
          <p className="text-label font-semibold text-muted-foreground">Recommended action</p>
          <p className="mt-2 text-sm font-semibold text-foreground">{boardNarrative.title}</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{boardNarrative.detail}</p>
        </div>
      </div>
      {shapedOperations.length ? (
        <div className="rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-foreground/[0.03] px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-label font-semibold text-muted-foreground">Suggested actions</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                Local queue-shaping decisions stay visible here so pinned and snoozed items carry operator context, not just hidden state.
              </p>
              {snoozedCount > 0 ? (
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {sessionSnoozedCount} return this session, {tomorrowSnoozedCount} return tomorrow, and {reopenedSnoozedCount} stay hidden until reopened.
                </p>
              ) : null}
              {returningSoonCount > 0 ? (
                <p className="mt-1 text-xs leading-relaxed text-[color:var(--status-warn)]">
                  {returningSoonCount} snoozed operation{returningSoonCount === 1 ? " is" : "s are"} coming back soon.
                </p>
              ) : null}
            </div>
            <StatusBadge tone="info" className="border-border bg-foreground/[0.04] text-foreground">
              {shapedOperations.length} tracked
            </StatusBadge>
          </div>

          <div className="mt-3 space-y-3">
            {shapedOperations.map((link) => {
              const operationKey = getOperationStorageKey(link);
              const note = operationNotes[operationKey] ?? "";
              const isPinned = Boolean(pinnedState[operationKey]);
              const snoozeLabel = resolveSnoozeLabel(operationKey, sessionSnoozeState, persistentSnoozeState);
              const snoozeReturnDetail = resolveSnoozeReturnDetail(operationKey, sessionSnoozeState, persistentSnoozeState);
              const returningSoon = isReturningSoon(operationKey, persistentSnoozeState, nowMs);
              const returnAtMs = resolveSnoozeReturnTimestamp(operationKey, persistentSnoozeState);
              const returnSoonLabel = returningSoon ? formatRemainingSnoozeTime(returnAtMs, nowMs) : null;
              const isSnoozed = Boolean(snoozeLabel);

              return (
                <div key={`shaped-${operationKey}`} className="rounded-[0.5rem] border border-border bg-foreground/[0.03] px-3.5 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground">{link.label}</p>
                      <p className="mt-1 text-label font-semibold text-muted-foreground">
                        {formatAssistantOperationActionClass(link)} · {resolveAssistantOperationUrgency(link)}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {isPinned ? (
                          <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] px-2 py-0.5 text-label font-semibold text-[color:var(--primary)]">
                            Pinned
                          </span>
                        ) : null}
                        {isSnoozed ? (
                          <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] px-2 py-0.5 text-label font-semibold text-[color:var(--status-info)]">
                            {snoozeLabel}
                          </span>
                        ) : null}
                        {returningSoon ? (
                          <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] px-2 py-0.5 text-label font-semibold text-[color:var(--status-warn)]">
                            Returning soon{returnSoonLabel ? ` · ${returnSoonLabel}` : ""}
                          </span>
                        ) : null}
                      </div>
                      {snoozeReturnDetail ? <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{snoozeReturnDetail}</p> : null}
                    </div>

                    <Link
                      href={link.href}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] px-2.5 py-1 text-label font-semibold text-[color:var(--accent-2)] transition hover:border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] hover:text-foreground"
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      Open
                    </Link>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setPinnedState((current) => ({
                          ...current,
                          [operationKey]: !isPinned,
                        }))
                      }
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-label font-semibold transition ${
                        isPinned
                          ? "border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] text-[color:var(--primary)]"
                          : "border-border bg-foreground/[0.04] text-foreground hover:border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)]"
                      }`}
                    >
                      <Pin className="h-3 w-3" />
                      {isPinned ? "Unpin" : "Pin"}
                    </button>
                    <button
                      type="button"
                      onClick={() => (isSnoozed ? clearOperationSnooze(operationKey) : setOperationSnoozeMode(operationKey, "session"))}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-label font-semibold transition ${
                        isSnoozed
                          ? "border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] text-[color:var(--status-info)]"
                          : "border-border bg-foreground/[0.04] text-foreground hover:border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)]"
                      }`}
                    >
                      {isSnoozed ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                      {isSnoozed ? "Resume" : "This session"}
                    </button>
                    {!isSnoozed ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setOperationSnoozeMode(operationKey, "until_tomorrow")}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-foreground/[0.04] px-2 py-1 text-label font-semibold text-foreground transition hover:border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)]"
                        >
                          Tomorrow
                        </button>
                        <button
                          type="button"
                          onClick={() => setOperationSnoozeMode(operationKey, "until_reopened")}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-foreground/[0.04] px-2 py-1 text-label font-semibold text-foreground transition hover:border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)]"
                        >
                          Reopened
                        </button>
                      </>
                    ) : null}
                  </div>

                  <div className="mt-3">
                    <p className="mb-1 text-label font-semibold text-muted-foreground">Operator note</p>
                    <Textarea
                      value={note}
                      onChange={(event) => {
                        const nextValue = event.target.value;
                        setOperationNotes((current) => {
                          if (!nextValue.trim()) {
                            const next = { ...current };
                            delete next[operationKey];
                            return next;
                          }
                          return {
                            ...current,
                            [operationKey]: nextValue,
                          };
                        });
                      }}
                      placeholder="Why is this pinned or snoozed?"
                      rows={2}
                      className="min-h-[70px] border-border bg-foreground/[0.04] text-sm text-foreground placeholder:text-muted-foreground"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      {!visibleGroups.length ? (
        <div className="rounded-[0.5rem] border border-border bg-foreground/[0.03] px-4 py-3 text-sm text-muted-foreground">
          No operations match the current board mode and filter.
        </div>
      ) : null}
      {visibleGroups.map((group) => {
        const expanded = groupState[group.key] ?? DEFAULT_OPERATION_GROUP_STATE[group.key];
        return (
          <section key={group.key} className="space-y-2">
            <button
              type="button"
              onClick={() => setGroupState((current) => ({ ...current, [group.key]: !expanded }))}
              className="flex w-full items-start justify-between gap-3 rounded-[0.5rem] border border-border bg-foreground/[0.03] px-3.5 py-3 text-left transition hover:border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {expanded ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
                  <p className="text-label font-semibold text-muted-foreground">{group.label}</p>
                  <span className="inline-flex items-center rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-label font-semibold text-foreground">
                    {group.items.length}
                  </span>
                  {group.snoozedCount > 0 ? (
                    <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] px-2 py-0.5 text-label font-semibold text-[color:var(--status-info)]">
                      Snoozed {group.snoozedCount}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{group.description}</p>
                {!expanded ? (
                  <p className="mt-2 text-label font-semibold text-muted-foreground">
                    {group.items.length} visible of {group.totalItems} operation{group.totalItems === 1 ? "" : "s"}
                  </p>
                ) : null}
              </div>
              <StatusBadge tone={expanded ? "info" : "neutral"} className="border-border bg-foreground/[0.04] text-foreground">
                {expanded ? "Expanded" : "Collapsed"}
              </StatusBadge>
            </button>

            {expanded ? (
              <div className="grid min-w-0 grid-cols-1 gap-2">
                {group.items.map((link) => {
                  const operationKey = getOperationStorageKey(link);
                  const badge = quickLinkBadge(link);
                  const priorityBadge = quickLinkPriorityBadge(link);
                  const executionBadge = quickLinkExecutionBadge(link);
                  const urgency = resolveAssistantOperationUrgency(link);
                  const isRunningOperation = runningOperationId === link.id;
                  const isPinned = Boolean(pinnedState[operationKey]);
                  const snoozeLabel = resolveSnoozeLabel(operationKey, sessionSnoozeState, persistentSnoozeState);
                  const isSnoozed = Boolean(snoozeLabel);
                  return (
                    <div
                      key={`${group.key}-${link.label}-${link.href}`}
                      className={`min-w-0 break-words rounded-[0.5rem] border px-3.5 py-3 text-left transition ${operationCardClasses(link)}`}
                    >
                      <div className="flex min-w-0 flex-col gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-foreground">{link.label}</p>
                          <p className="mt-1 text-label font-semibold text-muted-foreground">
                            {formatAssistantOperationActionClass(link)} · {formatAssistantOperationExecutionMode(link)} · {urgency}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-label font-semibold ${priorityBadge.className}`}
                            >
                              {priorityBadge.label}
                            </span>
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-label font-semibold ${executionBadge.className}`}
                            >
                              {executionBadge.label}
                            </span>
                            {isPinned ? (
                              <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] px-2 py-0.5 text-label font-semibold text-[color:var(--primary)]">
                                Pinned
                              </span>
                            ) : null}
                            {isSnoozed ? (
                              <span className="inline-flex items-center rounded-full border border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] px-2 py-0.5 text-label font-semibold text-[color:var(--status-info)]">
                                {snoozeLabel}
                              </span>
                            ) : null}
                            {link.statusLabel ? (
                              <span className="inline-flex items-center rounded-full border border-border bg-foreground/[0.04] px-2 py-0.5 text-label font-semibold text-foreground">
                                {link.statusLabel}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-2 text-xs leading-relaxed text-foreground">
                            {link.reason ?? "Opens the page where this work continues."}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                            {link.auditNote ?? "You still review it on the page this opens."}
                          </p>
                        </div>
                        <div className="flex flex-col items-start gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setPinnedState((current) => ({
                                  ...current,
                                  [operationKey]: !isPinned,
                                }))
                              }
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-label font-semibold transition ${
                                isPinned
                                  ? "border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] text-[color:var(--primary)]"
                                  : "border-border bg-foreground/[0.04] text-foreground hover:border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)]"
                              }`}
                            >
                              <Pin className="h-3 w-3" />
                              {isPinned ? "Pinned" : "Pin"}
                            </button>
                            <button
                              type="button"
                              onClick={() => (isSnoozed ? clearOperationSnooze(operationKey) : setOperationSnoozeMode(operationKey, "session"))}
                              className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-label font-semibold transition ${
                                isSnoozed
                                  ? "border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] text-[color:var(--status-info)]"
                                  : "border-border bg-foreground/[0.04] text-foreground hover:border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)]"
                              }`}
                            >
                              {isSnoozed ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                              {isSnoozed ? "Resume" : "Session"}
                            </button>
                            {!isSnoozed ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setOperationSnoozeMode(operationKey, "until_tomorrow")}
                                  className="inline-flex items-center gap-1 rounded-full border border-border bg-foreground/[0.04] px-2 py-1 text-label font-semibold text-foreground transition hover:border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)]"
                                >
                                  Tomorrow
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setOperationSnoozeMode(operationKey, "until_reopened")}
                                  className="inline-flex items-center gap-1 rounded-full border border-border bg-foreground/[0.04] px-2 py-1 text-label font-semibold text-foreground transition hover:border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)]"
                                >
                                  Reopen
                                </button>
                              </>
                            ) : null}
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label font-semibold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                      </div>
                      <div className="mt-3 flex min-w-0 flex-col items-start gap-2 text-label font-semibold text-[color:var(--accent-2)]">
                        <div className="flex flex-wrap items-center gap-2">
                          {link.executionMode === "future_agent_action" && (link.workflowId || link.executeAction) ? (
                            <button
                              type="button"
                              onClick={() => onRunOperation?.(link)}
                              disabled={isRunningOperation}
                              aria-label={`${isRunningOperation ? "Running" : link.executeAction ? "Run now" : "Run in panel"}: ${link.label}`}
                              className="inline-flex items-center gap-1 rounded-full border border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] px-2.5 py-1 text-[color:var(--primary)] transition hover:border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] hover:text-foreground"
                            >
                              {isRunningOperation ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                              {isRunningOperation
                                ? "Running…"
                                : link.executeAction
                                  ? "Run now"
                                  : "Run in panel"}
                            </button>
                          ) : null}
                          <Link href={link.href} aria-label={`Open: ${link.label}`} className="inline-flex items-center gap-1 rounded-full border border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] px-2.5 py-1 text-[color:var(--accent-2)] transition hover:border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] hover:text-foreground">
                            <ArrowUpRight className="h-3.5 w-3.5" />
                            Open
                          </Link>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

export function AppCopilotPanel({ workspaceId, workspaceName, open, onClose }: AppCopilotPanelProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const drawerTitleId = useId();
  const approvalTitleId = useId();
  const approvalCancelRef = useRef<HTMLButtonElement | null>(null);
  const [basePreview, setBasePreview] = useState<AssistantPreview | null>(null);
  const [liveConsoleState, setLiveConsoleState] = useState<AssistantLocalConsoleState | null>(null);
  const [operationStatus, setOperationStatus] = useState<OperationInvocationState | null>(null);
  const [operationHistory, setOperationHistory] = useState<OperationInvocationState[]>([]);
  const [messages, setMessages] = useState<ConversationEntry[]>([]);
  const [draft, setDraft] = useState("");
  const [loadingContext, setLoadingContext] = useState(true);
  const [responding, setResponding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contextRecovery, setContextRecovery] = useState<"needed" | "refreshing" | "refreshed" | null>(null);
  const [aiOffline, setAiOffline] = useState(false);
  const [pendingApproval, setPendingApproval] = useState<PendingApprovalState | null>(null);

  const target = useMemo(() => resolveAssistantTarget(pathname, searchParams), [pathname, searchParams]);
  const targetKey = JSON.stringify({ ...target, workspaceId: target.workspaceId ?? workspaceId ?? null });
  const contextUrl = assistantContextUrl(target, workspaceId);
  const preview = useMemo(
    () => (basePreview ? applyLocalConsoleStateToPreview(basePreview, liveConsoleState) : null),
    [basePreview, liveConsoleState]
  );
  const runningOperationId = operationStatus?.status === "running" ? operationStatus.linkId : null;

  // The page whose context is loaded or loading, and which load is the current one.
  const loadedTargetKeyRef = useRef<string | null>(null);
  const contextLoadRef = useRef(0);
  const contextLoadFailedRef = useRef(false);
  // Raised when the page changes. A reply to a question asked on the old page is dropped.
  const conversationRef = useRef(0);
  // What the effect below reads, so it can ask again without running on every answer.
  const aiOfflineRef = useRef(false);
  useEffect(() => {
    aiOfflineRef.current = aiOffline;
  }, [aiOffline]);

  /*
    THE CONTEXT LOADS WHEN THE DRAWER IS OPEN, NOT ON EVERY PAGE.

    This used to run on every page change whether or not anyone had opened the
    drawer. Four things it must keep doing:
    - closing the drawer during a load does not cancel that load;
    - reopening on the same page keeps the conversation and asks for nothing,
      unless the last load failed, and then reopening tries again;
    - reopening after "no AI key" asks whether that is still so. Many pages
      share one target (dashboard, workspace, my work, help), so an owner can
      follow the link, save a key and come back without the target changing.
      The conversation stays;
    - moving to another page drops the old page's summary and messages at once,
      open or closed. A summary or a reply to a question that arrives late for
      the old page is dropped too. An action already running is not covered.
  */
  useEffect(() => {
    async function recheckChatAvailable() {
      const load = contextLoadRef.current;
      try {
        const response = await fetch(contextUrl);
        if (!response.ok) return;
        const payload = (await response.json()) as AssistantContextPayload;
        if (contextLoadRef.current === load) setAiOffline(payload.chatAvailable === false);
      } catch {
        // No answer. The line under the question box stays as it was.
      }
    }

    const samePage = loadedTargetKeyRef.current === targetKey;
    if (samePage && !(open && contextLoadFailedRef.current)) {
      if (open && aiOfflineRef.current) void recheckChatAvailable();
      return;
    }

    if (!samePage && loadedTargetKeyRef.current !== null) {
      // A different page. Retire any load still in flight for the old one.
      contextLoadRef.current += 1;
      conversationRef.current += 1;
      loadedTargetKeyRef.current = null;
      setLoadingContext(true);
      setAiOffline(false);
      setDraft("");
      setError(null);
      setContextRecovery(null);
      setLiveConsoleState(null);
      setOperationStatus(null);
      setOperationHistory([]);
      setBasePreview(null);
      setMessages([]);
    }

    if (!open) return;

    loadedTargetKeyRef.current = targetKey;
    contextLoadFailedRef.current = false;
    contextLoadRef.current += 1;
    const load = contextLoadRef.current;

    async function loadContext() {
      setLoadingContext(true);
      setError(null);
      setContextRecovery(null);

      try {
        const response = await fetch(contextUrl);
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(payload?.error ?? "Failed to load Planner Agent context");
        }

        const payload = (await response.json()) as AssistantContextPayload;
        if (contextLoadRef.current !== load) return;

        setAiOffline(payload.chatAvailable === false);

        setLiveConsoleState(null);
        setOperationStatus(null);
        setOperationHistory([]);
        setBasePreview(payload.preview);
        setMessages([
          {
            id: `intro-${Date.now()}`,
            role: "assistant",
            type: "intro",
            preview: payload.preview,
          },
        ]);
      } catch (loadError) {
        if (contextLoadRef.current !== load) return;
        contextLoadFailedRef.current = true;
        setBasePreview(null);
        setMessages([]);
        setError(loadError instanceof Error ? loadError.message : "Failed to load Planner Agent context");
      } finally {
        if (contextLoadRef.current === load) {
          setLoadingContext(false);
        }
      }
    }

    void loadContext();
  }, [open, targetKey, contextUrl]);

  async function refreshAssistantPreview() {
    router.refresh();

    const response = await fetch(contextUrl);
    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(payload?.error ?? "Failed to refresh Planner Agent context");
    }

    const payload = (await response.json()) as AssistantContextPayload;
    setAiOffline(payload.chatAvailable === false);
    setLiveConsoleState(null);
    setBasePreview(payload.preview);
    return payload.preview;
  }

  async function recoverActionContext() {
    setContextRecovery("refreshing");
    try {
      await refreshAssistantPreview();
      setContextRecovery("refreshed");
      setError(null);
    } catch (refreshError) {
      setContextRecovery("needed");
      setError(refreshError instanceof Error ? refreshError.message : "Context refresh failed");
    }
  }

  function cancelPendingApproval() {
    setPendingApproval((current) => {
      current?.reject(new ChatReviewCancelled());
      return null;
    });
  }

  function approvePendingApproval() {
    setPendingApproval((current) => {
      current?.resolve();
      return null;
    });
  }

  useEffect(() => {
    if (!pendingApproval) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Consume native Escape before clearing the approval that blocks closing.
        event.preventDefault();
        event.stopPropagation();
        setPendingApproval((current) => {
          current?.reject(new ChatReviewCancelled());
          return null;
        });
      }
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [pendingApproval]);

  useEffect(() => {
    if (open) return;
    setPendingApproval((current) => {
      current?.reject(new ChatReviewCancelled());
      return null;
    });
  }, [open]);

  async function requestActionApproval(args: {
    workspaceId: string | null;
    action: AssistantQuickLinkExecuteAction;
    label: string;
    chatBinding?: ChatApprovalBinding;
  }): Promise<AssistantActionApprovalEvidence & { replayed?: boolean }> {
    await new Promise<void>((resolve, reject) => {
      setPendingApproval({ label: args.label, action: args.action, resolve, reject });
    });
    return requestActionExecutionFingerprint({ workspaceId: args.workspaceId, action: args.action, requireApproval: true, chatBinding: args.chatBinding });
  }

  async function requestDeterministicResponse(args: {
    question: string | null;
    workflowId: string | null;
    localConsoleState: AssistantLocalConsoleState | null;
  }): Promise<AssistantResponse> {
    const response = await fetch("/api/assistant", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        kind: target.kind,
        id: target.id,
        runId: target.runId,
        baselineRunId: target.baselineRunId,
        workspaceId: target.workspaceId ?? workspaceId,
        workflowId: args.workflowId,
        question: args.question,
        localConsoleState: args.localConsoleState,
      }),
    });

    if (!response.ok) {
      const payload = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new Error(payload?.error ?? "Failed to build Planner Agent response");
    }

    const payload = (await response.json()) as { response: AssistantResponse };
    return payload.response;
  }

  async function submitChat(options?: { question?: string; skipUserEntry?: boolean }) {
    const question = (options?.question ?? draft).trim();
    if (!question) return;

    const latestAssistantQuickLinks = [...messages]
      .reverse()
      .find((entry): entry is Extract<ConversationEntry, { type: "response" }> => entry.type === "response" && Boolean(entry.response.quickLinks?.length))
      ?.response.quickLinks;
    const localConsoleState = liveConsoleState ?? buildLocalConsoleStateSnapshot(preview?.quickLinks ?? latestAssistantQuickLinks);
    const history = buildChatHistory(messages);

    setResponding(true);
    setError(null);
    if (!options?.skipUserEntry) {
      setMessages((current) => [
        ...current,
        {
          id: `user-${Date.now()}`,
          role: "user",
          type: "prompt",
          text: question,
        },
      ]);
    }

    const chatEntryId = `chat-${Date.now()}`;
    const conversation = conversationRef.current;
    const pageLeft = () => conversationRef.current !== conversation;

    async function answerWithStandardSummary() {
      const deterministic = await requestDeterministicResponse({ question, workflowId: null, localConsoleState });
      if (pageLeft()) return;
      setMessages((current) => [
        ...current,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          type: "response",
          response: deterministic,
        },
      ]);
      setDraft("");
    }

    try {
      /*
        NO KEY, SO ONE REQUEST AND NOT TWO.

        Every typed question used to go to the chat route first. With no AI
        key that route loaded the page's whole context, refused, and the
        standard summary then loaded the same context again. The page's
        context now says up front whether a key exists, and a refusal is
        remembered, so the question goes straight to the summary.
      */
      if (aiOffline) {
        await answerWithStandardSummary();
        return;
      }

      const response = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: target.kind,
          id: target.id,
          runId: target.runId,
          baselineRunId: target.baselineRunId,
          workspaceId: target.workspaceId ?? workspaceId,
          question,
          history,
          // So "today" is the planner's date, not the server's UTC date.
          timeZone: Intl.DateTimeFormat("en-US").resolvedOptions().timeZone,
        }),
      });

      if (pageLeft()) return;

      if (response.status === 503) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        if (pageLeft()) return;
        if (payload?.error === "ai_offline") {
          // The key went away after this page loaded. Answer this one and skip the chat route from here on.
          setAiOffline(true);
          await answerWithStandardSummary();
          return;
        }
        throw new Error(payload?.error ?? "Planner Agent chat is unavailable right now.");
      }

      if (!response.ok || !response.body) {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(payload?.error ?? "Failed to stream the Planner Agent chat reply");
      }

      setAiOffline(false);
      setMessages((current) => [
        ...current,
        {
          id: chatEntryId,
          role: "assistant",
          type: "chat",
          text: "",
          status: "streaming",
          question,
          toolEvents: [],
          proposals: [],
        },
      ]);
      setDraft("");

      const patchChatEntry = (
        patch: (entry: Extract<ConversationEntry, { type: "chat" }>) => Extract<ConversationEntry, { type: "chat" }>
      ) => {
        setMessages((current) =>
          current.map((entry) => (entry.id === chatEntryId && entry.type === "chat" ? patch(entry) : entry))
        );
      };

      let receivedText = "";
      let proposalCount = 0;
      let streamErrorText: string | null = null;

      try {
        for await (const event of consumeAssistantChatStream(response.body)) {
          if (event.type === "text-delta") {
            receivedText += event.text;
            patchChatEntry((entry) => ({ ...entry, text: entry.text + event.text }));
          } else if (event.type === "tool-start") {
            patchChatEntry((entry) => ({
              ...entry,
              toolEvents: [
                ...entry.toolEvents,
                {
                  toolCallId: event.toolCallId,
                  toolName: event.toolName,
                  status: "running" as const,
                  summary: describeAssistantChatToolActivity(event.toolName),
                },
              ],
            }));
          } else if (event.type === "tool-result") {
            patchChatEntry((entry) => ({
              ...entry,
              toolEvents: entry.toolEvents.map((activity) =>
                activity.toolCallId === event.toolCallId
                  ? {
                      ...activity,
                      status: event.ok ? ("done" as const) : ("failed" as const),
                      summary: event.ok
                        ? describeAssistantChatToolActivity(activity.toolName, event.output)
                        : `${describeAssistantChatToolActivity(activity.toolName, event.output)} (failed)`,
                    }
                  : activity
              ),
            }));
          } else if (event.type === "proposal") {
            proposalCount += 1;
            patchChatEntry((entry) => ({
              ...entry,
              toolEvents: entry.toolEvents.map((activity) =>
                activity.toolCallId === event.toolCallId
                  ? { ...activity, status: "done" as const, summary: describeAssistantChatToolActivity(activity.toolName) }
                  : activity
              ),
              proposals: [
                ...entry.proposals,
                {
                  id: `${chatEntryId}-proposal-${entry.proposals.length}`,
                  proposal: event.proposal,
                  state: "pending" as const,
                },
              ],
            }));
          } else if (event.type === "error") {
            streamErrorText = event.errorText;
          } else if (event.type === "finish") {
            const metadata = event.metadata as { costWarning?: AnalysisCostThresholdWarning } | undefined;
            if (metadata?.costWarning) {
              const costWarning = metadata.costWarning;
              patchChatEntry((entry) => ({ ...entry, costWarning }));
            }
          }
        }

        if (streamErrorText) {
          patchChatEntry((entry) => ({ ...entry, status: "error" as const, error: streamErrorText ?? undefined }));
        } else if (receivedText.trim().length === 0 && proposalCount === 0) {
          // The protocol carries explicit error frames now, but a finished
          // stream with neither text nor a proposal is still a blank reply —
          // surface it as retryable instead of a silent empty bubble.
          patchChatEntry((entry) => ({
            ...entry,
            status: "error" as const,
            error: "The Planner Agent chat reply came back empty. The model may be busy. Try again.",
          }));
        } else {
          patchChatEntry((entry) => ({ ...entry, status: "complete" as const }));
        }
      } catch (streamError) {
        const streamMessage =
          streamError instanceof Error ? streamError.message : "The Planner Agent chat reply was interrupted.";
        patchChatEntry((entry) => ({ ...entry, status: "error" as const, error: streamMessage }));
      }
    } catch (chatError) {
      if (pageLeft()) return;
      setError(chatError instanceof Error ? chatError.message : "Failed to stream the Planner Agent chat reply");
    } finally {
      setResponding(false);
    }
  }

  function retryChatEntry(entry: Extract<ConversationEntry, { type: "chat" }>) {
    setMessages((current) => current.filter((candidate) => candidate.id !== entry.id));
    void submitChat({ question: entry.question, skipUserEntry: true });
  }

  async function submitPrompt(options?: {
    workflowId?: string;
    question?: string;
    promptLabel?: string;
    operationLink?: AssistantQuickLink;
    suppressOperationTracking?: boolean;
    localConsoleStateOverride?: AssistantLocalConsoleState | null;
  }) {
    const question = (options?.question ?? draft).trim();
    if (!question && !options?.workflowId) {
      return;
    }

    const latestAssistantQuickLinks = [...messages]
      .reverse()
      .find((entry): entry is Extract<ConversationEntry, { type: "response" }> => entry.type === "response" && Boolean(entry.response.quickLinks?.length))
      ?.response.quickLinks;
    const localConsoleState =
      options?.localConsoleStateOverride !== undefined
        ? options.localConsoleStateOverride
        : liveConsoleState ?? buildLocalConsoleStateSnapshot(preview?.quickLinks ?? latestAssistantQuickLinks);

    const promptLabel = options?.promptLabel ?? question;
    const conversation = conversationRef.current;
    const pageLeft = () => conversationRef.current !== conversation;
    const operationLink = options?.operationLink;
    const operationStartedAt = operationLink && !options?.suppressOperationTracking ? Date.now() : null;
    setResponding(true);
    setError(null);
    if (operationLink && operationStartedAt) {
      const nextOperationStatus: OperationInvocationState = {
        linkId: operationLink.id,
        label: operationLink.label,
        workflowId: operationLink.workflowId,
        auditEvent: operationLink.auditEvent,
        status: "running",
        startedAt: operationStartedAt,
      };
      setOperationStatus(nextOperationStatus);
      setOperationHistory((current) => upsertOperationHistory(current, nextOperationStatus));
    }
    setMessages((current) => [
      ...current,
      {
        id: `user-${Date.now()}`,
        role: "user",
        type: "prompt",
        text: promptLabel,
        operation: operationLink
          ? {
              label: operationLink.label,
              workflowId: operationLink.workflowId,
              auditEvent: operationLink.auditEvent,
            }
          : undefined,
      },
    ]);

    try {
      const deterministicResponse = await requestDeterministicResponse({
        question: question || null,
        workflowId: options?.workflowId ?? null,
        localConsoleState: localConsoleState ?? null,
      });
      if (pageLeft()) return;

      setMessages((current) => [
        ...current,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          type: "response",
          response: deterministicResponse,
        },
      ]);
      if (operationLink && operationStartedAt) {
        const nextOperationStatus: OperationInvocationState = {
          linkId: operationLink.id,
          label: operationLink.label,
          workflowId: operationLink.workflowId,
          auditEvent: operationLink.auditEvent,
          status: "completed",
          startedAt: operationStartedAt,
          finishedAt: Date.now(),
        };
        setOperationStatus(nextOperationStatus);
        setOperationHistory((current) => upsertOperationHistory(current, nextOperationStatus));
      }
      setDraft("");
    } catch (submitError) {
      if (pageLeft()) {
        if (options?.suppressOperationTracking) throw submitError;
        return;
      }
      if (operationLink && operationStartedAt) {
        const nextOperationStatus: OperationInvocationState = {
          linkId: operationLink.id,
          label: operationLink.label,
          workflowId: operationLink.workflowId,
          auditEvent: operationLink.auditEvent,
          status: "failed",
          startedAt: operationStartedAt,
          finishedAt: Date.now(),
          error: submitError instanceof Error ? submitError.message : "Failed to build Planner Agent response",
        };
        setOperationStatus(nextOperationStatus);
        setOperationHistory((current) => upsertOperationHistory(current, nextOperationStatus));
      }
      if (options?.suppressOperationTracking) throw submitError;
      setError(submitError instanceof Error ? submitError.message : "Failed to build Planner Agent response");
    } finally {
      setResponding(false);
    }
  }

  async function executeOperation(link: AssistantQuickLink, regroundingDepth = 0) {
    const executeAction = link.executeAction;
    if (!executeAction) return;

    const operationStartedAt = Date.now();
    setResponding(true);
    setError(null);

    const runningStatus: OperationInvocationState = {
      linkId: link.id,
      label: link.label,
      workflowId: link.workflowId,
      auditEvent: link.auditEvent,
      status: "running",
      startedAt: operationStartedAt,
    };
    setOperationStatus(runningStatus);
    setOperationHistory((current) => upsertOperationHistory(current, runningStatus));

    try {
      const metadata = getActionMetadata(executeAction.kind);
      const approvalEvidence =
        metadata.approval === "approval_required"
          ? await requestActionApproval({
              workspaceId,
              action: executeAction,
              label: link.label,
            })
          : await requestActionExecutionFingerprint({
              workspaceId,
              action: executeAction,
            });

      await dispatchRegistryAction(
        executeAction as Extract<AssistantQuickLinkExecuteAction, { kind: typeof executeAction.kind }>,
        {
          onCompleted: () => {
            const completedStatus: OperationInvocationState = {
              linkId: link.id,
              label: link.label,
              workflowId: link.workflowId,
              auditEvent: link.auditEvent,
              status: "completed",
              startedAt: operationStartedAt,
              finishedAt: Date.now(),
            };
            setOperationStatus(completedStatus);
            setOperationHistory((current) => upsertOperationHistory(current, completedStatus));
          },
          onPostActionPromptSkipped: ({ maxDepth }) => {
            setError(
              `The Planner Agent stopped after ${maxDepth} follow-up steps. Ask again if you need more.`
            );
          },
          refreshAssistantPreview: async () => {
            const preview = await refreshAssistantPreview();
            return { quickLinks: preview.quickLinks };
          },
          submitPostActionPrompt: async ({
            postActionWorkflowId,
            postActionPrompt,
            postActionPromptLabel,
            refreshedPreviewQuickLinks,
          }) => {
            await submitPrompt({
              workflowId: postActionWorkflowId,
              question: postActionPrompt,
              promptLabel: postActionPromptLabel ?? link.label,
              suppressOperationTracking: true,
              localConsoleStateOverride:
                refreshedPreviewQuickLinks !== null
                  ? buildLocalConsoleStateSnapshot(
                      refreshedPreviewQuickLinks as Parameters<typeof buildLocalConsoleStateSnapshot>[0]
                    )
                  : undefined,
            });
          },
        },
        { regroundingDepth, approvalEvidence }
      );
      return;
    } catch (executeError) {
      const effectSucceeded = executeError instanceof ActionFollowUpError;
      if (effectSucceeded) setContextRecovery("needed");
      const failedStatus: OperationInvocationState = {
        linkId: link.id,
        label: link.label,
        workflowId: link.workflowId,
        auditEvent: link.auditEvent,
        status: effectSucceeded ? "completed" : "failed",
        startedAt: operationStartedAt,
        finishedAt: Date.now(),
        followUpWarning: effectSucceeded ? executeError.message : undefined,
        error: executeError instanceof Error ? executeError.message : "Failed to execute Planner Agent action",
      };
      setOperationStatus(failedStatus);
      setOperationHistory((current) => upsertOperationHistory(current, failedStatus));
      if (!effectSucceeded) setError(executeError instanceof Error ? executeError.message : "Failed to execute Planner Agent action");
    } finally {
      setResponding(false);
    }
  }

  function runOperation(link: AssistantQuickLink) {
    if (link.executionMode !== "future_agent_action") return;
    if (link.executeAction) {
      void executeOperation(link);
      return;
    }
    if (!link.workflowId) return;
    void submitPrompt({
      workflowId: link.workflowId,
      question: link.prompt,
      promptLabel: link.promptLabel ?? link.label,
      operationLink: link,
    });
  }

  function patchChatProposal(
    chatEntryId: string,
    proposalId: string,
    patch: (proposal: ChatProposalEntry) => ChatProposalEntry
  ) {
    setMessages((current) =>
      current.map((entry) =>
        entry.id === chatEntryId && entry.type === "chat"
          ? { ...entry, proposals: entry.proposals.map((proposal) => (proposal.id === proposalId ? patch(proposal) : proposal)) }
          : entry
      )
    );
  }

  function dismissChatProposal(chatEntryId: string, proposalEntry: ChatProposalEntry) {
    patchChatProposal(chatEntryId, proposalEntry.id, (proposal) => ({ ...proposal, state: "dismissed" }));
  }

  /**
   * "Approve & run" on a chat proposal enters the EXISTING action flow: the
   * in-panel approval sheet (pendingApproval) gates it, approval mints
   * single-use evidence via /api/assistant/actions/approvals, and the
   * client-side action registry dispatches with the approval headers. The
   * proposal payload itself is never executed any other way.
   */
  async function executeChatProposal(chatEntryId: string, proposalEntry: ChatProposalEntry) {
    const action = proposalEntry.proposal.payload as AssistantQuickLinkExecuteAction;
    const label = `Chat proposal · ${humanizeProposalKind(proposalEntry.proposal.kind)}`;

    patchChatProposal(chatEntryId, proposalEntry.id, (proposal) => ({ ...proposal, state: "executing", error: undefined }));
    setResponding(true);
    setError(null);

    try {
      const approvalEvidence = await requestActionApproval({ workspaceId, action, label });

      await dispatchRegistryAction(
        action as Extract<AssistantQuickLinkExecuteAction, { kind: typeof action.kind }>,
        {
          onCompleted: () => {
            patchChatProposal(chatEntryId, proposalEntry.id, (proposal) => ({ ...proposal, state: "executed" }));
          },
          refreshAssistantPreview: async () => {
            const refreshed = await refreshAssistantPreview();
            return { quickLinks: refreshed.quickLinks };
          },
        },
        { approvalEvidence }
      );
    } catch (proposalError) {
      const message =
        proposalError instanceof Error ? proposalError.message : "Failed to execute the approved Planner Agent proposal";
      const effectSucceeded = proposalError instanceof ActionFollowUpError;
      if (effectSucceeded) setContextRecovery("needed");
      const wasCancelled = !effectSucceeded && message.includes("cancelled");
      patchChatProposal(chatEntryId, proposalEntry.id, (proposal) =>
        effectSucceeded
          ? { ...proposal, state: "executed", error: undefined, followUpWarning: message }
          : wasCancelled ? { ...proposal, state: "pending", error: undefined } : { ...proposal, state: "failed", error: message }
      );
      if (!effectSucceeded) setError(message);
    } finally {
      setResponding(false);
    }
  }

  const summaryLabel = preview?.title ?? workspaceName;

  async function reviewRetainedChatIntent(review: ChatIntentReview) {
    const approvalEvidence = await requestActionApproval({ workspaceId: review.workspaceId, action: review.action,
      label: "Create one draft project submittal", chatBinding: { intentId: review.intentId, approvalRequestId: crypto.randomUUID(),
        expectedExecutableHash: review.executableHash, expectedGrantDigest: review.grantDigest } });
    // A replayed issuance is recovery-only, including a lost original reply.
    if (approvalEvidence.replayed || !approvalEvidence.approvalId) return;
    const claimResponse = await fetch("/api/assistant/providers/chat/intents", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ operation: "claim_execution", intentId: review.intentId, originalApprovalId: approvalEvidence.approvalId, expectedExecutableHash: review.executableHash }) });
    const claim = await claimResponse.json() as { dispatch?: boolean; error?: string };
    if (!claimResponse.ok) throw new Error(claim.error ?? "Check the retained original approval before continuing.");
    if (!claim.dispatch) return;
    try {
      await dispatchRegistryAction(review.action, { onCompleted: () => {}, refreshAssistantPreview: async () => {
        const refreshed = await refreshAssistantPreview(); return { quickLinks: refreshed.quickLinks };
      } }, { approvalEvidence });
    } finally {
      // Registry void success and follow-up failures both require the original
      // receipt. This request never retries the domain effect or mints consent.
      const response = await fetch("/api/assistant/providers/chat/intents", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ operation: "reconcile", intentId: review.intentId }) });
      if (!response.ok) throw new Error("The original submittal result is uncertain. Open approved-submittal recovery.");
    }
  }

  function reviewProviderProposal(review: ProviderProposalReview) {
    const entryId = `provider-${review.id}`;
    setMessages(current => current.some(entry => entry.id === entryId) ? current : [...current, {
      id: entryId, role: "assistant", type: "chat", text: review.answer, status: "complete", question: review.question,
      toolEvents: [], proposals: [{ id: `${entryId}-proposal`, proposal: review.proposal, state: "pending" }],
    }]);
    setTimeout(() => document.getElementById(entryId)?.scrollIntoView({ block: "nearest" }), 0);
  }

  return (
    <>
      {/*
        The drawer is the shared modal. It was a hand-built overlay with
        `role="dialog"` and no name, no focus trap and no focus return, so a
        keyboard user could tab out of it into the page behind. `ModalDialog`
        supplies all of that. Escape is blocked while an approval is pending,
        so one press cancels the approval and never also closes the drawer.
      */}
      {open ? (
        <ModalDialog
          titleId={drawerTitleId}
          onRequestClose={onClose}
          closeBlocked={Boolean(pendingApproval)}
          closeOnBackdropPress
          className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-[560px] rounded-none border-0 bg-transparent backdrop:bg-slate-950/55"
        >
          <aside className="relative flex h-full w-full max-w-[560px] flex-col border-l border-border bg-background text-foreground">
            <div className="shrink-0 border-b border-border px-5 py-4 sm:px-6">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="flex h-10 w-10 items-center justify-center rounded-[0.5rem] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] text-[color:var(--accent-2)]">
                      <Sparkles className="h-5 w-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-label font-semibold text-muted-foreground">Planner Agent</p>
                      <h2 id={drawerTitleId} className="min-w-0 text-lg font-semibold text-foreground">{summaryLabel}</h2>
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0 rounded-[0.5rem] text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground"
                  onClick={onClose}
                  aria-label="Close Planner Agent"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>

            </div>

            <div className="grid min-h-0 min-w-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_auto]">
              <div role="region" aria-label="Planner Agent conversation" tabIndex={0} className="min-h-0 min-w-0 overflow-y-auto px-5 py-4 sm:px-6">
                <div className="space-y-4 pb-2">
                  {(target.kind === "workspace" || target.kind === "project" && target.id) && (target.workspaceId ?? workspaceId) ? (
                    <ProviderChatPanel key={`chat:${target.workspaceId ?? workspaceId}:${target.kind}:${target.id ?? "workspace"}`} workspaceId={(target.workspaceId ?? workspaceId)!}
                      projectId={target.kind === "project" ? target.id ?? null : null} onReview={reviewRetainedChatIntent} />
                  ) : null}
                  {target.kind === "project" && target.id && (target.workspaceId ?? workspaceId) ? (
                    <ProjectProviderPanel key={`${target.workspaceId ?? workspaceId}:${target.id}`} workspaceId={(target.workspaceId ?? workspaceId)!} projectId={target.id} busy={responding} onReview={reviewProviderProposal} />
                  ) : null}
                  {loadingContext ? (
                    <div className="flex items-center gap-2 rounded-[0.5rem] border border-border bg-foreground/[0.04] px-4 py-3 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin text-[color:var(--accent-2)]" />
                      Loading Planner Agent context…
                    </div>
                  ) : null}

                  {contextRecovery ? (
                    <div role="status" className="rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] px-4 py-3 text-sm text-[color:var(--status-warn)]">
                      {contextRecovery === "refreshed" ? (
                        <p>Context refreshed. The completed action was not repeated. Any unfinished follow-up still needs to be requested separately.</p>
                      ) : (
                        <>
                          <p>Refresh context to read the latest records without repeating the completed action. This does not rerun its follow-up.</p>
                          <Button type="button" variant="outline" className="mt-2" disabled={responding || contextRecovery === "refreshing"} onClick={() => void recoverActionContext()}>
                            {contextRecovery === "refreshing" ? "Refreshing context…" : "Refresh context"}
                          </Button>
                        </>
                      )}
                    </div>
                  ) : null}
                  {error ? (
                    <div role="alert" className="rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--status-urgent)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-urgent)_12%,transparent)] px-4 py-3 text-sm text-[color:var(--status-urgent)]">
                      {error}
                    </div>
                  ) : null}

              <div className="border-b border-border pb-3">
                <div className="flex flex-wrap gap-2">
                  {(preview?.suggestedActions ?? []).map((action) => (
                    <button
                      key={action.id}
                      type="button"
                      className="inline-flex items-center gap-2 rounded-full border border-border bg-foreground/[0.04] px-3 py-1.5 text-xs font-semibold text-foreground transition hover:border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] hover:text-foreground disabled:opacity-60"
                      onClick={() => submitPrompt({ workflowId: action.id, question: action.prompt, promptLabel: actionLabel(action) })}
                      disabled={responding || loadingContext}
                      title={action.description}
                    >
                      <Sparkles className="h-3.5 w-3.5 text-[color:var(--accent-2)]" />
                      {action.label}
                    </button>
                  ))}
                </div>
              </div>


              {preview?.operatorCue ? (
                <div className="mt-4 rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] px-4 py-3">
                  <p className="text-label font-semibold text-[color:var(--accent-2)]">{preview.operatorCue.label}</p>
                  <p className="mt-2 text-sm font-semibold text-foreground">{preview.operatorCue.title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-foreground">{preview.operatorCue.detail}</p>
                </div>
              ) : null}


              {operationStatus ? (
                <div className="mt-4 rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--primary)_12%,transparent)] px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-label font-semibold text-[color:var(--primary)]">Latest action</p>
                    <StatusBadge
                      tone={operationStatus.status === "failed" ? "danger" : operationStatus.status === "completed" ? "success" : "info"}
                      className="border-border bg-foreground/[0.04] text-foreground"
                    >
                      {operationStatus.status === "running"
                        ? "Running"
                        : operationStatus.status === "completed"
                          ? "Completed"
                          : "Failed"}
                    </StatusBadge>
                  </div>
                  <p className="mt-2 text-sm font-semibold text-foreground">{operationStatus.label}</p>
                  <p className="mt-1 text-sm leading-relaxed text-foreground">
                    {operationStatus.status === "running"
                      ? "Working on this now."
                      : operationStatus.status === "completed"
                        ? operationStatus.followUpWarning ?? "The operation request completed. Check its record or job for the result."
                        : operationStatus.error ?? "This did not finish. Check the record before trying again."}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {formatOperationTimestamp(operationStatus.startedAt) ? (
                      <StatusBadge tone="neutral" className="border-border bg-foreground/[0.04] text-foreground">
                        Started · {formatOperationTimestamp(operationStatus.startedAt)}
                      </StatusBadge>
                    ) : null}
                    {operationStatus.finishedAt && formatOperationTimestamp(operationStatus.finishedAt) ? (
                      <StatusBadge tone="neutral" className="border-border bg-foreground/[0.04] text-foreground">
                        Finished · {formatOperationTimestamp(operationStatus.finishedAt)}
                      </StatusBadge>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {operationHistory.length > 0 ? (
                <div className="mt-4 rounded-[0.5rem] border border-border bg-foreground/[0.03] px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-label font-semibold text-muted-foreground">Recent actions</p>
                    <div className="flex items-center gap-2">
                      <StatusBadge tone="neutral" className="border-border bg-foreground/[0.04] text-foreground">
                        {operationHistory.length} tracked
                      </StatusBadge>
                      <button
                        type="button"
                        onClick={() => setOperationHistory([])}
                        className="inline-flex items-center gap-1 rounded-full border border-border bg-foreground/[0.04] px-2.5 py-1 text-label font-semibold text-foreground transition hover:border-[color:color-mix(in_srgb,var(--status-urgent)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-urgent)_12%,transparent)] hover:text-foreground"
                      >
                        Clear all
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 space-y-2">
                    {operationHistory.map((entry) => (
                      <div key={`${entry.linkId}:${entry.startedAt}`} className="rounded-[0.5rem] border border-border bg-foreground/[0.04] px-3 py-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-foreground">{entry.label}</p>
                            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                              {entry.status === "running"
                                ? "Working on this now."
                                : entry.status === "completed"
                                  ? entry.followUpWarning ?? "Operation request completed."
                                  : entry.error ?? "This did not finish. Check the record before trying again."}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <StatusBadge
                              tone={entry.status === "failed" ? "danger" : entry.status === "completed" ? "success" : "info"}
                              className="border-border bg-foreground/[0.04] text-foreground"
                            >
                              {entry.status === "running" ? "Running" : entry.status === "completed" ? "Completed" : "Failed"}
                            </StatusBadge>
                            <button
                              type="button"
                              onClick={() =>
                                setOperationHistory((current) =>
                                  current.filter((candidate) => !(candidate.linkId === entry.linkId && candidate.startedAt === entry.startedAt))
                                )
                              }
                              className="inline-flex items-center justify-center rounded-full border border-border bg-foreground/[0.04] p-1 text-muted-foreground transition hover:border-[color:color-mix(in_srgb,var(--status-urgent)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-urgent)_12%,transparent)] hover:text-foreground"
                              aria-label={`Dismiss ${entry.label} from recent actions`}
                              title="Dismiss from recent actions"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {formatOperationTimestamp(entry.startedAt) ? (
                            <StatusBadge tone="neutral" className="border-border bg-foreground/[0.04] text-foreground">
                              Started · {formatOperationTimestamp(entry.startedAt)}
                            </StatusBadge>
                          ) : null}
                          {entry.finishedAt && formatOperationTimestamp(entry.finishedAt) ? (
                            <StatusBadge tone="neutral" className="border-border bg-foreground/[0.04] text-foreground">
                              Finished · {formatOperationTimestamp(entry.finishedAt)}
                            </StatusBadge>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

                  {!loadingContext && messages.length === 0 ? (
                    <div className="rounded-[0.75rem] border border-border bg-foreground/[0.04] px-4 py-4 text-sm text-muted-foreground">
                      Nothing loaded yet.
                    </div>
                  ) : null}

                  {messages.map((message) => {
                    if (message.type === "prompt") {
                      return (
                        <div key={message.id} className="flex justify-end">
                          <div className="max-w-[88%] rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] px-4 py-3 text-sm text-foreground">
                            <div className="mb-2 flex items-center justify-end gap-2 text-label font-semibold text-[color:var(--accent-2)]">
                              You
                              <User className="h-3.5 w-3.5" />
                            </div>
                            <p>{message.text}</p>
                          </div>
                        </div>
                      );
                    }

                    if (message.type === "chat") {
                      return (
                        <div key={message.id} id={message.id} className="rounded-[0.5rem] border border-border bg-foreground/[0.04] px-4 py-4">
                          <div className="mb-3 flex items-center gap-2 text-label font-semibold text-muted-foreground">
                            <Bot className="h-3.5 w-3.5 text-[color:var(--accent-2)]" />
                            Planner Agent
                            {message.status === "streaming" ? (
                              <Loader2 className="h-3 w-3 animate-spin text-[color:var(--accent-2)]" aria-label="Streaming reply" />
                            ) : null}
                          </div>
                          {message.toolEvents.length ? (
                            <div className="mb-3 flex flex-wrap gap-1.5" aria-label="Tool activity">
                              {message.toolEvents.map((activity) => (
                                <span
                                  key={activity.toolCallId}
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-label font-semibold ${
                                    activity.status === "failed"
                                      ? "border-[color:color-mix(in_srgb,var(--status-urgent)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-urgent)_12%,transparent)] text-[color:var(--status-urgent)]"
                                      : "border-[color:color-mix(in_srgb,var(--status-info)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-info)_12%,transparent)] text-[color:var(--status-info)]"
                                  }`}
                                >
                                  {activity.status === "running" ? (
                                    <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden />
                                  ) : null}
                                  {activity.summary}
                                </span>
                              ))}
                            </div>
                          ) : null}
                          {message.text ? (
                            <div
                              className="chapter-markdown text-sm leading-relaxed text-foreground"
                              dangerouslySetInnerHTML={{ __html: renderChapterMarkdownToHtml(message.text, 2) }}
                            />
                          ) : (
                            <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                              {message.status === "streaming" ? "…" : message.status === "complete" ? "No reply text was returned." : ""}
                            </p>
                          )}
                          {message.proposals.length ? (
                            <div className="mt-3 space-y-2">
                              {message.proposals.map((entry) => (
                                <ChatProposalCard
                                  key={entry.id}
                                  entry={entry}
                                  busy={responding}
                                  onApprove={(proposalEntry) => void executeChatProposal(message.id, proposalEntry)}
                                  onDismiss={(proposalEntry) => dismissChatProposal(message.id, proposalEntry)}
                                />
                              ))}
                            </div>
                          ) : null}
                          {message.costWarning ? (
                            <p className="mt-3 rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] px-3.5 py-2.5 text-xs leading-relaxed text-[color:var(--status-warn)]">
                              This reply&apos;s single AI call was estimated at ~$
                              {message.costWarning.estimatedCostUsd.toFixed(2)}, above the $
                              {message.costWarning.thresholdUsd.toFixed(2)} review threshold. Occasional heavy questions are
                              fine. Repeated ones are worth narrowing.
                            </p>
                          ) : null}
                          {message.status === "error" ? (
                            <div className="mt-3 flex items-center justify-between gap-3 rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--status-urgent)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-urgent)_12%,transparent)] px-3.5 py-2.5 text-sm text-[color:var(--status-urgent)]">
                              <span>{message.error ?? "The Planner Agent chat reply was interrupted."}</span>
                              <button
                                type="button"
                                onClick={() => retryChatEntry(message)}
                                disabled={responding}
                                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[color:color-mix(in_srgb,var(--status-urgent)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-urgent)_12%,transparent)] px-2.5 py-1 text-label font-semibold text-[color:var(--status-urgent)] transition hover:border-[color:color-mix(in_srgb,var(--status-urgent)_35%,transparent)] hover:bg-[color:color-mix(in_srgb,var(--status-urgent)_12%,transparent)] hover:text-foreground disabled:opacity-60"
                              >
                                Retry
                              </button>
                            </div>
                          ) : null}
                        </div>
                      );
                    }

                    if (message.type === "intro") {
                      const introPreview = preview ?? message.preview;
                      return (
                        <div key={message.id} className="rounded-[0.5rem] border border-border bg-foreground/[0.04] px-4 py-4">
                          <div className="mb-3 flex items-center gap-2 text-label font-semibold text-muted-foreground">
                            <Bot className="h-3.5 w-3.5 text-[color:var(--accent-2)]" />
                            Planning context
                          </div>
                          <p className="text-sm leading-relaxed text-foreground">{introPreview.summary}</p>
                          <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
                            {introPreview.facts.map((fact) => (
                              <li key={fact} className="rounded-[0.5rem] border border-border bg-foreground/[0.03] px-3.5 py-2.5">
                                {fact}
                              </li>
                            ))}
                          </ul>

                          {introPreview.quickLinks?.length ? (
                            // Folded: the action board (counters, filters,
                            // snooze controls, one card per action) buried the
                            // conversation under several screens of text.
                            <details className="mt-4 rounded-[0.5rem] border border-border px-3.5 py-2.5">
                              <summary className="cursor-pointer text-sm font-semibold text-foreground">
                                Suggested actions ({introPreview.quickLinks.length})
                              </summary>
                              {introPreview.boardStateCue ? (
                                <div className="mt-3">
                                  <BoardStateCueCard cue={introPreview.boardStateCue} />
                                </div>
                              ) : null}
                              <QuickLinkGrid
                                links={introPreview.quickLinks}
                                onConsoleStateChange={setLiveConsoleState}
                                onRunOperation={runOperation}
                                runningOperationId={runningOperationId}
                              />
                            </details>
                          ) : null}
                        </div>
                      );
                    }

                    return (
                      <div key={message.id} className="rounded-[0.5rem] border border-border bg-foreground/[0.04] px-4 py-4">
                        <div className="mb-3 flex items-center gap-2 text-label font-semibold text-muted-foreground">
                          <Bot className="h-3.5 w-3.5 text-[color:var(--accent-2)]" />
                          {message.response.label}
                        </div>
                        <h3 className="text-lg font-semibold tracking-tight text-foreground">{message.response.title}</h3>
                        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{message.response.summary}</p>

                        <div className="mt-4 grid gap-4">
                          {message.response.boardStateCue ? <BoardStateCueCard cue={message.response.boardStateCue} /> : null}

                          <section>
                            <p className="mb-2 text-label font-semibold text-muted-foreground">Findings</p>
                            <ul className="space-y-2 text-sm text-foreground">
                              {message.response.findings.map((finding) => (
                                <li key={finding} className="rounded-[0.5rem] border border-border bg-foreground/[0.03] px-3.5 py-2.5">
                                  {finding}
                                </li>
                              ))}
                            </ul>
                          </section>

                          <section>
                            <p className="mb-2 text-label font-semibold text-muted-foreground">Next steps</p>
                            <ul className="space-y-2 text-sm text-foreground">
                              {message.response.nextSteps.map((step) => (
                                <li key={step} className="rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--accent-2)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--accent-2)_12%,transparent)] px-3.5 py-2.5">
                                  {step}
                                </li>
                              ))}
                            </ul>
                          </section>

                          <section>
                            <p className="mb-2 text-label font-semibold text-muted-foreground">Evidence</p>
                            <div className="flex flex-wrap gap-2">
                              {message.response.evidence.map((item) => (
                                <StatusBadge key={item} tone="neutral" className="border-border bg-foreground/[0.04] text-foreground">
                                  {item}
                                </StatusBadge>
                              ))}
                            </div>
                          </section>

                          {message.response.quickLinks?.length ? (
                            <section>
                              <p className="mb-2 text-label font-semibold text-muted-foreground">Take action</p>
                              <QuickLinkGrid
                                links={message.response.quickLinks}
                                onRunOperation={runOperation}
                                runningOperationId={runningOperationId}
                              />
                            </section>
                          ) : null}

                          {message.response.caution ? (
                            <div className="rounded-[0.5rem] border border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-[color:color-mix(in_srgb,var(--status-warn)_12%,transparent)] px-3.5 py-3 text-sm text-[color:var(--status-warn)]">
                              {message.response.caution}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}

                  {responding ? (
                    <div className="flex items-center gap-2 rounded-[0.5rem] border border-border bg-foreground/[0.04] px-4 py-3 text-sm text-muted-foreground">
                      <Loader2 className="h-4 w-4 animate-spin text-[color:var(--accent-2)]" />
                      Preparing a reply…
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="border-t border-border px-5 py-4 sm:px-6">
                <label className="mb-2 block text-label font-semibold text-muted-foreground">
                  Ask Planner Agent
                </label>
                <Textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  /*
                    Enter sends; Shift+Enter writes a newline.

                    There was no key handler here at all, so a planner typing a
                    question and pressing Enter — the thing every chat box in
                    their life does — got a blank line and no response, with no
                    hint that a Send button was the only way through. The guards
                    mirror the Send button exactly rather than re-deriving them,
                    so Enter can never submit something the button would refuse
                    (an empty draft, or a request already in flight).
                  */
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" || event.shiftKey) return;
                    // An IME composing a character uses Enter to commit it; that
                    // keystroke is not a submit, and stealing it would make the
                    // box unusable for anyone typing a non-Latin script.
                    if (event.nativeEvent.isComposing) return;
                    if (responding || loadingContext || (!draft.trim() && !preview)) return;
                    event.preventDefault();
                    void submitChat();
                  }}
                  placeholder="Ask about project status, planning assumptions, report needs, or next steps…"
                  className="min-h-[108px] border-border bg-foreground/[0.04] text-foreground placeholder:text-muted-foreground"
                />
                <div className="mt-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    {loadingContext ? null : aiOffline ? (
                      <p className="text-xs text-muted-foreground">
                        No AI key is set for this chat. I can count workspace records and give summaries until an owner or admin{" "}
                        <Link
                          href="/workspace#workspace-integrations"
                          onClick={onClose}
                          className="font-semibold underline underline-offset-2 hover:text-foreground"
                        >
                          adds an Anthropic key
                        </Link>
                        .
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Typed questions go to the AI; suggested actions use existing OpenPlan workflows.
                      </p>
                    )}
                    <Link
                      href="/assistant-activity"
                      onClick={onClose}
                      className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[color:var(--accent-2)] underline-offset-2 transition hover:text-[color:var(--accent-2)] hover:underline"
                    >
                      <ArrowUpRight className="h-3 w-3" />
                      Action log
                    </Link>
                  </div>
                  <Button
                    type="button"
                    onClick={() => void submitChat()}
                    disabled={responding || loadingContext || (!draft.trim() && !preview)}
                    className="shrink-0"
                  >
                    {responding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    Send
                  </Button>
                </div>
              </div>
            </div>

            {pendingApproval ? (
              <ModalDialog
                titleId={approvalTitleId}
                onRequestClose={cancelPendingApproval}
                initialFocusRef={approvalCancelRef}
                className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-none w-full max-w-[560px] rounded-none border-0 bg-transparent backdrop:bg-slate-950/62 backdrop:backdrop-blur-[2px]"
              >
                <div className="flex h-full items-end justify-center p-5">
                  <p id={approvalTitleId} className="sr-only">Approve Planner Agent action</p>
                  <div className="w-full max-w-[480px] rounded-[0.75rem] border border-[color:color-mix(in_srgb,var(--status-warn)_35%,transparent)] bg-background px-5 py-4">
                    <p className="text-label font-semibold text-[color:var(--status-warn)]">Approval required</p>
                    <h3 className="mt-2 text-base font-semibold text-foreground">{pendingApproval.label}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-foreground">
                      {getActionMetadata(pendingApproval.action.kind).description}
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                      Approving makes a real change in OpenPlan and is logged. Press Esc or choose Cancel to stop.
                    </p>
                    <ApprovalPayloadDisclosure action={pendingApproval.action} />
                    <div className="mt-4 flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="border-border bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.04] hover:text-foreground"
                        ref={approvalCancelRef}
                        onClick={cancelPendingApproval}
                      >
                        Cancel
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="bg-[color:var(--status-warn)] text-background hover:opacity-90"
                        onClick={approvePendingApproval}
                      >
                        Approve action
                      </Button>
                    </div>
                  </div>
                </div>
              </ModalDialog>
            ) : null}
          </aside>
        </ModalDialog>
      ) : null}
    </>
  );
}
