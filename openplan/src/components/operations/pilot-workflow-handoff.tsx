import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  FolderKanban,
  Map,
  Megaphone,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { AssistantQuickLinkExecuteAction } from "@/lib/assistant/catalog";
import { PilotWorkflowActionButton } from "@/components/operations/pilot-workflow-action-button";
import { StatusBadge } from "@/components/ui/status-badge";

type PilotWorkflowStepKey = "context" | "analysis" | "engagement" | "packet";

type PilotWorkflowStep = {
  key: PilotWorkflowStepKey;
  label: string;
  title: string;
  detail: string;
  href: string;
  cta: string;
  icon: LucideIcon;
  action?: {
    action: Extract<AssistantQuickLinkExecuteAction, { kind: "generate_report_artifact" }>;
    label: string;
    pendingLabel: string;
    successLabel: string;
  };
};

type PilotWorkflowHandoffProps = {
  currentStep?: PilotWorkflowStepKey;
  hasAnalysis?: boolean;
  /** Steps whose saved link could not be read, so they are neither linked nor missing. */
  unavailableSteps?: PilotWorkflowStepKey[];
  canGenerateReport?: boolean;
  projectId?: string | null;
  reportId?: string | null;
  engagementCampaignId?: string | null;
  publicEngagementHref?: string | null;
  title?: string;
  description?: string;
};

function buildPilotWorkflowSteps(input: {
  canGenerateReport: boolean;
  projectId?: string | null;
  reportId?: string | null;
  engagementCampaignId?: string | null;
  publicEngagementHref?: string | null;
}): PilotWorkflowStep[] {
  const projectHref = input.projectId ? `/projects/${input.projectId}` : "/projects";
  // Step 2 must carry the project the same way step 3 does: /explore reads
  // `?projectId=` and inherits the project's study area from it. A bare
  // "/explore" in the app's OWN workflow rail dropped the project between
  // step 1 and step 3.
  const analysisHref = input.projectId ? `/explore?projectId=${input.projectId}` : "/explore";
  const engagementHref = input.engagementCampaignId
    ? `/engagement/${input.engagementCampaignId}`
    : input.projectId
      ? `/engagement?projectId=${input.projectId}`
      : input.publicEngagementHref ?? "/engagement";
  const packetHref = input.reportId ? `/reports/${input.reportId}` : "/reports";

  return [
    {
      key: "context",
      label: "1",
      title: "Project or county",
      detail: "Check the project, county run or program that defines the study.",
      href: projectHref,
      cta: input.projectId ? "Review project context" : "Open projects",
      icon: FolderKanban,
    },
    {
      key: "analysis",
      label: "2",
      title: "Corridor analysis",
      detail: "Review the study area, data sources and comparisons for the corridor.",
      href: analysisHref,
      cta: "Open analysis",
      icon: Map,
    },
    {
      key: "engagement",
      label: "3",
      title: "Public comments",
      detail: "Review campaign input and the public comments that are ready to carry forward, before you build the report.",
      href: engagementHref,
      cta: input.engagementCampaignId ? "Review campaign" : "Open engagement",
      icon: Megaphone,
    },
    {
      key: "packet",
      label: "4",
      title: input.canGenerateReport ? "Report packet" : "Report review",
      detail: input.canGenerateReport
        ? "Check the sources before generating a report for a board or funder."
        : "Check which sources the report uses and when it was last generated.",
      href: packetHref,
      cta: input.reportId ? "Review this report packet" : "Open reports",
      icon: FileText,
      action: input.canGenerateReport && input.reportId
        ? {
            action: {
              kind: "generate_report_artifact",
              reportId: input.reportId,
            },
            label: "Generate the report packet",
            pendingLabel: "Generating the report packet",
            successLabel: "Report packet refreshed",
          }
        : undefined,
    },
  ];
}

export function PilotWorkflowHandoff({
  currentStep,
  hasAnalysis = false,
  unavailableSteps = [],
  canGenerateReport = false,
  projectId,
  reportId,
  engagementCampaignId,
  publicEngagementHref,
  title = "Planning workflow",
  description = "Review the study area, analysis and public comments before preparing the report packet.",
}: PilotWorkflowHandoffProps) {
  const steps = buildPilotWorkflowSteps({
    canGenerateReport,
    projectId,
    reportId,
    engagementCampaignId,
    publicEngagementHref,
  });
  const linked = { context: !!projectId, analysis: hasAnalysis, engagement: !!engagementCampaignId, packet: !!reportId };

  return (
    <article className="module-section-surface">
      <div className="module-section-header">
        <div className="module-section-heading">
          <h2 className="module-section-title">{title}</h2>
          <p className="module-section-description">{description}</p>
        </div>
        <StatusBadge tone="info">End-to-end path</StatusBadge>
      </div>

      <div className="mt-4 module-record-list">
        {steps.map((step) => {
          const Icon = step.icon;
          const isCurrent = step.key === currentStep;
          const isUnavailable = unavailableSteps.includes(step.key);
          const isComplete = !isCurrent && !isUnavailable && linked[step.key];
          const statusLabel = isCurrent ? "Current step" : isUnavailable ? "Unavailable" : isComplete ? "Linked" : "Not linked";
          const rowClassName = [
            "module-record-row transition-colors hover:border-emerald-600/30 hover:bg-emerald-500/[0.05]",
            isCurrent ? "border-emerald-600/35 bg-emerald-500/[0.07]" : "",
          ].join(" ");
          const stepContent = (
            <>
              <div className="module-record-kicker">
                <span className="flex h-6 w-6 items-center justify-center rounded border border-emerald-600/25 bg-emerald-500/10 text-label font-bold text-emerald-800 dark:text-emerald-300">
                  {step.label}
                </span>
                {isComplete ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                ) : (
                  <Icon className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" />
                )}
                <span className="text-label font-semibold text-muted-foreground">
                  {statusLabel}
                </span>
              </div>
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <h3 className="module-record-title">{step.title}</h3>
                  <span className="inline-flex items-center gap-1 text-label font-semibold text-emerald-800 dark:text-emerald-300">
                    {step.cta}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
                <p className="module-record-summary">{step.detail}</p>
              </div>
            </>
          );

          if (step.action) {
            return (
              <div key={step.key} className={rowClassName}>
                <div className="module-record-head">
                  <Link
                    href={step.href}
                    className="module-record-main rounded-[0.25rem] outline-none focus-visible:ring-3 focus-visible:ring-[color:var(--focus-ring-light)]/35"
                  >
                    {stepContent}
                  </Link>
                  <div className="module-record-actions">
                    <PilotWorkflowActionButton
                      action={step.action.action}
                      label={step.action.label}
                      pendingLabel={step.action.pendingLabel}
                      successLabel={step.action.successLabel}
                    />
                  </div>
                </div>
              </div>
            );
          }

          return (
            <Link
              key={step.key}
              href={step.href}
              className={rowClassName}
            >
              <div className="module-record-head">
                <div className="module-record-main">{stepContent}</div>
              </div>
            </Link>
          );
        })}
      </div>
    </article>
  );
}
