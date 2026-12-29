import type { ComponentProps } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReportSavedEvidence } from "@/components/reports/report-saved-evidence";
import type { VerifiedDualDemandAgreement } from "@/lib/models/verified-dual-demand-agreement";

function agreement(): VerifiedDualDemandAgreement {
  return {
    schemaVersion: "openplan.corridor_agreement.v2", modelRunId: "run-selected", artifactId: "artifact-saved",
    artifactSha256: "a".repeat(64), assignmentProfileSha256: "b".repeat(64),
    networkSettingsSha256: "c".repeat(64), networkStateSha256: "d".repeat(64),
    methods: { first: "AequilibraE", second: "ActivitySim" }, permittedAttributionScale: "corridor",
    thresholds: { minimumVolume: 100, gehClose: 5, gehMarginal: 10 },
    aggregate: { linksCompared: 4, linksCarryingMeaningfulTraffic: 4, agreeShareAllLinks: 0.75,
      agreeShareMeaningfulLinks: 0.75, divergeShareMeaningfulLinks: 0.25, agreeShareByVolume: 0.7, medianGehMeaningfulLinks: 2 },
    namedCorridors: [
      { corridor: "Saved Avenue", links: 2, firstVolume: 1200, secondVolume: 1300, geh: 2.83, classification: "agree" },
      { corridor: "Other Road", links: 2, firstVolume: 100, secondVolume: 300, geh: 14.14, classification: "diverge" },
    ],
    mandatoryCaveats: ["Synthetic screening result; not validated for project design."], isAverage: false,
  };
}

function savedInputs(): ComponentProps<typeof ReportSavedEvidence> {
  return {
    modelRunOptions: [
      { id: "run-selected", title: "Saved demand run", engineKey: "aequilibrae", status: "succeeded" },
      { id: "run-other", title: "Uncited demand run", engineKey: "behavioral_demand", status: "succeeded" },
    ],
    citedModelRunIds: ["run-selected", "run-missing"],
    agreementEvidence: [{ modelRunId: "run-selected", state: { status: "verified", agreement: agreement() } }],
    agreementCorridorSelections: [{ modelRunId: "run-selected", corridor: "Saved Avenue" }],
    guidedComparison: { projectId: "project-saved", snapshotId: "snapshot-saved", bindingSha256: "e".repeat(64),
      includedRunIds: ["run-selected"], problem: null, liveEvidenceStatus: "unassessed" },
    aerialOrthoCatalog: { state: "verified", notes: [], layers: [{ custodyId: "custody-saved", missionId: "mission-saved",
      projectId: "project-saved", missionTitle: "Saved flight", projectName: "Saved project", collectedAt: "2026-12-01T12:00:00Z",
      heldAt: null, checksumSha256: "f".repeat(64), byteSize: 1234, bounds: [-121, 38, -120, 39], nativeCrs: null, pixelSizeM: 0.25 }] },
    aerialOrthoSelections: [{ custodyId: "custody-saved" }],
    safetyIngestOptions: [{ id: "crash-saved", sourceLabel: "Saved crash pull", createdAt: "2026-12-01T12:00:00Z", crashCount: 12, geocodedCount: 9 }],
    safetyIngestSelections: [{ ingestId: "crash-saved" }],
    calendar: { timeZone: "America/Los_Angeles", source: "workspace_setting" },
    evidenceSummary: { headline: "Saved evidence headline", detail: "Saved evidence detail", blockedGateDetail: "Saved gate remains on hold." },
    fundingSummary: { headline: "Saved funding headline", detail: "Saved funding detail", timingDetail: "Saved deadline requires review." },
  };
}

afterEach(cleanup);

describe("ReportSavedEvidence", () => {
  it("shows the loaded saved values, citations, choices and limits without editors", () => {
    const input = savedInputs();
    render(<ReportSavedEvidence {...input} />);
    const panel = screen.getByRole("article", { name: "Saved report evidence" });
    expect(panel).toHaveTextContent("A saved comparison is included.");
    expect(panel).toHaveTextContent("The saved comparison also cites 1 model run.");
    expect(panel).toHaveTextContent("Prototype and inconclusive findings remain limited");
    expect(panel).toHaveTextContent("This page does not verify the original files or who handled them.");
    const citations = screen.getByRole("region", { name: "Saved model citations" });
    expect(citations).toHaveTextContent("Saved demand run");
    expect(within(citations).getByText("Saved demand run · Fast Screening · Succeeded")).toBeInTheDocument();
    // A cited run that no longer resolves is still listed, by what is known.
    expect(within(citations).getByText("Cited model run details unavailable")).toBeInTheDocument();
    expect(citations).not.toHaveTextContent("Uncited demand run");
    const values = screen.getByRole("region", { name: "Agreement for Saved demand run" });
    expect(within(values).getByRole("heading", { level: 4 })).toHaveTextContent(/^Saved demand run$/);
    expect(values).not.toHaveTextContent("Uncited demand run");
    expect(values).toHaveTextContent("AequilibraE vs. ActivitySim · corridor-level attribution");
    expect(values).toHaveTextContent("75% agree on meaningful links");
    expect(values).toHaveTextContent("Synthetic screening result; not validated for project design.");
    expect(within(values).getByText("Saved Avenue").closest("li")).toHaveTextContent("Selected in saved report. AequilibraE 1,200 · ActivitySim 1,300 · GEH 2.83 · Agree");
    expect(within(values).getByText("Other Road").closest("li")).toHaveTextContent("Not selected in saved report. AequilibraE 100 · ActivitySim 300 · GEH 14.14 · Diverge");
    expect(panel).toHaveTextContent("Agreement measures methodological sensitivity, not accuracy. The two model volumes are never averaged.");
    expect(screen.getByText("Saved flight · Captured December 1, 2026 at 04:00 (America/Los_Angeles) · 0.25 m/pixel")).toBeInTheDocument();
    expect(panel).toHaveTextContent("not survey-grade and not evidence of property boundaries or legal location");
    expect(panel).toHaveTextContent("Generating a report does not make the image public");
    expect(screen.getByText("Saved crash pull · 12 reported · 9 mappable · December 1, 2026 at 04:00 (America/Los_Angeles)")).toBeInTheDocument();
    // Names, dates and counts only: no record id, hash or storage wording.
    for (const internal of ["snapshot-saved", "run-selected", "run-missing", "custody-saved", "crash-saved", "artifact-saved",
      "SHA-256", "original bytes", "e".repeat(8), "f".repeat(8)]) expect(panel).not.toHaveTextContent(internal);
    for (const value of ["Saved evidence headline", "Saved evidence detail", "Saved gate remains on hold.",
      "Saved funding headline", "Saved funding detail", "Saved deadline requires review."]) expect(panel).toHaveTextContent(value);
    expect(panel).toHaveTextContent("Existing downloads retain the evidence saved when they were generated");
    expect(panel.querySelector("input, select, textarea, button, form")).toBeNull();
  });

  it("matches corridor selection by both run and corridor and preserves unresolved saved choices", () => {
    const input = savedInputs();
    input.agreementCorridorSelections = [{ modelRunId: "run-other", corridor: "Saved Avenue" },
      { modelRunId: "run-selected", corridor: "Missing Street" }];
    render(<ReportSavedEvidence {...input} />);
    const values = screen.getByRole("region", { name: "Agreement for Saved demand run" });
    expect(within(values).getByText("Saved Avenue").closest("li")).toHaveTextContent("Not selected in saved report");
    expect(values).not.toHaveTextContent("Missing Street");
    expect(screen.getByText("Missing Street · Saved demand run")).toBeInTheDocument();
    expect(screen.getByText("Saved Avenue · Uncited demand run")).toBeInTheDocument();
  });

  it.each(["absent", "unreadable", "invalid"] as const)("retains saved selections when agreement is %s", (status) => {
    const input = savedInputs();
    input.agreementEvidence = [{ modelRunId: "run-selected", state: { status, reason: "Saved agreement could not be verified." } }];
    render(<ReportSavedEvidence {...input} />);
    expect(screen.getByText(`Agreement ${status}: Saved agreement could not be verified.`)).toBeInTheDocument();
    expect(screen.getByText("Saved Avenue · Saved demand run")).toBeInTheDocument();
    expect(screen.queryByText(/75% agree|GEH 2.83/)).not.toBeInTheDocument();
  });

  it.each([null, 0])("keeps unavailable aggregate distinct from zero: %s", (value) => {
    const input = savedInputs();
    const evidence = agreement();
    evidence.aggregate.agreeShareMeaningfulLinks = value;
    evidence.namedCorridors = [];
    input.agreementEvidence = [{ modelRunId: "run-selected", state: { status: "verified", agreement: evidence } }];
    input.agreementCorridorSelections = [];
    render(<ReportSavedEvidence {...input} />);
    expect(screen.getByText(`${value === null ? "Not available" : "0%"} agree on meaningful links`)).toBeInTheDocument();
    expect(screen.getByText("No named corridors are present in these verified results.")).toBeInTheDocument();
    expect(screen.getByText("No corridors are selected in the saved report.")).toBeInTheDocument();
  });

  it("discloses missing selected records and catalog limits without printing their ids", () => {
    const input = savedInputs();
    input.aerialOrthoCatalog = { state: "unreadable", layers: [], notes: ["Held preview read failed."] };
    input.safetyIngestOptions = [];
    input.guidedComparison = { ...input.guidedComparison!, snapshotId: null, problem: "Saved binding is invalid." };
    render(<ReportSavedEvidence {...input} />);
    expect(within(screen.getByRole("region", { name: "Saved aerial image" })).getByRole("listitem")).toHaveTextContent(/^Selected image details unavailable$/);
    expect(screen.getByText("Aerial images unreadable. Held preview read failed.")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Saved crash evidence" })).getByRole("listitem")).toHaveTextContent(/^Selected acquisition details unavailable$/);
    expect(screen.getByText("Saved comparison selection is unavailable.")).toBeInTheDocument();
    expect(screen.getByText("Saved binding is invalid. Older downloads do not change.")).toBeInTheDocument();
    expect(screen.queryByText("No saved comparison selected.")).not.toBeInTheDocument();
  });

  it("shows recorded capture and resolution gaps", () => {
    const input = savedInputs();
    input.aerialOrthoCatalog!.layers[0].collectedAt = null;
    input.aerialOrthoCatalog!.layers[0].pixelSizeM = null;
    render(<ReportSavedEvidence {...input} />);
    expect(screen.getByText(/Capture date not recorded · Resolution not recorded/)).toBeInTheDocument();
  });

  it("does not select evidence from available options when nothing is saved", () => {
    const input = savedInputs();
    render(<ReportSavedEvidence modelRunOptions={input.modelRunOptions} safetyIngestOptions={input.safetyIngestOptions}
      aerialOrthoCatalog={input.aerialOrthoCatalog} guidedComparison={{ ...input.guidedComparison!, snapshotId: null, bindingSha256: null, includedRunIds: [] }} />);
    for (const value of ["No saved comparison selected.", "No model citations are available from the sources that loaded.", "No comparison results are available from the sources that loaded.",
      "No corridors are selected in the saved report.", "No aerial image is selected in the saved report.", "No crash acquisition is selected in the saved report."]) expect(screen.getByText(value)).toBeInTheDocument();
    expect(screen.queryByText(/Saved flight|Saved crash pull|Saved demand run/)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Saved evidence summary" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Saved funding summary" })).not.toBeInTheDocument();
  });

  it("names unavailable citation links without claiming an empty saved selection", () => {
    render(<ReportSavedEvidence citationLinksUnreadable agreementCorridorSelections={[{ modelRunId: "held-run", corridor: "Held Street" }]} />);
    expect(screen.getByRole("region", { name: "Saved model citations" })).toHaveTextContent("Saved model citations are unavailable until the saved run links can be read.");
    expect(screen.getByText("Comparison results could not be checked against the saved run citations.")).toBeInTheDocument();
    expect(screen.getByText("Held Street · model run details unavailable")).toBeInTheDocument();
    expect(screen.queryByText("No model citations are available from the sources that loaded.")).not.toBeInTheDocument();
    expect(screen.queryByText("No comparison results are available from the sources that loaded.")).not.toBeInTheDocument();
  });

  it("uses saved details beyond picker options only for cited IDs", () => {
    render(<ReportSavedEvidence citedModelRunIds={["old-run"]}
      citedModelRunDetails={[{ id: "old-run", title: "Older saved demand", engineKey: "aequilibrae", status: "succeeded" },
        { id: "unrelated-run", title: "Uncited detail", engineKey: "aequilibrae", status: "succeeded" }]}
      agreementEvidence={[{ modelRunId: "old-run", state: { status: "absent", reason: "Saved result unavailable." } }]} />);
    expect(within(screen.getByRole("region", { name: "Saved model citations" })).getByText("Older saved demand · Fast Screening · Succeeded")).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Agreement for Older saved demand" })).getByRole("heading")).toHaveTextContent(/^Older saved demand$/);
    expect(document.body).not.toHaveTextContent("Uncited detail");
    expect(document.body.querySelector("input, select, textarea, button, form")).toBeNull();
  });

  it("adds a short id only where two saved choices would otherwise read the same", () => {
    render(<ReportSavedEvidence citedModelRunIds={["11111111-aaaa", "22222222-bbbb", "33333333-cccc", "44444444-dddd"]}
      citedModelRunDetails={[{ id: "11111111-aaaa", title: "Base year", engineKey: "aequilibrae", status: "succeeded" },
        { id: "22222222-bbbb", title: "Base year", engineKey: "aequilibrae", status: "succeeded" },
        { id: "33333333-cccc", title: "Build year", engineKey: "aequilibrae", status: "succeeded" }]}
      agreementEvidence={[{ modelRunId: "11111111-aaaa", state: { status: "absent", reason: "None." } },
        { modelRunId: "22222222-bbbb", state: { status: "absent", reason: "None." } }]}
      agreementCorridorSelections={[{ modelRunId: "55555555-eeee", corridor: "Main Street" }, { modelRunId: "66666666-ffff", corridor: "Main Street" },
        { modelRunId: "33333333-cccc", corridor: "Main Street" }]}
      safetyIngestSelections={[{ ingestId: "77777777-gggg" }, { ingestId: "88888888-hhhh" }]} />);
    const items = (name: string) => within(screen.getByRole("region", { name })).getAllByRole("listitem").map((item) => item.textContent);
    expect(items("Saved model citations")).toEqual(["Base year · Fast Screening · Succeeded (11111111)", "Base year · Fast Screening · Succeeded (22222222)",
      "Build year · Fast Screening · Succeeded", "Cited model run details unavailable"]);
    expect(screen.getByRole("region", { name: "Agreement for Base year (11111111)" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Agreement for Base year (22222222)" })).toBeInTheDocument();
    expect(items("Saved dual-model agreement")).toEqual(["Main Street · model run details unavailable (55555555)",
      "Main Street · model run details unavailable (66666666)", "Main Street · Build year"]);
    expect(items("Saved crash evidence")).toEqual(["Selected acquisition details unavailable (77777777)", "Selected acquisition details unavailable (88888888)"]);
  });

});
