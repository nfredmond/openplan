/**
 * THE REVIEW SCREEN — everything a machine copied out of a plan document, each
 * proposal beside the page and the words it came from, waiting for a person.
 *
 * This is the human half of the transcription lane, and it is the half that
 * makes the other half legitimate. Nothing here writes: acceptance runs the
 * plan's own write routes from the card, and the only write this screen owns is
 * setting a passage aside.
 *
 * WHAT THIS PAGE IS CAREFUL ABOUT:
 *
 * 1. IT SAYS WHAT WAS DROPPED. Each reading states "41 proposed; 6 dropped
 *    because their figures were not in the text they cited" rather than showing
 *    35 and looking clean. A discard is the verifier working, and a review
 *    screen that hid them would be reporting a better reading than happened.
 *
 * 2. IT COMPARES AGAINST THE PLAN, IN CODE. The extraction run is blind to
 *    OpenPlan's own rows on purpose — a model shown the ledger can copy it back
 *    and hand it in wearing a page citation. The novelty judgement is made here
 *    instead, deterministically (`lib/rtp/extraction/reconcile.ts`), and the
 *    conflict case is the highest-value moment in the whole feature: the figure
 *    this plan records and the figure the adopted document prints, side by
 *    side, with the page and the sentence under them.
 *
 * 3. A FAILED READ IS NOT AN EMPTY QUEUE. Every read below is classified and
 *    disclosed by name. "Nothing is waiting for review" is a claim about this
 *    plan, and a broken query may not make it.
 *
 * 4. IT NEVER SHOWS A SCORE. No confidence, no certainty, no percentage
 *    anywhere. What a reviewer gets is the value, the page, and the document's
 *    own words — the three things they can actually check.
 */
import Link from "next/link";
import { offerRecordWorkspaceSwitch } from "@/components/workspaces/linked-record-workspace";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, BookOpenCheck, ScrollText } from "lucide-react";

import { readPlanProjectLinks } from "@/lib/rtp/plan-reads";
import { readEveryPageAsResult } from "@/lib/supabase/paged-read";
import { createClient } from "@/lib/supabase/server";
import { loadCurrentWorkspaceMembership } from "@/lib/workspaces/current";
import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";
import { WorkspaceMembershipRequired } from "@/components/workspaces/workspace-membership-required";
import { WorkspaceTimeZoneNote } from "@/components/workspaces/workspace-time-zone-note";
import { formatWorkspaceTime, loadWorkspaceCalendar, verifiedCalendar } from "@/lib/time/workspace-calendar";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import { ReadFailureLog } from "@/lib/ui/read-failures";
import {
  loadRtpFinancialElement,
  type RtpFinancialElementSupabaseLike,
} from "@/lib/rtp/financial-element-queries";
import {
  describeUnreadableDocument,
  documentCanBeOcred,
  isKbOcrWorkerConfigured,
} from "@/lib/knowledge-base/ocr-availability";
import {
  reconcileExtractionCandidate,
  rollUpReconciliations,
  type RtpCycleRecordedState,
} from "@/lib/rtp/extraction/reconcile";
import {
  describeCycleBasisBlastRadius,
  describeReconciliationRollup,
  describeRunOutcome,
} from "@/lib/rtp/extraction/display";
import {
  ExtractionCandidateCard,
  type ExtractionCandidateView,
} from "@/components/rtp/extraction-candidate-card";
import {
  ExtractionRunLauncher,
  type ExtractionSourceDocument,
} from "./_components/extraction-run-launcher";
import { ManualSourceIntake } from "./_components/manual-source-intake";
import { MAX_READING_HISTORY_PAGE, PENDING_REVIEW_PAGE_SIZE, READING_HISTORY_PAGE_SIZE, pendingReviewAfterFilter, readReviewPagination, reviewPageHref, type ReviewSearch } from "@/lib/rtp/extraction/review-pagination";
import { isUuid } from "@/lib/uuid";

type RouteContext = { params: Promise<{ rtpCycleId: string }>; searchParams?: Promise<ReviewSearch> };

const RUN_COLUMNS =
  "id, kb_document_id, model, source_method, document_extraction_id, original_checksum, extraction_content_sha256, extraction_source, status, candidate_count, discarded_count, failure_reason, created_at, kb_documents(id, title)";

const CANDIDATE_COLUMNS =
  "id, run_id, target_kind, proposed_json, source_page, source_quote, status, created_at";

const DOCUMENT_COLUMNS = "id, title, status, source_kind, extraction_source, extraction_error";

type RunRow = {
  id: string;
  kb_document_id: string | null;
  model: string | null;
  source_method: string | null;
  document_extraction_id: string | null;
  original_checksum: string | null;
  extraction_content_sha256: string | null;
  extraction_source: string | null;
  status: string;
  candidate_count: number | null;
  discarded_count: number | null;
  failure_reason: string | null;
  created_at: string;
  kb_documents: { id: string; title: string | null } | Array<{ id: string; title: string | null }> | null;
};

type CandidateRow = {
  id: string;
  run_id: string | null;
  target_kind: string;
  proposed_json: unknown;
  source_page: number | null;
  source_quote: string | null;
  status: string;
  created_at: string;
};

type LinkRow = {
  id: string;
  project_id: string;
  horizon_band_id: string | null;
  portfolio_role: string | null;
  estimated_cost: number | string | null;
  cost_basis_year: number | null;
  projects: { id: string; name: string } | Array<{ id: string; name: string }> | null;
};

type DocumentRow = {
  id: string;
  title: string | null;
  status: string;
  source_kind: string;
  extraction_source: string | null;
  extraction_error: string | null;
};

function firstOf<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? value[0] ?? null : value;
}

const TARGET_KIND_HEADINGS: Record<string, string> = {
  financial_line: "Revenue and cost lines",
  performance_measure: "Performance measures",
  horizon_band: "Planning periods",
  programmed_project: "Programmed project costs",
  cycle_financial_basis: "The plan's dollar year",
  chapter_block: "Policy and goal text",
};

/**
 * Why a document in the library cannot be transcribed from, in the words the
 * planner who uploaded it needs — naming OCR where OCR is the answer, and
 * naming whether this deployment has it.
 *
 * `null` means the document CAN be read. The same three conditions the run
 * route enforces, stated here before the click rather than as a 409 after it.
 */
function unreadableReason(document: DocumentRow, workerConfigured: boolean): string | null {
  if (document.status === "ready") {
    if (document.extraction_source === "text_layer" || document.extraction_source === "ocr") {
      return null;
    }
    return "its text did not come from pages, so nothing in it could be cited to a page";
  }
  if (documentCanBeOcred(document)) {
    return describeUnreadableDocument(document.extraction_error, workerConfigured);
  }
  const byStatus: Record<string, string> = {
    pending: "it is still queued to be read",
    extracting: "it is being read right now",
    failed: `it could not be read: ${document.extraction_error?.trim() || "the reason was not recorded"}`,
    stored: "it was kept for download only, so it has no pages to quote",
    archived: "it has been archived",
  };
  return byStatus[document.status] ?? `it is not ready to be read (status: ${document.status})`;
}

export default async function RtpExtractionReviewPage({ params, searchParams }: RouteContext) {
  const { rtpCycleId } = await params;
  if (!isUuid(rtpCycleId)) notFound();
  const pagination = readReviewPagination((await searchParams) ?? {});
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/sign-in");
  }

  const { membership } = await loadCurrentWorkspaceMembership(supabase, user.id);
  if (!membership) {
    return (
      <WorkspaceMembershipRequired
        moduleLabel="RTP"
        title="Workspace membership required"
        description="An RTP cycle belongs to the workspace preparing it. You are signed in, but no workspace membership was found for this account."
      />
    );
  }

  const cycleResult = await supabase
    .from("rtp_cycles")
    .select("id, workspace_id, title, financial_basis_year")
    .eq("id", rtpCycleId)
    .eq("workspace_id", membership.workspace_id)
    .maybeSingle();

  // A FAILED READ IS NOT A MISSING CYCLE. Answering 404 over a broken query
  // tells a planner their plan is gone.
  if (cycleResult.error) {
    return (
      <section className="module-page">
        <div className="mx-auto w-full max-w-2xl px-2 py-10">
          <StateBlock
            tone="danger"
            title="Plan record unavailable"
            description={`The query for this plan did not complete: ${
              cycleResult.error.message ?? "no reason was returned"
            }. That is not the same as the plan not existing.`}
          />
          <div className="mt-4">
            <Link href="/rtp" className="module-inline-action w-fit">
              <ArrowLeft className="h-4 w-4" />
              Back to regional plans
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const cycle = cycleResult.data as {
    id: string;
    workspace_id: string;
    title: string;
    financial_basis_year: number | null;
  } | null;
  if (!cycle) return offerRecordWorkspaceSwitch("rtp_cycles", rtpCycleId, user.id, membership.workspace_id);

  const canWrite = canAccessWorkspaceAction("plans.write", membership.role);
  const reads = new ReadFailureLog();

  let pendingQuery = supabase.from("rtp_extraction_candidates")
    .select(CANDIDATE_COLUMNS, { count: "exact" })
    .eq("rtp_cycle_id", cycle.id)
    .eq("workspace_id", membership.workspace_id)
    .eq("status", "pending")
    .neq("target_kind", "chapter_block")
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (pagination.cursor) pendingQuery = pendingQuery.or(pendingReviewAfterFilter(pagination.cursor));
  const historyOffset = (pagination.historyPage - 1) * READING_HISTORY_PAGE_SIZE;
  const [historyResult, candidatesResult, chapterCountResult, linksResult, projectsResult, documentsResult, loadedCalendar] = await Promise.all([
    pagination.invalidHistory ? { data: null, count: null, error: { message: "Invalid reading-history page" } } :
    supabase
      .from("rtp_extraction_runs")
      .select(RUN_COLUMNS, { count: "exact" })
      .eq("rtp_cycle_id", cycle.id)
      .eq("workspace_id", membership.workspace_id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(historyOffset, historyOffset + READING_HISTORY_PAGE_SIZE),
    pagination.invalidCursor ? { data: null, count: null, error: { message: "Invalid pending-review cursor" } } :
      pendingQuery.limit(PENDING_REVIEW_PAGE_SIZE + 1),
    supabase
      .from("rtp_extraction_candidates")
      .select("id", { count: "exact", head: true })
      .eq("rtp_cycle_id", cycle.id)
      .eq("workspace_id", membership.workspace_id)
      .eq("status", "pending")
      .eq("target_kind", "chapter_block"),
    readPlanProjectLinks<LinkRow>(
      supabase,
      [cycle.id],
      "id, project_id, horizon_band_id, portfolio_role, estimated_cost, cost_basis_year, projects(id, name)"
    ),
    readEveryPageAsResult<{ id: string; name: string }>(
      (from, to) =>
        supabase
          .from("projects")
          .select("id, name")
          .eq("workspace_id", membership.workspace_id)
          .order("name", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      "this workspace has more projects than could be read"
    ),
    supabase
      .from("kb_documents")
      .select(DOCUMENT_COLUMNS)
      .eq("workspace_id", membership.workspace_id)
      .order("created_at", { ascending: false })
      .limit(100),
    loadWorkspaceCalendar(supabase, membership.workspace_id),
  ]);
  const calendar = verifiedCalendar(loadedCalendar);

  const historyFailed = reads.check("the readings of documents for this plan", historyResult);
  const candidatesFailed = reads.check("what was copied out of those documents", candidatesResult);
  const chapterCountFailed = reads.check("the count of copied chapter blocks", chapterCountResult);
  const candidateRows = candidatesFailed ? [] : (candidatesResult.data ?? []) as CandidateRow[];
  const pendingCount = candidatesResult.count;
  const candidatePageIncomplete = !candidatesFailed && (pendingCount === null || !Number.isSafeInteger(pendingCount)
    || pendingCount < 0 || candidateRows.length !== Math.min(pendingCount, PENDING_REVIEW_PAGE_SIZE + 1));
  const candidates = candidateRows.slice(0, PENDING_REVIEW_PAGE_SIZE);
  const hasMorePending = !candidatesFailed && !candidatePageIncomplete && candidateRows.length > PENDING_REVIEW_PAGE_SIZE;
  const runIds = [...new Set(candidates.flatMap((candidate) => candidate.run_id ? [candidate.run_id] : []))];
  const runsResult = runIds.length ? await supabase.from("rtp_extraction_runs")
    .select(RUN_COLUMNS)
    .eq("rtp_cycle_id", cycle.id)
    .eq("workspace_id", membership.workspace_id)
    .in("id", runIds)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(PENDING_REVIEW_PAGE_SIZE) : { data: [], error: null };
  const runsFailed = reads.check("the source readings for this proposal page", runsResult);
  reads.check("the projects in this plan", linksResult);
  reads.check("this workspace's projects", projectsResult);
  const documentsFailed = reads.check("this workspace's document library", documentsResult);

  const financial = await loadRtpFinancialElement(
    supabase as unknown as RtpFinancialElementSupabaseLike,
    cycle.id
  );
  reads.check("the funding periods of this plan", financial.results.bands);
  reads.check("the revenue and cost lines of this plan", financial.results.lines);
  reads.check("the performance measures of this plan", financial.results.measures);

  const links = linksResult.data ?? [];

  // WHAT THIS PLAN ALREADY RECORDS. Reconciliation compares against this and
  // nothing else — no model call, no similarity, no guess.
  const recorded: RtpCycleRecordedState = {
    lines: financial.lines.map((line) => ({
      id: line.id,
      horizonBandId: line.horizonBandId,
      entryKind: line.entryKind,
      sourceName: line.sourceName,
      amount: line.amount,
      amountBasisYear: line.amountBasisYear,
    })),
    measures: financial.measures.map((measure) => ({
      id: measure.id,
      measureKey: measure.measureKey,
      label: measure.label,
      unit: measure.unit,
      baselineValue: measure.baselineValue,
      baselineYear: measure.baselineYear,
      targetValue: measure.targetValue,
      targetYear: measure.targetYear,
      dataSource: measure.dataSource,
    })),
    bands: financial.bands.map((band) => ({
      id: band.id,
      label: band.label,
      startYear: band.startYear,
      endYear: band.endYear,
      escalationTargetYear: band.escalationTargetYear,
      costEstimateBasis: band.costEstimateBasis,
    })),
    programmedProjects: links.map((link) => ({
      id: link.id,
      projectId: link.project_id,
      projectName: firstOf(link.projects)?.name ?? null,
      horizonBandId: link.horizon_band_id,
      portfolioRole: link.portfolio_role,
      estimatedCost: link.estimated_cost,
      costBasisYear: link.cost_basis_year,
    })),
    cycle: { id: cycle.id, financialBasisYear: cycle.financial_basis_year },
  };

  const runs = (runsResult.data ?? []) as unknown as RunRow[];
  const historyRows = (historyResult.data ?? []) as unknown as RunRow[];
  const historyRuns = historyRows.slice(0, READING_HISTORY_PAGE_SIZE);
  const historyCount = historyResult.count;
  const historyIncomplete = !historyFailed && (historyCount === null || !Number.isSafeInteger(historyCount)
    || historyCount < 0 || historyRows.length !== Math.min(Math.max(historyCount - historyOffset, 0), READING_HISTORY_PAGE_SIZE + 1));
  const historyUnavailable = historyFailed || historyIncomplete;
  const hasMoreHistory = !historyUnavailable && historyRows.length > READING_HISTORY_PAGE_SIZE;
  const runIdSet = new Set(runs.map((run) => run.id));
  const incompleteSources = candidates.some((candidate) => !candidate.run_id || !runIdSet.has(candidate.run_id)
    || typeof candidate.source_page !== "number" || typeof candidate.source_quote !== "string");
  const queueUnavailable = candidatesFailed || candidatePageIncomplete || runsFailed || incompleteSources;

  /*
    CHAPTER BLOCKS ARE REVIEWED SOMEWHERE ELSE (Lane 6 seam, 2026-08-11).

    Verbatim policy and goal text does not go into an RTP table and has no write
    route to accept it through: it is placed into a chapter's staging queue on
    `/rtp/<id>/extraction/chapters`, where the reviewer also picks the chapter.
    Leaving those cards here would offer a "Save into the plan" button whose only
    possible answer is a refusal. They are counted and linked instead.
  */
  const chapterBlocksWaiting = chapterCountFailed ? null : chapterCountResult.count ?? null;

  const pending = queueUnavailable ? [] : candidates.filter(
    (candidate) =>
      candidate.status === "pending" &&
      candidate.target_kind !== "chapter_block" &&
      typeof candidate.source_page === "number" &&
      typeof candidate.source_quote === "string"
  );

  const reconciliationById = new Map(
    pending.map((candidate) => [
      candidate.id,
      reconcileExtractionCandidate(
        { targetKind: candidate.target_kind, proposedJson: candidate.proposed_json },
        recorded
      ),
    ])
  );

  const rollup = rollUpReconciliations([...reconciliationById.values()]);

  const bandOptions = financial.bands.map((band) => ({
    id: band.id,
    label: band.label,
    startYear: band.startYear,
    endYear: band.endYear,
  }));
  const projectOptions = (projectsResult.data ?? []).map(
    (project) => ({ id: project.id, name: project.name })
  );

  const workerConfigured = isKbOcrWorkerConfigured();
  const sourceDocuments: ExtractionSourceDocument[] = documentsFailed
    ? []
    : ((documentsResult.data ?? []) as DocumentRow[]).map((document) => ({
        id: document.id,
        title: document.title?.trim() || "Untitled document",
        unreadableReason: unreadableReason(document, workerConfigured),
      }));

  const documentTitleByRunId = new Map(
    runs.map((run) => [run.id, firstOf(run.kb_documents)?.title?.trim() || "a document in this library"])
  );
  const documentIdByRunId = new Map(
    runs.map((run) => [run.id, firstOf(run.kb_documents)?.id ?? run.kb_document_id ?? null])
  );

  const candidatesByRun = new Map<string, CandidateRow[]>();
  for (const candidate of candidates) {
    const key = candidate.run_id ?? "__no_run__";
    const list = candidatesByRun.get(key) ?? [];
    list.push(candidate);
    candidatesByRun.set(key, list);
  }

  return (
    <section className="module-page">
      <div className="space-y-6">
        <div>
          <Link href={`/rtp/${cycle.id}`} className="module-inline-action w-fit">
            <ArrowLeft className="h-4 w-4" />
            Back to {cycle.title}
          </Link>
        </div>

        <article className="module-section-surface">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h1 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Source document review</h1>
              <p className="module-section-description">
                OpenPlan reads an adopted plan and copies out what it finds, with the page and the
                document&apos;s own words. Nothing reaches this plan until you save it here, and what
                you save goes through the same checks as a figure you type.
              </p>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.6rem] border border-border/70 bg-muted/40 text-muted-foreground">
              <ScrollText className="h-5 w-5" />
            </span>
          </div>

          {reads.any ? (
            <StateBlock
              tone="danger"
              title="Partial review data unavailable"
              description={`${reads.describe()} What is missing below is not a finding. Do not treat this page as a complete picture of what has been copied out of your documents.`}
            />
          ) : null}

          <WorkspaceTimeZoneNote
            calendar={calendar}
            canSet={canAccessWorkspaceAction("workspace.configure", membership.role)}
          />

          <div className="mt-4">
            <ManualSourceIntake rtpCycleId={cycle.id} actorId={user.id} documents={sourceDocuments} canWrite={canWrite} calendar={calendar} />
            <ExtractionRunLauncher
              rtpCycleId={cycle.id}
              documents={sourceDocuments}
              canWrite={canWrite}
            />
          </div>

          {/*
            ALWAYS LINKED, not only when something is waiting. A planner who has
            already placed every block still needs the way back to see what they
            placed, and a link that disappears once the queue empties is this
            repository's shipped-invisible defect wearing a helpful face.
          */}
          <p className="mt-4 text-sm text-muted-foreground">
            {chapterBlocksWaiting !== null && chapterBlocksWaiting > 0
              ? `${chapterBlocksWaiting} block${chapterBlocksWaiting === 1 ? "" : "s"} of the plan's own policy and goal text ${chapterBlocksWaiting === 1 ? "is" : "are"} waiting too.`
              : chapterBlocksWaiting === null ? "The count of waiting chapter text is unavailable. Chapter review remains separate."
              : "Policy and goal text copied out of a document is handled separately."}{" "}
            That text goes into a chapter you choose rather than into the plan&apos;s ledger.{" "}
            <Link href={`/rtp/${cycle.id}/extraction/chapters`} className="underline underline-offset-2">
              Place copied chapter text
            </Link>
            .
          </p>
        </article>

        <article className="module-section-surface" aria-label="Pending numeric proposals">
          <div className="module-section-header">
            <div className="module-section-heading">
              <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Pending numeric proposals</h2>
              <p className="module-section-description">
                {queueUnavailable ? "Pending review is unavailable. " : pending.length ? `${describeReconciliationRollup(rollup)} ` : ""}
                Reconciliation covers only the proposals displayed on this page, up to {PENDING_REVIEW_PAGE_SIZE} at a time.
                Compare them against this plan by name, period and figure. Use the next page to continue reviewing.
                The oldest pending proposals appear first. The list can change as proposals are reviewed.
              </p>
            </div>
            <span className="flex h-11 w-11 items-center justify-center rounded-[0.6rem] border border-border/70 bg-muted/40 text-muted-foreground">
              <BookOpenCheck className="h-5 w-5" />
            </span>
          </div>

          {queueUnavailable ? (
              <StateBlock
                tone="danger"
                title={pagination.invalidCursor ? "Invalid pending-review link" : "Proposal data unavailable"}
                description="The proposals or their source details could not be read, so nothing is listed here. This is not an empty-queue finding. Restart pending review or retry this page."
              />
          ) : pending.length === 0 ? (
              <EmptyState
                title="No pending proposals listed"
                description={pagination.cursor ? "No pending proposals follow this point in the current list. Restart pending review to check earlier work." : "No numeric proposals are waiting in the current list. Chapter text has its own review link above; retained readings appear in history below."}
              />
          ) : (
            <div className="space-y-6">
              {runs.map((run) => {
                const runCandidates = candidatesByRun.get(run.id) ?? [];
                const waiting = runCandidates.filter(
                  (candidate) =>
                    candidate.status === "pending" && candidate.target_kind !== "chapter_block"
                );
                const documentId = documentIdByRunId.get(run.id) ?? null;
                const documentHref = documentId
                  ? `/api/knowledge-base/documents/${documentId}/download`
                  : null;

                return (
                  <section key={run.id} className="space-y-3">
                    <header className="space-y-1 border-b border-border/60 pb-2">
                      <h3 className="min-w-0 break-words [overflow-wrap:anywhere] text-sm font-semibold text-foreground">
                        {documentTitleByRunId.get(run.id)}
                      </h3>
                      {/*
                        THE DISCARDED COUNT, ON THE SCREEN. A reading that shows
                        only what survived presents a clean-looking extraction
                        and conceals how much of it the model got wrong.
                      */}
                      <p className="text-xs text-muted-foreground">
                        Source reading outcome: {" "}
                        {describeRunOutcome({
                          status: run.status,
                          candidateCount: run.candidate_count,
                          discardedCount: run.discarded_count,
                          failureReason: run.failure_reason,
                        })}
                      </p>
                      <p className="text-label text-muted-foreground">
                        {run.source_method === "manual_retained_page" ? "Manually entered from a retained source page · " : ""}
                        Read {formatWorkspaceTime(run.created_at, calendar)}
                        {run.extraction_source === "ocr" ? " · text recognized from a scan" : ""}
                      </p>
                      {run.source_method === "manual_retained_page" ? <details className="text-xs text-muted-foreground">
                        <summary>Retained source identity</summary>
                        <p className="break-all">Version {run.document_extraction_id}<br />Original checksum {run.original_checksum}<br />Content checksum {run.extraction_content_sha256}</p>
                      </details> : null}
                    </header>

                    {waiting.length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        {candidatesFailed
                          ? "What was copied out of this document could not be read, so nothing is listed here."
                          : "Nothing from this reading is waiting for review."}
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {waiting.map((candidate) => {
                          const reconciliation = reconciliationById.get(candidate.id);
                          if (!reconciliation) return null;
                          const view: ExtractionCandidateView = {
                            id: candidate.id,
                            targetKind: candidate.target_kind,
                            proposedJson:
                              candidate.proposed_json &&
                              typeof candidate.proposed_json === "object" &&
                              !Array.isArray(candidate.proposed_json)
                                ? (candidate.proposed_json as Record<string, unknown>)
                                : {},
                            page: candidate.source_page as number,
                            quote: candidate.source_quote as string,
                            status: candidate.status,
                            reconciliation,
                          };

                          return (
                            <div key={candidate.id} className="space-y-1">
                              <p className="text-label font-medium text-muted-foreground">
                                {TARGET_KIND_HEADINGS[candidate.target_kind] ?? candidate.target_kind}
                              </p>
                              <ExtractionCandidateCard
                                rtpCycleId={cycle.id}
                                candidate={view}
                                bands={bandOptions}
                                projects={projectOptions}
                                documentHref={documentHref}
                                canWrite={canWrite}
                                blastRadius={
                                  candidate.target_kind === "cycle_financial_basis"
                                    ? describeCycleBasisBlastRadius({
                                        lineCount: recorded.lines.length,
                                        programmedProjectCount: recorded.programmedProjects.length,
                                        recordedBasisYear: cycle.financial_basis_year,
                                        proposedBasisYear:
                                          typeof view.proposedJson.financialBasisYear === "number"
                                            ? view.proposedJson.financialBasisYear
                                            : null,
                                      })
                                    : null
                                }
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
          <nav aria-label="Pending proposal pages" className="mt-4 flex flex-wrap gap-4 text-sm">
            <Link href={reviewPageHref(cycle.id, null, pagination.historyPage)} className="underline">Restart pending review</Link>
            {!queueUnavailable && hasMorePending && candidates.length ? <Link
              href={reviewPageHref(cycle.id, { createdAt: candidates[candidates.length - 1].created_at, id: candidates[candidates.length - 1].id }, pagination.historyPage)}
              className="underline">Next pending proposals</Link> : null}
          </nav>
          {!queueUnavailable ? <p className="mt-2 text-sm text-muted-foreground">
            {pending.length} proposals displayed. {hasMorePending ? "More pending proposals follow; this is not the complete pending list." : "End of the current pending list. Restart review to check earlier pages."}
          </p> : null}
        </article>

        <article className="module-section-surface" aria-label="Reading history">
          <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Reading history</h2>
          <p className="text-sm text-muted-foreground">History page {pagination.historyPage}, up to {READING_HISTORY_PAGE_SIZE} readings, newest first. Pending proposals are reviewed independently above.</p>
          {historyUnavailable ? <StateBlock tone="danger" title="Reading history unavailable" description="This history query did not complete or could not confirm its page bounds. It does not establish that no documents have been read." />
            : historyRuns.length === 0 ? <p>No readings on this history page.</p> : <ul className="mt-3 space-y-3">
              {historyRuns.map((run) => <li key={run.id} className="border-b pb-2">
                <p className="font-medium">{firstOf(run.kb_documents)?.title?.trim() || "A document in this library"}</p>
                <p className="text-sm">{describeRunOutcome({ status: run.status, candidateCount: run.candidate_count, discardedCount: run.discarded_count, failureReason: run.failure_reason })}</p>
                <p className="text-xs text-muted-foreground">{formatWorkspaceTime(run.created_at, calendar)}{run.source_method === "manual_retained_page" ? " · manual retained-page proposal" : ""}</p>
              </li>)}
            </ul>}
          <nav aria-label="Reading history pages" className="mt-4 flex flex-wrap gap-4 text-sm">
            {pagination.invalidHistory ? <Link href={reviewPageHref(cycle.id, pagination.cursor)} className="underline">Restart reading history</Link> : null}
            {!pagination.invalidHistory && pagination.historyPage > 1 ? <Link href={reviewPageHref(cycle.id, pagination.cursor, pagination.historyPage - 1)} className="underline">Newer readings</Link> : null}
            {hasMoreHistory && pagination.historyPage < MAX_READING_HISTORY_PAGE ? <Link href={reviewPageHref(cycle.id, pagination.cursor, pagination.historyPage + 1)} className="underline">Older readings</Link> : null}
          </nav>
          {hasMoreHistory && pagination.historyPage === MAX_READING_HISTORY_PAGE ? <p className="mt-2 text-sm">More history exists beyond this navigation limit. Pending proposals remain reachable through their separate review pages.</p> : null}
        </article>
      </div>
    </section>
  );
}
