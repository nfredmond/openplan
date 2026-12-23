import Link from "next/link";
import { buildOpenPlanPublicMetadata } from "@/lib/public-page-metadata";
import {
  NEVADA_COUNTY_CAVEATS_VERBATIM as caveatsVerbatim,
  NEVADA_COUNTY_FACILITY_RANKING as facilityRanking,
  NEVADA_COUNTY_MAX_APE_PERCENT as maxApePercent,
  NEVADA_COUNTY_RUN_CONTEXT as runContext,
  NEVADA_COUNTY_SCREENING_GATE as screeningGate,
  NEVADA_COUNTY_VALIDATION_METRICS as validationMetrics,
} from "@/lib/examples/nevada-county-2026-03-24";
import { PolicyList, ReadingPage } from "../reading-page";

export const metadata = buildOpenPlanPublicMetadata({
  title: "Nevada County traffic screening | Evidence catalog",
  description:
    "Compare a Nevada County traffic screening run with five 2023 Caltrans counts. Review the validation metrics, caveats and prototype-only limits.",
  path: "/examples",
});

function TrafficComparison() {
  return (
    <>
      <p>
        Caltrans reports annual average daily traffic in vehicles. The model reports daily
        passenger car equivalents (PCE). The ranks show each station’s position from highest to
        lowest volume in each series.
      </p>
      <table className="public-comparison">
        <caption>2023 Caltrans counts and AequilibraE results</caption>
        <thead>
          <tr>
            <th scope="col">Station</th>
            <th scope="col">Observed <span>vehicles/day</span></th>
            <th scope="col">Modeled <span>PCE/day</span></th>
          </tr>
        </thead>
        <tbody>
          {facilityRanking.map((row) => (
            <tr key={row.station}>
              <th scope="row">{row.station}</th>
              <td>{row.observed} <span>Rank {row.obsRank}</span></td>
              <td>{row.modeled} <span>Rank {row.modRank}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function ValidationMetrics() {
  return (
    <>
      <p>
        Absolute percent error (APE) measures the size of the difference relative to the
        observed count. Spearman’s rank correlation measures how closely the two rankings agree.
      </p>
      <table className="public-metrics">
        <caption>Validation metrics for the five stations</caption>
        <tbody>
          {validationMetrics.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              <td>{row.value}{row.note && <span>{row.note}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export default function ExamplesEvidenceCatalogPage() {
  return (
    <ReadingPage
      title="Nevada County traffic screening"
      intro={
        <>
          <p>
            On March 24, 2026, OpenPlan compared one AequilibraE run with five Caltrans
            count stations near Grass Valley, California. The largest absolute percent error was {maxApePercent}%.
            This run cannot support a traffic forecast or a planning decision.
          </p>
          <div className="public-study-limit">
            <h2>Screening status for this run</h2>
            <p><strong>{screeningGate.statusLabel}</strong></p>
            <p>{screeningGate.reason}</p>
          </div>
        </>
      }
      sections={[
        { id: "stations", title: "Observed and modeled traffic", content: <TrafficComparison /> },
        { id: "metrics", title: "Model error and station rankings", content: <ValidationMetrics /> },
        {
          id: "limitations",
          title: "Study limitations",
          content: (
            <>
              <p>
                The following caveats are quoted directly from the validation record. Results for
                these five stations do not establish accuracy elsewhere.
              </p>
              <PolicyList items={caveatsVerbatim} />
              <p>
                The <Link href="/legal">legal notice</Link> explains the limits on using model
                results. Qualified staff must review any AI-assisted drafts or data checks before use.
              </p>
            </>
          ),
        },
        {
          id: "sources",
          title: "Run details and sources",
          content: (
            <>
              <dl className="public-run-details">
                <div><dt>Run ID</dt><dd><code>{runContext.runId}</code></dd></div>
                <div><dt>Engine</dt><dd>{runContext.engine}</dd></div>
                <div><dt>Observed traffic</dt><dd>{runContext.countsSource}</dd></div>
                <div><dt>Record date</dt><dd><time dateTime={runContext.createdAt}>{runContext.createdAt}</time></dd></div>
              </dl>
              <p>
                The homepage map shows four of these five locations. Penn Valley Drive is west
                of the map. Roads come from 2023 Census TIGER/Line data and relief from the USGS
                3D Elevation Program. The points mark Caltrans count locations.
              </p>
              <p>
                Review the <a href="https://github.com/nfredmond/openplan/blob/main/workers/aequilibrae_worker/data/validation/nevada_county_priority_counts.csv">source counts</a> and the{" "}
                <a href="https://github.com/nfredmond/openplan/blob/main/openplan/src/lib/examples/nevada-county-2026-03-24.ts">published run record</a>.
              </p>
            </>
          ),
        },
        {
          id: "catalog",
          title: "Evidence catalog criteria",
          content: (
            <p>
              Each example documents a completed run and preserves its validation record, screening
              status and original caveats. The record describes that run only. It does not show
              how the software performs today. A change in status requires new calibration evidence.
            </p>
          ),
        },
      ]}
    >
      <div className="public-actions">
        <Link href="/sign-up" className="public-primary-link">Create your free workspace</Link>
        <Link href="/contact" className="public-secondary-link">Ask a question</Link>
      </div>
    </ReadingPage>
  );
}
