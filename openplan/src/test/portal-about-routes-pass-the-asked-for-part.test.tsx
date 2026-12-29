/**
 * BOTH PAGES BEHIND THE MAP HAND ON WHICH PART WAS ASKED FOR.
 *
 * `portal-door-opens-what-it-names.test.tsx` proves the link asks for the survey
 * and the page component opens on it. The route sits between the two: it reads
 * the address and passes the choice down. Two routes do this, the public page
 * and the staff preview of it, and a route that forgot would put the resident
 * (or the planner checking their own campaign) back on the comment form.
 */
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const contextPageProps: Array<Record<string, unknown>> = [];

vi.mock("@/components/engagement/portal-context-page", () => ({
  PortalContextPage: (props: Record<string, unknown>) => {
    contextPageProps.push(props);
    return <div data-testid="context-page" />;
  },
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  redirect: () => {
    throw new Error("redirect");
  },
}));
vi.mock("@/app/(portal)/engage/[shareToken]/portal-resolution-for-request", () => ({
  resolvePortalForRequest: async () => ({ status: "found" }),
}));
vi.mock("@/lib/engagement/public-portal-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/engagement/public-portal-data")>()),
  finishPublicPortalResult: async () => ({ status: "ok", bundle: { marker: "bundle" } }),
  loadPortalPreviewResult: async () => ({ status: "ok", bundle: { marker: "bundle" } }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: "user-1" } } }) } }),
}));

const CAMPAIGN_ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  contextPageProps.length = 0;
});

describe("the public page behind the map", () => {
  async function open(searchParams: Record<string, string>) {
    const { default: Page } = await import("@/app/(portal)/engage/[shareToken]/about/page");
    render(
      await Page({
        params: Promise.resolve({ shareToken: "share-token-12345" }),
        searchParams: Promise.resolve(searchParams),
      })
    );
    return contextPageProps.at(-1)!;
  }

  it("opens on the survey when the address asks for it", async () => {
    const props = await open({ lang: "es", view: "survey" });
    expect(props.initialView).toBe("survey");
    // The language links stay on the survey. The way back to the map drops it.
    expect(props.languagePickerSearch).toBe("lang=es&view=survey");
    expect(props.backHref).toBe("/engage/share-token-12345?lang=es");
  });

  it("opens on its usual start when the address asks for nothing", async () => {
    const props = await open({});
    expect(props.initialView).toBeNull();
    expect(props.backHref).toBe("/engage/share-token-12345");
  });
});

describe("the staff preview of that page", () => {
  it("opens on the same part a resident would get", async () => {
    const { default: Page } = await import("@/app/(app)/engagement/[campaignId]/preview/about/page");
    render(
      await Page({
        params: Promise.resolve({ campaignId: CAMPAIGN_ID }),
        searchParams: Promise.resolve({ view: "closeloop" }),
      })
    );
    const props = contextPageProps.at(-1)!;
    expect(props.initialView).toBe("closeloop");
    expect(props.previewMode).toBe(true);
    expect(props.backHref).toBe(`/engagement/${CAMPAIGN_ID}/preview`);
  });
});
