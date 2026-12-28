import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { MeasurePublicShareControl } from "@/components/measures/measure-public-share-control";
import { RtpPublicShareControls } from "@/components/rtp/rtp-public-share-controls";

/**
 * A published link is shown with this site's address, which only the browser
 * knows. Reading it during the first browser render made that render differ from
 * the server's, and React threw error 418 on every plan with a public link.
 */
const CARDS: Array<[string, string, ReactElement]> = [
  ["plan", "/plan/token-1", <RtpPublicShareControls key="plan" rtpCycleId="rtp-1" initialEnabled initialToken="token-1" canWrite />],
  ["measure", "/measure/token-1", (
    <MeasurePublicShareControl key="measure" measureId="m-1" initialEnabled initialToken="token-1" fiscalYearLabels={[]} canWrite />
  )],
];

describe("a public link card", () => {
  it.each(CARDS)("(%s) hydrates without a mismatch, then shows the whole address", async (_name, path, card) => {
    // On the server there is no window, which is what the old check branched on.
    const browserWindow = globalThis.window;
    vi.stubGlobal("window", undefined);
    let html: string;
    try {
      html = renderToString(card);
    } finally {
      vi.stubGlobal("window", browserWindow);
      vi.unstubAllGlobals();
    }
    const container = document.createElement("div");
    document.body.append(container);
    container.innerHTML = html;
    const mismatches: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, card, { onRecoverableError: (error) => mismatches.push(error) });
    });

    expect(mismatches).toEqual([]);
    expect(container.textContent).toContain(`${window.location.origin}${path}`);
    act(() => root.unmount());
    container.remove();
  });
});

describe("the plan's public link for a role that cannot publish", () => {
  it("shows a published link without the publish button, and nothing when unpublished", () => {
    const published = render(
      <RtpPublicShareControls rtpCycleId="rtp-1" initialEnabled initialToken="token-1" canWrite={false} />
    );
    expect(screen.getByRole("link", { name: /\/plan\/token-1$/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /publish/i })).toBeNull();
    published.unmount();

    const { container } = render(
      <RtpPublicShareControls rtpCycleId="rtp-1" initialEnabled={false} initialToken={null} canWrite={false} />
    );
    expect(container).toBeEmptyDOMElement();
  });
});
