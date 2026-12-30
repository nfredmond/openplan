/**
 * THE RTP DOCUMENT A BOARD READS: every date on the agency's own calendar,
 * every time with its zone named, and no notes to staff.
 *
 * The cover printed "Generated 12/25/2026, 4:10:00 AM" for a document made at
 * 8:10 pm Pacific on December 24: the server's UTC clock with no zone named.
 * The public review window is two instants a planner typed in local time, and
 * it printed as a day in the server's zone, so a review closing at 11:59 pm
 * Pacific on May 20 read as May 21. On a server west of UTC the adoption
 * target, a calendar day, printed one day early.
 *
 * The zone is set before any date is formatted, so the day-early case runs
 * wherever this file does.
 */
process.env.TZ = "America/Los_Angeles";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildRtpExportHtml, type RtpExportHtmlInput } from "@/lib/rtp/export";
import { buildRtpFiscalConstraint } from "@/lib/rtp/fiscal-constraint";
import type { WorkspaceCalendar } from "@/lib/time/workspace-calendar";

const PACIFIC: WorkspaceCalendar = { timeZone: "America/Los_Angeles", source: "workspace_setting" };
const NO_ZONE_SET: WorkspaceCalendar = { timeZone: "UTC", source: "utc_fallback" };

function render(
  calendar: WorkspaceCalendar | null | undefined,
  cycle: Partial<RtpExportHtmlInput["cycle"]> = {},
  options: RtpExportHtmlInput["options"] = {}
): string {
  const input: RtpExportHtmlInput = {
    priorityCriteria: [],
    cycle: {
      id: "cycle-1",
      workspace_id: "workspace-1",
      title: "2050 Regional Transportation Plan",
      status: "public_review",
      geography_label: "Example region",
      horizon_start_year: 2027,
      horizon_end_year: 2050,
      // A DATE column: a calendar day with no time.
      adoption_target_date: "2027-03-15",
      // 8:00 am and 11:59 pm Pacific, stored as instants.
      public_review_open_at: "2027-05-01T15:00:00.000Z",
      public_review_close_at: "2027-05-21T06:59:00.000Z",
      summary: "A plan for the region.",
      updated_at: "2026-12-20T01:30:00.000Z",
      ...cycle,
    },
    chapters: [],
    linkedProjects: [],
    campaigns: [
      { id: "c1", title: "Draft plan open house", status: "open", engagement_type: "map_comment", summary: null, rtp_cycle_chapter_id: null },
      { id: "c2", title: "Transit chapter survey", status: "open", engagement_type: "survey", summary: null, rtp_cycle_chapter_id: "chapter-1" },
    ],
    options: calendar === undefined ? options : { ...options, calendar },
  };
  return buildRtpExportHtml(input);
}

/** What a reader sees: tags and the style sheet removed. */
function readerText(html: string): string {
  return html.replace(/<style[\s\S]*?<\/style>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

describe("the RTP document's dates", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 8:10 pm Pacific on December 24.
    vi.setSystemTime(new Date("2026-12-25T04:10:00.000Z"));
  });
  afterEach(() => vi.useRealTimers());

  it.each([
    ["2027-04-01", "Public review opens May 1", "Public review opens May 1"],
    ["2027-05-05", "Draft plan", "No campaign taking comments"],
    ["2027-06-01", "Public review closed", "Public review closed"],
  ])("distinguishes recorded stage from review at generation on %s", (day, draft, inReview) => {
    vi.setSystemTime(new Date(day));
    for (const status of ["draft", "public_review", "adopted", "archived"]) {
      const cover = readerText(render(PACIFIC, { status })).split("At a glance")[0];
      const settled = day === "2027-06-01" ? "Public review closed" : "Review dates have not passed";
      expect(cover).toContain("Recorded stage");
      expect(cover).toContain("Review at generation " + (status === "draft" ? draft : status === "public_review" ? inReview : settled));
      expect(cover).not.toMatch(/set up|collect comments|link a campaign/i);
    }
  });

  it.each(["adopted", "archived"])("does not infer an adoption history from the %s stage", (status) => {
    for (const date of ["2027-05-05", "2027-06-01"]) {
      vi.setSystemTime(new Date(date));
      const text = readerText(render(PACIFIC, { status }));
      expect(text).toContain(status === "archived" ? "Recorded stage Archived" : "Recorded stage Adopted");
      expect(text).not.toContain("This plan is not adopted yet.");
    }
  });

  it("prints the adoption target as the stored day, not the day before", () => {
    const text = readerText(render(PACIFIC));
    expect(text).toContain("Adoption target March 15, 2027");
    expect(text).toContain("Adoption target: March 15, 2027");
    expect(text).not.toMatch(/Mar(ch)? 14/);
    expect(text).not.toContain("3/14/2027");
  });

  it("prints the public review window on the workspace calendar with the zone named once", () => {
    const text = readerText(render(PACIFIC));
    expect(text).toContain("May 1, 2027, 8:00 AM PDT to May 20, 2027, 11:59 PM PDT");
    expect(text).not.toContain("May 21");
  });

  it("states UTC once on the cover and leaves setup reminders on staff screens", () => {
    for (const calendar of [NO_ZONE_SET, null, undefined]) {
      const text = readerText(render(calendar));
      expect(text.match(/\bUTC\b/g)).toHaveLength(1);
      expect(text).not.toMatch(/workspace calendar unavailable|no workspace time zone set/);
      expect(text).toContain("May 1, 2027, 3:00 PM to May 21, 2027, 6:59 AM");
      expect(text).toContain("Generated Dec 25, 2026, 4:10 AM All times UTC");
    }
  });

  it("stamps the cover and the appendix in the workspace's zone", () => {
    const text = readerText(render(PACIFIC));
    expect(text).toContain("Generated Dec 24, 2026, 8:10 PM PST");
    expect(text).toContain("Plan last updated: Dec 19, 2026, 5:30 PM PST");
  });

  it("prints no time of day without a zone, beside it or on the cover for every time", () => {
    for (const calendar of [PACIFIC, NO_ZONE_SET, null]) {
      const text = readerText(render(calendar));
      const times = [...text.matchAll(/\b\d{1,2}:\d{2}(?::\d{2})?(?:\s?[AP]M)?/g)];
      expect(times.length).toBeGreaterThanOrEqual(4);
      const unzoned = times.filter((match) => {
        const after = text.slice(match.index! + match[0].length, match.index! + match[0].length + 60);
        return !/^ (?:UTC|[A-Z]{2,4}T)\b/.test(after);
      });
      const cover = text.slice(0, text.indexOf("At a glance"));
      expect(cover.includes("All times UTC")).toBe(calendar !== PACIFIC);
      if (calendar === PACIFIC) expect(unzoned.map((match) => match[0])).toEqual([]);
    }
  });
});

describe("the RTP document's words", () => {
  it("carries no note to staff and no stored section key", () => {
    const html = render(PACIFIC);
    for (const gone of [
      "cycle_overview",
      "appendix_references",
      "Packet composition",
      "scan-friendly",
      "export surfaces",
      "completeness pass",
      "Release-review",
      "posture visible for reviewers",
      "before board packet circulation",
      "before adoption findings",
      "completeness backstop",
      "chapter-targeted",
      "cycle-targeted",
      "Operator",
      "operator",
      "artifact",
      "packet",
      "posture",
      "claim-grade",
    ]) {
      expect(html, gone).not.toContain(gone);
    }
  });

  it("keeps the four counts under a plain heading and says who each campaign is for", () => {
    const text = readerText(render(PACIFIC));
    expect(text).toContain("At a glance");
    expect(text).toContain("0/0 chapters complete or ready");
    expect(text).toContain("2 engagement campaigns");
    expect(text).toContain("1 for the whole plan · 1 for one chapter");
    expect(text).toMatch(/Draft plan open house · Open · Map Comment · for the whole plan/);
    expect(text).toMatch(/Transit chapter survey · Open · Survey · for one chapter/);
  });

  it("states what is missing from the adoption record without telling staff what to do", () => {
    const text = readerText(render(PACIFIC));
    expect(text).toContain("Recorded stage: Public Review This plan is not adopted yet.");
    expect(text).toContain("Adoption and compliance chapter: Missing This plan has no adoption or compliance chapter.");
    expect(text).toContain("Chapters: 0 of 0 complete or ready for review This plan has no chapters yet.");
  });

  it("says a setup item is not recorded, without telling staff to add it", () => {
    const text = readerText(
      render(PACIFIC, {
        status: "draft",
        geography_label: null,
        horizon_start_year: null,
        adoption_target_date: null,
        public_review_open_at: null,
        public_review_close_at: null,
      })
    );
    expect(text).toMatch(/Not recorded: region, plan years, adoption target and public review dates\./);
    expect(text.match(/Not recorded:/g)).toHaveLength(1);
    expect(text).not.toContain("Not set");
    // The adoption checklist still answers each of its own items.
    expect(text).toContain("Adoption target: Not recorded Public review window: Not recorded Adoption and compliance chapter:");
    // The setup card and its steps are the app's advice to staff.
    for (const gone of [
      "Add a target board adoption date",
      "Add the dates public review opens and closes",
      "Add the area this plan covers",
      "Add the first and last year of the plan",
      "Needs setup",
      "In progress",
      "Setup still needed",
    ]) {
      expect(text, gone).not.toContain(gone);
    }
  });

  it("names the one public review date that is blank", () => {
    const text = readerText(render(PACIFIC, { public_review_close_at: null }));
    expect(text).toContain("public review closing date.");
    expect(text).toContain("Public review window: Only one date recorded");
  });

  it("prints no line about blanks when the plan has every fact", () => {
    expect(readerText(render(PACIFIC))).not.toContain("Not recorded:");
  });

  it("states what the financial element is missing without telling staff what to do", () => {
    const period = {
      id: "band-1",
      label: "Near term",
      startYear: 2027,
      endYear: 2050,
      escalationTargetYear: null,
      costEstimateBasis: "itemized" as const,
      sortOrder: 0,
    };
    const nothingEntered = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026,
      annualInflationRate: null,
      bands: [],
      lines: [],
      projects: [],
    });
    const noRevenue = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026,
      annualInflationRate: null,
      bands: [period],
      lines: [],
      projects: [],
    });

    const empty = readerText(render(PACIFIC, {}, { fiscalConstraint: nothingEntered }));
    expect(empty).toContain("The agency has not published costs and revenue for this plan yet.");
    const partial = readerText(render(PACIFIC, {}, { fiscalConstraint: noRevenue }));
    expect(partial).toContain("The agency has not published expected revenue for this plan yet");
    // A packet prints its project list with a cost subtotal, so a plan with a
    // priced project and no periods must not say no costs are published.
    const pricedNoPeriods = buildRtpFiscalConstraint({
      cycleFinancialBasisYear: 2026,
      annualInflationRate: null,
      bands: [],
      lines: [],
      projects: [
        {
          linkId: "link-1",
          projectId: "project-1",
          projectName: "Main Street",
          portfolioRole: "constrained",
          horizonBandId: null,
          estimatedCost: 12_000_000,
          costBasisYear: 2026,
        },
      ],
    });
    const priced = readerText(render(PACIFIC, {}, { fiscalConstraint: pricedNoPeriods }));
    expect(priced).not.toContain("The agency has not published costs and revenue for this plan yet.");
    expect(priced).toContain("The agency has not published the periods this plan");
    expect(priced).toContain("1 project in the constrained program is not assigned to a funding period");
    for (const text of [empty, partial, priced]) {
      expect(text).not.toMatch(/Add the periods|Zero revenue|No revenue assumptions have been recorded/);
    }
  });

  it("prints what is recorded and no gap when nothing is missing", () => {
    const text = readerText(render(PACIFIC, { status: "draft" }));
    expect(text).toContain("Region Example region");
    expect(text).toContain("Plan years 2027–2050");
    expect(text).toContain(
      "Adoption target: March 15, 2027 Public review window: May 1, 2027, 8:00 AM PDT to May 20, 2027, 11:59 PM PDT"
    );
    expect(text).not.toContain("Not set");
    expect(text).not.toContain("Setup complete");
  });
});
