import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /api/engage/[shareToken]/subscribe/confirm and /unsubscribe — the pages a
 * member of the public lands on from an email.
 *
 * TWO DEFECTS THIS FILE EXISTS FOR.
 *
 * 1. Opening a link wrote. Mail systems open every link in a message to scan
 *    it, so a scan could confirm a sign-up nobody agreed to and then stop it.
 *    Opening now shows a button, and only the button writes.
 * 2. The campaign lookup bound only `{ data }`, so a read that FAILED told the
 *    visitor "Confirmation link expired". Their link was fine.
 *
 * The fake database keeps one subscription row and applies the filters it is
 * given, so these tests read what the row holds afterwards. The sibling
 * `subscribe-route.test.ts` covers POST /subscribe (signing up).
 */

type Row = Record<string, unknown>;
const campaignRead = vi.fn();
const updateSubscription = vi.fn();
const subscriptionRead = vi.fn();
let subscription: Row;
let campaignStatus: string;
let writeError: { code: string; message: string } | null;

const fakeSupabase = {
  from: vi.fn((table: string) => {
    if (table === "engagement_campaigns") {
      const filters: Row = {};
      const query = {
        eq: (column: string, value: unknown) => ((filters[column] = value), query),
        maybeSingle: () => campaignRead(filters),
      };
      return { select: () => query };
    }
    return {
      select: (projection: string) => ({
        eq: (column: string, token: string) => ({
          maybeSingle: async () => {
            subscriptionRead(table, projection, column, token);
            if (subscription[column] !== token) return { data: null, error: null };
            const { data, error } = await campaignRead({ share_token: TOKEN, status: campaignStatus });
            return { data: data ? { engagement_campaigns: { title: data.title } } : null, error };
          },
        }),
      }),
      update: (patch: Row) => {
        updateSubscription(patch);
        const filters: Row = {};
        const query = {
          eq: (column: string, value: unknown) => ((filters[column] = value), query),
          is: (column: string, value: unknown) => ((filters[column] = value), query),
          select: () => query,
          maybeSingle: async () => {
            if (writeError) return { data: null, error: writeError };
            if (!Object.entries(filters).every(([column, value]) => subscription[column] === value)) {
              return { data: null, error: null };
            }
            Object.assign(subscription, patch);
            return { data: { id: subscription.id }, error: null };
          },
        };
        return query;
      },
    };
  }),
};

vi.mock("@/lib/supabase/server", () => ({ createServiceRoleClient: () => fakeSupabase }));
vi.mock("@/lib/observability/audit", () => ({
  createApiAuditLogger: () => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

import * as confirmRoute from "@/app/api/engage/[shareToken]/subscribe/confirm/route";
import * as unsubscribeRoute from "@/app/api/engage/[shareToken]/subscribe/unsubscribe/route";

const TOKEN = "share-token-123456";
const ctx = { params: Promise.resolve({ shareToken: TOKEN }) };

function confirm(method: "GET" | "POST", token = "confirm-token") {
  const url = `http://localhost/api/engage/${TOKEN}/subscribe/confirm?token=${token}`;
  return confirmRoute[method](new NextRequest(url, { method }), ctx);
}

function unsubscribe(method: "GET" | "POST", token = "stop-token") {
  const url = `http://localhost/api/engage/${TOKEN}/subscribe/unsubscribe?token=${token}`;
  return unsubscribeRoute[method](new NextRequest(url, { method }));
}

/** What the visitor reads: the page parsed as a browser parses it, quotes and all. */
async function pageText(response: Response): Promise<string> {
  return new DOMParser().parseFromString(await response.text(), "text/html").body.textContent ?? "";
}

beforeEach(() => {
  vi.clearAllMocks();
  campaignRead.mockReset();
  writeError = null;
  campaignStatus = "active";
  // The campaign read answers as the database would: only a row every filter matches.
  campaignRead.mockImplementation(async (filters: Row) => ({
    data:
      filters.share_token === TOKEN && filters.status === campaignStatus
        ? { id: "c1", title: `Downtown <b>"plan"</b>` }
        : null,
    error: null,
  }));
  subscription = {
    id: "s1",
    campaign_id: "c1",
    confirm_token: "confirm-token",
    unsubscribe_token: "stop-token",
    confirmed: false,
    confirmed_at: null,
    unsubscribed_at: null,
  };
});

describe("opening an emailed link", () => {
  it("changes nothing, however many times a mail scanner opens both", async () => {
    const before = { ...subscription };
    for (const response of [await confirm("GET"), await unsubscribe("GET"), await confirm("GET")]) {
      expect(response.status).toBe(200);
    }
    expect(subscription).toEqual(before);
    expect(updateSubscription).not.toHaveBeenCalled();
  });

  it("names only the project linked to the unsubscribe token, as escaped text", async () => {
    const html = await (await unsubscribe("GET")).text();
    expect(html).toContain("Downtown &lt;b&gt;&quot;plan&quot;&lt;/b&gt;");
    expect(html).not.toMatch(/campaign|stop-token/i);
    expect(subscriptionRead).toHaveBeenCalledWith("engagement_subscriptions", "engagement_campaigns(title)", "unsubscribe_token", "stop-token");
    expect(await pageText(await unsubscribe("POST"))).not.toMatch(/campaign/i);
  });

  it("keeps the opt-out button but gives no title on an unknown token or a lookup failure", async () => {
    campaignRead.mockResolvedValueOnce({ data: null, error: { message: "private detail" } });
    for (const token of ["unknown", "stop-token"]) {
      const text = await pageText(await unsubscribe("GET", token));
      expect(text).toContain("Stop these updates");
      expect(text).not.toMatch(/Downtown|campaign|private detail/i);
    }
    expect(updateSubscription).not.toHaveBeenCalled();
  });

  it.each([
    ["confirm", confirm, "Confirm email updates"],
    ["unsubscribe", unsubscribe, "Stop these updates"],
  ] as const)("shows one button that works with no script (%s)", async (_name, open, button) => {
    const response = await open("GET");
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    const form = page.querySelector("form")!;

    expect(form.method).toBe("post");
    // No action: the button posts to the address that is open, with its token.
    expect(form.hasAttribute("action")).toBe(false);
    expect([...page.querySelectorAll("button")].map((element) => element.textContent)).toEqual([button]);
    expect(page.querySelector("script")).toBeNull();
    // The token is in the address, so the page is neither cached nor named to other sites.
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("names no campaign before the token is checked", async () => {
    expect(await (await confirm("GET")).text()).not.toContain("Downtown");
  });
});

describe("pressing the button", () => {
  it("confirms the subscription and names the campaign", async () => {
    const html = await (await confirm("POST")).text();
    expect(html).toContain("You&#39;re subscribed");
    // Named as text, never as markup.
    expect(html).toContain("Downtown &lt;b&gt;&quot;plan&quot;&lt;/b&gt;");
    expect(html).not.toContain("<form");
    expect(subscription).toMatchObject({ confirmed: true, unsubscribed_at: null });
    expect(subscription.confirmed_at).toEqual(expect.any(String));
  });

  it("stops the updates", async () => {
    subscription.confirmed = true;
    expect(await pageText(await unsubscribe("POST"))).toContain("You're unsubscribed");
    expect(subscription).toMatchObject({ confirmed: false, unsubscribed_at: expect.any(String) });
  });

  it("still stops the updates after the campaign closes", async () => {
    campaignStatus = "closed";
    subscription.confirmed = true;
    expect(await pageText(await unsubscribe("POST"))).toContain("You're unsubscribed");
    expect(subscription.confirmed).toBe(false);
  });

  it("does not let an old confirmation link undo an opt-out", async () => {
    await confirm("POST");
    await unsubscribe("POST");
    const after = { ...subscription };

    expect(await (await confirm("POST")).text()).toContain("Confirmation link not recognized");
    expect(subscription).toEqual(after);
  });

  it("keeps the honest wording when the write fails", async () => {
    writeError = { code: "42501", message: "denied" };
    const confirmed = await confirm("POST");
    expect(confirmed.status).toBe(500);
    const html = await confirmed.text();
    expect(html).toContain("We couldn&#39;t confirm you just now");
    expect(html).not.toMatch(/no longer valid/i);

    const stopped = await unsubscribe("POST");
    expect(stopped.status).toBe(500);
    expect(await stopped.text()).toContain("you are still subscribed");
  });

  it("reports an unrecognized token without claiming a failure", async () => {
    const confirmed = await confirm("POST", "another-token");
    expect(confirmed.status).toBe(200);
    expect(await confirmed.text()).toContain("Confirmation link not recognized");
    expect(await (await unsubscribe("POST", "another-token")).text()).toContain("Already unsubscribed");
    expect(subscription).toMatchObject({ confirmed: false, unsubscribed_at: null });
  });
});

describe.each(["GET", "POST"] as const)("a confirmation link that cannot be used (%s)", (method) => {
  it("says the link expired only when the read SUCCEEDED and found no campaign", async () => {
    campaignRead.mockResolvedValue({ data: null, error: null });
    expect(await (await confirm(method)).text()).toContain("Confirmation link expired");
  });

  it.each(["draft", "closed", "archived"])("neither names nor confirms a %s campaign", async (status) => {
    campaignStatus = status;
    const html = await (await confirm(method)).text();

    expect(html).toContain("Confirmation link expired");
    expect(html).not.toContain("Downtown");
    expect(html).not.toContain("<form");
    expect(subscription.confirmed).toBe(false);
  });

  it.each([
    [500, "permission denied for table engagement_campaigns"],
    [503, 'relation "public.engagement_campaigns" does not exist'],
  ])("does not blame the visitor's link when the campaign read failed (%s)", async (status, message) => {
    campaignRead.mockResolvedValue({ data: null, error: { message } });
    const response = await confirm(method);
    const html = await response.text();

    expect(response.status).toBe(status);
    expect(html).not.toMatch(/expired/i);
    expect(html).toContain("We couldn&#39;t confirm you just now");
    // Nothing to press, and nothing written, on a campaign we could not read.
    expect(html).not.toContain("<form");
    expect(subscription.confirmed).toBe(false);
  });

  it("refuses a malformed link before reading anything", async () => {
    expect(await (await confirm(method, "")).text()).toContain("Invalid confirmation link");
    expect(await (await unsubscribe(method, "")).text()).toContain("Invalid unsubscribe link");
    expect(fakeSupabase.from).not.toHaveBeenCalled();
  });
});
