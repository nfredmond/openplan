import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildRtpCycleReadiness, formatRtpDate } from "@/lib/rtp/catalog";
import { buildRtpExportHtml } from "@/lib/rtp/export";
import { resolveRtpPriorityCriteria } from "@/lib/rtp/priority-frameworks";
import { formatRecordStamp } from "@/lib/time/workspace-calendar";

/**
 * A SAVED TIME READS ON THE WORKSPACE'S CLOCK, ON ANY SERVER.
 *
 * Eleven copied formatters printed the server's own clock with no zone, so work
 * saved at 5:10 p.m. Pacific read as 1:10 a.m. the next day. The copies are one
 * function now, and it always names the zone.
 */
const LA = "America/Los_Angeles";
const SERVER_ZONES = ["UTC", "Asia/Tokyo", "America/Los_Angeles", "Pacific/Kiritimati"];
const originalZone = process.env.TZ;

afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

/** The same text whatever zone the server runs in. */
function onEveryServer(print: () => string): string {
  const printed = SERVER_ZONES.map((zone) => {
    process.env.TZ = zone;
    return print();
  });
  expect(new Set(printed), printed.join(" | ")).toHaveProperty("size", 1);
  return printed[0];
}

describe("formatRecordStamp", () => {
  it("prints an instant on the workspace clock with its zone", () => {
    expect(onEveryServer(() => formatRecordStamp("2026-12-25T01:10:00Z", LA))).toBe("Dec 24, 2026, 5:10 PM PST");
    expect(onEveryServer(() => formatRecordStamp("2026-07-02T01:10:00+00:00", LA))).toBe("Jul 1, 2026, 6:10 PM PDT");
  });

  it("says UTC when the workspace has no zone, or one that cannot be read", () => {
    expect(onEveryServer(() => formatRecordStamp("2026-12-25T01:10:00Z", "UTC"))).toBe("Dec 25, 2026, 1:10 AM UTC");
    expect(formatRecordStamp("2026-12-25T01:10:00Z", "Not/AZone")).toBe("Dec 25, 2026, 1:10 AM UTC");
  });

  it("keeps a stored day on that day and prints anything else as stored", () => {
    expect(onEveryServer(() => formatRecordStamp("2027-06-17", LA))).toBe("Jun 17, 2027");
    for (const value of ["2026-02-31", "unreadable", "2026-12-25T01:10:00"]) expect(formatRecordStamp(value, LA)).toBe(value);
    expect(formatRecordStamp(null, LA)).toBe("Unknown");
  });
});

describe("a regional plan's dates", () => {
  // 11 p.m. February 12 in Los Angeles is already February 13 in UTC.
  const cycle = {
    id: "cycle-1",
    workspace_id: "workspace-1",
    title: "Regional plan",
    status: "public_review",
    geography_label: "Region",
    horizon_start_year: 2025,
    horizon_end_year: 2050,
    adoption_target_date: "2027-06-17",
    public_review_open_at: "2026-12-14T15:00:00Z",
    public_review_close_at: "2027-02-13T07:00:00Z",
    summary: null,
    updated_at: "2026-12-25T01:10:00Z",
  };

  it("prints the saved adoption day on every server", () => {
    expect(onEveryServer(() => formatRtpDate("2027-06-17"))).toBe("6/17/2027");
    expect(onEveryServer(() => formatRtpDate("2027-06-17", LA))).toBe("6/17/2027");
    expect(onEveryServer(() => formatRtpDate(cycle.public_review_close_at, LA))).toBe("2/12/2027");
  });

  it("names the zone of the review window", () => {
    const window = () =>
      buildRtpCycleReadiness({
        geographyLabel: "Region",
        horizonStartYear: 2025,
        horizonEndYear: 2050,
        adoptionTargetDate: cycle.adoption_target_date,
        publicReviewOpenAt: cycle.public_review_open_at,
        publicReviewCloseAt: cycle.public_review_close_at,
        timeZone: LA,
      }).checks.find((check) => check.key === "public_review_window")!.detail;
    expect(onEveryServer(window)).toBe("Dec 14, 2026, 7:00 AM PST to Feb 12, 2027, 11:00 PM PST");
  });

  it("exports the same dates on every server", () => {
    const html = onEveryServer(() =>
      buildRtpExportHtml({
        cycle,
        chapters: [],
        linkedProjects: [],
        campaigns: [],
        priorityCriteria: resolveRtpPriorityCriteria(null),
        options: { calendar: { timeZone: LA, source: "workspace_setting" } },
      }).replace(/Generated [^<]*/, "")
    );
    expect(html).toContain("June 17, 2027");
    expect(html).toContain("December 14, 2026 at 07:00 to February 12, 2027 at 23:00 (America/Los_Angeles)");
    expect(html).toContain("<strong>Plan last updated:</strong> December 24, 2026 at 17:10 (America/Los_Angeles)");
  });
});

describe("no app page prints a date on the server's clock", () => {
  /**
   * Known and still to convert. A client component here first renders on the
   * server, so its text also changes once the browser takes over.
   */
  const LEFT = new Set([
    "aerial/missions/[missionId]/page.tsx",
    "explore/_components/_helpers.ts",
    "projects/[projectId]/_components/project-decision-package-panel.tsx",
    "projects/[projectId]/_components/project-evidence-bundle-panel.tsx",
    "reports/[reportId]/_components/report-packet-review.tsx",
    "rtp/[rtpCycleId]/extraction/_components/manual-source-intake.tsx",
  ]);
  // A date is recognised by how this codebase names one just before it prints it.
  const UNZONED = /(?:\bparsed|\bdate|\bd|new Date\([^()]*\))\.toLocale(?:Date|Time)?String\(([^()]*)\)/g;
  const unzoned = (source: string) => [...source.matchAll(UNZONED)].some((match) => !match[1].includes("timeZone"));

  it("recognises the copied formatter and passes a zoned one", () => {
    expect(unzoned('return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString("en-US");')).toBe(true);
    expect(unzoned('new Date(row.created_at).toLocaleDateString("en-US", { month: "short" })')).toBe(true);
    expect(unzoned('parsed.toLocaleString("en-US", { timeZone, month: "short" })')).toBe(false);
    expect(unzoned('count.toLocaleString("en-US")')).toBe(false);
  });

  it("finds no page beyond the ones listed", () => {
    const root = path.join(process.cwd(), "src/app/(app)");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => /\.tsx?$/.test(file));
    expect(files.length).toBeGreaterThan(150);
    const found = files.filter((file) => unzoned(readFileSync(path.join(root, file), "utf8")));
    expect(found.sort()).toEqual([...LEFT].sort());
  });
});
