import { DeliveryHistory, FileDeliveries } from "@/components/reports/report-deliveries";
import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { Clock3, Hash, Sparkles } from "lucide-react";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/state-block";
import { titleize } from "@/lib/reports/catalog";
import { presentRunSummary } from "@/lib/analysis/run-summary-presentation";
import type { LinkedRunRow, ReportArtifact, ReportSectionRow, TypedRunCitation } from "./_types";

type Props = {
  calendar: WorkspaceCalendar | null;
  reportId: string;
  sectionList: ReportSectionRow[];
  enabledSectionsCount: number;
  runs: LinkedRunRow[];
  typedCitations?: TypedRunCitation[];
  savedRunCount?: number;
  citationLinksUnreadable?: boolean;
  artifactList: ReportArtifact[];
  canWrite?: boolean;
  sectionsUnreadable?: boolean;
  artifactsUnreadable?: boolean;
};

export function ReportCompositionAudit({
  calendar,
  reportId,
  sectionList,
  enabledSectionsCount,
  runs,
  typedCitations = [],
  savedRunCount = runs.length + typedCitations.length,
  citationLinksUnreadable = false,
  artifactList,
  canWrite = false,
  sectionsUnreadable = false,
  artifactsUnreadable = false,
}: Props) {
  const missingAnalysisCount = savedRunCount - typedCitations.length - runs.length;
  return (
    <article className="module-section-surface space-y-6">
      {/* Sections */}
      <div>
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.5rem] bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
            <Sparkles className="h-5 w-5" />
          </span>
          <div>
            <p className="text-label font-semibold text-muted-foreground">
              Composition
            </p>
            <h2 className="text-xl font-semibold tracking-tight">Packet sections</h2>
            <p className="mt-1 text-sm text-muted-foreground">{sectionsUnreadable ? "Section count unavailable" : `${enabledSectionsCount}/${sectionList.length} enabled`}</p>
          </div>
        </div>

        <div className="mt-4 space-y-2">
          {sectionList.map((section, index) => (
            <div
              key={section.id}
              className="flex items-center gap-3 rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3 transition-colors"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border/60 bg-card text-label font-semibold tabular-nums text-muted-foreground">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold tracking-tight">
                  {section.title}
                </h3>
                <p className="text-label text-muted-foreground">
                  {titleize(section.section_key)}
                </p>
              </div>
              <StatusBadge
                tone={section.enabled ? "success" : "neutral"}
                className="shrink-0"
              >
                {section.enabled ? "Enabled" : "Hidden"}
              </StatusBadge>
            </div>
          ))}
        </div>
      </div>

      {/* Linked runs */}
      <div>
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.5rem] bg-sky-500/10 text-sky-700 dark:text-sky-300">
            <Hash className="h-5 w-5" />
          </span>
          <div>
            <p className="text-label font-semibold text-muted-foreground">
              Source data
            </p>
            <h2 className="text-xl font-semibold tracking-tight">Linked runs</h2>
          </div>
        </div>
        <div className="mt-3 space-y-2">
          {citationLinksUnreadable ? <p>Linked runs are unavailable because the saved citation links could not be read.</p> : savedRunCount === 0 ? (
            <EmptyState
              title="No linked runs"
              description={canWrite
                ? "Attach analysis runs when creating a report to include their results in the generated packet."
                : "This report has no saved analysis runs."}
              compact
            />
          ) : (
            <>
              {missingAnalysisCount > 0 ? (
                <p>Analysis details unavailable for {missingAnalysisCount} saved {missingAnalysisCount === 1 ? "run" : "runs"}.</p>
              ) : null}
              {runs.map((run) => {
                const summary = presentRunSummary(run.summary_text, run.metrics);
                return (
                <div
                  key={run.id}
                  className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3"
                >
                  <h3 className="text-sm font-semibold tracking-tight">
                    {run.title}
                  </h3>
                  <p className={`mt-1 text-compact leading-relaxed text-muted-foreground${summary.withheld ? "" : " line-clamp-2"}`}>
                    {summary.text}
                  </p>
                  <p className="mt-2 text-label text-muted-foreground">
                    Created {formatWorkspaceRecordTime(run.created_at, calendar)}
                  </p>
                </div>
                );
              })}
              {typedCitations.map((citation) => (
                <div
                  key={citation.id}
                  className="rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="text-sm font-semibold tracking-tight">
                      {citation.title}
                    </h3>
                    <StatusBadge tone={citation.unresolved ? "warning" : "info"} className="shrink-0">
                      {citation.kind === "model" ? "Model run" : "County run"}
                    </StatusBadge>
                  </div>
                  {/*
                   * The SHARED disclosure line, not a second one assembled here.
                   * This panel used to render `engine · status`, which is the
                   * same run described two ways: with a claim tier on the public
                   * plan page and without one on the page a planner uses to
                   * decide what the packet may say. `disclosureLine` is built by
                   * `formatRtpEvidenceRunDisclosureLine` — one definition, and
                   * it already distinguishes "no tier recorded" from "the tier
                   * could not be read".
                   */}
                  <p className="mt-2 text-label leading-relaxed text-muted-foreground">
                    {citation.disclosureLine}
                  </p>
                  {citation.warnings.length > 0 && (
                    <ul className="mt-2 space-y-1 text-label leading-relaxed text-amber-700 dark:text-amber-300">
                      {citation.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </>
          )}
        </div>
      </div>

      {/* Artifact history */}
      <div>
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.5rem] bg-[color:var(--copper)]/10 text-[color:var(--copper)]">
            <Clock3 className="h-5 w-5" />
          </span>
          <div>
            <p className="text-label font-semibold text-muted-foreground">
              History
            </p>
            <h2 className="text-xl font-semibold tracking-tight">
              Generated files
            </h2>
          </div>
        </div>
        <div className="mt-3 space-y-2">
          {artifactsUnreadable ? (
            <p>Saved report files could not be read. Reload this page to try again.</p>
          ) : artifactList.length === 0 ? (
            <EmptyState
              title="No files yet"
              description={canWrite
                ? "Use the generation control to produce the first packet for this report."
                : "A report editor can generate the first packet."}
              compact
            />
          ) : (
            <DeliveryHistory key={reportId} reportId={reportId} calendar={calendar}
              files={canWrite ? artifactList.map(({ id, artifact_kind }) => ({ id, artifact_kind })) : []}>
              {artifactList.map((artifact) => (
                <div
                  id={`artifact-${artifact.id}`}
                  key={artifact.id}
                  className="min-w-0 space-y-3 rounded-[0.5rem] border border-border/80 bg-background/80 px-4 py-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold tracking-tight">
                        {artifact.artifact_kind.toUpperCase()} file
                      </h3>
                      <p className="text-label text-muted-foreground">
                        Generated {formatWorkspaceRecordTime(artifact.generated_at, calendar)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      {/*
                        A real anchor, not a fetch: the download route answers with a
                        307 to a short-lived signed URL, and the browser has to be
                        the thing that follows it. Until this existed, a generated
                        PDF sat in private storage with no way to retrieve it.
                      */}
                      <a
                        className="text-xs font-medium underline underline-offset-2 hover:text-foreground"
                        href={`/api/reports/${reportId}/artifacts/${artifact.id}/download`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Download {artifact.artifact_kind.toUpperCase()}
                      </a>
                    </div>
                  </div>
                  {canWrite && <FileDeliveries artifact={{
                    id: artifact.id, artifact_kind: artifact.artifact_kind, generated_at: artifact.generated_at,
                  }} />}
                </div>
              ))}
            </DeliveryHistory>
          )}
        </div>
      </div>
    </article>
  );
}
