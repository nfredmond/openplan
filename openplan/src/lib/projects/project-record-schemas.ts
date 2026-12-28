import { z } from "zod";
import {
  PROJECT_DELIVERY_PHASES,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_PLAN_TYPE_MAX_LENGTH,
  PROJECT_STATUSES,
  PROJECT_SUMMARY_MAX_LENGTH,
} from "@/lib/projects/project-record-fields";

/**
 * Each refusal names its field and the reason. Both routes answer with the
 * first one, so "Invalid input" on a screen that does not hold the field is
 * not something a planner has to decode.
 */
const NAME_ISSUE = `Project name is required and may contain at most ${PROJECT_NAME_MAX_LENGTH} characters.`;
const SUMMARY_ISSUE = `Project description may contain at most ${PROJECT_SUMMARY_MAX_LENGTH.toLocaleString("en-US")} characters.`;
const PLAN_TYPE_ISSUE = `Project type is required and may contain at most ${PROJECT_PLAN_TYPE_MAX_LENGTH} characters.`;

export const projectNameSchema = z.string({ error: NAME_ISSUE }).trim().min(1, NAME_ISSUE).max(PROJECT_NAME_MAX_LENGTH, NAME_ISSUE);
export const projectSummarySchema = z.string({ error: SUMMARY_ISSUE }).trim().max(PROJECT_SUMMARY_MAX_LENGTH, SUMMARY_ISSUE);
export const projectPlanTypeSchema = z.string({ error: PLAN_TYPE_ISSUE }).trim().min(1, PLAN_TYPE_ISSUE).max(PROJECT_PLAN_TYPE_MAX_LENGTH, PLAN_TYPE_ISSUE);
export const projectStatusSchema = z.enum(PROJECT_STATUSES, { error: `Project status must be one of: ${PROJECT_STATUSES.join(", ")}.` });
export const projectDeliveryPhaseSchema = z.enum(PROJECT_DELIVERY_PHASES, { error: `Delivery phase must be one of: ${PROJECT_DELIVERY_PHASES.join(", ")}.` });
