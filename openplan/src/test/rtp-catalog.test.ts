import { describe, expect, it } from "vitest";
import {
  planReviewNow,
  buildRtpCycleWorkflowSummary,
  buildRtpPublicReviewSummary,
  buildRtpReleaseReviewSummary,
  currentRtpSavedLabel,
  parseStoredRtpPublicReviewSummary,
} from "@/lib/rtp/catalog";
import { PACKET_FRESHNESS_LABELS } from "@/lib/reports/packet-labels";

type Campaigns = Parameters<typeof planReviewNow>[1]["campaigns"];
/** A campaign residents can answer now. */
const live = { status: "active", share_token: "reviewlink123", allow_public_submissions: true, submissions_closed_at: null };

describe("planReviewNow", () => {
  const plan = { status: "public_review", public_review_open_at: "2027-03-02T01:00:00Z", public_review_close_at: "2027-04-01T01:00:00Z" };
  const during = "2027-03-10T17:00:00Z", before = "2027-01-01T17:00:00Z", after = "2027-04-01T02:00:00Z";
  const review = (campaigns: Campaigns, now: string, of: Parameters<typeof planReviewNow>[0] = {}) =>
    planReviewNow({ ...plan, ...of }, { campaigns, now: new Date(now), calendar: { timeZone: "America/Los_Angeles", source: "workspace_setting" } });

  it.each<[string, Campaigns, string, string | undefined]>([
    ["taking comments", [live], "Public review open", "Collect and approve comments."],
    ["taking comments beside a draft", [{ status: "draft" }, live], "Public review open", "Collect and approve comments."],
    ["with no public link", [{ status: "active", allow_public_submissions: true }], "No campaign taking comments", "Open a campaign for comments or change the review dates."],
    ["closed", [{ status: "closed" }], "No campaign taking comments", "Open a campaign for comments or change the review dates."],
    ["closed to comments", [{ ...live, submissions_closed_at: "2027-03-05T00:00:00Z" }], "No campaign taking comments", "Open a campaign for comments or change the review dates."],
    ["past its own end date", [{ ...live, participation_ends_at: "2027-03-05T00:00:00Z" }], "No campaign taking comments", "Open a campaign for comments or change the review dates."],
    ["scheduled without a link", [{ ...live, share_token: null, participation_starts_at: "2027-03-20T00:00:00Z" }], "No campaign taking comments", "Open a campaign for comments or change the review dates."],
    ["scheduled but view only", [{ ...live, allow_public_submissions: false, participation_starts_at: "2027-03-20T00:00:00Z" }], "No campaign taking comments", "Open a campaign for comments or change the review dates."],
    ["before its own start date", [{ ...live, participation_starts_at: "2027-03-20T00:00:00Z" }], "No campaign taking comments", "Collect comments when the campaign opens."],
    ["a draft", [{ status: "draft" }], "Campaign in draft", "Set the campaign to Active."],
    ["two drafts", [{ status: "draft" }, { status: "draft" }], "Campaign in draft", "Set a campaign to Active."],
    ["missing", [], "No campaign linked", "Link a campaign to this plan."],
    ["unread", null, "Review dates are open", undefined],
  ])("inside the review dates, with a campaign %s", (_state, campaigns, label, task) => {
    expect(review(campaigns, during)).toMatchObject({ label, actionItems: task ? [task] : [] });
  });

  it.each<[Campaigns, string, string | undefined]>([
    [[{ status: "draft" }], "The campaign is still a draft.", "Set the campaign to Active when review opens."],
    [[{ status: "closed" }], "No campaign is taking comments.", "Open a campaign for comments when review opens."],
    [[live], "At least one campaign is taking comments.", "Check the campaign dates against the plan’s review dates."],
    [[], "No campaign is linked to this plan.", "Link a campaign to this plan."],
    [null, "Campaign status unavailable.", undefined],
  ])("names the opening date until it comes", (campaigns, detail, task) => {
    const now = review(campaigns, before);
    expect(now.label).toBe("Public review opens Mar 1, 2027, 5:00 PM PST");
    expect(now).toMatchObject({ detail, tone: "info", actionItems: task ? [task] : [] });
  });

  it("says review closed only when a recorded period has ended, and gives a finished plan no task", () => {
    for (const status of ["public_review", "adopted", "archived"]) {
      expect(review([{ status: "draft" }], after, { status })).toMatchObject({
        label: "Public review closed", detail: "Review ended Mar 31, 2027, 6:00 PM PDT.", actionItems: [],
      });
    }
    for (const status of ["adopted", "archived"]) {
      const unscheduled = review([], after, { status, public_review_open_at: null, public_review_close_at: null });
      expect(unscheduled).toEqual({ label: "No review dates recorded", detail: `This plan is ${status}.`, tone: "neutral", actionItems: [] });
      expect(review([{ status: "draft" }], during, { status })).toMatchObject({ label: "Review dates have not passed", actionItems: [] });
    }
    expect(review([live], during, { public_review_open_at: null, public_review_close_at: null })).toMatchObject({
      label: "Review dates not set", actionItems: ["Set the opening and closing dates for public review."],
    });
  });

  it("uses the same campaign task for a complete draft and never requests setup after review", () => {
    const readiness = { ready: true } as Parameters<typeof buildRtpCycleWorkflowSummary>[0]["readiness"];
    for (const status of ["draft", "public_review", "archived", "adopted"]) {
      for (const when of [before, during, after]) {
        const reviewNow = review([], when, { status });
        const workflow = buildRtpCycleWorkflowSummary({ status, readiness, reviewNow, done: { engagement: false } });
        if (status === "draft" || status === "public_review") expect(workflow.actionItems).toEqual(reviewNow.actionItems);
        if (when === after && status === "draft") expect(workflow.label).toBe("Public review closed");
        if (when === after || status === "adopted" || status === "archived") {
          expect(workflow.actionItems.join(" ")).not.toMatch(/engagement|campaign|start public review/i);
        }
      }
    }
  });

  it("never sends staff to collect comments outside the plan dates", () => {
    const late = { ...live, participation_starts_at: "2027-04-02T00:00:00Z" };
    const ended = { ...live, participation_ends_at: plan.public_review_open_at };
    for (const campaign of [late, ended]) {
      for (const when of [before, during]) {
        expect(review([campaign], when).actionItems).toEqual(["Check the campaign dates against the plan’s review dates."]);
      }
    }
    expect(review([late, live], during).actionItems).toEqual(["Collect and approve comments."]);
    expect(review([late], after).actionItems).toEqual([]);
  });

  it("keeps the stage label saved packets are compared by, whatever the dates say", () => {
    const readiness = { ready: true } as Parameters<typeof buildRtpCycleWorkflowSummary>[0]["readiness"];
    for (const now of [before, during, after]) {
      const reviewNow = review([live], now);
      expect(buildRtpCycleWorkflowSummary({ status: "public_review", readiness, reviewNow })).toEqual({ ...reviewNow, stageLabel: "Public review active" });
    }
  });
});

describe("labels saved in older packets", () => {
  it("reads a renamed label in today's words, so the release state and the comparison still match", () => {
    const stored = parseStoredRtpPublicReviewSummary({
      sourceContext: { publicReviewSummary: { label: "Public review foundation ready", detail: "One campaign.", tone: "info" } },
    });
    expect(stored?.label).toBe("Public review set up");
    expect(buildRtpReleaseReviewSummary({ packetFreshnessLabel: "Packet current", publicReviewSummary: stored }).state).toBe("comment-basis-forming");
    // The first step saved with that label ignored the plan's stage, so an adopted plan never repeats it.
    const older = parseStoredRtpPublicReviewSummary({
      sourceContext: { publicReviewSummary: { label: "Public review foundation ready", detail: "One campaign.", tone: "success", actionItems: ["Move the cycle into public review when intake should open."] } },
    });
    expect(buildRtpReleaseReviewSummary({ packetFreshnessLabel: "Packet current", publicReviewSummary: older }).nextActionLabel).toBe("Review public input");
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
  /** No task of its own, for the cases the review dates do not decide. */
  const none = { label: "", detail: "", tone: "neutral" as const, actionItems: [] };

  it("flags missing public review pieces", () => {
    const summary = buildRtpPublicReviewSummary({
      status: "draft",
      publicReviewOpenAt: null,
      publicReviewCloseAt: null,
      cycleLevelCampaignCount: 0,
      chapterCampaignCount: 0,
      reviewNow: planReviewNow({ status: "draft" }, { campaigns: [], calendar: null }),
      packets: { examined: true, recordCount: 0, generatedCount: 0 },
      waitingCommentCount: 0,
      approvedCommentCount: 0,
      readyCommentCount: 0,
    });

    expect(summary.label).toBe("Public review not set up");
    expect(summary.actionItems).toContain("Set the opening and closing dates for public review.");
    expect(summary.actionItems).toContain("Create and generate a current RTP packet.");
  });

  /** A plan in public review with a current packet: the page the board packet's next step is read on. */
  function reviewWith(campaigns: NonNullable<Campaigns>, comments: { waiting?: number; approved?: number; ready?: number } = {}, status = "public_review", now = "2026-04-10T00:00:00Z", generatedCount = 1) {
    const plan = { status, public_review_open_at: "2026-04-01", public_review_close_at: "2026-04-30" };
    const reviewNow = planReviewNow(plan, { campaigns, calendar: null, now: new Date(now) });
    const summary = buildRtpPublicReviewSummary({
      status, publicReviewOpenAt: plan.public_review_open_at, publicReviewCloseAt: plan.public_review_close_at,
      cycleLevelCampaignCount: campaigns.length, chapterCampaignCount: 0, reviewNow,
      packets: { examined: true, recordCount: 1, generatedCount },
      waitingCommentCount: comments.waiting ?? 0, approvedCommentCount: comments.approved ?? 0, readyCommentCount: comments.ready ?? 0,
    });
    return { summary, release: buildRtpReleaseReviewSummary({ packetFreshnessLabel: PACKET_FRESHNESS_LABELS.CURRENT, publicReviewSummary: summary, reviewNow }) };
  }

  it.each([
    ["before review opens", "2026-01-10T00:00:00Z", "Public review opens April 1, 2026", "Set the campaign to Active when review opens"],
    ["during review", "2026-04-10T00:00:00Z", "Campaign in draft", "Set the campaign to Active"],
    ["after review", "2026-05-10T00:00:00Z", "Public review closed", "Review the packet for release"],
  ])("gives one status and one next step %s, with a draft campaign and no comments", (_when, now, label, nextActionLabel) => {
    const { summary, release } = reviewWith([{ status: "draft" }], {}, "public_review", now);
    expect(summary).toMatchObject({ label: "Public review active", actionItems: [`${nextActionLabel}.`] });
    expect(release).toMatchObject({ label, nextActionLabel, detail: "The packet is current. No comments have been approved yet.", state: "review-loop-open" });
  });

  it.each([
    ["before review opens", "2026-01-10T00:00:00Z", "The packet is current. No campaign is linked to this plan.", "Link a campaign to this plan"],
    ["during review", "2026-04-10T00:00:00Z", "The packet is current. Review ends April 30, 2026.", "Link a campaign to this plan"],
    ["after review", "2026-05-10T00:00:00Z", "The packet is current. Review ended April 30, 2026.", "Review the packet for release"],
  ])("gives the plan list's status and task %s, with no campaign", (_when, now, detail, nextActionLabel) => {
    const { summary, release } = reviewWith([], {}, "public_review", now);
    expect(summary.actionItems).toEqual([`${nextActionLabel}.`]);
    expect(release).toMatchObject({ detail, nextActionLabel });
  });

  it("asks for no campaign and no public review once the dates have passed, with or without a packet", () => {
    const after = "2026-05-10T00:00:00Z";
    for (const status of ["draft", "public_review"]) {
      for (const comments of [{}, { approved: 1 }, { approved: 1, ready: 1 }, { waiting: 1 }]) {
        for (const generatedCount of [0, 1]) {
          expect(reviewWith([], comments, status, after, generatedCount).summary.actionItems.join(" ")).not.toMatch(/campaign|start public review/i);
        }
      }
    }
  });

  it("puts waiting comments, then unsorted ones, ahead of the campaign's own state", () => {
    const waiting = reviewWith([{ status: "closed" }], { waiting: 2 });
    expect(waiting.summary.actionItems).toEqual(["Review 2 waiting public comments before finalizing the packet."]);
    expect(waiting.release).toMatchObject({ label: "Comments still under review", nextActionLabel: "Close pending comment review" });

    const unsorted = reviewWith([{ status: "closed" }], { approved: 1 });
    expect(unsorted.release.detail).toBe("The packet is current. 1 approved comment is not sorted by topic yet.");
    expect(unsorted.release.nextActionLabel).toBe("Sort the approved comments by topic");
  });

  it.each(["adopted", "archived"])("never sends an %s plan back to public review", (status) => {
    const open = live;
    for (const [campaigns, comments] of [
      [[{ status: "closed" }], { approved: 5, ready: 5 }],
      [[{ status: "draft" }], {}],
      [[open], {}],
      [[], {}],
    ] as const) {
      const { summary, release } = reviewWith([...campaigns], comments, status);
      expect(summary.actionItems).toEqual(["Review the packet for release."]);
      expect(release.nextActionLabel).toBe("Review the packet for release");
    }
    expect(reviewWith([{ status: "closed" }], { approved: 1, ready: 1 }, status).release.detail)
      .toBe(`This plan is ${status}. The packet is current.`);
    expect(reviewWith([], {}, status).release.detail).toBe(`The packet is current. This plan is ${status}.`);
    // Comments left over are still work, whatever the plan's stage.
    expect(reviewWith([open], { waiting: 1 }, status).release.nextActionLabel).toBe("Review 1 waiting public comment before finalizing the packet");
    expect(reviewWith([open], { approved: 1 }, status).release.nextActionLabel).toBe("Sort the approved comments by topic");
  });

  it("does not call a draft open when its review dates have started", () => {
    expect(reviewWith([live], {}, "draft").release.label).toBe("Draft plan");
  });

  it("offers to start public review on a draft plan only", () => {
    const comments = { approved: 5, ready: 5 };
    expect(reviewWith([{ status: "closed" }], comments, "draft").release.nextActionLabel).toBe("Start public review when you are ready to take comments");
    expect(reviewWith([{ status: "closed" }], { ...comments, waiting: 1 }, "draft").release.nextActionLabel).toMatch(/^Review 1 waiting public comment/);
  });

  it("keeps the label a saved packet is compared by, whatever the next task says", () => {
    // Two missing pieces and no comments: three open items, on a draft or an adopted plan.
    for (const status of ["public_review", "draft", "adopted"]) {
      expect(reviewWith([], {}, status).summary).toMatchObject({ label: "Public review not set up", tone: "warning" });
    }
  });

  it("does not send a plan to release review before it has a packet", () => {
    expect(buildRtpPublicReviewSummary({
      status: "draft", publicReviewOpenAt: "2026-04-01", publicReviewCloseAt: "2026-04-30",
      cycleLevelCampaignCount: 1, chapterCampaignCount: 0, reviewNow: none,
      packets: { examined: true, recordCount: 1, generatedCount: 0 },
      waitingCommentCount: 0, approvedCommentCount: 0, readyCommentCount: 0,
    }).actionItems).toEqual(["Create and generate a current RTP packet."]);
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
      reviewNow: none,
      waitingCommentCount: 0,
      approvedCommentCount: 2,
      readyCommentCount: 2,
    };

    const open = buildRtpPublicReviewSummary({
      ...inputs, status: "public_review", packets: { examined: true, recordCount: 0, generatedCount: 0 },
    });
    expect(open.actionItems).toContain("Create and generate a current RTP packet.");
    const unexamined = buildRtpPublicReviewSummary({ ...inputs, packets: { examined: false } });
    expect(unexamined.detail).toContain("did not examine packet records");
    // Never the instruction, because this caller cannot know one is needed.
    expect(unexamined.actionItems).not.toContain(
      "Create and generate a current RTP packet."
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
      "Create and generate a current RTP packet."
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
      reviewNow: none,
      packets: { examined: true, recordCount: 1, generatedCount: 1 },
      waitingCommentCount: 3,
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
      reviewNow: none,
      packets: { examined: true, recordCount: 2, generatedCount: 1 },
      waitingCommentCount: 0,
      approvedCommentCount: 5,
      readyCommentCount: 5,
    });

    expect(summary.label).toBe("Approved comments ready");
    expect(summary.tone).toBe("success");
    expect(summary.actionItems).toContain("Carry approved comments into the board-ready response summary.");
  });
});
