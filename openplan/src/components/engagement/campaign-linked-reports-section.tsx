import Link from "next/link";
import { ArrowRight, FileStack } from "lucide-react";

import { formatWorkspaceRecordTime, type WorkspaceCalendar } from "@/lib/time/workspace-calendar";
import { MetaItem, MetaList } from "@/components/ui/meta-item";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState, StateBlock } from "@/components/ui/state-block";
import {
  formatReportStatusLabel,
  formatReportTypeLabel,
  getReportPacketActionLabel,
  reportStatusTone,
  type ReportPacketFreshness,
} from "@/lib/reports/catalog";

/**
 * "Which reports already carry this campaign" — the report-awareness section of
 * the engagement campaign console.
 *
 * IT LIVES HERE RATHER THAN INLINE FOR TWO REASONS. The console page is at the
 * repo's 1,200-line ceiling, and this section is the most self-contained thing
 * on it: it is pure presentation over values the page has already computed.
 *
 * Report failed project and report queries before considering empty states.
 * A query error cannot establish that the campaign has no linked reports.
 */

export type CampaignLinkedReport = {
  projectName?: string | null;
  id: string;
  title: string;
  report_type: string;
  status: string;
  generated_at: string | null;
  updated_at: string;
  isExplicitCampaignSource: boolean;
  packetFreshness: ReportPacketFreshness;
};

export function CampaignLinkedReportsSection({
  projectUnreadable,
  reportsUnreadable,
  reportSectionLinksUnreadable,
  projectLinked,
  reports,
  explicitlyLinkedReportCount,
  projectOnlyReportCount,
  packetAttentionCount,
  recommendedReport,
  latestArtifactGeneratedAtByReportId,
  calendar,
}: {
  projectUnreadable: boolean;
  reportsUnreadable: boolean;
  reportSectionLinksUnreadable: boolean;
  projectLinked: boolean;
  reports: CampaignLinkedReport[];
  explicitlyLinkedReportCount: number;
  projectOnlyReportCount: number;
  packetAttentionCount: number;
  recommendedReport: CampaignLinkedReport | null;
  latestArtifactGeneratedAtByReportId: Map<string, string | null>;
  calendar: WorkspaceCalendar | null;
}) {
  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <p className="module-section-label">Project reports</p>
          <h2 className="module-section-title">Project-linked reports</h2>
          <p className="module-section-description">
            Reports on this campaign&apos;s projects, and which of them use this campaign.
          </p>
        </div>
        <span className="flex h-11 w-11 items-center justify-center rounded-[0.5rem] bg-[color:var(--pine)]/10 text-[color:var(--pine)]">
          <FileStack className="h-5 w-5" />
        </span>
      </div>

      {projectUnreadable ? (
        <div className="mt-5">
          <StateBlock
            tone="danger"
            title="Linked project unavailable"
            description="This campaign is linked to a project that could not be read, so its reports cannot be listed."
            compact
          />
        </div>
      ) : reportsUnreadable ? (
        <div className="mt-5">
          <StateBlock
            tone="danger"
            title="Project reports unavailable"
            description="The reports could not be read. This does not mean there are none."
            compact
          />
        </div>
      ) : !projectLinked ? (
        <div className="mt-5">
          <EmptyState
            title="No linked project yet"
            description="Link this campaign to a project to see its reports here."
            compact
          />
        </div>
      ) : reports.length === 0 ? (
        <div className="mt-5">
          <EmptyState
            title="No project reports yet"
            description="Reports on this campaign's projects appear here."
            compact
          />
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          <MetaList>
            <MetaItem>{explicitlyLinkedReportCount} using this campaign</MetaItem>
            <MetaItem>{projectOnlyReportCount} on the same project only</MetaItem>
            <MetaItem>{packetAttentionCount} report{packetAttentionCount === 1 ? " needs" : "s need"} attention</MetaItem>
          </MetaList>
          {/* Without the section links every report below is labelled
              "project-linked only" — a statement that no report sources this
              campaign, made by a query that failed rather than by the record. */}
          {reportSectionLinksUnreadable ? (
            <StateBlock
              tone="danger"
              title="Report sources unavailable"
              description="The report sections could not be read. A report below may use this campaign even though it says it does not."
              compact
            />
          ) : null}
          <div
            className={`module-note ${
              packetAttentionCount > 0
                ? "border-amber-400/40 bg-amber-50/80 dark:border-amber-900 dark:bg-amber-950/20"
                : "border-emerald-400/35 bg-emerald-50/70 dark:border-emerald-900 dark:bg-emerald-950/20"
            }`}
          >
            <h3 className="text-sm font-semibold text-foreground">
              Linked reports
            </h3>
            <p className="mt-2 text-sm font-semibold text-foreground">
              {packetAttentionCount > 0 && recommendedReport
                ? `${recommendedReport.title} needs attention`
                : "Linked reports look current"}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {recommendedReport
                ? getReportPacketActionLabel(recommendedReport.packetFreshness.label)
                : "Create a report on this campaign's project."}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {recommendedReport?.packetFreshness.detail ??
                "No linked reports yet."}
            </p>
          </div>
          {reports.slice(0, 4).map((report) => {
            const generatedAt = latestArtifactGeneratedAtByReportId.get(report.id) ?? report.generated_at;
            return (
              <Link key={report.id} href={`/reports/${report.id}`} className="module-record-row is-interactive group block">
                <div className="module-record-head">
                  <div className="module-record-main">
                    <div className="module-record-kicker">
                      <StatusBadge tone={reportStatusTone(report.status)}>{formatReportStatusLabel(report.status)}</StatusBadge>
                      <StatusBadge tone={report.packetFreshness.tone}>{report.packetFreshness.label}</StatusBadge>
                    </div>
                    <h3 className="module-record-title text-[1rem] transition group-hover:text-primary">{report.title}</h3>
                    {report.projectName ? <p className="module-record-summary">Project: {report.projectName}</p> : null}
                    <p className="module-record-summary">{formatReportTypeLabel(report.report_type)}</p>
                    <p className="module-record-summary">
                      {report.isExplicitCampaignSource
                        ? "Uses this campaign as a source."
                        : "On the same project. Does not use this campaign."}
                    </p>
                    <p className="module-record-summary">{report.packetFreshness.detail}</p>
                    <p className="module-record-summary">{getReportPacketActionLabel(report.packetFreshness.label)}</p>
                    <p className="module-record-summary">
                      Updated {formatWorkspaceRecordTime(report.updated_at, calendar)}
                      {generatedAt ? ` • Generated ${formatWorkspaceRecordTime(generatedAt, calendar)}` : " • Draft report"}
                    </p>
                  </div>
                  <ArrowRight className="mt-0.5 h-4.5 w-4.5 text-muted-foreground transition group-hover:text-primary" />
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </article>
  );
}
