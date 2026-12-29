import type { MetricDelta } from "@/lib/analysis/compare";
import type { OverlayIdentity } from "@/lib/analysis/map-view-state";
import type { SourceTransparencyItem } from "@/lib/analysis/source-transparency";
import type { StatusTone } from "@/lib/ui/status";

export type ResultScoreTile = {
  label: string;
  value: string;
  note: string;
  emphasis?: boolean;
  estimated?: boolean;
  estimatedNote?: string;
};

export type ResultStatusBadge = {
  label: string;
  tone: StatusTone;
  /**
   * Hover text. Supplementary only — a badge whose meaning exists ONLY in a
   * tooltip is unreachable for anyone on touch or a screen reader, so anything
   * load-bearing must also be rendered as visible text somewhere on the card.
   */
  title?: string;
};

export type MapViewSummaryItem = {
  label: string;
  value: string;
  /** Set on an overlay row. The label alone cannot say which dataset it was. */
  overlay?: OverlayIdentity;
};

export type MapViewComparisonRow = {
  label: string;
  current: string;
  baseline: string;
  /** Null when either run did not record the setting, so the two were not compared. */
  changed: boolean | null;
};

export type PlanningSignal = {
  label: string;
  value: string;
  note: string;
  estimated?: boolean;
  estimatedNote?: string;
};

export type GeospatialSourceCard = {
  label: string;
  status: string;
  detail: string;
  tone: StatusTone;
};

export type DisclosureItem = {
  title: string;
  detail: string;
  tone: StatusTone;
};

export type ComparisonNarrativeLead = {
  title: string;
  detail: string;
  tone: StatusTone;
};

export type ComparisonDelta = MetricDelta;
export type SourceTransparency = SourceTransparencyItem;
