import { readFileSync } from "node:fs";
import path from "node:path";
import { startTransition } from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NavigationProgress } from "@/components/nav/navigation-progress";
import { onRouterTransitionStart } from "@/instrumentation-client";

/**
 * THE LOADING LINE SHOWS WHILE A PAGE LOADS AND CAN NEVER BE LEFT ON.
 *
 * A line that sticks is worse than no line. This one has no "finished" event to
 * miss: the `true` belongs to the router's own transition and React drops it
 * when that transition ends. So the tests drive it the way the router does, by
 * calling the start hook inside a transition that stays open until the page
 * "arrives", and the last test checks the installed router still does that.
 *
 * Blind category: jsdom applies no stylesheet, so the 120 ms wait before the
 * line is visible, its colour in dark mode and its place above the header are
 * read from the stylesheet text here and need a browser to see.
 */

const APP_ROOT = path.join(__dirname, "..", "..");

/** Start a move to another page as the router does. Returns how to finish it. */
function startNavigation(): () => Promise<void> {
  let arrive: () => void = () => {};
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  act(() => {
    startTransition(async () => {
      onRouterTransitionStart();
      await arrived;
    });
  });
  return () => act(async () => arrive());
}

function renderFrame() {
  return render(
    <>
      <NavigationProgress />
      <section id="op-cart-surface" />
    </>
  );
}

const line = () => document.querySelector(".op-nav-progress");
const surface = () => document.getElementById("op-cart-surface");

describe("NavigationProgress", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows nothing at rest", () => {
    renderFrame();

    expect(line()).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
    expect(surface()?.hasAttribute("aria-busy")).toBe(false);
  });

  it("shows the line and marks the page busy from the click until the page arrives", async () => {
    renderFrame();

    const finish = startNavigation();

    expect(line()).not.toBeNull();
    expect(line()?.getAttribute("aria-hidden")).toBe("true");
    expect(surface()?.getAttribute("aria-busy")).toBe("true");

    await finish();

    expect(line()).toBeNull();
    expect(surface()?.hasAttribute("aria-busy")).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("tells a screen reader only when the page is slow", async () => {
    vi.useFakeTimers();
    renderFrame();

    const finish = startNavigation();
    expect(screen.getByRole("status").textContent).toBe("");

    act(() => {
      vi.advanceTimersByTime(399);
    });
    expect(screen.getByRole("status").textContent).toBe("");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("status").textContent).toBe("Loading");

    await finish();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("is gone again after a move that finishes at once, such as a jump within the page", () => {
    renderFrame();

    act(() => {
      startTransition(() => {
        onRouterTransitionStart();
      });
    });

    expect(line()).toBeNull();
    expect(surface()?.hasAttribute("aria-busy")).toBe(false);
  });

  it("stays until the last of two overlapping moves has arrived", async () => {
    renderFrame();

    const finishFirst = startNavigation();
    const finishSecond = startNavigation();
    await finishFirst();
    expect(line()).not.toBeNull();

    await finishSecond();
    expect(line()).toBeNull();
  });

  it("does nothing, quietly, on a page with no line", () => {
    expect(() => onRouterTransitionStart()).not.toThrow();
  });

  it("is mounted in the app frame", () => {
    const shell = readFileSync(
      path.join(APP_ROOT, "src", "components", "cartographic", "cartographic-shell.tsx"),
      "utf8"
    );
    expect(shell).toContain("<NavigationProgress />");
  });

  it("waits 120 ms before it can be seen, and holds still for reduced motion", () => {
    const css = readFileSync(path.join(APP_ROOT, "src", "app", "cartographic.css"), "utf8");
    const rule = css.slice(css.indexOf(".op-nav-progress {"), css.indexOf("}", css.indexOf(".op-nav-progress {")));

    expect(rule).toContain("opacity: 0;");
    expect(rule).toMatch(/animation: op-nav-progress-show [^;]*\b120ms\b[^;]*forwards;/);
    expect(rule).toContain("pointer-events: none;");
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.op-nav-progress::before \{[^}]*animation: none;/
    );
  });

  /*
    The component relies on one fact about Next.js that its documentation does
    not promise: the start hook runs inside the navigation's own transition.
    If an upgrade moves the call, the line would flash and vanish. This reads
    the installed router, both builds, and fails with that explanation.
  */
  it.each(["dist/client/components", "dist/esm/client/components"])(
    "the installed router (%s) still calls the start hook inside its transition",
    (folder) => {
      const source = readFileSync(
        path.join(APP_ROOT, "node_modules", "next", folder, "sequential-router-queue.js"),
        "utf8"
      );
      const calls = [...source.matchAll(/startRouterTransition\)?\(href/g)];
      expect(calls.length).toBeGreaterThanOrEqual(2);

      const lastIndexOf = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].at(-1)?.index ?? -1;
      for (const call of calls) {
        const before = source.slice(0, call.index);
        const functionStart = lastIndexOf(before, /\n(?:export )?function /g);
        const transitionStart = lastIndexOf(before, /startTransition\)?\(\(\)=>\{/g);
        expect(transitionStart).toBeGreaterThan(functionStart);
        // Nothing closes the transition's callback before the hook is called.
        expect(before.slice(transitionStart)).not.toContain("\n    });");
      }
    }
  );
});
