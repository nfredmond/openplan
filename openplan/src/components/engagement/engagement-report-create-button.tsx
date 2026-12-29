"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, FileStack, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buildEngagementHandoffProvenance } from "@/lib/reports/engagement";

type EngagementReportCreateButtonProps = {
  surveyWaitingCount?: number | null;
  coveredProjects?: Array<{ id: string; name: string }>;
  campaign: {
    id: string;
    title: string;
    summary: string | null;
    status: string | null;
    engagement_type: string | null;
    project_id: string | null;
    created_at: string;
    updated_at: string;
  };
  counts: {
    moderationQueue: {
      actionableCount: number;
      readyForHandoffCount: number;
    };
    uncategorizedItems: number;
    uncategorizedItemsNeedingCategory: number;
    totalItems: number;
  };
  existingReportGuidance?: {
    reportCount: number;
    packetAttentionCount: number;
    recommendedReportId: string;
    recommendedReportTitle: string;
    recommendedAction: string;
    recommendedDetail: string;
  } | null;
};

function buildReportSummary({
  campaignTitle,
  summary,
  readyForHandoffCount,
  actionableCount,
  surveyWaitingCount,
  uncategorizedItemsNeedingCategory,
}: {
  campaignTitle: string;
  summary: string | null;
  readyForHandoffCount: number;
  actionableCount: number;
  surveyWaitingCount: number | null;
  uncategorizedItemsNeedingCategory: number;
}) {
  return [
    `Engagement report for ${campaignTitle}.`,
    summary?.trim() || null,
    `${readyForHandoffCount} approved and categorized comment${readyForHandoffCount === 1 ? " is" : "s are"} ready for planning review.`,
    actionableCount > 0
      ? `${actionableCount} comment${actionableCount === 1 ? " still needs" : "s still need"} review.`
      : "No comments are waiting for review.",
    surveyWaitingCount === null
      ? "The number of survey responses waiting for review was unavailable."
      : `${surveyWaitingCount} survey response${surveyWaitingCount === 1 ? " is" : "s are"} waiting for review.`,
    uncategorizedItemsNeedingCategory > 0
      ? `${uncategorizedItemsNeedingCategory} comment${uncategorizedItemsNeedingCategory === 1 ? " still needs" : "s still need"} a category.`
      : "Every comment a report can include has a category.",
  ]
    .filter(Boolean)
    .join(" ");
}

function buildSnapshotPreview({
  readyForHandoffCount,
  totalItems,
  actionableCount,
  uncategorizedItems,
}: {
  readyForHandoffCount: number;
  totalItems: number;
  actionableCount: number;
  uncategorizedItems: number;
}) {
  return `${readyForHandoffCount} ready for a report • ${totalItems} total comments • ${actionableCount} to review • ${uncategorizedItems} uncategorized`;
}

export function EngagementReportCreateButton({
  campaign,
  surveyWaitingCount = null,
  coveredProjects,
  counts,
  existingReportGuidance = null,
}: EngagementReportCreateButtonProps) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const projects = coveredProjects ?? (campaign.project_id ? [{ id: campaign.project_id, name: "Lead project" }] : []);
  const [selectedProjectId, setProjectId] = useState<string | null>(null);
  const projectId = selectedProjectId ?? campaign.project_id ?? projects[0]?.id ?? "";
  const invalidTarget = Boolean(projectId) && !projects.some((project) => project.id === projectId);

  async function handleCreateReport() {
    setError(null);
    setIsSubmitting(true);

    try {
      if (invalidTarget) throw new Error("Choose a project currently covered by this campaign.");
      const handoffProvenance = buildEngagementHandoffProvenance({
        capturedAt: new Date().toISOString(),
        campaign: {
          id: campaign.id,
          projectId: campaign.project_id,
          title: campaign.title,
          summary: campaign.summary,
          status: campaign.status,
          engagementType: campaign.engagement_type,
          createdAt: campaign.created_at,
          updatedAt: campaign.updated_at,
        },
        counts: {
          totalItems: counts.totalItems,
          readyForHandoffCount: counts.moderationQueue.readyForHandoffCount,
          actionableCount: counts.moderationQueue.actionableCount,
          uncategorizedItems: counts.uncategorizedItems,
        },
      });

      // A campaign linked to a project produces a project-targeted packet;
      // a standalone campaign targets the campaign itself so its comments can
      // still become a packet without a placeholder project.
      const target = projectId
        ? { projectId }
        : { engagementCampaignId: campaign.id };
      const sections = [
        ...(projectId
          ? [
              {
                sectionKey: "project_overview",
                title: "Project overview",
                enabled: true,
                sortOrder: 0,
              },
            ]
          : []),
        {
          sectionKey: "status_snapshot",
          title: projectId ? "Campaign and project snapshot" : "Campaign snapshot",
          enabled: true,
          sortOrder: 1,
          configJson: {
            campaignId: campaign.id,
            provenance: handoffProvenance,
          },
        },
        {
          sectionKey: "engagement_summary",
          title: "Engagement campaign summary",
          enabled: true,
          sortOrder: 2,
          configJson: {
            campaignId: campaign.id,
            provenance: handoffProvenance,
          },
        },
        {
          sectionKey: "methods_assumptions",
          title: "Methods and provenance",
          enabled: true,
          sortOrder: 3,
        },
      ];

      const response = await fetch("/api/reports", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...target,
          reportType: "project_status",
          title: `${campaign.title} Engagement Report`,
          summary: buildReportSummary({
            campaignTitle: campaign.title,
            surveyWaitingCount,
            summary: campaign.summary,
            readyForHandoffCount: counts.moderationQueue.readyForHandoffCount,
            actionableCount: counts.moderationQueue.actionableCount,
            uncategorizedItemsNeedingCategory: counts.uncategorizedItemsNeedingCategory,
          }),
          sections,
        }),
      });

      const payload = (await response.json()) as { error?: string; reportId?: string };
      if (!response.ok || !payload.reportId) {
        throw new Error(payload.error || "Failed to create handoff report");
      }

      router.push(`/reports/${payload.reportId}`);
      router.refresh();
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Failed to create handoff report");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="rounded-[0.5rem] border border-border/60 bg-muted/35 p-3 text-xs text-muted-foreground">
        <p className="font-semibold text-foreground">What this creates</p>
        <p className="mt-1">
          {projectId
            ? "A project status report that keeps a copy of this campaign's counts as they are now."
            : "An engagement report that keeps a copy of its counts as they are now. This campaign has no linked project."}
        </p>
        <p className="mt-1">
          {buildSnapshotPreview({
            readyForHandoffCount: counts.moderationQueue.readyForHandoffCount,
            totalItems: counts.totalItems,
            actionableCount: counts.moderationQueue.actionableCount,
            uncategorizedItems: counts.uncategorizedItems,
          })}
        </p>
        {surveyWaitingCount !== null && <p>{surveyWaitingCount} survey response{surveyWaitingCount === 1 ? "" : "s"} waiting for review</p>}
        {existingReportGuidance && projectId === campaign.project_id ? (
          <div
            className={`mt-3 rounded-xl border px-3 py-2 ${
              existingReportGuidance.packetAttentionCount > 0
                ? "border-amber-400/40 bg-amber-50/80 text-amber-950 dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-100"
                : "border-border/70 bg-background/70 text-foreground"
            }`}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="space-y-1">
                <p className="font-semibold">
                  This project already has {existingReportGuidance.reportCount} report record{existingReportGuidance.reportCount === 1 ? "" : "s"}.
                </p>
                <p className="text-label leading-relaxed text-current/80">
                  {existingReportGuidance.recommendedAction} {existingReportGuidance.recommendedDetail}
                </p>
                <Link
                  href={`/reports/${existingReportGuidance.recommendedReportId}`}
                  className="inline-flex items-center gap-1 rounded-full border border-current/20 bg-background/70 px-2.5 py-1 text-label font-medium text-current transition-colors hover:border-current/35"
                >
                  Open {existingReportGuidance.recommendedReportTitle}
                </Link>
              </div>
            </div>
          </div>
        ) : null}
      </div>
      {projects.length > 1 ? (
        <label className="grid gap-1 text-sm">
          Project receiving this report
          <select className="min-w-0 max-w-full rounded-md border border-border bg-background p-2" value={projectId} onChange={(event) => setProjectId(event.target.value)} disabled={isSubmitting}>
            {invalidTarget ? <option value={projectId}>Previously selected project is no longer covered</option> : null}
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
      ) : null}
      {invalidTarget ? <p role="status">The selected project is no longer covered. Refresh this campaign before creating the report.</p> : null}
      <Button type="button" variant="outline" onClick={() => void handleCreateReport()} disabled={isSubmitting || invalidTarget}>
        {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileStack className="h-4 w-4" />}
        Create handoff report
      </Button>
      {error ? <p role="alert" className="text-xs text-red-600 dark:text-red-300">{error}</p> : null}
    </div>
  );
}
