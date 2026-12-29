import { linkValidator } from "@/lib/api/validate-links";
import { PLAN_LINK_TYPE_OPTIONS, type PlanLinkType } from "@/lib/plans/catalog";

export const LINK_TARGET_CONFIG: Record<
  PlanLinkType,
  { table: string; identitySelect: string; labelField: "title" | "name" }
> = {
  scenario_set: {
    table: "scenario_sets",
    identitySelect: "id, workspace_id, title",
    labelField: "title",
  },
  engagement_campaign: {
    table: "engagement_campaigns",
    identitySelect: "id, workspace_id, title",
    labelField: "title",
  },
  report: {
    table: "reports",
    identitySelect: "id, workspace_id, title",
    labelField: "title",
  },
  project_record: {
    table: "projects",
    identitySelect: "id, workspace_id, name",
    labelField: "name",
  },
};

export const validatePlanLinks = linkValidator(PLAN_LINK_TYPE_OPTIONS, LINK_TARGET_CONFIG, "single");
