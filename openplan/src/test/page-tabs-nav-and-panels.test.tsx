import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Link from "next/link";
import { renderToString } from "react-dom/server";

import { PageTabNav } from "@/components/ui/page-tab-nav";
import { PageTabPanel } from "@/components/ui/page-tab-panel";
import { buildProjectTabs } from "@/app/(app)/projects/[projectId]/_components/_tabs";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ scroll, ...props }: React.ComponentProps<"a"> & { scroll?: boolean }) => <a {...props} data-scroll={String(scroll)} />,
}));

/**
 * The tab strip as it is actually rendered, against the project page's real tab
 * definitions.
 *
 * jsdom applies no stylesheet, so the strip's checks are about the DOM the
 * browser is given: the href each trigger points at and the state each panel
 * is marked with. A closed panel is hidden by React's `Activity` with an inline
 * `display: none`, which jsdom does read, so the panel checks can ask whether
 * the closed body is visible.
 */

const NO_FAILURES = {
  overview: { reports: false, stageGates: false },
  delivery: { milestones: false, submittals: false },
  funding: { profile: false, awards: false, opportunities: false, invoices: false },
  evidence: { datasets: false, runs: false, aerial: false },
  record: { risks: false, issues: false, decisions: false, meetings: false },
};

function hrefFor(label: string): string {
  return screen.getByRole("link", { name: new RegExp(`^${label}`) }).getAttribute("href") ?? "";
}

describe("the tab strip links every tab by URL", () => {
  it("points each trigger at its own tab on this page's own path", () => {
    render(
      <PageTabNav
        tabs={buildProjectTabs(NO_FAILURES)}
        activeKey="overview"
        basePath="/projects/p-1"
        ariaLabel="Project sections"
      />
    );

    expect(hrefFor("Overview")).toBe("/projects/p-1?tab=overview");
    expect(hrefFor("Funding")).toBe("/projects/p-1?tab=funding");
    expect(hrefFor("Record")).toBe("/projects/p-1?tab=record");
  });

  it("brings a report tab into view on direct entry unless the URL names a more specific target", () => {
    const original = HTMLElement.prototype.scrollIntoView;
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    try {
      for (const fragment of ["", "#report-controls"]) {
        window.history.replaceState({}, "", "/reports/r?tab=funding" + fragment);
        const view = render(<PageTabNav tabs={buildProjectTabs(NO_FAILURES)} activeKey="funding" basePath="/reports/r"
          ariaLabel="Report sections" stripId="report-tabs" />);
        expect(scroll).toHaveBeenCalledTimes(fragment ? 0 : 1);
        if (!fragment) expect(scroll.mock.instances[0]).toBe(screen.getByRole("navigation"));
        view.unmount();
        scroll.mockClear();
      }
    } finally {
      window.history.replaceState({}, "", "/");
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it.each(["switch", "remount", "modifier", "back", "new link"])("distinguishes a manual tab switch from a real deep link (%s)", (mode) => {
    const original = HTMLElement.prototype.scrollIntoView;
    const scroll = vi.fn();
    HTMLElement.prototype.scrollIntoView = scroll;
    const tabs = [{ key: "evidence", label: "Evidence" }, { key: "history", label: "History", anchors: ["drift"] }];
    const panel = (key: string) => <>
      <PageTabNav tabs={tabs} activeKey={key} basePath="/reports/r" ariaLabel="Report sections"
        stripId="report-tabs" searchParams={{ from: "queue" }} />
      <Link href="/reports/r?from=queue&tab=history#drift" onClick={(event) => event.preventDefault()}>Show changes</Link>
      <div id="drift">Changes</div>
    </>;
    try {
      window.history.replaceState({}, "", "/reports/r?from=queue&tab=evidence");
      const view = render(panel("evidence"));
      scroll.mockClear();
      const link = screen.getByRole("link", { name: "History" });
      link.addEventListener("click", (event) => event.preventDefault());
      fireEvent.click(link, { ctrlKey: mode === "modifier" });
      if (mode === "new link") fireEvent.click(screen.getByText("Show changes"));
      // A previously visited tab can be restored with a cached fragment absent from the link.
      window.history.pushState({ entry: 2 }, "", "/reports/r?from=queue&tab=history#drift");
      if (mode === "back") window.dispatchEvent(new PopStateEvent("popstate"));
      if (mode === "remount") {
        view.unmount();
        render(panel("history"));
      } else view.rerender(panel("history"));
      const manual = mode === "switch" || mode === "remount";
      expect(window.location.hash).toBe(manual ? "" : "#drift");
      expect(window.location.search).toBe("?from=queue&tab=history");
      expect(window.history.state).toEqual({ entry: 2 });
      expect(scroll).toHaveBeenCalledTimes(manual ? 0 : 1);
      if (mode === "new link") expect(document.activeElement).toBe(screen.getByText("Changes"));
    } finally {
      window.history.replaceState({}, "", "/");
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  it("leaves the page where it is, so the strip stays under the reader", () => {
    render(
      <PageTabNav tabs={buildProjectTabs(NO_FAILURES)} activeKey="overview" basePath="/projects/p-1" ariaLabel="Project sections" />
    );
    for (const link of screen.getAllByRole("link")) expect(link).toHaveAttribute("data-scroll", "false");
  });

  it("carries the reader's other query parameters across a tab change", () => {
    render(
      <PageTabNav
        tabs={buildProjectTabs(NO_FAILURES)}
        activeKey="overview"
        basePath="/projects/p-1"
        searchParams={{ backTo: "/dashboard", tab: "overview" }}
        ariaLabel="Project sections"
      />
    );

    expect(hrefFor("Delivery")).toContain("backTo=%2Fdashboard");
    expect(hrefFor("Delivery")).toContain("tab=delivery");
  });

  it("marks exactly one trigger as the current page", () => {
    render(
      <PageTabNav
        tabs={buildProjectTabs(NO_FAILURES)}
        activeKey="funding"
        basePath="/projects/p-1"
        ariaLabel="Project sections"
      />
    );

    const current = screen.getAllByRole("link").filter((link) => link.getAttribute("aria-current") === "page");
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute("data-page-tab")).toBe("funding");
  });
});

describe("a failed read behind a closed tab announces itself", () => {
  it("names the tab above the strip and marks the trigger, while that tab is shut", () => {
    render(
      <PageTabNav
        tabs={buildProjectTabs({
          ...NO_FAILURES,
          funding: { profile: false, awards: true, opportunities: false, invoices: false },
        })}
        activeKey="overview"
        basePath="/projects/p-1"
        ariaLabel="Project sections"
      />
    );

    const notice = screen.getByTestId("page-tabs-unreadable-notice");
    expect(notice.textContent).toContain("Funding");
    expect(notice.textContent).toContain("funding awards");

    // And the strip itself carries the mark, so the reader knows where to go.
    expect(screen.getByTestId("page-tab-unreadable-funding")).toBeInTheDocument();
    expect(screen.queryByTestId("page-tab-unreadable-delivery")).not.toBeInTheDocument();
  });

  it("names only the reads the page's own notice above has not, and still marks the tab", () => {
    const strip = (statedAbove: string[]) => (
      <PageTabNav
        tabs={buildProjectTabs({
          ...NO_FAILURES,
          funding: { profile: false, awards: true, opportunities: true, invoices: false },
        })}
        activeKey="overview"
        basePath="/projects/p-1"
        ariaLabel="Project sections"
        statedAbove={statedAbove}
      />
    );
    const { rerender } = render(strip(["funding awards"]));
    expect(screen.getByTestId("page-tabs-unreadable-notice")).toHaveTextContent("Funding: funding opportunities.");

    rerender(strip(["funding awards", "funding opportunities"]));
    expect(screen.queryByTestId("page-tabs-unreadable-notice")).not.toBeInTheDocument();
    expect(screen.getByTestId("page-tab-unreadable-funding")).toBeInTheDocument();
  });

  it("says nothing at all when every read succeeded", () => {
    render(
      <PageTabNav
        tabs={buildProjectTabs(NO_FAILURES)}
        activeKey="overview"
        basePath="/projects/p-1"
        ariaLabel="Project sections"
      />
    );

    expect(screen.queryByTestId("page-tabs-unreadable-notice")).not.toBeInTheDocument();
    expect(screen.queryByTestId("page-tab-unreadable-funding")).not.toBeInTheDocument();
  });
});

describe("panels are marked open or closed", () => {
  it("shows the open panel and hides the closed one", () => {
    render(
      <>
        <PageTabPanel tabKey="overview" active>
          <p>open panel body</p>
        </PageTabPanel>
        <PageTabPanel tabKey="funding" active={false}>
          <p>closed panel body</p>
        </PageTabPanel>
      </>
    );

    expect(document.querySelector('[data-page-tab-panel="overview"]')?.getAttribute("data-page-tab-panel-state")).toBe("open");
    expect(screen.getByText("open panel body")).toBeVisible();
    expect(document.querySelector('[data-page-tab-panel="funding"]')?.getAttribute("data-page-tab-panel-state")).toBe("closed");
    expect(screen.getByText("closed panel body")).not.toBeVisible();
  });

  it("leaves the closed panel out of the server's HTML", () => {
    const html = renderToString(
      <>
        <PageTabPanel tabKey="overview" active>
          <p>open panel body</p>
        </PageTabPanel>
        <PageTabPanel tabKey="funding" active={false}>
          <p>closed panel body</p>
        </PageTabPanel>
      </>
    );

    expect(html).toContain("open panel body");
    expect(html).not.toContain("closed panel body");
  });

  it("keeps what a planner typed when they leave a tab and come back", () => {
    function Draft() {
      const [text, setText] = React.useState("");
      return <input aria-label="Draft note" value={text} onChange={(event) => setText(event.target.value)} />;
    }
    const page = (active: boolean) => (
      <PageTabPanel tabKey="edit" active={active}>
        <Draft />
      </PageTabPanel>
    );

    const { rerender } = render(page(true));
    fireEvent.change(screen.getByLabelText("Draft note"), { target: { value: "Bike lane on Main" } });

    rerender(page(false));
    rerender(page(true));

    expect(screen.getByLabelText("Draft note")).toHaveValue("Bike lane on Main");
  });

  it("uses the layout the page asked for on the open panel", () => {
    render(
      <PageTabPanel tabKey="financial" active className="mt-6 space-y-4">
        <p>body</p>
      </PageTabPanel>
    );

    expect(document.querySelector('[data-page-tab-panel="financial"]')?.className).toBe("mt-6 space-y-4");
  });
});
