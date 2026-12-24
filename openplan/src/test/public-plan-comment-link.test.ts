import { beforeEach, describe, expect, it } from "vitest";

import {
  loadPublicCommentLinks,
  PUBLIC_COMMENT_CAMPAIGN_COLUMNS,
  type PublicCommentLinkSupabaseLike,
} from "@/lib/engagement/public-comment-link";

/**
 * The comment link on a published plan is read with the service-role client, so
 * the filters and the reachability rule are the whole access control. A fake
 * answers with its fixture whatever it was filtered on, so the filters are
 * asserted by value, and the rows by what comes back.
 */

const PLAN_ID = "cycle-1";
const WORKSPACE_ID = "workspace-1";
const NOW = new Date("2026-12-24T12:00:00Z");

type Filter = { column: string; value: unknown };
let filters: Filter[];
let selected: string[];
let tables: string[];
let rows: unknown;
let error: { message: string } | null;

function fakeClient(): PublicCommentLinkSupabaseLike {
  return {
    from(table) {
      tables.push(table);
      return {
        select(columns) {
          selected.push(columns);
          const query = {
            eq(column: string, value: string) {
              filters.push({ column, value });
              return query;
            },
            order() {
              return query;
            },
            then<TResult>(
              resolve: (value: { data: unknown; error: { message: string } | null }) => TResult
            ) {
              return Promise.resolve(error ? { data: null, error } : { data: rows, error: null }).then(
                resolve
              );
            },
          };
          return query as unknown as ReturnType<
            ReturnType<PublicCommentLinkSupabaseLike["from"]>["select"]
          >;
        },
      };
    },
  };
}

function campaign(overrides: Record<string, unknown> = {}) {
  return {
    title: "Tell us about the plan",
    workspace_id: WORKSPACE_ID,
    rtp_cycle_id: PLAN_ID,
    rtp_cycle_chapter_id: null,
    status: "active",
    share_token: "livecampaigntoken1",
    allow_public_submissions: true,
    submissions_closed_at: null,
    participation_starts_at: null,
    participation_ends_at: null,
    ...overrides,
  };
}

function load() {
  return loadPublicCommentLinks(fakeClient(), { cycleId: PLAN_ID, workspaceId: WORKSPACE_ID, now: NOW });
}

beforeEach(() => {
  filters = [];
  selected = [];
  tables = [];
  rows = [campaign()];
  error = null;
});

describe("public plan comment link: the filters are the access control", () => {
  it("reads campaigns for this plan, in this plan's workspace, that are active", async () => {
    await load();

    expect(tables).toEqual(["engagement_campaigns"]);
    const valueOf = (column: string) => filters.find((filter) => filter.column === column)?.value;
    expect(valueOf("rtp_cycle_id")).toBe(PLAN_ID);
    expect(valueOf("workspace_id")).toBe(WORKSPACE_ID);
    expect(valueOf("status")).toBe("active");
  });

  it("asks for every column the reachability rule reads", async () => {
    await load();

    expect(selected).toEqual([PUBLIC_COMMENT_CAMPAIGN_COLUMNS]);
    for (const column of [
      "title",
      "workspace_id",
      "rtp_cycle_id",
      "rtp_cycle_chapter_id",
      "status",
      "share_token",
      "allow_public_submissions",
      "submissions_closed_at",
      "participation_starts_at",
      "participation_ends_at",
    ]) {
      expect(PUBLIC_COMMENT_CAMPAIGN_COLUMNS, `the campaign select lost "${column}"`).toContain(column);
    }
  });

  it("drops a campaign in another workspace that points at this plan", async () => {
    rows = [campaign({ workspace_id: "workspace-2", share_token: "otherworkspacetoken" })];

    expect((await load()).links).toEqual([]);
  });

  it("drops a campaign that points at another plan", async () => {
    rows = [campaign({ rtp_cycle_id: "cycle-2", share_token: "otherplantoken123" })];

    expect((await load()).links).toEqual([]);
  });

  it("drops a row whose plan or workspace was not read at all", async () => {
    rows = [campaign({ workspace_id: undefined }), campaign({ rtp_cycle_id: null })];

    expect((await load()).links).toEqual([]);
  });
});

describe("public plan comment link: only a page that takes comments right now", () => {
  it("returns the title and the /engage path of a live campaign, and nothing else", async () => {
    const { links } = await load();

    expect(links).toEqual([
      { title: "Tell us about the plan", path: "/engage/livecampaigntoken1", chapterId: null },
    ]);
  });

  it("says which chapter a campaign is aimed at, and null for the whole plan", async () => {
    rows = [
      campaign({ title: "Whole plan", share_token: "wholeplantoken123" }),
      campaign({ title: "One chapter", share_token: "chaptertoken12345", rtp_cycle_chapter_id: "chapter-1" }),
    ];

    expect((await load()).links).toEqual([
      { title: "Whole plan", path: "/engage/wholeplantoken123", chapterId: null },
      { title: "One chapter", path: "/engage/chaptertoken12345", chapterId: "chapter-1" },
    ]);
  });

  it.each([
    ["a draft campaign", { status: "draft" }],
    ["a closed campaign", { status: "closed" }],
    ["an archived campaign", { status: "archived" }],
    ["a campaign with no link", { share_token: null }],
    ["a view-only campaign", { allow_public_submissions: false }],
    ["a campaign staff closed to comments", { submissions_closed_at: "2026-12-01T00:00:00Z" }],
    ["a campaign whose comment dates have not started", { participation_starts_at: "2026-12-25T00:00:00Z" }],
    ["a campaign whose comment dates have ended", { participation_ends_at: "2026-12-24T12:00:00Z" }],
  ])("returns nothing for %s", async (_name, overrides) => {
    rows = [campaign(overrides)];

    expect((await load()).links).toEqual([]);
  });

  it("keeps a campaign whose comment dates include now", async () => {
    rows = [
      campaign({
        participation_starts_at: "2026-12-01T00:00:00Z",
        participation_ends_at: "2026-12-31T00:00:00Z",
      }),
    ];

    expect((await load()).links).toHaveLength(1);
  });

  it("returns every live campaign in the order read, and skips the ones that are not", async () => {
    rows = [
      campaign({ title: "Workshop comments", share_token: "workshoptoken1234" }),
      campaign({ title: "Staged", status: "draft", share_token: "stagedtoken123456" }),
      campaign({ title: "  ", share_token: "untitledtoken1234" }),
    ];

    expect((await load()).links).toEqual([
      { title: "Workshop comments", path: "/engage/workshoptoken1234", chapterId: null },
      { title: "Public comment page", path: "/engage/untitledtoken1234", chapterId: null },
    ]);
  });
});

describe("public plan comment link: a failed read is not an empty list", () => {
  it("returns no links and hands back the error for the page to disclose", async () => {
    error = { message: "permission denied for table engagement_campaigns" };

    const loaded = await load();

    expect(loaded.links).toEqual([]);
    expect(loaded.result.error?.message).toBe("permission denied for table engagement_campaigns");
  });

  it("reports no error when the plan simply has no campaign", async () => {
    rows = [];

    const loaded = await load();

    expect(loaded.links).toEqual([]);
    expect(loaded.result.error).toBeNull();
  });
});
