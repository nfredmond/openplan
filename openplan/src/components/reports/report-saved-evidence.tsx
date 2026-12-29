import { formatWorkspaceRecordTime } from "@/lib/time/workspace-calendar";
import type { ComponentProps } from "react";
import type { ReportDetailControls } from "@/components/reports/report-detail-controls";
import { getManagedRunModeDefinition } from "@/lib/models/run-modes";
import { titleize } from "@/lib/reports/catalog";

type ReportSavedEvidenceProps = Pick<ComponentProps<typeof ReportDetailControls>,
  "modelRunOptions" | "citedModelRunIds" | "agreementEvidence" | "agreementCorridorSelections"
  | "guidedComparison" | "aerialOrthoCatalog" | "aerialOrthoSelections"
  | "safetyIngestOptions" | "safetyIngestSelections" | "evidenceSummary" | "fundingSummary" | "calendar"> & {
  citedModelRunDetails?: ComponentProps<typeof ReportDetailControls>["modelRunOptions"];
  citationLinksUnreadable?: boolean;
};

function formatAgreementNumber(value: number | null, style: "percent" | "number" = "number") {
  if (value === null) return "Not available";
  return style === "percent"
    ? new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 }).format(value)
    : new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(value);
}

/** Each entry's text, with a short id only where two entries would otherwise read the same. */
function tellApart<T>(items: T[], idOf: (item: T) => string, textOf: (item: T) => string) {
  const texts = items.map(textOf);
  return items.map((item, index) => ({ item, text: texts.indexOf(texts[index]) === texts.lastIndexOf(texts[index])
    ? texts[index] : `${texts[index]} (${idOf(item).slice(0, 8)})` }));
}

/** Show current saved choices without mounting editors or discovering new evidence. */
export function ReportSavedEvidence({
  modelRunOptions = [], citedModelRunIds = [], citedModelRunDetails = [], citationLinksUnreadable = false,
  agreementEvidence = [], agreementCorridorSelections = [],
  guidedComparison, aerialOrthoCatalog, aerialOrthoSelections = [],
  safetyIngestOptions = [], safetyIngestSelections = [], evidenceSummary, fundingSummary, calendar = null,
}: ReportSavedEvidenceProps) {
  const runOf = (id: string) => modelRunOptions.find((candidate) => candidate.id === id)
    ?? citedModelRunDetails.find((detail) => detail.id === id);
  const agreementNames = tellApart(agreementEvidence, ({ modelRunId }) => modelRunId,
    ({ modelRunId }) => runOf(modelRunId)?.title ?? "Cited model run");
  return <article className="module-section-surface min-w-0 space-y-4 [overflow-wrap:anywhere]" aria-label="Saved report evidence">
    <h2 className="module-section-title">Saved report evidence</h2>
    <p>These selections reflect the latest saved report. Existing downloads retain the evidence saved when they were generated.</p>

    {guidedComparison ? <section aria-label="Saved comparison">
      <h3>Saved baseline and build comparison</h3>
      <p>{guidedComparison.snapshotId ? "A saved comparison is included." : guidedComparison.problem ? "Saved comparison selection is unavailable." : "No saved comparison selected."}</p>
      {guidedComparison.includedRunIds.length > 0 ? <p>The saved comparison also cites {guidedComparison.includedRunIds.length} model run{guidedComparison.includedRunIds.length === 1 ? "" : "s"}.</p> : null}
      {guidedComparison.problem ? <p>{guidedComparison.problem} Older downloads do not change.</p> : null}
      <p>Prototype and inconclusive findings remain limited. This page does not verify the original files or who handled them.</p>
    </section> : null}

    <section aria-label="Saved model citations">
      <h3>Cited model runs</h3>
      {citationLinksUnreadable ? <p>Saved model citations are unavailable until the saved run links can be read.</p> : citedModelRunIds.length > 0 ? <ul>{tellApart(citedModelRunIds, (id) => id, (id) => {
        const option = runOf(id);
        return option
          ? `${option.title} · ${getManagedRunModeDefinition(option.engineKey).engineLabel} · ${titleize(option.status)}`
          : "Cited model run details unavailable";
      }).map(({ item: id, text }) => <li key={id}>{text}</li>)}</ul> : <p>No model citations are available from the sources that loaded.</p>}
      <p>Use these model runs only for screening.</p>
    </section>

    <section aria-label="Saved dual-model agreement">
      <h3>Dual-model agreement evidence</h3>
      <p>Agreement measures methodological sensitivity, not accuracy. The two model volumes are never averaged.</p>
      {citationLinksUnreadable ? <p>Comparison results could not be checked against the saved run citations.</p> : agreementEvidence.length === 0 ? <p>No comparison results are available from the sources that loaded.</p> : null}
      {agreementNames.map(({ item: { modelRunId, state }, text: name }) => {
        return <section key={modelRunId} aria-label={`Agreement for ${name}`} className="space-y-2 rounded-lg border p-3">
          <h4>{name}</h4>
          {state.status !== "verified" ? <p>Agreement {state.status}: {state.reason}</p> : <>
            <p>{state.agreement.methods.first} vs. {state.agreement.methods.second} · {state.agreement.permittedAttributionScale}-level attribution</p>
            <p>{formatAgreementNumber(state.agreement.aggregate.agreeShareMeaningfulLinks, "percent")} agree on meaningful links</p>
            {state.agreement.mandatoryCaveats.map((caveat) => <p key={caveat}>{caveat}</p>)}
            {state.agreement.namedCorridors.length > 0 ? <ul>{state.agreement.namedCorridors.map((corridor) => {
              const selected = agreementCorridorSelections.some((selection) => selection.modelRunId === modelRunId && selection.corridor === corridor.corridor);
              return <li key={corridor.corridor}>
                <strong>{corridor.corridor}</strong>. {selected ? "Selected in saved report" : "Not selected in saved report"}.
                {" "}{state.agreement.methods.first} {formatAgreementNumber(corridor.firstVolume)} · {state.agreement.methods.second} {formatAgreementNumber(corridor.secondVolume)} · GEH {formatAgreementNumber(corridor.geh)} · {titleize(corridor.classification)}
              </li>;
            })}</ul> : <p>No named corridors are present in these verified results.</p>}
          </>}
        </section>;
      })}
      <h4>Saved corridor selections</h4>
      {agreementCorridorSelections.length > 0 ? <ul>{tellApart(agreementCorridorSelections, ({ modelRunId }) => modelRunId,
        ({ modelRunId, corridor }) => `${corridor} · ${runOf(modelRunId)?.title ?? "model run details unavailable"}`,
      ).map(({ item, text }) => <li key={`${item.modelRunId}:${item.corridor}`}>{text}</li>)}</ul> : <p>No corridors are selected in the saved report.</p>}
      <p>The saved choices still apply when comparison values are unavailable. Verified runs include overall results. Only selected corridors appear in the report.</p>
    </section>

    <section aria-label="Saved aerial image">
      <h3>Aerial image</h3>
      {aerialOrthoSelections.length > 0 ? <ul>{tellApart(aerialOrthoSelections, ({ custodyId }) => custodyId, ({ custodyId }) => {
        const layer = aerialOrthoCatalog?.layers.find((candidate) => candidate.custodyId === custodyId);
        return layer ? [layer.missionTitle,
          layer.collectedAt ? `Captured ${formatWorkspaceRecordTime(layer.collectedAt, calendar)}` : "Capture date not recorded",
          layer.pixelSizeM ? `${layer.pixelSizeM.toLocaleString("en-US")} m/pixel` : "Resolution not recorded",
        ].join(" · ") : "Selected image details unavailable";
      }).map(({ item, text }) => <li key={item.custodyId}>{text}</li>)}</ul> : <p>No aerial image is selected in the saved report.</p>}
      {aerialOrthoCatalog && aerialOrthoCatalog.state !== "verified" ? <p>Aerial images {aerialOrthoCatalog.state}. {aerialOrthoCatalog.notes.join(" ")}</p> : null}
      <p>For orientation only. The image is not survey-grade and not evidence of property boundaries or legal location. Generating a report does not make the image public.</p>
    </section>

    <section aria-label="Saved crash evidence">
      <h3>Crash evidence</h3>
      {safetyIngestSelections.length > 0 ? <ul>{tellApart(safetyIngestSelections, ({ ingestId }) => ingestId, ({ ingestId }) => {
        const option = safetyIngestOptions.find((candidate) => candidate.id === ingestId);
        return option
          ? `${option.sourceLabel} · ${option.crashCount.toLocaleString("en-US")} reported · ${option.geocodedCount.toLocaleString("en-US")} mappable · ${formatWorkspaceRecordTime(option.createdAt, calendar)}`
          : "Selected acquisition details unavailable";
      }).map(({ item, text }) => <li key={item.ingestId}>{text}</li>)}</ul> : <p>No crash acquisition is selected in the saved report.</p>}
      <p>The generated report freezes only the selected acquisition and discloses its mappable count and limits.</p>
    </section>

    {evidenceSummary ? <section aria-label="Saved evidence summary">
      <h3>What this report rests on</h3><p>{evidenceSummary.headline}</p><p>{evidenceSummary.detail}</p>
      {evidenceSummary.blockedGateDetail ? <p>{evidenceSummary.blockedGateDetail}</p> : null}
    </section> : null}
    {fundingSummary ? <section aria-label="Saved funding summary">
      <h3>Funding</h3><p>{fundingSummary.headline}</p><p>{fundingSummary.detail}</p>
      {fundingSummary.timingDetail ? <p>{fundingSummary.timingDetail}</p> : null}
    </section> : null}
  </article>;
}
