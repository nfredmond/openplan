import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DemographicsPanel } from "@/components/engagement/demographics-panel";
import { JointRepresentativenessPanel } from "@/components/engagement/joint-representativeness-panel";
import { RepresentativenessPanel } from "@/components/engagement/representativeness-panel";
import { shapeDemographicsSummary, type DemographicsSummaryRow } from "@/lib/engagement/demographics";
import { buildJointRepresentativeness } from "@/lib/engagement/joint-representativeness";
import {
  REPRESENTATIVENESS_SCREENING_CAVEAT,
  type CampaignRepresentativeness,
} from "@/lib/engagement/representativeness";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const ROWS: DemographicsSummaryRow[] = [
  { dimension: "__meta__", band: "respondents_with_demographics", respondent_count: 20 },
  { dimension: "race_ethnicity", band: "white", respondent_count: 8 },
  { dimension: "race_ethnicity", band: "hispanic", respondent_count: 7 },
];

function ecological(baselinePct: number | null, status: "under" | "balanced"): CampaignRepresentativeness {
  return {
    metrics: [
      {
        key: "minority",
        label: "Residents of color (ACS)",
        baselinePct,
        respondentPct: 12,
        representationRatio: 0.4,
        status,
      },
    ],
    respondentCount: 24,
    tractCount: 6,
    underRepresented: status === "under" ? ["minority"] : [],
    caveat: REPRESENTATIVENESS_SCREENING_CAVEAT,
    computedAt: "2026-07-20T18:00:00.000Z",
    locatedRespondentCount: 31,
    studyAreaSource: "project_place",
  };
}

describe("DemographicsPanel", () => {
  it("says the aggregate could not be read instead of saying nobody answered", () => {
    render(<DemographicsPanel source={{ state: "unreadable", message: "permission denied for function" }} />);

    expect(screen.getByText(/could not be read/i)).toBeInTheDocument();
    expect(screen.getByText(/permission denied for function/)).toBeInTheDocument();
    expect(screen.queryByText(/No respondents have shared optional demographics yet/i)).not.toBeInTheDocument();
  });

  it("distinguishes a campaign that never asked from one nobody answered", () => {
    const { unmount } = render(<DemographicsPanel source={{ state: "not_collected" }} />);
    expect(screen.getByText(/not collecting optional demographics/i)).toBeInTheDocument();
    unmount();

    render(<DemographicsPanel source={{ state: "loaded", summary: shapeDemographicsSummary([]) }} />);
    expect(screen.getByText(/No respondents have shared optional demographics yet/i)).toBeInTheDocument();
  });
});

describe("DemographicsPanel bars", () => {
  it("draws a band nobody chose as no bar, not a sliver", () => {
    const { container } = render(
      <DemographicsPanel
        source={{
          state: "loaded",
          summary: {
            respondentsWithDemographics: 6,
            dimensions: {
              age_band: [
                { band: "25_34", label: "25 to 34", count: 6 },
                { band: "65_plus", label: "65 and over", count: 0 },
              ],
              primary_language: [],
              household_tenure: [],
              race_ethnicity: [],
            },
            hasAny: true,
            hasSuppressed: false,
            caveat: "Self-reported.",
          },
        }}
      />
    );

    const rows = [...container.querySelectorAll("[data-chart-share-bar]")];
    expect(rows).toHaveLength(2);
    const fills = rows.map((row) => row.querySelector("span[aria-hidden] > span"));
    expect(fills[0]).not.toBeNull();
    expect(fills[1]).toBeNull();
  });
});

describe("JointRepresentativenessPanel", () => {
  it("shows the self-reported floor beside the tract average with both denominators", () => {
    render(
      <JointRepresentativenessPanel
        joint={buildJointRepresentativeness({
          ecological: ecological(30, "under"),
          selfReported: { state: "loaded", summary: shapeDemographicsSummary(ROWS) },
        })}
        spatialScreeningAvailable
      />
    );

    expect(screen.getByText(/Self-reported floor at or above the weighted tract average/)).toBeInTheDocument();
    expect(screen.getByText("30%")).toBeInTheDocument();
    expect(screen.getByText(/≥ 35% \(7 of 20 respondents\)/)).toBeInTheDocument();
    expect(screen.getByText(/24 of 31 located respondents across 6 tracts/)).toBeInTheDocument();
    expect(screen.getByText(/What this cannot say/)).toBeInTheDocument();
    expect(screen.getByText("Population-weighted tract average (ACS)")).toBeInTheDocument();
    expect(document.body.textContent).toContain("at or above the population-weighted tract average of 30%.");
    expect(document.body.textContent).not.toMatch(/area baseline|area share|area's own|of study-area residents/i);
  });

  it("never renders a campaign without self-reported demographics as unrepresentative", () => {
    const { container } = render(
      <JointRepresentativenessPanel
        joint={buildJointRepresentativeness({
          ecological: ecological(30, "under"),
          selfReported: { state: "not_collected" },
        })}
        spatialScreeningAvailable
      />
    );

    expect(screen.getAllByText(/Area-based screening only/).length).toBeGreaterThan(0);
    expect(container.textContent).toContain("nothing here describes the people who actually responded");
    expect(container.textContent).toContain("the respondents themselves are not described here");
    expect(container.textContent).not.toMatch(/unrepresentative/i);
  });

  it("never renders a campaign without an ACS baseline as representative", () => {
    const { container } = render(
      <JointRepresentativenessPanel
        joint={buildJointRepresentativeness({
          ecological: null,
          selfReported: { state: "loaded", summary: shapeDemographicsSummary(ROWS) },
        })}
        spatialScreeningAvailable={false}
      />
    );

    expect(screen.getByText(/Self-reported only: no tract average/)).toBeInTheDocument();
    expect(container.textContent).toContain("does not establish that the campaign reached the community");
    // The campaign has no map-located comments, so the spatial screening panel is
    // not on the page — and this panel must not tell the planner to run it.
    expect(container.textContent).toContain("needs approved comments carrying a map location");
    expect(container.textContent).not.toContain("Run the spatial screening below");
  });

  it("tells the planner to run the spatial screening only when that panel is actually on the page", () => {
    const { container } = render(
      <JointRepresentativenessPanel
        joint={buildJointRepresentativeness({
          ecological: null,
          selfReported: { state: "loaded", summary: shapeDemographicsSummary(ROWS) },
        })}
        spatialScreeningAvailable
      />
    );

    expect(container.textContent).toContain("Run the spatial screening below");
  });

  it("marks the self-reported side unknown, not empty, when its read failed", () => {
    render(
      <JointRepresentativenessPanel
        joint={buildJointRepresentativeness({
          ecological: ecological(30, "under"),
          selfReported: { state: "unreadable", message: "permission denied for function" },
        })}
        spatialScreeningAvailable
      />
    );

    expect(screen.getByText(/Self-reported side could not be read/)).toBeInTheDocument();
    expect(screen.getByText(/This is unknown, not empty/)).toBeInTheDocument();
    // The half that did load is still shown rather than blanked.
    expect(screen.getByText("30%")).toBeInTheDocument();
  });
});

describe("RepresentativenessPanel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("names the comparison as a weighted average of tract rates, not the census rate", () => {
    render(<RepresentativenessPanel calendar={null} campaignId="c1" initialResult={ecological(30, "under")} canWrite={false} />);
    expect(screen.getByText("Weighted tract average")).toBeInTheDocument();
    expect(screen.getByText(/It can differ from the area's census rate\./)).toBeInTheDocument();
    expect(screen.queryByText(/area baseline/i)).not.toBeInTheDocument();
  });

  it("shows the reason there are no census figures", async () => {
    const message = "Census figures need a Census API key and none is set.";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "census_unavailable", message }), { status: 502 })));
    render(<RepresentativenessPanel calendar={null} campaignId="c1" initialResult={null} canWrite />);
    fireEvent.click(screen.getByRole("button", { name: "Compute" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });
});
