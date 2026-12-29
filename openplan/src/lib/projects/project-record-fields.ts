/**
 * The editable fields of a project record, and the vocabulary they accept.
 *
 * WHY THIS MODULE. `POST /api/projects` and `PATCH /api/projects/[projectId]`
 * write the same five columns. Two hand-written schemas for one row is how
 * create and edit drift: a status the create form accepts and the edit form
 * rejects is a bug nobody notices until a planner is stuck mid-workflow.
 *
 * It also fixes a real gap in the create path. `status` and `delivery_phase`
 * carry CHECK constraints in `20260313000011_projects_module.sql`, but the
 * create schema validated them only as `z.string().min(1).max(40)` — so an
 * unrecognized status reached Postgres and came back as a 500 that reads like
 * saving is broken, rather than a 400 naming the allowed values.
 * The schemas are in `project-record-schemas.ts`, for the server: forms import
 * this file, and a form does not need the validation library to list options.
 * `project-record-fields.test.ts` reads the migration to prove these lists still
 * match the constraints.
 *
 * `plan_type` is deliberately NOT an enum: the column has no CHECK, because the
 * kinds of plan an agency runs vary by agency and by country, and pinning that
 * vocabulary in code would be exactly the sort of hardcoding a planner outside
 * the original scope would have to edit source to escape.
 */

export const PROJECT_STATUSES = ["draft", "active", "on_hold", "complete"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const PROJECT_DELIVERY_PHASES = [
  "scoping",
  "analysis",
  "engagement",
  "programming",
  "delivery",
  "complete",
] as const;
export type ProjectDeliveryPhase = (typeof PROJECT_DELIVERY_PHASES)[number];

/** Defaults the create path applies when a field is omitted. */
export const PROJECT_DEFAULT_STATUS: ProjectStatus = "active";
export const PROJECT_DEFAULT_DELIVERY_PHASE: ProjectDeliveryPhase = "scoping";
export const PROJECT_DEFAULT_PLAN_TYPE = "corridor_plan";

/** The limits the forms state and enforce, so a planner meets them where the field is. */
export const PROJECT_NAME_MAX_LENGTH = 120;
export const PROJECT_SUMMARY_MAX_LENGTH = 2000;
export const PROJECT_PLAN_TYPE_MAX_LENGTH = 80;

/**
 * Statuses that mean "this project is no longer being worked".
 *
 * `DELETE` refuses a project that carries downstream evidence and points here
 * instead: retiring a project is a status change, which is reversible, where a
 * delete is not. See `project-delete-preconditions.ts`.
 */
export const PROJECT_RETIRED_STATUSES: readonly ProjectStatus[] = ["complete"];

/** Human-facing labels. Kept beside the vocabulary so a new value cannot ship unlabelled. */
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  draft: "Draft",
  active: "Active",
  on_hold: "On hold",
  complete: "Complete",
};

/**
 * The plan types the new-project form offers, as stored and as a planner
 * reads them. Plan type is free text (the kinds of plan an agency runs vary by
 * agency and country), so this is not the whole vocabulary.
 */
export const PROJECT_PLAN_TYPE_OPTIONS = [
  { value: "corridor_plan", label: "Corridor plan" },
  { value: "active_transportation_plan", label: "Active transportation plan" },
  { value: "safety_plan", label: "Safety plan" },
  { value: "regional_plan", label: "Regional / program plan" },
] as const;

/**
 * A stored plan type as a planner reads it. A value the form offers prints its
 * label; a stored code in the same lower_snake form prints as words
 * ("capital_program" as "Capital program"); anything a planner typed prints
 * as typed.
 */
export function projectPlanTypeLabel(value: string | null | undefined): string {
  const stored = value?.trim() ?? "";
  if (!stored) return "Not set";
  const option = PROJECT_PLAN_TYPE_OPTIONS.find((entry) => entry.value === stored);
  if (option) return option.label;
  if (!/^[a-z0-9]+(_[a-z0-9]+)+$/.test(stored)) return stored;
  const words = stored.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * What to store for a plan type typed or picked as words. A label OpenPlan
 * prints goes back to its code, so an edit elsewhere on the form does not
 * change the stored type. Anything else is stored as typed.
 */
export function projectPlanTypeFromText(text: string, stored: string): string {
  const typed = text.trim();
  const same = (label: string) => label.toLowerCase() === typed.toLowerCase();
  if (stored.trim() && same(projectPlanTypeLabel(stored))) return stored;
  return PROJECT_PLAN_TYPE_OPTIONS.find((option) => same(option.label))?.value ?? text;
}

/** Stored record codes whose label is not their own words. */
const RECORD_CODE_LABELS: Readonly<Record<string, string>> = {
  ps_e: "PS&E",
  row_utilities: "ROW / Utilities",
  advertise_award: "Advertise / Award",
  revise_and_resubmit: "Returned for revision",
};

/**
 * A stored code on a project record (a status, phase or type) as a planner
 * reads it, in sentence case: "internal_review" as "Internal review",
 * "ps_e" as "PS&E". These are the labels the record forms offer.
 */
export function recordCodeLabel(value: string | null | undefined): string {
  const stored = value?.trim() ?? "";
  if (!stored) return "Unknown";
  if (Object.hasOwn(RECORD_CODE_LABELS, stored)) return RECORD_CODE_LABELS[stored];
  const words = stored.replace(/[_-]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const PROJECT_DELIVERY_PHASE_LABELS: Record<ProjectDeliveryPhase, string> = {
  scoping: "Scoping",
  analysis: "Analysis",
  engagement: "Engagement",
  programming: "Programming",
  delivery: "Delivery",
  complete: "Complete",
};
