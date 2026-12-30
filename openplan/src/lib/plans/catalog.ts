import { titleize } from "@/lib/ui/value-label";
import { counted } from "@/lib/text/words";

export const PLAN_TYPE_OPTIONS = [
  { value: "corridor", label: "Corridor Plan" },
  { value: "atp", label: "Active Transportation Plan" },
  { value: "safety", label: "Safety Plan" },
  { value: "regional", label: "Regional Plan" },
  { value: "complete_streets", label: "Complete Streets Plan" },
  { value: "other", label: "Other Plan" },
] as const;

export const PLAN_STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "active", label: "Active" },
  { value: "adopted", label: "Adopted" },
  { value: "archived", label: "Archived" },
] as const;

export const PLAN_LINK_TYPE_OPTIONS = [
  { value: "scenario_set", label: "Scenario Set" },
  { value: "engagement_campaign", label: "Engagement Campaign" },
  { value: "report", label: "Report" },
  { value: "project_record", label: "Project Record" },
] as const;

export type PlanType = (typeof PLAN_TYPE_OPTIONS)[number]["value"];
export type PlanStatus = (typeof PLAN_STATUS_OPTIONS)[number]["value"];
export type PlanLinkType = (typeof PLAN_LINK_TYPE_OPTIONS)[number]["value"];

export type PlanReadinessCheck = {
  key:
    | "project"
    | "scenario_set"
    | "engagement_campaign"
    | "report"
    | "geography_label"
    | "horizon_year";
  label: string;
  ready: boolean;
  detail: string;
};

export type PlanReadinessSummary = {
  status: "ready" | "incomplete";
  label: string;
  reason: string;
  tone: "success" | "warning" | "neutral";
  ready: boolean;
  readyCheckCount: number;
  totalCheckCount: number;
  missingCheckCount: number;
  missingCheckLabels: string[];
  nextSteps: string[];
  checks: PlanReadinessCheck[];
};

export type PlanArtifactCoverageSummary = {
  label: string;
  detail: string;
  tone: "success" | "warning" | "neutral";
  hasScenarioEvidence: boolean;
  hasEngagementInput: boolean;
  hasReportOutput: boolean;
};

export type PlanWorkflowSummary = {
  label: string;
  reason: string;
  tone: "success" | "warning" | "neutral" | "info";
  planningOutputLabel: string;
  planningOutputDetail: string;
  planningOutputTone: "success" | "warning" | "neutral" | "info";
  actionItems: string[];
  reviewNotes: string[];
};

export function formatPlanTypeLabel(value: string | null | undefined): string {
  return PLAN_TYPE_OPTIONS.find((option) => option.value === value)?.label ?? titleize(value);
}

export function formatPlanStatusLabel(value: string | null | undefined): string {
  return PLAN_STATUS_OPTIONS.find((option) => option.value === value)?.label ?? titleize(value);
}

export function formatPlanLinkTypeLabel(value: string | null | undefined): string {
  return PLAN_LINK_TYPE_OPTIONS.find((option) => option.value === value)?.label ?? titleize(value);
}

export function planStatusTone(status: string | null | undefined): "info" | "success" | "warning" | "danger" | "neutral" {
  if (status === "active" || status === "adopted") return "success";
  if (status === "archived") return "warning";
  if (status === "draft") return "neutral";
  return "neutral";
}

export function buildPlanReadiness({
  hasProject,
  scenarioCount,
  engagementCampaignCount,
  reportCount,
  geographyLabel,
  horizonYear,
}: {
  hasProject: boolean;
  scenarioCount: number;
  engagementCampaignCount: number;
  reportCount: number;
  geographyLabel: string | null | undefined;
  horizonYear: number | null | undefined;
}): PlanReadinessSummary {
  const checks: PlanReadinessCheck[] = [
    {
      key: "project",
      label: "Linked project",
      ready: hasProject,
      detail: hasProject ? "A project record is attached." : "Attach a primary or related project record.",
    },
    {
      key: "scenario_set",
      label: "Scenario evidence",
      ready: scenarioCount > 0,
      detail:
        scenarioCount > 0
          ? `${scenarioCount} scenario set${scenarioCount === 1 ? "" : "s"} linked or inherited from the project.`
          : "No linked scenario sets yet.",
    },
    {
      key: "engagement_campaign",
      label: "Engagement input",
      ready: engagementCampaignCount > 0,
      detail:
        engagementCampaignCount > 0
          ? `${engagementCampaignCount} engagement campaign${engagementCampaignCount === 1 ? "" : "s"} linked or inherited from the project.`
          : "No linked engagement campaigns yet.",
    },
    {
      key: "report",
      label: "Report output",
      ready: reportCount > 0,
      detail:
        reportCount > 0
          ? `${reportCount} report${reportCount === 1 ? "" : "s"} linked or inherited from the project.`
          : "No linked reports yet.",
    },
    {
      key: "geography_label",
      label: "Geography label",
      ready: Boolean(geographyLabel?.trim()),
      detail: geographyLabel?.trim() ? geographyLabel.trim() : "Add the geography this plan covers.",
    },
    {
      key: "horizon_year",
      label: "Horizon year",
      ready: typeof horizonYear === "number",
      detail: typeof horizonYear === "number" ? String(horizonYear) : "Add a target horizon year.",
    },
  ];

  const readyCheckCount = checks.filter((check) => check.ready).length;
  const totalCheckCount = checks.length;
  const missingCheckCount = totalCheckCount - readyCheckCount;
  const ready = missingCheckCount === 0;
  const missingChecks = checks.filter((check) => !check.ready);
  const missingCheckLabels = missingChecks.map((check) => check.label);
  const nextSteps = missingChecks.map((check) => check.detail);

  if (ready) {
    return {
      status: "ready",
      label: "Foundation ready",
      reason: "Every item is done.",
      tone: "success",
      ready,
      readyCheckCount,
      totalCheckCount,
      missingCheckCount,
      missingCheckLabels,
      nextSteps,
      checks,
    };
  }

  const firstMissing = checks.find((check) => !check.ready);

  return {
    status: "incomplete",
    label: readyCheckCount >= 3 ? "In progress" : "Needs setup",
    reason: firstMissing?.detail ?? "Some items are still missing.",
    tone: readyCheckCount === 0 ? "neutral" : "warning",
    ready,
    readyCheckCount,
    totalCheckCount,
    missingCheckCount,
    missingCheckLabels,
    nextSteps,
    checks,
  };
}

export function buildPlanArtifactCoverage({
  scenarioCount,
  engagementCampaignCount,
  reportCount,
}: {
  scenarioCount: number;
  engagementCampaignCount: number;
  reportCount: number;
}): PlanArtifactCoverageSummary {
  const hasScenarioEvidence = scenarioCount > 0;
  const hasEngagementInput = engagementCampaignCount > 0;
  const hasReportOutput = reportCount > 0;

  if (hasScenarioEvidence && hasEngagementInput && hasReportOutput) {
    return {
      label: "Inputs and outputs linked",
      detail: "Scenarios, engagement and reports are all linked.",
      tone: "success",
      hasScenarioEvidence,
      hasEngagementInput,
      hasReportOutput,
    };
  }

  if ((hasScenarioEvidence || hasEngagementInput) && !hasReportOutput) {
    return {
      label: "Inputs linked, output pending",
      detail: "No report is linked yet.",
      tone: "warning",
      hasScenarioEvidence,
      hasEngagementInput,
      hasReportOutput,
    };
  }

  if (!hasScenarioEvidence && !hasEngagementInput && hasReportOutput) {
    return {
      label: "Report linked, inputs missing",
      detail: "No scenarios or engagement are linked yet.",
      tone: "warning",
      hasScenarioEvidence,
      hasEngagementInput,
      hasReportOutput,
    };
  }

  if (hasScenarioEvidence || hasEngagementInput || hasReportOutput) {
    return {
      label: "Partly linked",
      detail: "Some supporting records are still missing.",
      tone: "warning",
      hasScenarioEvidence,
      hasEngagementInput,
      hasReportOutput,
    };
  }

  return {
    label: "Nothing linked yet",
    detail: "Link scenarios, engagement campaigns or reports.",
    tone: "neutral",
    hasScenarioEvidence,
    hasEngagementInput,
    hasReportOutput,
  };
}

export function buildPlanWorkflowSummary({
  planStatus,
  readiness,
  linkedProjectCount,
  explicitLinkCount,
  relatedProjectCount,
  scenarioCount,
  readyScenarioCount,
  engagementCampaignCount,
  pendingEngagementItemCount,
  flaggedEngagementItemCount,
  reportCount,
  generatedReportCount,
  reportArtifactCount,
}: {
  planStatus: string | null | undefined;
  readiness: PlanReadinessSummary;
  linkedProjectCount: number;
  explicitLinkCount: number;
  relatedProjectCount: number;
  scenarioCount: number;
  readyScenarioCount: number;
  engagementCampaignCount: number;
  pendingEngagementItemCount: number;
  flaggedEngagementItemCount: number;
  reportCount: number;
  generatedReportCount: number;
  reportArtifactCount: number;
}): PlanWorkflowSummary {
  const hasGeneratedOutput = generatedReportCount > 0 || reportArtifactCount > 0;

  const planningOutput = hasGeneratedOutput
    ? {
        label: "Reports on record",
        detail: `${counted(generatedReportCount, "generated report")} and ${counted(reportArtifactCount, "saved file")}.`,
        tone: "success" as const,
      }
    : reportCount > 0
      ? {
          label: "Reports linked",
          detail: "None has been generated yet.",
          tone: "warning" as const,
        }
      : {
          label: "No reports linked",
          detail: "Link a report when drafting starts.",
          tone: "neutral" as const,
        };

  const actionItems = [
    ...readiness.nextSteps,
    !reportCount ? "Link a report when drafting starts." : null,
    reportCount > 0 && !hasGeneratedOutput ? "Generate one of the linked reports." : null,
    scenarioCount > 0 && readyScenarioCount === 0 ? "Mark at least one scenario alternative ready before relying on scenario evidence." : null,
    flaggedEngagementItemCount > 0
      ? `Resolve ${flaggedEngagementItemCount} flagged engagement item${flaggedEngagementItemCount === 1 ? "" : "s"} before formal review.`
      : null,
  ].filter((item): item is string => Boolean(item));

  const reviewNotes = [
    linkedProjectCount > 0 && explicitLinkCount > 0
      ? "Some records come from the primary project and some were linked here. Check both."
      : null,
    relatedProjectCount > 1
      ? `${relatedProjectCount} projects are linked. Check that the primary project is still the right one.`
      : null,
    engagementCampaignCount > 0 && pendingEngagementItemCount > 0
      ? `${pendingEngagementItemCount} engagement item${pendingEngagementItemCount === 1 ? "" : "s"} are still pending review.`
      : null,
    scenarioCount > 0 && readyScenarioCount > 0
      ? `${readyScenarioCount} scenario set${readyScenarioCount === 1 ? "" : "s"} show at least one ready alternative for review.`
      : null,
  ].filter((item): item is string => Boolean(item));

  if (planStatus === "adopted") {
    return {
      label: "Adopted",
      reason: hasGeneratedOutput
        ? "Adopted, with reports on record."
        : "Adopted, but no generated report is on record.",
      tone: hasGeneratedOutput ? "success" : "warning",
      planningOutputLabel: planningOutput.label,
      planningOutputDetail: planningOutput.detail,
      planningOutputTone: planningOutput.tone,
      actionItems: actionItems.slice(0, 4),
      reviewNotes,
    };
  }

  if (readiness.ready && hasGeneratedOutput) {
    return {
      label: "Ready for review",
      reason: "Every item is done and a report is on record.",
      tone: "success",
      planningOutputLabel: planningOutput.label,
      planningOutputDetail: planningOutput.detail,
      planningOutputTone: planningOutput.tone,
      actionItems: actionItems.slice(0, 4),
      reviewNotes,
    };
  }

  if (readiness.ready && reportCount > 0) {
    return {
      label: "Ready to generate a report",
      reason: "Every item is done. Generate a linked report next.",
      tone: "info",
      planningOutputLabel: planningOutput.label,
      planningOutputDetail: planningOutput.detail,
      planningOutputTone: planningOutput.tone,
      actionItems: actionItems.slice(0, 4),
      reviewNotes,
    };
  }

  if (readiness.ready) {
    return {
      label: "Ready to write a report",
      reason: "Every item is done. Create a report next.",
      tone: "info",
      planningOutputLabel: planningOutput.label,
      planningOutputDetail: planningOutput.detail,
      planningOutputTone: planningOutput.tone,
      actionItems: actionItems.slice(0, 4),
      reviewNotes,
    };
  }

  if (reportCount > 0) {
    return {
      label: "Items still missing",
      reason: "A report is linked, but other items are still missing.",
      tone: "warning",
      planningOutputLabel: planningOutput.label,
      planningOutputDetail: planningOutput.detail,
      planningOutputTone: planningOutput.tone,
      actionItems: actionItems.slice(0, 4),
      reviewNotes,
    };
  }

  return {
    label: "Not ready for review",
    reason: "Some items are still missing.",
    tone: readiness.readyCheckCount === 0 ? "neutral" : "warning",
    planningOutputLabel: planningOutput.label,
    planningOutputDetail: planningOutput.detail,
    planningOutputTone: planningOutput.tone,
    actionItems: actionItems.slice(0, 4),
    reviewNotes,
  };
}
