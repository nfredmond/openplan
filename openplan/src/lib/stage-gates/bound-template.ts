import {
  resolveWorkspaceStageGateBinding,
  type StageGateTemplateBinding,
  type StageGateTemplateResolveOptions,
} from "@/lib/stage-gates/template-loader";

export type BoundStageGateTemplate = {
  binding: StageGateTemplateBinding | null;
  /** The bound template's id, or null when no board may be rendered at all. */
  templateId: string | null;
  /**
   * Why there is no bound template, phrased for a planner and naming which of
   * the two failures happened. Null exactly when `templateId` is set.
   */
  unavailableReason: string | null;
  /** Audit only. The planner needs the remedy, not the stored identifier. */
  unregisteredTemplateId: string | null;
};

/**
 * @param workspaceRow the row read with `STAGE_GATE_BINDING_WORKSPACE_COLUMNS`
 * @param readError the error that read returned, or null — passing it is what
 *   separates "could not be read" from "read fine, nothing bound"; without it
 *   a failed read arrives as a null row and is indistinguishable from a
 *   workspace that has genuinely stated nothing.
 */
export function resolveBoundStageGateTemplate(
  workspaceRow: unknown,
  readError?: { message?: string | null } | null,
  options?: Omit<StageGateTemplateResolveOptions, "jurisdiction">
): BoundStageGateTemplate {
  // A readable workspace may use a disclosed interim template. A missing
  // workspace cannot establish even that much.
  if (readError || !workspaceRow || typeof workspaceRow !== "object" || Array.isArray(workspaceRow)) {
    return {
      binding: null,
      templateId: null,
      unavailableReason: "the workspace review template could not be read",
      unregisteredTemplateId: null,
    };
  }

  const resolution = resolveWorkspaceStageGateBinding(workspaceRow, options);

  if (resolution.kind === "resolved") {
    return {
      binding: resolution.binding,
      templateId: resolution.binding.templateId,
      unavailableReason: null,
      unregisteredTemplateId: null,
    };
  }

  if (resolution.kind === "unknown_template") {
    return {
      templateId: null,
      binding: null,
      unavailableReason: "the workspace uses a review template that is unavailable here",
      unregisteredTemplateId: resolution.requestedTemplateId,
    };
  }

  return {
    templateId: null,
    binding: null,
    unavailableReason: "no review template is available here",
    unregisteredTemplateId: null,
  };
}
