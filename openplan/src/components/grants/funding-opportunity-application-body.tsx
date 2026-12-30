"use client";

import { useLeaveWarning } from "@/lib/ui/use-leave-warning";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CloudOff,
  FileCheck2,
  Loader2,
  PenLine,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useInlineFormFocus } from "@/components/projects/use-inline-form-focus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/ui/status-badge";
import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import type { KeptSectionText, useKeptSectionText } from "@/components/grants/use-kept-section-text";
import { NarrativeGroundingSummaryLine } from "@/components/grants/narrative-grounding-line";
import { renderChapterMarkdownToHtml } from "@/lib/markdown/render";
import { useFocusReturn } from "@/lib/ui/use-focus-return";
import { changedFields, sameAnswer } from "@/lib/api/changed-fields";
import { stripFactCitationTokens } from "@/lib/grants/narrative-grounding";
import {
  APPLICATION_ATTACHMENT_STATUS_LABELS,
  APPLICATION_SECTION_STATUS_LABELS,
  attachmentRequirementLabel,
  parseApplicationAttachmentRow,
  parseApplicationSectionRow,
  type ApplicationAttachmentRow,
  type ApplicationAttachmentStatus,
  type ApplicationSectionRow,
  type ApplicationSectionStatus,
} from "@/lib/grants/application";
import { GRANT_PROGRAM_CATALOG } from "@/lib/grants/program-catalog";
import { identifySeededTemplate, isAtpApplication } from "@/lib/grants/atp-packet";
import { ifApplicableAttachmentKeys } from "@/lib/grants/application-templates";
import { SafetyPlanSeedPanel } from "@/components/grants/safety-plan-seed-panel";
import { readSafetySeedOrigin, SAFETY_SEED_NOTE } from "@/lib/grants/safety-seed-origin";
import { AtpScoringPacketPanel } from "@/components/grants/atp-scoring-packet-panel";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { evidenceAppendixProgramFor } from "@/lib/grants/evidence-appendix-keys";
import {
  applicationDraftStamps,
  countUnverifiedItems,
  unverifiedItemsLabel,
} from "@/lib/grants/application-draft-stamps";

/**
 * The application workspace for one funding opportunity: initialize from a
 * catalog template (explicit key only) or as a custom scaffold, walk each
 * section from not-started to final with grounded AI drafting support, and
 * work the attachment checklist against workspace evidence.
 *
 * Everything here talks to the application routes; nothing is decided
 * client-side. The two rules the surface must keep visible:
 *  - a section pinned never-AI (budgets, fees, certifications) offers no
 *    drafting affordance and says why;
 *  - an UNEDITED AI draft can only be finalized when the server's grounding
 *    gate passes — a refusal surfaces the flagged sentences for review
 *    instead of hiding them.
 */

export type ApplicationSectionDraftView = {
  id: string;
  section_id: string;
  draft_markdown: string;
  model: string | null;
  grounding_json?: unknown;
  origin?: string;
  safety_seed_id?: string | null;
  grounded_sentence_count?: number | null;
  total_sentence_count?: number | null;
  created_at: string;
};

export type KnowledgeBaseAttachOption = { id: string; title: string };

export type ReportArtifactAttachOption = {
  id: string;
  reportTitle: string;
  artifactKind: string | null;
  generatedAt: string | null;
};

type FlaggedSentencePayload = {
  text: string;
  reason: string;
  unknown_fact_ids?: string[];
  unfaithful_claims?: string[];
};

const SECTION_STATUS_TONES: Record<
  ApplicationSectionStatus,
  "neutral" | "info" | "warning" | "success"
> = {
  not_started: "neutral",
  drafting: "info",
  operator_review: "warning",
  final: "success",
};

const ATTACHMENT_STATUS_TONES: Record<
  ApplicationAttachmentStatus,
  "neutral" | "info" | "warning" | "success"
> = {
  missing: "warning",
  in_progress: "info",
  attached: "success",
  not_applicable: "neutral",
};

/** For a save whose reply never arrived. It may or may not have reached the server. */
const SAVE_NOT_CONFIRMED_MESSAGE = "The save was not confirmed. Check your connection and try again.";

const NEVER_AI_NOTE =
  "Drafted by you, never by AI. Budget figures, cost estimates, fee schedules, and certifications come from your own estimates, records, and signatories.";

function parseSectionRows(rows: unknown): ApplicationSectionRow[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map(parseApplicationSectionRow)
    .filter((row): row is ApplicationSectionRow => row !== null)
    .sort((left, right) => left.sort_order - right.sort_order);
}

function parseAttachmentRows(rows: unknown): ApplicationAttachmentRow[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .map(parseApplicationAttachmentRow)
    .filter((row): row is ApplicationAttachmentRow => row !== null)
    .sort((left, right) => left.sort_order - right.sort_order);
}

function parseDraftView(value: unknown): ApplicationSectionDraftView | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== "string" ||
    typeof record.section_id !== "string" ||
    typeof record.draft_markdown !== "string"
  ) {
    return null;
  }
  return {
    id: record.id,
    section_id: record.section_id,
    draft_markdown: record.draft_markdown,
    model: typeof record.model === "string" ? record.model : null,
    grounding_json: record.grounding_json,
    origin: typeof record.origin === "string" ? record.origin : "ai",
    safety_seed_id: typeof record.safety_seed_id === "string" ? record.safety_seed_id : null,
    grounded_sentence_count:
      typeof record.grounded_sentence_count === "number" ? record.grounded_sentence_count : null,
    total_sentence_count:
      typeof record.total_sentence_count === "number" ? record.total_sentence_count : null,
    created_at: typeof record.created_at === "string" ? record.created_at : "",
  };
}

export type FundingOpportunityApplicationBodyProps = {
  opportunityId: string;
  /** Drives the per-kind copy; the server decides seeding independently. */
  pursuitKind?: "grant" | "proposal";
  /** The opportunity's linked project. A change reloads the ATP scores. */
  linkedProjectId?: string | null;
  /** The catalog program the opportunity was tracked from, if known. The template picker starts on it. */
  trackedCatalogKey?: string | null;
  /** May write grants (programs.write). A read-only member reads the saved text and checklist. */
  canWrite: boolean;
  /** The workspace's calendar. Draft, run and artifact times are shown on its clock with the zone named. */
  calendar?: WorkspaceCalendar | null;
  /** Typed section text, held by the wrapper so a closed workspace keeps it. */
  keptText: ReturnType<typeof useKeptSectionText>;
};

export function FundingOpportunityApplicationBody({
  opportunityId,
  pursuitKind = "grant",
  linkedProjectId = null,
  trackedCatalogKey = null,
  keptText,
  canWrite,
  calendar = null,
}: FundingOpportunityApplicationBodyProps) {
  const { confirm, confirmDialog } = useConfirmDialog();
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [schemaPendingMessage, setSchemaPendingMessage] = useState<string | null>(null);

  const [sections, setSections] = useState<ApplicationSectionRow[]>([]);
  const [sectionList, returnFocus] = useFocusReturn<HTMLDivElement>();
  const [attachments, setAttachments] = useState<ApplicationAttachmentRow[]>([]);
  const [latestDrafts, setLatestDrafts] = useState<Record<string, ApplicationSectionDraftView>>({});
  const [latestDraftsUnavailable, setLatestDraftsUnavailable] = useState(false);
  const [kbOptions, setKbOptions] = useState<KnowledgeBaseAttachOption[]>([]);
  const [artifactOptions, setArtifactOptions] = useState<ReportArtifactAttachOption[]>([]);
  const [attachSourcesDegraded, setAttachSourcesDegraded] = useState(false);

  const [expandedSectionId, setExpandedSectionId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [initCatalogKey, setInitCatalogKey] = useState(trackedCatalogKey ?? "");
  const [isInitializing, setIsInitializing] = useState(false);

  // A blank application holds no rows until its first section is saved.
  const [startedBlank, setStartedBlank] = useState(false);
  const [addedSectionId, setAddedSectionId] = useState<string | null>(null);
  const [newSectionTitle, setNewSectionTitle] = useState("");
  const [newSectionGuidance, setNewSectionGuidance] = useState("");
  const [newSectionAiDrafting, setNewSectionAiDrafting] = useState(true);
  const [isAddingSection, setIsAddingSection] = useState(false);

  const [newAttachmentTitle, setNewAttachmentTitle] = useState("");
  const [newAttachmentRequired, setNewAttachmentRequired] = useState(false);
  const [isAddingAttachment, setIsAddingAttachment] = useState(false);

  useLeaveWarning(Boolean(newSectionTitle || newSectionGuidance || newAttachmentTitle));

  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportOffenders, setExportOffenders] = useState<
    Array<{ title: string; flaggedSentences: FlaggedSentencePayload[] }>
  >([]);
  const [exportResult, setExportResult] = useState<{
    exportId: string;
    engineDisclosure: string | null;
    draftStamps: string[];
    sha256: string | null;
  } | null>(null);
  // The reasons the PDF will carry a DRAFT stamp, from the same rule the export uses.
  const pendingDraftStamps = useMemo(
    () => applicationDraftStamps(sections, attachments),
    [sections, attachments]
  );
  // Appendices the planner turned off; every declared appendix is on by default.
  const [deselectedAppendices, setDeselectedAppendices] = useState<ReadonlySet<string>>(() => new Set());

  const catalogTemplateOptions = useMemo(
    () =>
      GRANT_PROGRAM_CATALOG.filter((entry) => (entry.applicationSections?.length ?? 0) > 0).map(
        (entry) => ({ key: entry.key, name: entry.name })
      ),
    []
  );

  const applyApplicationPayload = useCallback((payload: Record<string, unknown>) => {
    setSections(parseSectionRows(payload.sections));
    setAttachments(parseAttachmentRows(payload.attachments));
    const draftMap: Record<string, ApplicationSectionDraftView> = {};
    if (payload.latestDraftsBySectionId && typeof payload.latestDraftsBySectionId === "object") {
      for (const [sectionId, raw] of Object.entries(
        payload.latestDraftsBySectionId as Record<string, unknown>
      )) {
        const parsed = parseDraftView(raw);
        if (parsed) draftMap[sectionId] = parsed;
      }
    }
    setLatestDrafts(draftMap);
    setLatestDraftsUnavailable(payload.latestDraftsUnavailable === true);
    if (Array.isArray(payload.kbDocumentOptions)) {
      setKbOptions(
        (payload.kbDocumentOptions as Array<{ id?: unknown; title?: unknown }>).filter(
          (option): option is KnowledgeBaseAttachOption =>
            typeof option.id === "string" && typeof option.title === "string"
        )
      );
    }
    if (Array.isArray(payload.reportArtifactOptions)) {
      setArtifactOptions(
        (payload.reportArtifactOptions as Array<Record<string, unknown>>).flatMap((option) =>
          typeof option.id === "string" && typeof option.reportTitle === "string"
            ? [
                {
                  id: option.id,
                  reportTitle: option.reportTitle,
                  artifactKind: typeof option.artifactKind === "string" ? option.artifactKind : null,
                  generatedAt: typeof option.generatedAt === "string" ? option.generatedAt : null,
                },
              ]
            : []
        )
      );
    }
    setAttachSourcesDegraded(payload.attachSourcesDegraded === true);
  }, []);

  const loadApplication = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    setSchemaPendingMessage(null);
    try {
      const response = await fetch(`/api/funding-opportunities/${opportunityId}/application`);
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(
          typeof payload.error === "string" ? payload.error : "Failed to load the application"
        );
      }
      if (payload.schemaPending === true) {
        setSchemaPendingMessage(
          typeof payload.error === "string"
            ? payload.error
            : "This deployment's database predates the grant application tables."
        );
        setSections([]);
        setAttachments([]);
      } else {
        applyApplicationPayload(payload);
      }
      setHasLoaded(true);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Failed to load the application");
    } finally {
      setIsLoading(false);
    }
  }, [opportunityId, applyApplicationPayload]);

  // Once per mount: effects run again when the tab this sits in is reopened.
  const loadStarted = useRef(false);
  useEffect(() => {
    if (loadStarted.current) return;
    loadStarted.current = true;
    void loadApplication();
  }, [loadApplication]);

  async function handleInitialize() {
    setIsInitializing(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/funding-opportunities/${opportunityId}/application`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(initCatalogKey ? { catalogKey: initCatalogKey } : {}),
      });
      const payload = (await response.json()) as Record<string, unknown>;
      if (response.status === 409) {
        // Someone else already initialized it — show what exists.
        await loadApplication();
        return;
      }
      if (!response.ok) {
        throw new Error(
          typeof payload.error === "string" ? payload.error : "Failed to initialize the application"
        );
      }
      setSections(parseSectionRows(payload.sections));
      setAttachments(parseAttachmentRows(payload.attachments));
      setStartedBlank(true);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to initialize the application");
    } finally {
      setIsInitializing(false);
    }
  }

  function replaceSection(updated: ApplicationSectionRow) {
    setSections((current) =>
      current.map((section) => (section.id === updated.id ? updated : section))
    );
  }

  async function patchSection(
    section: ApplicationSectionRow,
    body: Record<string, unknown>
  ): Promise<{ ok: boolean; status: number; payload: Record<string, unknown> }> {
    const response = await fetch(
      `/api/funding-opportunities/${opportunityId}/sections/${section.id}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        // A status change says which version of the section it was made on.
        body: JSON.stringify(body.status === undefined ? body : { ...body, expectedUpdatedAt: section.updated_at }),
      }
    );
    const payload = (await response.json()) as Record<string, unknown>;
    // A refusal because the section moved on brings the saved one back too.
    const current = response.ok || response.status === 409 ? parseApplicationSectionRow(payload.section) : null;
    if (
      !response.ok &&
      current &&
      current.updated_at !== section.updated_at &&
      current.status === section.status &&
      current.final_markdown === section.final_markdown
    ) {
      // Only its place in the list or its title moved. The text and status are the ones on screen.
      return patchSection(current, body);
    }
    if (current) replaceSection(current);
    return { ok: response.ok, status: response.status, payload };
  }

  async function handleMoveSection(sectionId: string, direction: -1 | 1) {
    setActionError(null);
    const index = sections.findIndex((section) => section.id === sectionId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= sections.length) return;
    const order = sections.map((section) => section.id);
    [order[index], order[target]] = [order[target], order[index]];
    try {
      const response = await fetch(`/api/funding-opportunities/${opportunityId}/application`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sectionOrder: order }),
      });
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(
          typeof payload.error === "string" ? payload.error : "Failed to reorder sections"
        );
      }
      setSections(parseSectionRows(payload.sections));
      returnFocus(...(direction < 0 ? ["up", "down"] : ["down", "up"]).map((side) => `${sectionId}:${side}`));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to reorder sections");
    }
  }

  async function handleAddSection() {
    if (!newSectionTitle.trim()) return;
    setIsAddingSection(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/funding-opportunities/${opportunityId}/sections`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: newSectionTitle.trim(),
          guidance: newSectionGuidance.trim() || null,
          aiDraftingEnabled: newSectionAiDrafting,
        }),
      });
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Failed to add section");
      }
      const parsed = parseApplicationSectionRow(payload.section);
      if (!parsed) throw new Error("The new section could not be read. Reload the application to check it.");
      setAddedSectionId(parsed.id);
      setSections((current) => [...current, parsed]);
      setNewSectionTitle("");
      setNewSectionGuidance("");
      setNewSectionAiDrafting(true);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to add section");
    } finally {
      setIsAddingSection(false);
    }
  }

  async function handleDeleteSection(section: ApplicationSectionRow) {
    const sectionId = section.id;
    const confirmed = await confirm({
      headline: "Section removal",
      prompt: `Remove “${section.title}” from this application?`,
      consequence: "Its text is removed with it. This cannot be undone.",
      confirmLabel: "Remove this section",
    });
    if (!confirmed) return;
    setActionError(null);
    try {
      const response = await fetch(
        `/api/funding-opportunities/${opportunityId}/sections/${sectionId}`,
        { method: "DELETE" }
      );
      if (!response.ok) {
        const payload = (await response.json()) as Record<string, unknown>;
        throw new Error(
          typeof payload.error === "string" ? payload.error : "Failed to remove section"
        );
      }
      setSections((current) => current.filter((row) => row.id !== sectionId));
      keptText.discard(sectionId);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to remove section");
    }
  }

  async function handleAddAttachment() {
    if (!newAttachmentTitle.trim()) return;
    setIsAddingAttachment(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/funding-opportunities/${opportunityId}/attachments`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: newAttachmentTitle.trim(), required: newAttachmentRequired }),
      });
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(
          typeof payload.error === "string" ? payload.error : "Failed to add checklist item"
        );
      }
      const parsed = parseApplicationAttachmentRow(payload.attachment);
      if (parsed) setAttachments((current) => [...current, parsed]);
      setNewAttachmentTitle("");
      setNewAttachmentRequired(false);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to add checklist item");
    } finally {
      setIsAddingAttachment(false);
    }
  }

  async function patchAttachment(attachmentId: string, body: Record<string, unknown>) {
    setActionError(null);
    try {
      const response = await fetch(
        `/api/funding-opportunities/${opportunityId}/attachments/${attachmentId}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(
          typeof payload.error === "string" ? payload.error : "Failed to update checklist item"
        );
      }
      const parsed = parseApplicationAttachmentRow(payload.attachment);
      if (parsed) {
        setAttachments((current) =>
          current.map((attachment) => (attachment.id === parsed.id ? parsed : attachment))
        );
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Failed to update checklist item");
    }
  }

  const seededTemplate = pursuitKind === "grant" ? identifySeededTemplate(sections) : null;
  const seededCatalogKey = seededTemplate?.catalogKey ?? null;
  // Items the seeded template asks for only in some cases read "Required if applicable".
  const ifApplicableKeys = ifApplicableAttachmentKeys(seededTemplate);
  const isSs4aApplication = seededCatalogKey === "ss4a";
  const appendixProgram = evidenceAppendixProgramFor(seededCatalogKey);

  async function handleExport() {
    setIsExporting(true);
    setExportError(null);
    setExportOffenders([]);
    setExportResult(null);
    try {
      const response = await fetch(
        `/api/funding-opportunities/${opportunityId}/application/export`,
        appendixProgram
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ appendices: appendixProgram.keys.filter((key) => !deselectedAppendices.has(key)) }),
            }
          : { method: "POST" }
      );
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        if (Array.isArray(payload.offendingSections)) {
          setExportOffenders(
            (payload.offendingSections as Array<Record<string, unknown>>).map((section) => ({
              title: typeof section.title === "string" ? section.title : "Untitled section",
              flaggedSentences: Array.isArray(section.flaggedSentences)
                ? (section.flaggedSentences as FlaggedSentencePayload[])
                : [],
            }))
          );
        }
        throw new Error(
          typeof payload.error === "string" ? payload.error : "Failed to export the application"
        );
      }
      const exportRow = payload.export as { id?: unknown } | undefined;
      setExportResult({
        exportId: typeof exportRow?.id === "string" ? exportRow.id : "",
        engineDisclosure:
          typeof payload.engineDisclosure === "string" ? payload.engineDisclosure : null,
        draftStamps: Array.isArray(payload.draftStamps)
          ? payload.draftStamps.filter((stamp): stamp is string => typeof stamp === "string")
          : [],
        sha256: typeof payload.sha256 === "string" ? payload.sha256 : null,
      });
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Failed to export the application");
    } finally {
      setIsExporting(false);
    }
  }

  const isEmptyApplication = hasLoaded && !startedBlank && sections.length === 0 && attachments.length === 0;
  // Text kept for a section that is gone, for example one a teammate removed.
  // It still makes the browser ask before leaving, so it needs a place on screen.
  const removedSectionText =
    hasLoaded && !schemaPendingMessage
      ? Object.entries(keptText.drafts).filter(
          ([sectionId]) => !sections.some((section) => section.id === sectionId)
        )
      : [];
  // ATP is a California program: only an application seeded from its template shows the packet.
  const showAtpPacket = pursuitKind === "grant" && isAtpApplication(sections);

  return (
    <div className="space-y-4">
      {isLoading ? (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading application…
        </p>
      ) : null}

      {loadError ? (
        <div className="text-destructive">
          <p>{loadError}</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => void loadApplication()}>
            Retry
          </Button>
        </div>
      ) : null}

      {schemaPendingMessage ? (
        <div className="flex items-start gap-2 rounded-xl border border-[color:var(--copper)]/40 bg-[color:var(--copper)]/10 px-3 py-2.5 text-[color:var(--copper)]">
          <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{schemaPendingMessage}</p>
        </div>
      ) : null}

      {actionError ? <p className="text-destructive">{actionError}</p> : null}

      {removedSectionText.map(([sectionId, draft]) => (
        <div key={sectionId} className="space-y-2" data-testid="removed-section-text">
          <p className="font-medium text-foreground">Unsaved text for a removed section</p>
          <Textarea aria-label="Unsaved text for a removed section" readOnly rows={4} value={draft.text} />
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs text-muted-foreground">Copy what you need, then discard it.</p>
            <Button type="button" variant="ghost" size="sm" onClick={() => keptText.discard(sectionId)}>
              Discard unsaved text
            </Button>
          </div>
        </div>
      ))}

      {isEmptyApplication && !schemaPendingMessage && !canWrite ? (
        <p className="text-muted-foreground">
          {pursuitKind === "proposal"
            ? "No proposal response is set up yet."
            : "No application is set up for this opportunity yet."}
        </p>
      ) : null}

      {isEmptyApplication && !schemaPendingMessage && canWrite ? (
        <div className="space-y-3" data-testid="application-init">
          {pursuitKind === "proposal" ? (
            <p className="text-muted-foreground">
              No proposal is set up yet. Starting one adds sections for approach, team and
              qualifications, past performance, schedule and fee. AI never drafts the fee. Add
              sections to match the solicitation, which always controls.
            </p>
          ) : (
            <p className="text-muted-foreground">
              No application is set up for this opportunity yet. Start from a program&apos;s outline
              and check it against the current guidelines, or start blank and add your own sections.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {pursuitKind === "proposal" ? null : (
              <select
                aria-label="Application template"
                className="flex h-9 rounded-xl border border-input bg-background px-3 text-sm"
                value={initCatalogKey}
                onChange={(event) => setInitCatalogKey(event.target.value)}
              >
                <option value="">Blank, add your own sections</option>
                {catalogTemplateOptions.map((option) => (
                  <option key={option.key} value={option.key}>
                    {option.name}
                  </option>
                ))}
              </select>
            )}
            <Button type="button" size="sm" disabled={isInitializing} onClick={() => void handleInitialize()}>
              {isInitializing ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck2 className="h-4 w-4" />}
              {pursuitKind === "proposal" ? "Start proposal" : "Start application"}
            </Button>
          </div>
        </div>
      ) : null}

      {hasLoaded && !isEmptyApplication && !schemaPendingMessage ? (
        <>
          {latestDraftsUnavailable ? (
            <p className="text-muted-foreground">
              Stored draft history could not be loaded right now. Sections may show no working
              draft even though one exists.
            </p>
          ) : null}

          {showAtpPacket ? <AtpScoringPacketPanel key={linkedProjectId ?? "unlinked"} opportunityId={opportunityId} calendar={calendar} /> : null}
          {canWrite && isSs4aApplication ? (
            <SafetyPlanSeedPanel opportunityId={opportunityId} onApplied={loadApplication} />
          ) : null}

          <div ref={sectionList} className="space-y-2" data-testid="application-sections">
            <p className="text-label font-semibold text-foreground/70">
              Sections
            </p>
            {sections.length === 0 ? (
              <p className="text-muted-foreground">
                {canWrite ? "No sections yet. Add the first one below." : "No sections yet."}
              </p>
            ) : null}
            {sections.map((section, index) => (
              <SectionRowView
                key={section.id}
                section={section}
                index={index}
                sectionCount={sections.length}
                justAdded={addedSectionId === section.id}
                isExpanded={expandedSectionId === section.id}
                latestDraft={latestDrafts[section.id] ?? null}
                onToggle={() =>
                  setExpandedSectionId((current) => (current === section.id ? null : section.id))
                }
                onMove={(direction) => void handleMoveSection(section.id, direction)}
                onPatch={(body) => patchSection(section, body)}
                onDelete={() => void handleDeleteSection(section)}
                keptText={keptText.drafts[section.id] ?? null}
                keptOnDevice={keptText.onDevice}
                onKeepText={(draft) => keptText.keep(section.id, draft)}
                onDiscardText={(ifText) => keptText.discard(section.id, ifText)}
                onDraftStored={(draft, movedSection) => {
                  setLatestDrafts((current) => ({ ...current, [section.id]: draft }));
                  // A first draft moves the section on; the next save has to name that version.
                  if (movedSection) replaceSection(movedSection);
                }}
                opportunityId={opportunityId}
                canWrite={canWrite}
                calendar={calendar}
              />
            ))}

            {canWrite ? (
            <div className="rounded-xl border border-dashed border-border/70 px-3 py-3">
              <p className="font-semibold text-foreground">Custom section</p>
              <div className="mt-2 space-y-2">
                <Input
                  aria-label="New section title"
                  autoFocus={startedBlank && sections.length === 0}
                  placeholder="Section title (as the funder names it)"
                  value={newSectionTitle}
                  onChange={(event) => setNewSectionTitle(event.target.value)}
                />
                <Textarea
                  aria-label="New section guidance"
                  rows={2}
                  placeholder="Optional guidance: what the current call asks this section to contain."
                  value={newSectionGuidance}
                  onChange={(event) => setNewSectionGuidance(event.target.value)}
                />
                <label className="flex items-center gap-2 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={newSectionAiDrafting}
                    onChange={(event) => setNewSectionAiDrafting(event.target.checked)}
                  />
                  Allow AI drafting support (uncheck for budget, fee, or certification content:
                  those are always drafted by you)
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isAddingSection || !newSectionTitle.trim()}
                  onClick={() => void handleAddSection()}
                >
                  {isAddingSection ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  Add section
                </Button>
              </div>
            </div>
            ) : null}
          </div>

          <div className="space-y-2" data-testid="application-attachments">
            <p className="text-label font-semibold text-foreground/70">
              Attachment checklist
            </p>
            {canWrite && attachSourcesDegraded ? (
              <p className="text-muted-foreground">
                Some attachment sources could not be loaded. The pickers below may be missing
                documents or report artifacts that do exist.
              </p>
            ) : null}
            {attachments.length === 0 ? (
              <p className="text-muted-foreground">
                {canWrite ? "No checklist items yet. Add what the current call requires." : "No checklist items yet."}
              </p>
            ) : null}
            {attachments.map((attachment) => (
              <AttachmentRowView
                key={attachment.id}
                attachment={attachment}
                requirementLabel={attachmentRequirementLabel(attachment, ifApplicableKeys)}
                kbOptions={kbOptions}
                artifactOptions={artifactOptions}
                onPatch={(body) => void patchAttachment(attachment.id, body)}
                canWrite={canWrite}
                calendar={calendar}
              />
            ))}

            {canWrite ? (
            <div className="rounded-xl border border-border/70 bg-background/70 px-3 py-3" data-testid="application-export">
              <p className="font-semibold text-foreground">
                {pursuitKind === "proposal" ? "Proposal packet export" : "Application packet export"}
              </p>
              <p className="mt-1 text-muted-foreground">
                One PDF: the cover, every section, the attachment checklist, and who
                finalized each section and from what. Missing required attachments and
                unverified items in final sections stamp it DRAFT.
              </p>
              {pendingDraftStamps.length > 0 ? (
                <div className="mt-2 text-[color:var(--copper)]" data-testid="export-draft-stamps">
                  <p className="font-semibold">Export stamps</p>
                  <ul className="list-disc pl-5">
                    {pendingDraftStamps.map((stamp) => (
                      <li key={stamp}>{stamp}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {appendixProgram ? (
                <fieldset className="mt-2" data-testid="export-appendices">
                  <legend className="text-xs font-semibold text-foreground/80">Evidence appendices</legend>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {appendixProgram.keys.map((key) => (
                      <label key={key} className="flex items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={!deselectedAppendices.has(key)}
                          onChange={(event) =>
                            setDeselectedAppendices((current) => {
                              const next = new Set(current);
                              if (event.target.checked) next.delete(key);
                              else next.add(key);
                              return next;
                            })
                          }
                        />
                        {appendixProgram.titles[key]}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-left"
                disabled={isExporting}
                onClick={() => void handleExport()}
              >
                {isExporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck2 className="h-4 w-4" />}
                {pursuitKind === "proposal" ? "Export proposal packet (PDF)" : "Export application packet (PDF)"}
              </Button>
              {exportError ? (
                <div className="mt-2" data-testid="export-refusal">
                  <p className="text-destructive">{exportError}</p>
                  {exportOffenders.map((offender, index) => (
                    <div key={index} className="mt-1.5 text-xs text-muted-foreground">
                      <p className="font-semibold text-foreground/80">{offender.title}</p>
                      <ul className="mt-1 space-y-1 border-l-2 border-[color:var(--copper)]/40 pl-3">
                        {offender.flaggedSentences.map((sentence, sentenceIndex) => (
                          <li key={sentenceIndex}>
                            {stripFactCitationTokens(sentence.text)}{" "}
                            <span className="">
                              ({sentence.reason.replace(/_/g, " ")})
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : null}
              {exportResult ? (
                <div className="mt-2 space-y-1" data-testid="export-result">
                  {exportResult.draftStamps.map((stamp) => (
                    <p key={stamp} className="font-semibold text-[color:var(--copper)]">
                      Stamped {stamp}
                    </p>
                  ))}
                  {exportResult.engineDisclosure ? (
                    <p className="text-muted-foreground">{exportResult.engineDisclosure}</p>
                  ) : null}
                  {exportResult.sha256 ? (
                    <p className="break-all text-xs text-muted-foreground">SHA-256 {exportResult.sha256}</p>
                  ) : null}
                  {exportResult.exportId ? (
                    <a
                      className="font-semibold text-[color:var(--pine)] underline-offset-2 hover:underline"
                      href={`/api/funding-opportunities/${opportunityId}/application/export/${exportResult.exportId}/download`}
                    >
                      Download PDF
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>
            ) : null}

            {canWrite ? (
            <div className="rounded-xl border border-dashed border-border/70 px-3 py-3">
              <p className="font-semibold text-foreground">New checklist item</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Input
                  aria-label="New attachment title"
                  className="max-w-xs"
                  placeholder="Attachment title"
                  value={newAttachmentTitle}
                  onChange={(event) => setNewAttachmentTitle(event.target.value)}
                />
                <label className="flex items-center gap-2 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={newAttachmentRequired}
                    onChange={(event) => setNewAttachmentRequired(event.target.checked)}
                  />
                  Required
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isAddingAttachment || !newAttachmentTitle.trim()}
                  onClick={() => void handleAddAttachment()}
                >
                  {isAddingAttachment ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  Add item
                </Button>
              </div>
            </div>
            ) : null}
          </div>
        </>
      ) : null}
      {confirmDialog}
    </div>
  );
}

function SectionRowView({
  justAdded,
  section,
  index,
  sectionCount,
  isExpanded,
  latestDraft,
  onToggle,
  onMove,
  onPatch,
  onDelete,
  keptText,
  keptOnDevice,
  onKeepText,
  onDiscardText,
  onDraftStored,
  opportunityId,
  canWrite,
  calendar,
}: {
  section: ApplicationSectionRow;
  index: number;
  sectionCount: number;
  isExpanded: boolean;
  latestDraft: ApplicationSectionDraftView | null;
  justAdded: boolean;
  onToggle: () => void;
  onMove: (direction: -1 | 1) => void;
  onPatch: (
    body: Record<string, unknown>
  ) => Promise<{ ok: boolean; status: number; payload: Record<string, unknown> }>;
  onDelete: () => void;
  /** Text typed for this section and not saved yet. */
  keptText: KeptSectionText | null;
  keptOnDevice: boolean;
  onKeepText: (draft: KeptSectionText) => void;
  /** With `ifText`, discards only when the kept text still equals it. */
  onDiscardText: (ifText?: string) => void;
  onDraftStored: (draft: ApplicationSectionDraftView, movedSection: ApplicationSectionRow | null) => void;
  opportunityId: string;
  canWrite: boolean;
  calendar: WorkspaceCalendar | null;
}) {
  const unverified = section.status === "final" ? countUnverifiedItems(section.final_markdown) : null;
  return (
    <div
      className="border-t border-border/70 py-2.5 sm:rounded-xl sm:border sm:bg-background/70 sm:px-3"
      data-testid={`application-section-${section.section_key}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="min-w-0">
          <button
            type="button"
            className="flex items-center gap-2 text-left font-semibold text-foreground"
            autoFocus={justAdded}
            onClick={onToggle}
            aria-expanded={isExpanded}
          >
            {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            {section.title}
          </button>
        </h5>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge tone={SECTION_STATUS_TONES[section.status]}>
            {APPLICATION_SECTION_STATUS_LABELS[section.status]}
          </StatusBadge>
          {unverified && unverified.verify + unverified.placeholders > 0 ? (
            <StatusBadge tone="warning">{unverifiedItemsLabel(unverified)}</StatusBadge>
          ) : null}
          {keptText ? <StatusBadge tone="warning">Unsaved text</StatusBadge> : null}
          {section.source === "custom" ? <StatusBadge tone="neutral">Custom</StatusBadge> : null}
          {!section.ai_drafting_enabled ? (
            <StatusBadge tone="warning">Never AI-drafted</StatusBadge>
          ) : null}
          {canWrite ? (
            <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-focus-key={`${section.id}:up`}
            aria-label={`Move ${section.title} up`}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ArrowUp className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-focus-key={`${section.id}:down`}
            aria-label={`Move ${section.title} down`}
            disabled={index === sectionCount - 1}
            onClick={() => onMove(1)}
          >
            <ArrowDown className="h-4 w-4" />
          </Button>
            </>
          ) : null}
        </div>
      </div>
      {isExpanded ? (
        <SectionDetailView
          section={section}
          latestDraft={latestDraft}
          onPatch={onPatch}
          onDelete={onDelete}
          keptText={keptText}
          keptOnDevice={keptOnDevice}
          onKeepText={onKeepText}
          onDiscardText={onDiscardText}
          onDraftStored={onDraftStored}
          opportunityId={opportunityId}
          canWrite={canWrite}
          calendar={calendar}
        />
      ) : null}
    </div>
  );
}

function SectionDetailView({
  section,
  latestDraft,
  onPatch,
  onDelete,
  keptText,
  keptOnDevice,
  onKeepText,
  onDiscardText,
  onDraftStored,
  opportunityId,
  canWrite,
  calendar,
}: {
  section: ApplicationSectionRow;
  latestDraft: ApplicationSectionDraftView | null;
  onPatch: (
    body: Record<string, unknown>
  ) => Promise<{ ok: boolean; status: number; payload: Record<string, unknown> }>;
  onDelete: () => void;
  /** Text typed for this section and not saved yet. */
  keptText: KeptSectionText | null;
  keptOnDevice: boolean;
  onKeepText: (draft: KeptSectionText) => void;
  /** With `ifText`, discards only when the kept text still equals it. */
  onDiscardText: (ifText?: string) => void;
  onDraftStored: (draft: ApplicationSectionDraftView, movedSection: ApplicationSectionRow | null) => void;
  opportunityId: string;
  canWrite: boolean;
  calendar: WorkspaceCalendar | null;
}) {
  const [isGenerating, setIsGenerating] = useState(false);
  const [isAiOffline, setIsAiOffline] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [instructions, setInstructions] = useState("");

  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [finalizeFlagged, setFinalizeFlagged] = useState<FlaggedSentencePayload[]>([]);
  const [isFinalizing, setIsFinalizing] = useState(false);

  // The box opens on its own when unsaved text is waiting in it.
  const [showEditedFinal, setShowEditedFinal] = useState(keptText !== null);
  const [savedAsFinal, setSavedAsFinal] = useState(false);
  // Closing the box hands the keyboard to the button that is there now: the one
  // that opened it, or Reopen for review once the section is final.
  const finalBox = useInlineFormFocus<HTMLButtonElement, HTMLDivElement>(showEditedFinal && section.status !== "final");
  const reopenButton = finalBox.triggerRef;
  // Saving a draft unedited opens no box, and its button is gone once the section is final.
  useEffect(() => {
    if (savedAsFinal && section.status === "final" && document.activeElement === document.body) reopenButton.current?.focus();
  }, [savedAsFinal, section.status, reopenButton]);
  // Approved text comes before the stored draft: a reopened section starts
  // from the words that were approved. Typed text comes before both.
  const savedFinalText = section.final_markdown ?? null;
  const editedFinalText = keptText?.text ?? savedFinalText ?? latestDraft?.draft_markdown ?? "";
  const editedFromDraftId = keptText
    ? keptText.fromDraftId
    : savedFinalText === null
      ? (latestDraft?.id ?? null)
      : null;
  const savedTextChanged = keptText !== null && keptText.basis !== savedFinalText;
  const canUseLatestDraft =
    keptText === null &&
    savedFinalText !== null &&
    latestDraft !== null &&
    latestDraft.id !== section.finalized_from_draft_id;

  const [isSavingSection, setIsSavingSection] = useState(false);
  const [isEditingSection, setIsEditingSection] = useState(false);
  // What the title and guidance were when their form opened.
  const [editedFrom, setEditedFrom] = useState({ title: section.title, guidance: section.guidance });
  const [editTitle, setEditTitle] = useState(section.title);
  const [editGuidance, setEditGuidance] = useState(section.guidance ?? "");
  const sectionEdit = { title: editTitle.trim(), guidance: editGuidance.trim() || null };
  const sectionChanges = changedFields(editedFrom, sectionEdit);
  const sectionIsEdited = Object.keys(sectionChanges).length > 0;
  useLeaveWarning(sectionIsEdited || Boolean(instructions));

  const safetySeed = useMemo(() => readSafetySeedOrigin(latestDraft), [latestDraft]);
  const displayDraftHtml = useMemo(
    () =>
      latestDraft
        ? renderChapterMarkdownToHtml(stripFactCitationTokens(latestDraft.draft_markdown), 5)
        : null,
    [latestDraft]
  );

  const displayFinalHtml = useMemo(
    () =>
      section.final_markdown
        ? renderChapterMarkdownToHtml(stripFactCitationTokens(section.final_markdown), 5)
        : null,
    [section.final_markdown]
  );

  async function handleGenerateDraft() {
    setIsGenerating(true);
    setIsAiOffline(false);
    setDraftError(null);
    try {
      const response = await fetch(
        `/api/funding-opportunities/${opportunityId}/sections/${section.id}/draft`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...(latestDraft && !safetySeed ? { revisionOfDraftId: latestDraft.id } : {}),
            ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
          }),
        }
      );
      if (response.status === 503) {
        const payload = (await response.json()) as { error?: string };
        if (payload.error === "ai_offline") {
          setIsAiOffline(true);
          return;
        }
        throw new Error(payload.error || "Drafting is unavailable right now");
      }
      const payload = (await response.json()) as {
        error?: string;
        message?: string;
        draft?: unknown;
        section?: unknown;
      };
      if (!response.ok) {
        throw new Error(payload.message || payload.error || "Failed to draft this section");
      }
      const parsed = parseDraftView(payload.draft);
      if (!parsed) throw new Error("The stored draft came back malformed");
      onDraftStored(parsed, parseApplicationSectionRow(payload.section));
      setInstructions("");
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : "Failed to draft this section");
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleStatusMove(status: ApplicationSectionStatus) {
    setFinalizeError(null);
    setSavedAsFinal(false);
    setFinalizeFlagged([]);
    try {
      const result = await onPatch({ status });
      if (!result.ok) {
        setFinalizeError(
          typeof result.payload.error === "string" ? result.payload.error : "Failed to update status"
        );
      }
    } catch {
      setFinalizeError(SAVE_NOT_CONFIRMED_MESSAGE);
    }
  }

  /** `sentText` is the text in the box, when that is what is being saved. */
  async function finalize(body: Record<string, unknown>, sentText?: string) {
    setIsFinalizing(true);
    setSavedAsFinal(false);
    setFinalizeError(null);
    setFinalizeFlagged([]);
    try {
      const result = await onPatch({ status: "final", ...body });
      if (!result.ok) {
        // The saved text is now on screen. Text that was only in the box stays beside it.
        if (result.status === 409 && sentText !== undefined) {
          onKeepText(keptText ?? { text: sentText, basis: savedFinalText, fromDraftId: editedFromDraftId });
        }
        setFinalizeError(typeof result.payload.error === "string" ? result.payload.error : "Failed to finalize");
        if (Array.isArray(result.payload.flaggedSentences)) {
          setFinalizeFlagged(result.payload.flaggedSentences as FlaggedSentencePayload[]);
        }
        return;
      }
      setSavedAsFinal(true);
      if (sentText !== undefined) {
        // Only the text that was sent is saved. Anything typed since stays kept.
        onDiscardText(sentText);
        setShowEditedFinal(false);
      }
    } catch {
      // A dropped connection or an error page with no readable reply. The typed text stays.
      setFinalizeError(SAVE_NOT_CONFIRMED_MESSAGE);
    } finally {
      setIsFinalizing(false);
    }
  }

  function toggleSectionEdit() {
    // Words typed and not saved yet stay. Otherwise the form opens on what is saved now.
    if (!isEditingSection && !sectionIsEdited) {
      setEditedFrom({ title: section.title, guidance: section.guidance });
      setEditTitle(section.title);
      setEditGuidance(section.guidance ?? "");
    }
    setIsEditingSection((current) => !current);
  }

  async function handleSaveSectionEdit() {
    if (!sectionEdit.title) return;
    if (sectionIsEdited) {
      setIsSavingSection(true);
      const result = await onPatch(sectionChanges).finally(() => setIsSavingSection(false));
      if (!result.ok) return;
      setEditedFrom(sectionEdit);
    }
    setIsEditingSection(false);
  }

  return (
    <div className="mt-3 space-y-3 border-t border-border/60 pt-3">
      {section.guidance ? (
        <p className="text-muted-foreground">
          <span className="font-semibold text-foreground/80">Guidance:</span> {section.guidance}
        </p>
      ) : null}

      {section.final_markdown ? (
        <div className="space-y-1.5">
          <p className="text-label font-semibold text-foreground/70">
            {section.status === "final" ? "Final text" : "Previously approved text"}
          </p>
          <div
            className="chapter-markdown leading-7 sm:rounded-xl sm:border sm:border-border/70 sm:bg-background sm:px-4 sm:py-3 text-foreground/90"
            dangerouslySetInnerHTML={{ __html: displayFinalHtml ?? "" }}
          />
        </div>
      ) : null}

      {!section.ai_drafting_enabled ? (
        <p className="text-muted-foreground" data-testid="never-ai-note">{NEVER_AI_NOTE}</p>
      ) : null}
      {safetySeed ? (
        <div className="space-y-2" data-testid="safety-seed-working-draft">
          <p className="font-semibold">Safety plan draft (no AI) · {formatWorkspaceRecordTime(latestDraft!.created_at, calendar)} · review before use</p>
          <p>{SAFETY_SEED_NOTE}</p>
          <pre className="whitespace-pre-wrap break-words sm:rounded-xl sm:border sm:p-3">{latestDraft!.draft_markdown}</pre>
        </div>
      ) : null}
      {section.ai_drafting_enabled ? (
        <div className="space-y-2" data-testid="section-draft-panel">
          {latestDraft && !safetySeed ? (
            <div className="space-y-2">
              <p className="text-label font-semibold text-foreground/70">
                AI draft{latestDraft.model ? ` · ${latestDraft.model}` : ""} ·{" "}
                {formatWorkspaceRecordTime(latestDraft.created_at, calendar)}. Review before use
              </p>
              <NarrativeGroundingSummaryLine
                groundingJson={latestDraft.grounding_json}
                groundedCount={latestDraft.grounded_sentence_count ?? null}
                totalCount={latestDraft.total_sentence_count ?? null}
              />
              <div
                className="chapter-markdown leading-7 sm:rounded-xl sm:border sm:border-border/70 sm:bg-background sm:px-4 sm:py-3 text-foreground/90"
                dangerouslySetInnerHTML={{ __html: displayDraftHtml ?? "" }}
              />
            </div>
          ) : (
            <p className="text-muted-foreground">
              {safetySeed ? "You can also ask AI for a separate draft. " : "No draft yet. "}
              {canWrite
                ? "AI drafts use only facts from this workspace, and each sentence is checked."
                : null}
            </p>
          )}

          {canWrite ? (
            <>
          <Textarea
            aria-label={`Revision instructions for ${section.title}`}
            rows={2}
            placeholder={
              latestDraft
                ? "Revision instructions: tone or emphasis only; revisions can restyle prose but can never add unverified claims."
                : "Optional drafting instructions: tone or emphasis only."
            }
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
          />

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isGenerating}
              onClick={() => void handleGenerateDraft()}
            >
              {isGenerating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : latestDraft ? (
                <RefreshCw className="h-4 w-4" />
              ) : (
                <PenLine className="h-4 w-4" />
              )}
              {latestDraft && !safetySeed ? "Revise draft" : "Draft with AI"}
            </Button>
          </div>
            </>
          ) : null}

          {isAiOffline ? (
            <div className="flex items-start gap-2 rounded-xl border border-[color:var(--copper)]/40 bg-[color:var(--copper)]/10 px-3 py-2.5 text-[color:var(--copper)]">
              <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                AI drafting is offline: no Anthropic API key is configured for this deployment.
                Stored drafts remain available; write and finalize your own text below.
              </p>
            </div>
          ) : null}
          {draftError ? <p className="text-destructive">{draftError}</p> : null}
        </div>
      ) : null}

      {canWrite ? (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {section.status !== "final" && section.status !== "operator_review" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleStatusMove("operator_review")}
            >
              Send to staff review
            </Button>
          ) : null}
          {section.status === "operator_review" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleStatusMove("drafting")}
            >
              Back to drafting
            </Button>
          ) : null}
          {section.status === "final" ? (
            <Button
              ref={finalBox.triggerRef}
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleStatusMove("operator_review")}
            >
              Reopen for review
            </Button>
          ) : null}
          {section.status !== "final" && latestDraft && (section.ai_drafting_enabled || safetySeed) ? (
            <Button
              type="button"
              size="sm"
              disabled={isFinalizing}
              onClick={() => void finalize({ finalizedFromDraftId: latestDraft.id })}
            >
              {isFinalizing ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileCheck2 className="h-4 w-4" />}
              {safetySeed ? "Save safety draft as final" : "Save AI draft as final"}
            </Button>
          ) : null}
          {savedAsFinal && section.status === "final" ? (
            <p role="status" className="text-xs text-muted-foreground">Saved as final.</p>
          ) : null}
          {section.status !== "final" ? (
            <Button
              ref={finalBox.triggerRef}
              type="button"
              variant="outline"
              size="sm"
              aria-expanded={showEditedFinal}
              onClick={() => setShowEditedFinal((current) => !current)}
            >
              {showEditedFinal ? "Hide text box" : "Write final text"}
            </Button>
          ) : null}
        </div>

        {section.status !== "final" && latestDraft && (section.ai_drafting_enabled || safetySeed) ? (
          <p className="text-xs text-muted-foreground">
            {safetySeed
              ? "Staff must review this draft. Its source notes stay in the export."
              : "An AI draft can be saved unedited only when every sentence matches a workspace fact and its numbers agree. Sentences that do not are listed here."}
          </p>
        ) : null}

        {finalizeError ? (
          <div data-testid="finalize-refusal">
            <p className="text-destructive">{finalizeError}</p>
            {finalizeFlagged.length > 0 ? (
              <ul className="mt-2 space-y-1.5 border-l-2 border-[color:var(--copper)]/40 pl-3 text-xs text-muted-foreground">
                {finalizeFlagged.map((sentence, index) => (
                  <li key={index}>
                    <span className="text-foreground/80">
                      {stripFactCitationTokens(sentence.text)}
                    </span>{" "}
                    <span className="">({sentence.reason.replace(/_/g, " ")})</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {showEditedFinal && section.status !== "final" ? (
          <div ref={finalBox.formRef} className="space-y-2">
            <Textarea
              aria-label={`Final text for ${section.title}`}
              rows={6}
              value={editedFinalText}
              // The text being saved is the text that was sent. Typing waits for the reply.
              readOnly={isFinalizing}
              onChange={(event) =>
                onKeepText({
                  text: event.target.value,
                  basis: keptText ? keptText.basis : savedFinalText,
                  fromDraftId: editedFromDraftId,
                })
              }
            />
            {keptText ? (
              <p className="text-xs text-muted-foreground" role="status">
                {keptOnDevice ? "Unsaved text kept in this tab." : "Unsaved text. It will be lost if you leave this page."}
                {savedTextChanged ? " The saved text changed after you typed this. Check it above before you save." : null}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                disabled={isFinalizing || !editedFinalText.trim()}
                onClick={() =>
                  void finalize(
                    {
                      finalMarkdown: editedFinalText,
                      // Text that started from the approved words keeps the provenance the
                      // server already holds; only text that started from a draft names it.
                      ...(editedFromDraftId ? { finalizedFromDraftId: editedFromDraftId } : {}),
                    },
                    editedFinalText
                  )
                }
              >
                {isFinalizing ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Save as final
              </Button>
              {canUseLatestDraft && latestDraft ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isFinalizing}
                  onClick={() =>
                    onKeepText({
                      text: latestDraft.draft_markdown,
                      basis: savedFinalText,
                      fromDraftId: latestDraft.id,
                    })
                  }
                >
                  Use the latest draft
                </Button>
              ) : null}
              {keptText ? (
                <Button type="button" variant="ghost" size="sm" disabled={isFinalizing} onClick={() => onDiscardText()}>
                  Discard unsaved text
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              OpenPlan does not fact-check text you edit. You are responsible for it.
            </p>
          </div>
        ) : null}
      </div>
      ) : null}

      {keptText && (!canWrite || section.status === "final") ? (
        // Typed before the access changed, or before somebody else finalized the section.
        <div className="space-y-2">
          <p role="status">
            {canWrite
              ? "Unsaved text is waiting. Reopen for review to keep working on it."
              : "Unsaved text. Your access is now read-only, so it cannot be saved."}
          </p>
          <Textarea aria-label={`Unsaved text for ${section.title}`} rows={6} value={keptText.text} readOnly />
          <Button type="button" variant="ghost" size="sm" onClick={() => onDiscardText()}>
            Discard unsaved text
          </Button>
        </div>
      ) : null}

      {canWrite ? (
      <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
        <Button type="button" variant="ghost" size="sm" onClick={toggleSectionEdit}>
          Edit section
        </Button>
        {section.source === "custom" ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Remove ${section.title}`}
            onClick={onDelete}
          >
            <Trash2 className="h-4 w-4" />
            Remove section
          </Button>
        ) : null}
      </div>
      ) : null}

      {isEditingSection ? (
        <div className="space-y-2">
          <Input
            aria-label={`Title for ${section.title}`}
            value={editTitle}
            disabled={isSavingSection}
            onChange={(event) => setEditTitle(event.target.value)}
          />
          <Textarea
            aria-label={`Guidance for ${section.title}`}
            rows={2}
            value={editGuidance}
            disabled={isSavingSection}
            onChange={(event) => setEditGuidance(event.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isSavingSection || !editTitle.trim()}
            onClick={() => void handleSaveSectionEdit()}
          >
            {isSavingSection ? "Saving…" : "Save section"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function AttachmentRowView({
  attachment,
  requirementLabel,
  kbOptions,
  artifactOptions,
  onPatch,
  canWrite,
  calendar,
}: {
  attachment: ApplicationAttachmentRow;
  /** "Required", "Required if applicable" or "Optional". */
  requirementLabel: string;
  kbOptions: KnowledgeBaseAttachOption[];
  artifactOptions: ReportArtifactAttachOption[];
  onPatch: (body: Record<string, unknown>) => void;
  canWrite: boolean;
  calendar: WorkspaceCalendar | null;
}) {
  const [selectedKbId, setSelectedKbId] = useState("");
  const [selectedArtifactId, setSelectedArtifactId] = useState("");
  const [noteText, setNoteText] = useState(attachment.note ?? "");
  useLeaveWarning(!sameAnswer(noteText, attachment.note));

  return (
    <div
      className="rounded-xl border border-border/70 bg-background/70 px-3 py-2.5"
      data-testid={`application-attachment-${attachment.attachment_key}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-foreground">{attachment.title}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge tone={attachment.required ? "warning" : "neutral"}>
            {requirementLabel}
          </StatusBadge>
          <StatusBadge tone={ATTACHMENT_STATUS_TONES[attachment.status]}>
            {APPLICATION_ATTACHMENT_STATUS_LABELS[attachment.status]}
          </StatusBadge>
        </div>
      </div>

      {attachment.guidance ? <p className="mt-1 text-muted-foreground">{attachment.guidance}</p> : null}

      {canWrite ? (
        <>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select
          aria-label={`Status for ${attachment.title}`}
          className="flex h-9 rounded-xl border border-input bg-background px-3 text-sm"
          value={attachment.status}
          onChange={(event) => onPatch({ status: event.target.value })}
        >
          {(Object.keys(APPLICATION_ATTACHMENT_STATUS_LABELS) as ApplicationAttachmentStatus[]).map((status) => (
            <option key={status} value={status}>
              {APPLICATION_ATTACHMENT_STATUS_LABELS[status]}
            </option>
          ))}
        </select>

        <Input
          aria-label={`Note for ${attachment.title}`}
          className="max-w-xs"
          placeholder="Note"
          value={noteText}
          onChange={(event) => setNoteText(event.target.value)}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onPatch({ note: noteText.trim() || null })}
        >
          Save note
        </Button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select
          aria-label={`Attach Knowledge Base document to ${attachment.title}`}
          className="flex h-9 max-w-56 rounded-xl border border-input bg-background px-3 text-sm"
          value={selectedKbId}
          onChange={(event) => setSelectedKbId(event.target.value)}
        >
          <option value="">
            {kbOptions.length === 0 ? "No Knowledge Base documents" : "Knowledge Base document…"}
          </option>
          {kbOptions.map((option) => (
            <option key={option.id} value={option.id}>
              {option.title}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!selectedKbId}
          onClick={() => {
            onPatch({ kbDocumentId: selectedKbId });
            setSelectedKbId("");
          }}
        >
          Attach document
        </Button>

        <select
          aria-label={`Attach report artifact to ${attachment.title}`}
          className="flex h-9 max-w-56 rounded-xl border border-input bg-background px-3 text-sm"
          value={selectedArtifactId}
          onChange={(event) => setSelectedArtifactId(event.target.value)}
        >
          <option value="">
            {artifactOptions.length === 0 ? "No report artifacts" : "Report artifact…"}
          </option>
          {artifactOptions.map((option) => (
            <option key={option.id} value={option.id}>
              {option.reportTitle}
              {option.artifactKind ? ` · ${option.artifactKind.toUpperCase()}` : ""}
              {option.generatedAt ? ` · ${formatWorkspaceRecordTime(option.generatedAt, calendar)}` : ""}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!selectedArtifactId}
          onClick={() => {
            onPatch({ reportArtifactId: selectedArtifactId });
            setSelectedArtifactId("");
          }}
        >
          Attach report artifact
        </Button>
      </div>
        </>
      ) : attachment.note ? (
        <p className="mt-2">{attachment.note}</p>
      ) : null}

      {attachment.kb_document_id || attachment.report_artifact_id ? (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {attachment.kb_document_id ? (
            <>
              <span>
                Fulfilled by Knowledge Base document{" "}
                {kbOptions.find((option) => option.id === attachment.kb_document_id)?.title ??
                  attachment.kb_document_id}
              </span>
              {canWrite ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onPatch({ kbDocumentId: null })}
              >
                Detach document
              </Button>
              ) : null}
            </>
          ) : null}
          {attachment.report_artifact_id ? (
            <>
              <span>
                Fulfilled by report artifact{" "}
                {artifactOptions.find((option) => option.id === attachment.report_artifact_id)
                  ?.reportTitle ?? attachment.report_artifact_id}
              </span>
              {canWrite ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onPatch({ reportArtifactId: null })}
              >
                Detach artifact
              </Button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
