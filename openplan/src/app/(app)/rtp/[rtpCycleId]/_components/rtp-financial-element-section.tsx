/**
 * The financial element of an RTP cycle, and its performance measures.
 *
 * Extracted from the cycle page rather than inlined, because the page hit its
 * 1,200-line cap — which is the right forcing function: this is the section a
 * board reads to decide whether the plan can be paid for, and it deserves its
 * own file.
 *
 * A SERVER component. It renders a computed answer and mounts the three client
 * editors; it does no I/O of its own, so the page stays the single place that
 * decides what was read and what failed.
 */
import Link from "next/link";
import { Coins, ScrollText, Target } from "lucide-react";
import { RtpFinancialLedgerEditor } from "@/components/rtp/rtp-financial-ledger-editor";
import { RtpHorizonBandEditor } from "@/components/rtp/rtp-horizon-band-editor";
import { RtpPerformanceMeasureEditor } from "@/components/rtp/rtp-performance-measure-editor";
import { StateBlock } from "@/components/ui/state-block";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  buildRtpFiscalConstraint,
  describeRtpFiscalConstraint,
  rtpFiscalVerdictLabel,
  rtpFiscalVerdictTone,
  type RtpFiscalConstraintInput,
} from "@/lib/rtp/fiscal-constraint";
import { RtpFinancialTable } from "@/components/rtp/rtp-financial-table";

type BandProp = React.ComponentProps<typeof RtpHorizonBandEditor>["bands"];
type LineProp = React.ComponentProps<typeof RtpFinancialLedgerEditor>["lines"];
type MeasureProp = React.ComponentProps<typeof RtpPerformanceMeasureEditor>["measures"];
/**
 * Which rows were copied out of a document, keyed by row id. Passed straight
 * through to the two editors, which render the page citation beside the figure
 * (Q2 — provenance everywhere, including in-app).
 */
type TranscriptionProp = React.ComponentProps<typeof RtpFinancialLedgerEditor>["transcriptions"];

export function RtpFinancialElementSection({
  rtpCycleId,
  cycleHorizonStartYear,
  cycleHorizonEndYear,
  cycleFinancialBasisYear,
  annualInflationRate,
  projects,
  readFailed,
  bands,
  lines,
  measures,
  measuresReadFailed,
  canWrite,
  lineTranscriptions,
  measureTranscriptions,
}: {
  rtpCycleId: string;
  cycleHorizonStartYear: number | null;
  cycleHorizonEndYear: number | null;
  cycleFinancialBasisYear: number | null;
  annualInflationRate: number | string | null;
  projects: RtpFiscalConstraintInput["projects"];
  readFailed: boolean;
  bands: BandProp;
  lines: LineProp;
  measures: MeasureProp;
  measuresReadFailed: boolean;
  canWrite: boolean;
  lineTranscriptions: TranscriptionProp;
  measureTranscriptions: TranscriptionProp;
}) {
  // Computed here rather than on the page: it is a pure function of data the
  // page already passes down, and keeping it beside the markup that renders it
  // means the verdict and the table can never describe different inputs.
  const constraint = buildRtpFiscalConstraint({
    cycleHorizonStartYear,
    cycleHorizonEndYear,
    cycleFinancialBasisYear,
    annualInflationRate,
    bands,
    lines,
    projects,
  });

  return (
    <>

  {/*
    THE FINANCIAL ELEMENT. It lives in the WIDE column deliberately. The
    narrow aside beside it already carries a six-across metric grid, and
    a revenue ledger appended there would be unreadable — which is how a
    financial element ends up rewritten as prose inside a markdown
    chapter, leaving the constraint check with no rendered surface at
    all. A verdict no planner can see is the defect this module has
    shipped a dozen times.
  */}
  <article className="module-section-surface">
    <div className="module-section-header">
      <div className="module-section-heading">
        <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Financial element</h2>
        <p className="module-section-description">
          The constrained program, the revenue behind it, and the cost of operating and
          maintaining the system, compared period by period.
        </p>
      </div>
      <span className="flex h-11 w-11 items-center justify-center rounded-[0.6rem] border border-border/70 bg-muted/40 text-muted-foreground">
        <Coins className="h-5 w-5" />
      </span>
    </div>

    {/*
      THE WAY IN TO THE DOCUMENT LANE, from the section whose figures it fills.
      A capability nobody can reach from the surface it serves is this
      repository's most expensive recurring defect; the review screen is
      reachable from here because this is where a planner is when they are
      about to retype a revenue table out of a PDF.
    */}
    <Link href={`/rtp/${rtpCycleId}/extraction`} className="module-inline-action w-fit">
      <ScrollText className="h-4 w-4" />
      Copy these figures out of the plan document
    </Link>

    {readFailed ? (
      <StateBlock
        tone="danger"
        title="Financial element unavailable"
        description="Part of this plan's finances could not be loaded, so no comparison of costs and revenue is shown. This is not a finding that the plan has no revenue or no costs. Do not re-enter figures on the strength of this page."
      />
    ) : (
      <div className="space-y-4">
        <div className="rounded-[0.5rem] border border-border/60 bg-muted/20 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              tone={rtpFiscalVerdictTone(constraint)}
              className="shrink whitespace-normal [overflow-wrap:anywhere]"
            >
              {rtpFiscalVerdictLabel(constraint)}
            </StatusBadge>
            <span className="text-xs text-muted-foreground">
              {constraint.dollarBasis === "year_of_expenditure"
                ? `Year-of-expenditure dollars at ${Number(((constraint.inflationRate ?? 0) * 100).toFixed(3))}% a year`
                : "Constant dollars: no inflation rate recorded"}
            </span>
            {canWrite ? (
              <Link href={`/rtp/${rtpCycleId}`} className="module-inline-action w-fit">
                {constraint.inflationRate === null ? "Set the inflation rate" : "Change the inflation rate"}
              </Link>
            ) : null}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {describeRtpFiscalConstraint(constraint)}
          </p>
          {constraint.unresolvedProjects.length > 0 ? (
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              {constraint.unresolvedProjects.map((item) => (
                <li key={item.linkId}>
                  {item.projectName ?? "An unnamed project"}:{" "}
                  {item.reason === "unpriced" ? "no cost recorded" : "not assigned to a period"}
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <RtpFinancialTable bands={constraint.bands} audience="staff" />

        <RtpHorizonBandEditor
          rtpCycleId={rtpCycleId}
          bands={bands}
          canWrite={canWrite}
        />
        <RtpFinancialLedgerEditor
          rtpCycleId={rtpCycleId}
          bands={bands}
          lines={lines}
          canWrite={canWrite}
          transcriptions={lineTranscriptions}
        />
      </div>
    )}
  </article>

  <article className="module-section-surface">
    <div className="module-section-header">
      <div className="module-section-heading">
        <h2 className="min-w-0 break-words [overflow-wrap:anywhere] module-section-title">Performance measures</h2>
        <p className="module-section-description">
          Baselines and targets, with the source each baseline came from.
        </p>
      </div>
      <span className="flex h-11 w-11 items-center justify-center rounded-[0.6rem] border border-border/70 bg-muted/40 text-muted-foreground">
        <Target className="h-5 w-5" />
      </span>
    </div>

    {measuresReadFailed ? (
      <StateBlock
        tone="danger"
        title="Performance measures unavailable"
        description="This plan's performance measures could not be loaded, so none are listed. This is not a finding that the plan has none."
      />
    ) : (
      <RtpPerformanceMeasureEditor
        rtpCycleId={rtpCycleId}
        measures={measures}
        canWrite={canWrite}
        transcriptions={measureTranscriptions}
      />
    )}
  </article>

    </>
  );
}
