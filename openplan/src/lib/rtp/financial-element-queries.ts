/**
 * Reading an RTP cycle's financial element.
 *
 * Extracted from the cycle page rather than left inline, for the reason
 * CLAUDE.md gives: a shared capability that lives inside one of its callers
 * gets reimplemented wrongly by the next one. The export route, the board
 * packet and the public draft-review page all need exactly these three reads
 * and exactly this mapping, and the mapping is where the traps are —
 * PostgREST returns NUMERIC as a string, and an absent cost must stay absent
 * rather than becoming zero.
 *
 * The raw results are returned alongside the mapped rows so the CALLER decides
 * how to disclose a failure. A loader that swallowed the error and returned an
 * empty array would let a page render "this plan has recorded no revenue" over
 * a read that failed — which is the same defect class as telling a planner
 * their portfolio is empty.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PerformanceResult, ResultEntry } from "./performance-results";
import { readEveryPageAsResult, readEveryPageByIds } from "@/lib/supabase/paged-read";
import { isMissingPublicTable } from "@/lib/supabase/pending-schema";
import type {
  RtpFinancialLineInput,
  RtpFiscalEntryKind,
  RtpHorizonBandInput,
} from "./fiscal-constraint";

type QueryResult = { data: unknown; error: { message?: string | null } | null };

export type RtpFinancialElementSupabaseLike = Pick<SupabaseClient, "from">;

/** The projection every surface must select before rendering a band. */
export const RTP_HORIZON_BAND_COLUMNS =
  "id, label, start_year, end_year, escalation_target_year, cost_estimate_basis, sort_order";

/** The projection every surface must select before rendering the ledger. */
export const RTP_FINANCIAL_ASSUMPTION_COLUMNS =
  "id, horizon_band_id, entry_kind, source_name, amount, amount_basis_year, notes";

/** The projection every surface must select before rendering a measure. */
export const RTP_PERFORMANCE_MEASURE_COLUMNS =
  "id, measure_key, label, unit, baseline_value::text, baseline_year, target_value::text, target_year, data_source, notes, sort_order, updated_at";

export interface RtpPerformanceMeasureView {
  id: string;
  measureKey: string;
  updatedAt: string;
  label: string;
  unit: string | null;
  /** Kept as returned. A baseline of 0 is a real measurement, not an absence. */
  baselineValue: number | string | null;
  baselineYear: number | null;
  targetValue: number | string | null;
  targetYear: number | null;
  dataSource: string | null;
  notes: string | null;
  sortOrder: number;
}

/**
 * The engine's line shape plus `notes`, which the engine has no use for and the
 * editor renders. Declared here rather than widening RtpFinancialLineInput so
 * the fiscal calculation's input stays exactly what it reads.
 */
export interface RtpFinancialElementLine extends RtpFinancialLineInput {
  notes: string | null;
}

export interface RtpFinancialElement {
  bands: RtpHorizonBandInput[];
  lines: RtpFinancialElementLine[];
  measures: RtpPerformanceMeasureView[];
  /** Raw results, so the caller can classify and disclose each failure itself. */
  results: { bands: QueryResult; lines: QueryResult; measures: QueryResult };
}

export type RtpHorizonBandRow = {
  id: string;
  label: string;
  start_year: number;
  end_year: number;
  escalation_target_year: number | null;
  cost_estimate_basis: string;
  sort_order: number;
};

export type RtpFinancialAssumptionRow = {
  id: string;
  horizon_band_id: string;
  entry_kind: string;
  source_name: string;
  amount: number | string | null;
  amount_basis_year: number | null;
  notes: string | null;
};

type MeasureRow = {
  id: string;
  measure_key: string;
  updated_at: string;
  label: string;
  unit: string | null;
  baseline_value: number | string | null;
  baseline_year: number | null;
  target_value: number | string | null;
  target_year: number | null;
  data_source: string | null;
  notes: string | null;
  sort_order: number;
};

export function toRtpHorizonBand(band: RtpHorizonBandRow): RtpHorizonBandInput {
  return {
    id: band.id,
    label: band.label,
    startYear: band.start_year,
    endYear: band.end_year,
    escalationTargetYear: band.escalation_target_year,
    // Anything the database does not recognise falls back to itemized rather
    // than being rendered raw to a planner.
    costEstimateBasis: band.cost_estimate_basis === "banded" ? "banded" : "itemized",
    sortOrder: band.sort_order,
  };
}

export function toRtpFinancialLine(line: RtpFinancialAssumptionRow): RtpFinancialElementLine {
  return {
    id: line.id,
    horizonBandId: line.horizon_band_id,
    entryKind: line.entry_kind as RtpFiscalEntryKind,
    sourceName: line.source_name,
    amount: line.amount,
    amountBasisYear: line.amount_basis_year,
    notes: line.notes,
  };
}

export async function loadRtpFinancialElement(
  supabase: RtpFinancialElementSupabaseLike,
  rtpCycleId: string,
  snapshot?: RtpPerformanceMeasureView[] | null
): Promise<RtpFinancialElement> {
  const [bandsResult, linesResult, measuresResult] = await Promise.all([
    readEveryPageAsResult<RtpHorizonBandRow>(
      (from, to) =>
        supabase
          .from("rtp_horizon_bands")
          .select(RTP_HORIZON_BAND_COLUMNS)
          .eq("rtp_cycle_id", rtpCycleId)
          .order("sort_order", { ascending: true })
          .order("start_year", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      "this plan has more periods than could be read"
    ),
    readEveryPageAsResult<RtpFinancialAssumptionRow>(
      (from, to) =>
        supabase
          .from("rtp_financial_assumptions")
          .select(RTP_FINANCIAL_ASSUMPTION_COLUMNS)
          .eq("rtp_cycle_id", rtpCycleId)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      "this plan has more revenue and cost lines than could be read"
    ),
    snapshot ? { data: [], error: null } : readEveryPageAsResult<MeasureRow>(
      (from, to) =>
        supabase
          .from("rtp_performance_measures")
          .select(RTP_PERFORMANCE_MEASURE_COLUMNS)
          .eq("rtp_cycle_id", rtpCycleId)
          .order("sort_order", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      "this plan has more performance measures than could be read"
    ),
  ]);

  const bands = (bandsResult.data ?? []).map(toRtpHorizonBand);

  const lines = (linesResult.data ?? []).map(toRtpFinancialLine);

  const measures = snapshot ?? (measuresResult.data ?? []).map((measure) => ({
    id: measure.id,
    measureKey: measure.measure_key,
    updatedAt: measure.updated_at,
    label: measure.label,
    unit: measure.unit,
    baselineValue: measure.baseline_value,
    baselineYear: measure.baseline_year,
    targetValue: measure.target_value,
    targetYear: measure.target_year,
    dataSource: measure.data_source,
    notes: measure.notes,
    sortOrder: measure.sort_order,
  }));

  return {
    bands,
    lines,
    measures,
    results: { bands: bandsResult, lines: linesResult, measures: measuresResult },
  };
}

export interface RtpHorizonBandOption {
  id: string;
  label: string;
  startYear: number;
  endYear: number;
}

type BandsByCycleSupabaseLike = {
  from(table: string): {
    select(columns: string): {
      in(
        column: string,
        values: readonly string[]
      ): {
        order(column: string, options: { ascending: boolean }): PromiseLike<QueryResult>;
      };
    };
  };
};

/**
 * The periods declared by each of several cycles, keyed by cycle.
 *
 * The project page needs this: a project can sit in more than one plan, and the
 * period that pays for it is a property of the plan it is in, so the options
 * offered against one link must come from THAT link's cycle. Getting this wrong
 * would let a planner file a cost under a period belonging to a different plan.
 */
export async function loadRtpHorizonBandsByCycle(
  supabase: BandsByCycleSupabaseLike,
  rtpCycleIds: readonly string[]
): Promise<{ byCycleId: Map<string, RtpHorizonBandOption[]>; result: QueryResult }> {
  if (rtpCycleIds.length === 0) {
    return { byCycleId: new Map(), result: { data: [], error: null } };
  }

  const result = await supabase
    .from("rtp_horizon_bands")
    .select("id, rtp_cycle_id, label, start_year, end_year, sort_order")
    .in("rtp_cycle_id", rtpCycleIds)
    .order("sort_order", { ascending: true });

  const byCycleId = new Map<string, RtpHorizonBandOption[]>();
  for (const row of (result.data ?? []) as Array<{
    id: string;
    rtp_cycle_id: string;
    label: string;
    start_year: number;
    end_year: number;
  }>) {
    const list = byCycleId.get(row.rtp_cycle_id) ?? [];
    list.push({ id: row.id, label: row.label, startYear: row.start_year, endYear: row.end_year });
    byCycleId.set(row.rtp_cycle_id, list);
  }

  return { byCycleId, result };
}

/** Without the view nobody can have entered a result, so a document made without it leaves nothing out. */
export function resultsNotInstalled(error: { message: string; code?: string | null } | null) {
  return isMissingPublicTable(error, "rtp_measure_results");
}

/** The view applies workspace, place and series matching. A public link covers only its own plan. */
export function readPerformanceResults<Mode extends "editor" | "document" | "public">(
  client: RtpFinancialElementSupabaseLike, workspaceId: string, cycles: string[], mode: Mode
) {
  const columns = "id, rtp_cycle_id, measure_id, label, plan_title, own_plan, yr, value, unit, source, target_value, target_year, unit_differs, difference, corrects, withdrawn";
  const failure = "Performance results could not be loaded.";
  // Batches run concurrently. A pre-installation answer is credible only if
  // every batch failed on its first page with that exact missing relation.
  let onlyMissing = true;
  return readEveryPageByIds<Mode extends "editor" ? ResultEntry : PerformanceResult>(
    cycles, async (ids, from, to) => {
      let query = client.from("rtp_measure_results")
        .select(mode === "editor" ? columns + ", measure_key, measure_label, note, reason, recorded_at" : columns, { count: "exact" })
        .eq("workspace_id", workspaceId).in("rtp_cycle_id", ids);
      query = query.eq(mode === "editor" ? "in_editor" : "in_document", true);
      if (mode === "public") query = query.eq("own_plan", true);
      const page = await query.order("rtp_cycle_id").order("sort_order").order("measure_id").order("yr").order("id").range(from, to);
      if (from || page?.data != null || !resultsNotInstalled(page?.error)) onlyMissing = false;
      return page?.error || Array.isArray(page?.data) ? page : { error: { message: failure }, data: null };
    }, failure, { exactCount: true }
  ).then((read) => {
    const incomplete = { data: null, error: { message: failure } };
    if (!onlyMissing && resultsNotInstalled(read.error)) return incomplete;
    // Reordering measures between pages can repeat a result without changing
    // the total. A carried result may legitimately appear in another plan.
    const seen = new Set<string>();
    for (const row of read.data ?? []) {
      const key = row.rtp_cycle_id + ":" + row.id;
      if (seen.has(key)) return incomplete;
      seen.add(key);
    }
    return read;
  }).catch(() => ({ data: null, error: { message: failure } }));
}
