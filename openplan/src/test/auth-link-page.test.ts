import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { authLinkPageHtml, LINK_PAGE_SEEDS } from "@/lib/auth/link-page";
import { DEFAULT_PALETTE, PALETTES } from "@/lib/theme/palettes";
import { stripSourceComments } from "./helpers/source-text";

/**
 * The emailed link page cannot load the app's stylesheet, so it carries its own
 * copy of a few colours. A copy that drifts gives a planner arriving from an
 * email a page that does not look like OpenPlan, which is how this began.
 */
const css = stripSourceComments(readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8"));

function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, selector).toBeGreaterThan(-1);
  const block = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
}

function resolve(all: Record<string, string>, name: string): string {
  const alias = /^var\(--([\w-]+)\)$/.exec(all[name]);
  return alias ? resolve(all, alias[1]) : all[name];
}

const page = (signedIn: "dashboard" | "password" | null = null) =>
  authLinkPageHtml({ title: "Confirm your email", button: "Confirm email", signedIn });

describe("the emailed link page", () => {
  it.each(PALETTES.flatMap(({ id }) => [[id, "light"] as const, [id, "dark"] as const]))(
    "uses the app's %s %s colours",
    (id, mode) => {
      const all = { ...tokens(":root"), ...(mode === "dark" ? tokens(".dark") : {}) };
      if (id !== DEFAULT_PALETTE) {
        Object.assign(all, tokens(`${mode === "dark" ? ".dark" : ":root:not(.dark)"}[data-palette="${id}"]`));
      }
      expect(LINK_PAGE_SEEDS[id][mode]).toEqual({
        bg: resolve(all, "background"),
        panel: resolve(all, "card"),
        ink: resolve(all, "foreground"),
        line: resolve(all, "border"),
        accent: resolve(all, "primary"),
        hover: resolve(all, "pine-deep"),
        focus: resolve(all, "focus-ring-light"),
      });
      const onAccent = resolve(all, "primary-foreground");
      expect(page()).toContain(`${mode === "dark" ? ":root.dark" : ":root"}{${mode === "light" ? "--round:1;" : ""}--on-accent:${onAccent}`);
    },
  );

  it("carries the logo, the saved appearance and one button", () => {
    const document = new DOMParser().parseFromString(page(), "text/html");
    expect(document.querySelector('header a[href="/"] svg[aria-label="OpenPlan"]')).not.toBeNull();
    expect(document.documentElement.getAttribute("data-palette")).toBe(DEFAULT_PALETTE);
    expect(document.querySelector("head script")!.textContent).toContain("theme-palette");
    expect(document.querySelectorAll("button")).toHaveLength(1);
    expect(document.querySelectorAll("h1")).toHaveLength(1);
  });
});
