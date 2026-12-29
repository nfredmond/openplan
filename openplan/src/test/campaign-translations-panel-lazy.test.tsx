import { readFileSync } from "node:fs";
import path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CampaignTranslationsPanelLazy } from "@/components/engagement/campaign-translations-panel-lazy";
import { SetupAdvancedGroup } from "@/components/engagement/setup-advanced-group";
import { buildCampaignTabs } from "@/app/(app)/engagement/[campaignId]/_tabs";
import { pageTabForAnchor } from "@/lib/ui/page-tabs";

const PANEL = "@/components/engagement/campaign-translations-panel";

/** How many times the panel's code was fetched. */
let fetches = 0;

/** Whether the panel's code arrives. */
let arrives = true;

/**
 * Stand in for the panel's code: it arrives, or the fetch fails. Each test
 * registers it once: what it returned is remembered until then, and two
 * registered in a row may take effect in either order.
 */
const panelCode = () => {
  fetches += 1;
  if (!arrives) throw new Error("SYNTHETIC chunk load failed");
  return {
    CampaignTranslationsPanel: (props: { campaignId: string; canWrite: boolean }) => (
      <div data-testid="translations-panel">
        {props.campaignId}:{String(props.canWrite)}
        <input aria-label="Draft" />
      </div>
    ),
  };
};

const props = {
  campaignId: "50000000-0000-4000-8000-000000000001",
  canWrite: true,
} as ComponentProps<typeof CampaignTranslationsPanelLazy>;

function openGroup(group: HTMLElement, open: boolean) {
  (group as HTMLDetailsElement).open = open;
  fireEvent(group, new Event("toggle"));
}

describe("CampaignTranslationsPanelLazy", () => {
  beforeEach(() => {
    vi.resetModules();
    fetches = 0;
    arrives = true;
    vi.doMock(PANEL, panelCode);
  });

  it("fetches the panel only when the closed group that holds it is opened", async () => {
    render(
      <details data-testid="group">
        <summary>Additional campaign settings</summary>
        <CampaignTranslationsPanelLazy {...props} />
      </details>
    );

    // Long enough for a fetch started on mount to have landed.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetches).toBe(0);
    expect(screen.queryByTestId("translations-panel")).not.toBeInTheDocument();

    openGroup(screen.getByTestId("group"), true);

    // The page's own props reach the panel.
    expect(await screen.findByTestId("translations-panel")).toHaveTextContent(`${props.campaignId}:true`);
    expect(fetches).toBe(1);
  });

  it("keeps what was typed when the group is closed and opened again", async () => {
    render(
      <details data-testid="group" open>
        <summary>Additional campaign settings</summary>
        <CampaignTranslationsPanelLazy {...props} />
      </details>
    );

    fireEvent.change(await screen.findByLabelText("Draft"), { target: { value: "Bienvenidos" } });
    openGroup(screen.getByTestId("group"), false);
    openGroup(screen.getByTestId("group"), true);

    expect(screen.getByLabelText("Draft")).toHaveValue("Bienvenidos");
  });

  it("opens its closed group and loads for a link to the panel's own anchor", async () => {
    // The anchor the Setup tab claims is an id inside the panel, which is not in the page yet.
    const anchor = "translation-language-choice";
    const flags = Object.fromEntries(
      ["categories", "items", "project", "reports", "reportSectionLinks", "rtpCycle", "rtpChapter", "crashCorroboration"].map(
        (read) => [`${read}Unreadable`, false]
      )
    ) as Parameters<typeof buildCampaignTabs>[0];
    expect(pageTabForAnchor(buildCampaignTabs(flags), anchor)).toBe("setup");
    expect(readFileSync(path.join(process.cwd(), "src/components/engagement/campaign-translations-panel.tsx"), "utf8")).toContain(
      `<p id="${anchor}"`
    );

    window.history.replaceState(null, "", `#${anchor}`);
    try {
      render(
        <SetupAdvancedGroup summary="Translations.">
          <CampaignTranslationsPanelLazy {...props} />
        </SetupAdvancedGroup>
      );

      const group = screen.getByTestId("setup-advanced");
      expect(group).toHaveAttribute("open");
      // jsdom does not announce that the group opened; a browser does.
      fireEvent(group, new Event("toggle"));
      expect(await screen.findByTestId("translations-panel")).toBeInTheDocument();
      // The stand-in is gone, so the panel's own element is the only one with the id.
      expect(document.getElementById(anchor)).toBeNull();
    } finally {
      window.history.replaceState(null, "", window.location.pathname);
    }
  });

  it("fetches at once where no closed group holds it", async () => {
    render(<CampaignTranslationsPanelLazy {...props} canWrite={false} />);

    expect(screen.getByText("Loading translations")).toBeInTheDocument();
    expect(await screen.findByTestId("translations-panel")).toHaveTextContent(`${props.campaignId}:false`);
  });

  it("is the only way the campaign page reaches the panel's code", () => {
    const source = (file: string) => readFileSync(path.join(process.cwd(), "src", file), "utf8");
    const importsPanel = /^import (?!type ).*campaign-translations-panel"/m;

    // What this cannot prove is bundle size. It proves no import pulls the panel in with the page.
    expect(source("app/(app)/engagement/[campaignId]/page.tsx")).not.toMatch(importsPanel);
    expect(source("components/engagement/campaign-translations-panel-lazy.tsx")).not.toMatch(importsPanel);
    expect(source("app/(app)/engagement/[campaignId]/page.tsx")).toMatch(/<CampaignTranslationsPanelLazy\s/);
  });

  it("says the panel did not load and loads it on a second try", async () => {
    arrives = false;
    render(<CampaignTranslationsPanelLazy {...props} />);

    expect(await screen.findByText("Translations did not load")).toBeInTheDocument();
    expect(screen.queryByText("Loading translations")).not.toBeInTheDocument();

    arrives = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByTestId("translations-panel")).toBeInTheDocument();
    expect(screen.queryByText("Translations did not load")).not.toBeInTheDocument();
  });
});
