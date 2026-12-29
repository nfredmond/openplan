import { describe, expect, it } from "vitest";
import { buildRtpAdoptionRecordProofSummary } from "@/lib/rtp/catalog";

const LOS_ANGELES = { timeZone: "America/Los_Angeles", source: "workspace_setting" } as const;

describe("buildRtpAdoptionRecordProofSummary", () => {
  // A review closing at 5 p.m. Pacific on July 31 read "through 8/1/2027" on a UTC server.
  it("states the review window on the workspace clock, with the zone named", () => {
    const window = (calendar: typeof LOS_ANGELES | null) => buildRtpAdoptionRecordProofSummary({
      status: "public_review",
      adoptionTargetDate: "2027-09-15",
      publicReviewOpenAt: "2027-07-01T16:00:00.000Z",
      publicReviewCloseAt: "2027-08-01T00:00:00.000Z",
      requiredChapterCount: 1,
      requiredChaptersReadyForReviewCount: 0,
      requiredChaptersCompleteCount: 1,
      packetRecordCount: 1,
      generatedPacketCount: 1,
      calendar,
    }).checks.find((check) => check.key === "public_review_window")?.detail;

    expect(window(LOS_ANGELES)).toBe(
      "Review window recorded: July 1, 2027 at 09:00 to July 31, 2027 at 17:00 (America/Los_Angeles)."
    );
    // Without a readable calendar the clock is UTC. The page says why, once.
    expect(window(null)).toBe(
      "Review window recorded: July 1, 2027 at 16:00 to August 1, 2027 at 00:00 (UTC)."
    );
  });

  it("marks the adoption record assembled only when the supervised proof checks are present", () => {
    const summary = buildRtpAdoptionRecordProofSummary({
      status: "public_review",
      adoptionTargetDate: "2026-06-01T00:00:00.000Z",
      publicReviewOpenAt: "2026-04-20T00:00:00.000Z",
      publicReviewCloseAt: "2026-05-20T00:00:00.000Z",
      requiredChapterCount: 7,
      requiredChaptersReadyForReviewCount: 2,
      requiredChaptersCompleteCount: 5,
      packetRecordCount: 1,
      generatedPacketCount: 1,
      calendar: LOS_ANGELES,
    });

    expect(summary.ready).toBe(true);
    expect(summary.label).toBe("Record assembly ready");
    expect(summary.tone).toBe("success");
    expect(summary.readyCheckCount).toBe(4);
    // Midnight UTC is the evening before in the workspace.
    expect(summary.checks[1].detail).toBe(
      "Review window recorded: April 19, 2026 at 17:00 to May 19, 2026 at 17:00 (America/Los_Angeles)."
    );
    expect(summary.detail).toContain("Operator review is still required");
    expect(summary.detail).not.toMatch(/certif|compliance finding/i);
    expect(summary.checks.map((check) => check.key)).toEqual([
      "adoption_target",
      "public_review_window",
      "required_chapters",
      "board_packet_artifact",
    ]);
  });

  it("keeps incomplete records in supervised proofing language without certifying compliance", () => {
    const summary = buildRtpAdoptionRecordProofSummary({
      status: "draft",
      adoptionTargetDate: "2026-06-01T00:00:00.000Z",
      publicReviewOpenAt: "2026-04-20T00:00:00.000Z",
      publicReviewCloseAt: "2026-05-20T00:00:00.000Z",
      requiredChapterCount: 7,
      requiredChaptersReadyForReviewCount: 1,
      requiredChaptersCompleteCount: 2,
      packetRecordCount: 1,
      generatedPacketCount: 0,
      calendar: LOS_ANGELES,
    });

    expect(summary.ready).toBe(false);
    expect(summary.label).toBe("Record proofing in progress");
    expect(summary.tone).toBe("warning");
    expect(summary.readyCheckCount).toBe(2);
    expect(summary.actionItems).toHaveLength(2);
    expect(summary.detail).toContain("supervised workbench evidence");
    expect(summary.detail).toContain("not an automated compliance finding");
    expect(summary.checks.find((check) => check.key === "board_packet_artifact")?.detail).toContain(
      "needs a generated artifact"
    );
  });

  it("flags adopted cycles that need proof-field backfill as an operations cue", () => {
    const summary = buildRtpAdoptionRecordProofSummary({
      status: "adopted",
      adoptionTargetDate: "2026-06-01T00:00:00.000Z",
      publicReviewOpenAt: null,
      publicReviewCloseAt: null,
      requiredChapterCount: 7,
      requiredChaptersReadyForReviewCount: 0,
      requiredChaptersCompleteCount: 7,
      packetRecordCount: 0,
      generatedPacketCount: 0,
      calendar: LOS_ANGELES,
    });

    expect(summary.ready).toBe(false);
    expect(summary.label).toBe("Adopted record needs backfill");
    expect(summary.detail).toContain("operations cue");
    expect(summary.detail).toContain("not a legal certification");
  });
});
