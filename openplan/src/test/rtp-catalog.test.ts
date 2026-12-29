import { describe, expect, it } from "vitest";
import {
  planReviewNow,
  buildRtpPublicReviewSummary,
  buildRtpReleaseReviewSummary,
  currentRtpSavedLabel,
  parseStoredRtpPublicReviewSummary,
} from "@/lib/rtp/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";

it("checks both the plan clock and an accepting campaign before inviting comments", () => {
  const input = { status: "public_review", openAt: "2027-03-02T01:00:00Z", closeAt: "2027-04-01T01:00:00Z",
    calendar: { timeZone: "America/Los_Angeles", source: "workspace_setting" as const },
    now: new Date("2027-03-10T17:00:00Z"), campaigns: ["active"], accepting: true };
  expect(planReviewNow(input).label).toBe("Public review open");
  expect(planReviewNow({ ...input, accepting: false }).label).toBe("No campaign taking comments");
  expect(planReviewNow({ ...input, campaigns: [], accepting: false }).label).toBe("No campaign linked");
  expect(planReviewNow({ ...input, campaigns: ["draft"], accepting: false }).label).toBe("Campaign in draft");
  const future = planReviewNow({ ...input, now: new Date("2027-03-01T00:00:00Z") });
  expect(future.label).toContain("Public review opens March 1, 2027");
  expect(future.detail).not.toMatch(/taking comments/);
  expect(planReviewNow({ ...input, now: new Date("2027-04-01T02:00:00Z") }).label).toBe("Public review closed");
  expect(planReviewNow({ ...input, campaigns: null, accepting: null }).label).toBe("Campaign status unavailable");
});

describe("labels saved in older packets", () => {
  it("reads a renamed label in today's words, so the release state and the comparison still match", () => {
    const stored = parseStoredRtpPublicReviewSummary({
      sourceContext: { publicReviewSummary: { label: "Public review foundation ready", detail: "One campaign.", tone: "info" } },
    });
    expect(stored?.label).toBe("Public review set up");
    expect(buildRtpReleaseReviewSummary({ packetFreshnessLabel: "Packet current", publicReviewSummary: stored }).state).toBe("comment-basis-forming");
    expect(currentRtpSavedLabel("Needs review foundation")).toBe("Public review not set up");
    expect(currentRtpSavedLabel("Public review active")).toBe("Public review active");
    expect(currentRtpSavedLabel(null)).toBeNull();
  });
});

describe("buildRtpReleaseReviewSummary", () => {
  it("keeps release review open when moderation is still in progress", () => {
    const summary = buildRtpReleaseReviewSummary({
      packetFreshnessLabel: "Packet current",
      publicReviewSummary: {
        label: "Public review active",
        detail: "1 comment is still waiting for operator review while 2 approved items are already ready for packet handoff.",
        tone: "warning",
        actionItems: ["Resolve pending comments before closeout."],
      },
    });

    expect(summary.label).toBe("Comments still under review");
    expect(summary.tone).toBe("warning");
    expect(summary.nextActionLabel).toBe("Close pending comment review");
    expect(summary.state).toBe("review-loop-open");
  });

  /**
   * THE LABEL IS COPY; THE STATE IS THE CONTRACT.
   *
   * Eight call sites used to branch on this summary's `label` — the dashboard's
   * review-loop count and next command, the reports queue's membership and its
   * per-row action label, and the assistant's offered RTP workflow. Rewording a
   * label a planner reads would have changed all of them at once, silently.
   *
   * Every branch is asserted here so the state and the wording are visibly
   * separate things, and so a new branch that forgets to say which state it is
   * cannot compile.
   */
  it("gives every release-review branch a state that does not depend on its wording", () => {
    const branchOf = (publicReviewLabel: string | null, freshness: string = PACKET_FRESHNESS_LABELS.CURRENT) =>
      buildRtpReleaseReviewSummary({
        packetFreshnessLabel: freshness,
        publicReviewSummary: publicReviewLabel
          ? { label: publicReviewLabel, detail: "Detail.", tone: "neutral", actionItems: [] }
          : null,
      });

    expect(branchOf("Approved comments ready").state).toBe("ready");
    expect(branchOf("Public review active").state).toBe("review-loop-open");
    expect(branchOf("Public review set up").state).toBe("comment-basis-forming");
    // A label this module does not classify is passed through as wording, and
    // is NOT reported as a cleared release review.
    expect(branchOf("Public review not set up").state).toBe("public-review-unclassified");
    // Even a stored public-review record carrying the exact words the packet's
    // own ready state uses must not promote the packet to ready.
    expect(branchOf("Release review ready").state).toBe("public-review-unclassified");

    // Packet-side branches, keyed off the work status rather than its label.
    expect(branchOf(null).state).toBe("ready");
    expect(branchOf("Public review active", PACKET_FRESHNESS_LABELS.NO_PACKET).state).toBe("packet-not-generated");
    expect(branchOf("Public review active", PACKET_FRESHNESS_LABELS.REFRESH_RECOMMENDED).state).toBe("packet-stale");
    for (const label of ["Source evidence unassessed", "Comparison evidence unassessed", "Unknown packet basis"]) {
      for (const review of [null, "Approved comments ready", "Public review active"]) {
        const summary = branchOf(review, label);
        expect(summary.state).toBe("packet-unassessed");
        expect(summary.tone).toBe("warning");
        expect(summary.nextActionLabel).toMatch(/^Review .*evidence/);
        expect(summary.detail).not.toMatch(/packet is current|release review ready/i);
      }
    }
  });

  it("treats current packets plus approved comments as release-review ready", () => {
    const summary = buildRtpReleaseReviewSummary({
      packetFreshnessLabel: "Packet current",
      publicReviewSummary: {
        label: "Approved comments ready",
        detail: "5 approved comments are ready for packet handoff and the current RTP packet is in place for review closure.",
        tone: "success",
        actionItems: ["Carry approved comments into the board-ready response summary."],
      },
    });

    expect(summary.label).toBe("Release review ready");
    expect(summary.tone).toBe("success");
    expect(summary.detail).toMatch(/5 approved comments are ready for packet handoff/i);
  });
});

describe("buildRtpPublicReviewSummary", () => {
  it("flags missing public review pieces", () => {
    const summary = buildRtpPublicReviewSummary({
      status: "draft",
      publicReviewOpenAt: null,
      publicReviewCloseAt: null,
      cycleLevelCampaignCount: 0,
      chapterCampaignCount: 0,
      packets: { examined: true, recordCount: 0, generatedCount: 0 },
      pendingCommentCount: 0,
      approvedCommentCount: 0,
      readyCommentCount: 0,
    });

    expect(summary.label).toBe("Public review not set up");
    expect(summary.actionItems).toContain("Set the opening and closing dates for public review.");
    expect(summary.actionItems).toContain("Create and generate a current RTP packet before board or public review begins.");
  });

  it.each([
    [0, ["No comments are approved yet."]],
    [2, ["Resolve 2 pending public comments before finalizing the packet."]],
  ])("gives one comment task when none are approved and %i are pending", (pendingCommentCount, expected) => {
    expect(buildRtpPublicReviewSummary({
      status: "public_review", publicReviewOpenAt: "2026-04-01", publicReviewCloseAt: "2026-04-30",
      cycleLevelCampaignCount: 1, chapterCampaignCount: 0,
      packets: { examined: true, recordCount: 1, generatedCount: 1 },
      pendingCommentCount, approvedCommentCount: 0, readyCommentCount: 0,
    }).actionItems).toEqual(expected);
  });

  /**
   * NOT EXAMINED IS NOT ZERO, and this is the pair of assertions that says so.
   *
   * The whole-plan export never reads `reports` or `report_artifacts`. It used
   * to be handed a hardcoded 1/1 and asserted a board packet that need not
   * exist; handing it 0/0 instead would only reverse the falsehood, telling a
   * cycle that HAS a generated packet to create one. So both directions are
   * asserted here — the unexamined summary never claims a packet exists, and
   * never claims one is missing.
   */
  it("states that packet records were not examined rather than counting them as zero", () => {
    const inputs = {
      status: "draft" as const,
      publicReviewOpenAt: "2026-04-20T17:00:00.000Z",
      publicReviewCloseAt: "2026-05-20T17:00:00.000Z",
      cycleLevelCampaignCount: 1,
      chapterCampaignCount: 0,
      pendingCommentCount: 0,
      approvedCommentCount: 2,
      readyCommentCount: 2,
    };

    const unexamined = buildRtpPublicReviewSummary({ ...inputs, packets: { examined: false } });
    expect(unexamined.detail).toContain("did not examine packet records");
    // Never the instruction, because this caller cannot know one is needed.
    expect(unexamined.actionItems).not.toContain(
      "Create and generate a current RTP packet before board or public review begins."
    );
    // And never the assertion that one is in place.
    expect(unexamined.label).not.toBe("Public review set up");
    expect(unexamined.detail).not.toMatch(/packet record[s]? \(/);

    // The other polarity: a caller that DID look and found none still says so.
    const examinedEmpty = buildRtpPublicReviewSummary({
      ...inputs,
      packets: { examined: true, recordCount: 0, generatedCount: 0 },
    });
    expect(examinedEmpty.actionItems).toContain(
      "Create and generate a current RTP packet before board or public review begins."
    );
    expect(examinedEmpty.detail).not.toContain("did not examine packet records");
  });

  it("marks public review as active when moderation is still open", () => {
    const summary = buildRtpPublicReviewSummary({
      status: "public_review",
      publicReviewOpenAt: "2026-04-20T17:00:00.000Z",
      publicReviewCloseAt: "2026-05-20T17:00:00.000Z",
      cycleLevelCampaignCount: 1,
      chapterCampaignCount: 2,
      packets: { examined: true, recordCount: 1, generatedCount: 1 },
      pendingCommentCount: 3,
      approvedCommentCount: 4,
      readyCommentCount: 4,
    });

    expect(summary.label).toBe("Public review active");
    expect(summary.tone).toBe("warning");
    expect(summary.detail).toMatch(/3 comments await staff review/i);
  });

  it("recognizes comment-response readiness when packet and approved input are in place", () => {
    const summary = buildRtpPublicReviewSummary({
      status: "public_review",
      publicReviewOpenAt: "2026-04-20T17:00:00.000Z",
      publicReviewCloseAt: "2026-05-20T17:00:00.000Z",
      cycleLevelCampaignCount: 1,
      chapterCampaignCount: 0,
      packets: { examined: true, recordCount: 2, generatedCount: 1 },
      pendingCommentCount: 0,
      approvedCommentCount: 5,
      readyCommentCount: 5,
    });

    expect(summary.label).toBe("Approved comments ready");
    expect(summary.tone).toBe("success");
    expect(summary.actionItems).toContain("Carry approved comments into the board-ready response summary.");
  });
});
