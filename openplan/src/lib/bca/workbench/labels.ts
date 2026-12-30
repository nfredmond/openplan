import { inWords } from "@/lib/text/words";
import type { BcaDocument } from "./schema";

/*
 * How the workbench says its stored values. The values themselves (`person-hour`,
 * `model-screening`, `review-required`) stay in the saved analysis, its JSON and
 * its data files; a screen, memo, report or workbook sheet prints these.
 */

/** A stored value inside a sentence: "person hour". */
export function bcaWords(value: string): string {
  return value.replace(/[-_]/g, " ");
}

/** A stored value standing alone, as in a list: "Person hour". */
export function bcaLabel(value: string): string {
  return inWords(bcaWords(value));
}

const BCA_CALCULATION_STATUS_LABELS: Record<string, string> = {
  calculated: "Calculated",
  "review-required": "Calculated, with checks open for review",
  incomplete: "Incomplete",
};
export function bcaCalculationStatusLabel(status: string): string {
  return BCA_CALCULATION_STATUS_LABELS[status] ?? status;
}

export function bcaIssueLabel(severity: "error" | "review"): string {
  return severity === "error" ? "Missing or incompatible input" : "Review";
}

/** What a stream counts, in the plural. */
export const BCA_COUNT_WORDS = {
  crash: "crashes",
  fatality: "fatalities",
  "serious-injury": "serious injuries",
  "minor-injury": "minor injuries",
} as const satisfies Partial<Record<BcaDocument["flows"][number]["unit"], string>>;
