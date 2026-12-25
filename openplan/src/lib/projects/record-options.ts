import { titleize } from "@/lib/ui/value-label";

/**
 * The phases and package types a planner picks from, and the words every screen
 * prints for the saved value. One list, so a menu and a saved record agree.
 */
export const PROJECT_PHASE_OPTIONS = [
  { value: "initiation", label: "Initiation" },
  { value: "procurement", label: "Procurement" },
  { value: "environmental", label: "Environmental" },
  { value: "outreach", label: "Outreach" },
  { value: "programming", label: "Programming" },
  { value: "ps_e", label: "PS&E" },
  { value: "row_utilities", label: "ROW / Utilities" },
  { value: "advertise_award", label: "Advertise / Award" },
  { value: "construction", label: "Construction" },
  { value: "closeout", label: "Closeout" },
  { value: "other", label: "Other" },
] as const;

export const SUBMITTAL_TYPE_OPTIONS = [
  { value: "authorization_packet", label: "Authorization packet" },
  { value: "invoice_backup", label: "Invoice backup" },
  { value: "environmental_package", label: "Environmental package" },
  { value: "hearing_record", label: "Hearing record" },
  { value: "ps_e", label: "PS&E" },
  { value: "reimbursement", label: "Reimbursement" },
  { value: "progress_report", label: "Progress report" },
  { value: "other", label: "Other" },
] as const;

export function projectPhaseLabel(value: string | null | undefined): string {
  return PROJECT_PHASE_OPTIONS.find((option) => option.value === value)?.label ?? titleize(value);
}

export function submittalTypeLabel(value: string | null | undefined): string {
  return SUBMITTAL_TYPE_OPTIONS.find((option) => option.value === value)?.label ?? titleize(value);
}

/** The type as a noun: "Invoice backup packet", and never "Authorization packet packet". */
export function submittalPacketLabel(value: string | null | undefined): string {
  const label = submittalTypeLabel(value);
  return /(packet|package|report|record)$/i.test(label) ? label : `${label} packet`;
}
