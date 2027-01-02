import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Link from "next/link";

import { PageTabNav } from "@/components/ui/page-tab-nav";
import type { PageTabDefinition } from "@/lib/ui/page-tabs";
import { buildProjectTabs } from "@/app/(app)/projects/[projectId]/_components/_tabs";
import { buildRtpCycleTabs } from "@/app/(app)/rtp/[rtpCycleId]/_tabs";

/**
 * A DEEP LINK MUST OPEN ITS TAB.
 *
 * `/projects/<id>#project-invoices` is emitted from three different places in
 * this product and was written when the whole project was one scroll. A tabbed
 * page that landed such a link on its default tab would leave the target
 * unrendered and the reader looking at the wrong thing — the link would appear
 * to work and would not.
 *
 * A fragment is never sent to the server, so this can only be settled on the
 * client. `location.replace` is what the router uses, and it is what is asserted
 * here: the URL it navigates to must name the anchor's tab AND keep the
 * fragment, because arriving at the right tab without the fragment loses the
 * scroll target just as completely.
 */

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

// A mocked push never mounts its destination. Give each test a fresh page,
// while preserving the pending click across router remounts within that test.
let PageTabAnchorRouter: typeof import("@/components/ui/page-tab-anchor-router").PageTabAnchorRouter;
beforeEach(async () => {
  vi.resetModules();
  ({ PageTabAnchorRouter } = await import("@/components/ui/page-tab-anchor-router"));
});

const NO_PROJECT_FAILURES = {
  overview: { reports: false, stageGates: false },
  delivery: { milestones: false, submittals: false },
  funding: { profile: false, awards: false, opportunities: false, invoices: false },
  evidence: { datasets: false, runs: false, aerial: false },
  record: { risks: false, issues: false, decisions: false, meetings: false },
};

const NO_CYCLE_FAILURES = {
  overview: { packetReports: false, packetArtifacts: false },
  projects: { links: false },
  financial: { horizonBands: false, assumptions: false, measures: false },
  document: { chapters: false },
  comments: { campaigns: false, items: false },
};

/**
 * Points `window.location` at `href` and captures what `replace` is called
 * with. jsdom's own `location` is not writable and navigating it is unsupported,
 * so the object is swapped for a plain stand-in for the duration of the test.
 */
function withLocation(href: string): { replaced: string[] } {
  const url = new URL(href);
  const replaced: string[] = [];
  vi.stubGlobal("location", {
    href: url.toString(),
    hash: url.hash,
    search: url.search,
    pathname: url.pathname,
    replace: (next: string) => replaced.push(next),
  });
  return { replaced };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("an anchor in a closed tab opens that tab", () => {
  it("sends #project-invoices to the funding tab, fragment intact", () => {
    const { replaced } = withLocation("https://openplan.test/projects/p-1#project-invoices");

    render(<PageTabAnchorRouter tabs={buildProjectTabs(NO_PROJECT_FAILURES)} activeKey="overview" />);

    expect(replaced).toHaveLength(1);
    const url = new URL(replaced[0]);
    expect(url.searchParams.get("tab")).toBe("funding");
    expect(url.hash).toBe("#project-invoices");
    expect(url.pathname).toBe("/projects/p-1");
  });

  it("resolves a per-row anchor through its tab's prefix", () => {
    const { replaced } = withLocation("https://openplan.test/projects/p-1#project-milestone-abc123");

    render(<PageTabAnchorRouter tabs={buildProjectTabs(NO_PROJECT_FAILURES)} activeKey="overview" />);

    expect(new URL(replaced[0]).searchParams.get("tab")).toBe("delivery");
  });

  it("works the same on another page's tabs", () => {
    const { replaced } = withLocation("https://openplan.test/rtp/c-1#chapter-draft-fiscal-alert-8f2c1d0e");

    render(<PageTabAnchorRouter tabs={buildRtpCycleTabs(NO_CYCLE_FAILURES)} activeKey="overview" />);

    expect(new URL(replaced[0]).searchParams.get("tab")).toBe("document");
  });

  it("keeps the query parameters the reader arrived with", () => {
    const { replaced } = withLocation("https://openplan.test/projects/p-1?backTo=%2Fdashboard#project-risks");

    render(<PageTabAnchorRouter tabs={buildProjectTabs(NO_PROJECT_FAILURES)} activeKey="overview" />);

    const url = new URL(replaced[0]);
    expect(url.searchParams.get("tab")).toBe("record");
    expect(url.searchParams.get("backTo")).toBe("/dashboard");
  });
});

/**
 * A Next link to a fragment changes the address with no `hashchange`, so the
 * router reads the click itself. Enter on a link is a click as well.
 */
describe("a link on the page to a row in another tab", () => {
  function click(href: string, activeKey: "overview" | "delivery" | "funding", search: string, init?: MouseEventInit) {
    window.history.replaceState(null, "", `/projects/p-1${search}`);
    withLocation(`${window.origin}/projects/p-1${search}`);
    render(
      <>
        <Link href={href}>Go to it</Link>
        <PageTabAnchorRouter tabs={buildProjectTabs(NO_PROJECT_FAILURES)} activeKey={activeKey} pageAnchors={["project-header"]} />
      </>
    );
    // True when nothing stopped the click from following the link itself.
    const link = screen.getByRole("link", { name: "Go to it" });
    link.addEventListener("click", (event) => { untouched = !event.defaultPrevented; event.preventDefault(); });
    let untouched = false;
    fireEvent.click(link, init);
    return untouched;
  }

  it.each([
    ["#project-invoice-abc", "delivery", "?tab=delivery", "?tab=funding#project-invoice-abc"],
    ["#project-invoices", "overview", "", "?tab=funding#project-invoices"],
    ["#project-milestone-abc", "funding", "?backTo=%2Fgrants&tab=funding", "?backTo=%2Fgrants&tab=delivery#project-milestone-abc"],
    // The page's own path without its tab would fall back to the first tab.
    ["/projects/p-1#project-invoice-abc", "funding", "?tab=funding", "?tab=funding#project-invoice-abc"],
  ] as const)("opens the tab that holds %s from the %s tab, and keeps the row", (href, active, search, expected) => {
    expect(click(href, active, search)).toBe(false);
    expect(push).toHaveBeenCalledExactlyOnceWith(`/projects/p-1${expected}`);
  });

  it.each([
    ["a row in the open tab", "#project-invoice-abc", "funding", "?tab=funding", undefined],
    ["an anchor above the tabs", "#project-header", "funding", "?tab=funding", undefined],
    ["an anchor no tab claims", "#somewhere", "funding", "?tab=funding", undefined],
    ["a link that names another tab", "/projects/p-1?tab=record#project-invoices", "funding", "?tab=funding", undefined],
    ["another project", "/projects/p-2#project-invoices", "delivery", "?tab=delivery", undefined],
    ["a click that opens a new browser tab", "#project-invoices", "delivery", "?tab=delivery", { ctrlKey: true }],
  ] as const)("leaves %s to the link", (_name, href, active, search, init) => {
    expect(click(href, active, search, init)).toBe(true);
    expect(push).not.toHaveBeenCalled();
  });
});

/** The router and the browser scroll to a fragment. Neither moves the keyboard there. */
describe("focus follows a clicked link to the row it opens", () => {
  const tabs = buildProjectTabs(NO_PROJECT_FAILURES);
  const row = <div id="project-invoice-abc">Invoice 7</div>;
  const at = (search: string, hash = "") => {
    window.history.replaceState(null, "", `/projects/p-1${search}${hash}`);
    withLocation(`${window.origin}/projects/p-1${search}${hash}`);
  };
  const clickLink = () => {
    const link = screen.getByRole("link", { name: "Invoice" });
    link.addEventListener("click", (event) => event.preventDefault());
    link.focus();
    fireEvent.click(link);
  };

  it.each(["#project-invoice-abc", "?tab=funding#project-invoice-abc"])("moves to the row once %s has opened its tab, and only once", (href) => {
    at("?tab=delivery");
    // The tab change replaces the page, router included.
    const delivery = render(<><Link href={href}>Invoice</Link><PageTabAnchorRouter tabs={tabs} activeKey="delivery" /></>);
    clickLink();
    delivery.unmount();

    at("?tab=funding", "#project-invoice-abc");
    const page = (rows: PageTabDefinition<ReturnType<typeof buildProjectTabs>[number]["key"]>[]) => (
      <>
        <PageTabAnchorRouter tabs={rows} activeKey="funding" />
        <details>{row}</details>
        <button type="button">Save</button>
      </>
    );
    const funding = render(page([...tabs]));
    expect(document.getElementById("project-invoice-abc")).toHaveFocus();
    // It was behind a closed "Show all" list, where nothing can take focus.
    expect(document.querySelector("details")).toHaveProperty("open", true);

    // A refresh sends new tabs. It must not pull the planner off the button they are on.
    screen.getByRole("button", { name: "Save" }).focus();
    funding.rerender(page([...tabs]));
    expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
  });

  it("moves to a row in the open tab", () => {
    at("?tab=funding");
    render(<><Link href="#project-invoice-abc">Invoice</Link><PageTabAnchorRouter tabs={tabs} activeKey="funding" />{row}</>);
    clickLink();
    expect(document.getElementById("project-invoice-abc")).toHaveFocus();
  });

  it("leaves focus alone on a page load whose address names a row", () => {
    at("?tab=funding", "#project-invoice-abc");
    render(<><PageTabAnchorRouter tabs={tabs} activeKey="funding" />{row}</>);
    expect(document.body).toHaveFocus();
  });
});

describe("it navigates only when it has to", () => {
  it("stays put when the anchor is already in the open tab", () => {
    const { replaced } = withLocation("https://openplan.test/projects/p-1?tab=funding#project-invoices");

    render(<PageTabAnchorRouter tabs={buildProjectTabs(NO_PROJECT_FAILURES)} activeKey="funding" />);

    expect(replaced).toEqual([]);
  });

  it("stays put when there is no fragment at all", () => {
    const { replaced } = withLocation("https://openplan.test/projects/p-1?tab=funding");

    render(<PageTabAnchorRouter tabs={buildProjectTabs(NO_PROJECT_FAILURES)} activeKey="funding" />);

    expect(replaced).toEqual([]);
  });

  it("stays put on a fragment no tab claims, rather than guessing a tab", () => {
    const { replaced } = withLocation("https://openplan.test/projects/p-1#something-else-entirely");

    render(<PageTabAnchorRouter tabs={buildProjectTabs(NO_PROJECT_FAILURES)} activeKey="overview" />);

    expect(replaced).toEqual([]);
  });
});

/**
 * AN ANCHOR ABOVE THE STRIP MUST NOT COST THE READER THEIR TAB.
 *
 * `#report-controls` is on the report page's header, which renders above the
 * tab strip and is therefore on screen whichever tab is open. Before the page
 * declared its chrome anchors, the Packet tab claimed `report-controls` and a
 * `detail-` prefix swept in the title, summary and status with it — so
 * `?tab=history#report-controls`, a URL `getReportNavigationHref` mints, did a
 * `location.replace` onto Packet and silently discarded the tab the reader had
 * asked for.
 *
 * The tab table below deliberately still has those claims. Nothing must be
 * navigated anyway, and that is only true if `pageAnchors` is threaded from the
 * page through `PageTabNav` into the router and honoured by `pageTabForAnchor`
 * ahead of both the exact claims and the prefixes. Any one of those three links
 * broken and this navigates.
 *
 * WHAT IT DOES NOT PROVE: that the header element renders above the strip. That
 * is a source ordering assertion in `page-tabs-anchor-coverage`, and jsdom
 * applies no stylesheet and has no box model, so no test here can see a layout.
 */
describe("a link to the page's own chrome scrolls without changing tab", () => {
  const claimingTabs: PageTabDefinition<"packet" | "history">[] = [
    { key: "packet", label: "Packet", anchors: ["report-controls"], anchorPrefixes: ["detail-"] },
    { key: "history", label: "History", anchors: ["drift-since-generation"] },
  ];
  const headerAnchors = ["report-controls", "detail-title", "detail-summary", "detail-status"];

  for (const anchor of ["report-controls", "detail-summary"]) {
    it(`keeps the reader on the tab they asked for when arriving at #${anchor}`, () => {
      const { replaced } = withLocation(`https://openplan.test/reports/r-1?tab=history#${anchor}`);

      render(
        <PageTabNav
          tabs={claimingTabs}
          activeKey="history"
          basePath="/reports/r-1"
          ariaLabel="Report sections"
          pageAnchors={headerAnchors}
        />,
      );

      expect(replaced).toEqual([]);
    });
  }

  it("navigates for the same tab table when the page declares no chrome at all", () => {
    // The negative control. Without this the two cases above would pass for a
    // tab table that claims nothing, which is not what they are asserting.
    const { replaced } = withLocation("https://openplan.test/reports/r-1?tab=history#report-controls");

    render(
      <PageTabNav tabs={claimingTabs} activeKey="history" basePath="/reports/r-1" ariaLabel="Report sections" />,
    );

    expect(replaced).toHaveLength(1);
    expect(new URL(replaced[0]).searchParams.get("tab")).toBe("packet");
  });

  it("still opens a tab for an anchor that really is inside one", () => {
    const { replaced } = withLocation("https://openplan.test/reports/r-1?tab=packet#drift-since-generation");

    render(
      <PageTabNav
        tabs={claimingTabs}
        activeKey="packet"
        basePath="/reports/r-1"
        ariaLabel="Report sections"
        pageAnchors={headerAnchors}
      />,
    );

    expect(new URL(replaced[0]).searchParams.get("tab")).toBe("history");
  });
});
