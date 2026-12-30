import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { JurisdictionReadinessPanel } from "@/components/jurisdiction-readiness/jurisdiction-readiness-panel";
import { buildJurisdictionReadinessPayload } from "@/lib/jurisdiction-readiness/payload";

describe("JurisdictionReadinessPanel", () => {
  it("shows the exact selected cell and lets a planner change jobs", () => {
    const payload = buildJurisdictionReadinessPayload(
      { countryCode: "US", subdivisionCode: "OR", label: "Deschutes County, Oregon" },
      "a".repeat(64),
    );

    render(
      <JurisdictionReadinessPanel
        reports={payload.reports}
        downloadHref="/api/workspaces/jurisdiction-readiness?download=1"
      />,
    );

    expect(screen.getByRole("heading", { name: "Jurisdiction support" })).toBeInTheDocument();
    expect(screen.getByText("Deschutes County, Oregon")).toBeInTheDocument();
    expect(screen.getByText("Partly supported")).toBeInTheDocument();
    expect(screen.getByText(/one v0\.42 Oregon start-to-handoff journey is frozen/i)).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "Planning job" }), {
      target: { value: "land-use-plan" },
    });

    expect(screen.getByText("Unavailable here")).toBeInTheDocument();
    expect(screen.getByText(/no configured Oregon statutory plan bundle/i)).toBeInTheDocument();
    const selected = payload.reports.find(report => report.job.id === "land-use-plan");
    expect(selected?.sources.length).toBeGreaterThan(0);
    for (const source of selected!.sources) {
      expect(screen.getByText(source.path)).toHaveClass("break-all");
    }
    expect(screen.getByRole("link", { name: "Download local support (JSON)" })).toHaveAttribute(
      "href",
      "/api/workspaces/jurisdiction-readiness?download=1",
    );

    fireEvent.change(screen.getByRole("combobox", { name: "Planning job" }), {
      target: { value: "grants-and-reimbursement" },
    });
    expect(screen.getByRole("link", { name: "Local Government Funding Overview" })).toHaveAttribute(
      "href",
      "https://www.oregon.gov/ODOT/LocalGov/Pages/Funding.aspx",
    );
  });

  it("shows an unregistered place without source evidence or inherited rules", () => {
    const payload = buildJurisdictionReadinessPayload(
      { countryCode: "CA", subdivisionCode: "BC", label: "A British Columbia regional district" },
      "b".repeat(64),
    );

    render(
      <JurisdictionReadinessPanel
        reports={payload.reports}
        downloadHref="/api/workspaces/jurisdiction-readiness?download=1"
      />,
    );

    expect(screen.getByText("Not assessed here")).toBeInTheDocument();
    expect(screen.getByText("No sources listed for this place.")).toBeInTheDocument();
    expect(screen.getByText("OpenPlan has not checked its support for this job in this place.")).toBeInTheDocument();
    expect(screen.getByText("Rules and coverage from other places are not used instead.")).toBeInTheDocument();
    expect(screen.getByText("Support list reviewed Dec 13, 2026")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/registry|readiness claim|substituted/i);
    expect(screen.queryByText(/California/)).not.toBeInTheDocument();
  });

  it("says one plain thing when no place is set, and keeps the saved file as it was", () => {
    const { reports } = buildJurisdictionReadinessPayload({ countryCode: null, subdivisionCode: null, label: null }, "d".repeat(64));
    render(<JurisdictionReadinessPanel reports={reports} downloadHref="/x" noPlaceMessage="Set your home geography to see which local rules OpenPlan covers." />);
    expect(screen.getByText("Set your home geography to see which local rules OpenPlan covers.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByRole("link", { name: "Download local support (JSON)" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/registry|country identity|claim|not identified/i);
    expect(reports[0].applicability).toMatch(/no country identity/);
  });

  it("shows a newly registered state's own entry for each job", () => {
    const payload = buildJurisdictionReadinessPayload(
      { countryCode: "US", subdivisionCode: "NV", label: "A Nevada county" },
      "c".repeat(64),
    );

    render(
      <JurisdictionReadinessPanel
        reports={payload.reports}
        downloadHref="/api/workspaces/jurisdiction-readiness?download=1"
      />,
    );

    // The default job is explicitly not assessed, and it names what was examined.
    expect(screen.getByText("Not assessed here")).toBeInTheDocument();
    expect(screen.getByText(/did not assemble an evidence package/)).toBeInTheDocument();
    expect(screen.queryByText("No sources listed for this place.")).not.toBeInTheDocument();
    const handoff = payload.reports.find((report) => report.job.id === "project-evidence-handoff")!;
    expect(screen.getByText(handoff.sources[0].path)).toBeInTheDocument();
    // The fingerprints are in the download, not on the page.
    expect(document.body).not.toHaveTextContent(/sha256/i);
    expect(screen.queryByText(/California/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "Planning job" }), {
      target: { value: "safety-analysis" },
    });
    expect(screen.getByText("Partly supported")).toBeInTheDocument();
    expect(screen.getByText(/FARS supplies Nevada fatal crash records/)).toBeInTheDocument();
    expect(screen.getByText(/rated Nevada not usable/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fatality Analysis Reporting System" })).toHaveAttribute(
      "href",
      "https://www.nhtsa.gov/crash-data-systems/fatality-analysis-reporting-system",
    );
    expect(screen.queryByText(/California/)).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "Planning job" }), {
      target: { value: "land-use-plan" },
    });
    expect(screen.getByText("Unavailable here")).toBeInTheDocument();
    expect(screen.getByText(/no configured Nevada statutory plan bundle/)).toBeInTheDocument();
    expect(screen.queryByText(/California/)).not.toBeInTheDocument();
  });

  it("shows an unreadable read as an error and withholds the download", () => {
    render(
      <JurisdictionReadinessPanel
        reports={[]}
        unreadableReason="The workspace geography record could not be read."
      />,
    );

    expect(screen.getByRole("heading", { name: "Support assessment unavailable" })).toBeInTheDocument();
    expect(screen.getByText("Unreadable")).toBeInTheDocument();
    expect(screen.queryByText("Not assessed here")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /download exact readiness json/i })).not.toBeInTheDocument();
  });
});
