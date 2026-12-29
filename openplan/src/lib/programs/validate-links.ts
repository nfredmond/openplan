import { linkValidator } from "@/lib/api/validate-links";
import { PROGRAM_LINK_TYPE_OPTIONS, type ProgramLinkType } from "@/lib/programs/catalog";

const LINK_TARGET_CONFIG: Record<
  ProgramLinkType,
  { table: string; identitySelect: string; labelField: "title" | "name" }
> = {
  plan: {
    table: "plans",
    identitySelect: "id, workspace_id, title",
    labelField: "title",
  },
  report: {
    table: "reports",
    identitySelect: "id, workspace_id, title",
    labelField: "title",
  },
  engagement_campaign: {
    table: "engagement_campaigns",
    identitySelect: "id, workspace_id, title",
    labelField: "title",
  },
  project_record: {
    table: "projects",
    identitySelect: "id, workspace_id, name",
    labelField: "name",
  },
};

export const validateProgramLinks = linkValidator(PROGRAM_LINK_TYPE_OPTIONS, LINK_TARGET_CONFIG, "batched");
