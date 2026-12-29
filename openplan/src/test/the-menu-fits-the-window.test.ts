import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { buildRailGroups } from "@/components/nav/nav-registry";
import { stripSourceComments } from "@/test/helpers/source-text";

/**
 * At 1440 by 900 the menu held 819px of rows in 790px, so Help, the last entry,
 * was below the visible part. The row height was worked out without the account
 * card's seat, and at the 24px smallest row the headings alone overflowed.
 *
 * jsdom has no box model, so this adds up the sizes `cartographic.css` states.
 * It cannot see a size set anywhere else, or a heading that grows past its
 * stated height. The browser walk looks at the rendered menu.
 */
const css = stripSourceComments(readFileSync(path.join(process.cwd(), "src/app/cartographic.css"), "utf8"));

/** The first rule for a selector after a marker. */
function rule(selector: string, after = ""): string {
  const start = after ? css.indexOf(after) : 0;
  expect(start, `missing ${after}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf(`${selector} {`, start);
  expect(open, `missing ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(css.indexOf("{", open) + 1, css.indexOf("}", open));
}
const px = (body: string, property: string) => Number(new RegExp(`(?:^|[\\s;])${property}:\\s*(\\d+)px`).exec(body)?.[1]);
/** Top plus bottom of a `margin` shorthand. */
function verticalMargin(body: string): number {
  const parts = (/(?:^|[\s;])margin:\s*([^;]+);/.exec(body)?.[1] ?? "").split(/\s+/).map(parseFloat);
  return parts[0] + (parts[2] ?? parts[0]);
}

const SEP = ".op-cart-rail__sep";
const TITLE = ".op-cart-rail__group-title";
const ROW = ".op-cart-rail__btn";
const RAIL = "\n  .op-cart-rail";
const TALL = "";
const LAPTOP = "@media (min-width: 721px) and (max-height: 980px)";
const SHORT = "@media (max-height: 880px)";

const groups = buildRailGroups();
/** Every entry, and the theme row under them. */
const rows = groups.reduce((total, group) => total + group.items.length, 0) + 1;

const [, smallest, endsDefault, headingsDefault, largest] =
  /clamp\((\d+)px, calc\(\(100dvh - var\(--op-rail-ends, (\d+)px\) - var\(--op-rail-headings, (\d+)px\)\) \/ var\(--op-rail-rows, 20\) - 4px\), (\d+)px\)/
    .exec(rule(ROW))?.map(Number) ?? [];
/** The open rail's inner box, which keeps the account card's seat at its foot. */
const openInner = /\.op-cart-rail__inner \{([^}]*padding-bottom: 84px[^}]*)\}/.exec(css)?.[1] ?? "";

function menuHeight(windowHeight: number, seat: number, ends: number): number {
  const band = windowHeight <= 880 ? SHORT : windowHeight <= 980 ? LAPTOP : TALL;
  const headings = band ? px(rule(RAIL, band), "--op-rail-headings") : headingsDefault;
  const spacing = band === SHORT ? LAPTOP : band;
  const sep = 1 + verticalMargin(rule(SEP, spacing));
  const titleRule = band === SHORT ? rule(`.op-cart-rail:focus-within ${TITLE}`, SHORT) : rule(TITLE, spacing);
  const title = verticalMargin(titleRule) + (band === SHORT ? px(`${titleRule} height: 0px;`, "height") : px(rule(TITLE), "height"));
  const row = Math.min(largest, Math.max(smallest, (windowHeight - ends - headings) / rows - 4));
  const rowMargin = band === SHORT ? 0 : band === LAPTOP ? 2 : verticalMargin(rule(ROW));
  return seat + (groups.length - 1) * sep + groups.length * title + rows * (row + rowMargin);
}

describe("every menu entry shows without scrolling", () => {
  const heights = Array.from({ length: 1441 - 760 }, (_, index) => 760 + index);

  it("reads the sizes it adds up", () => {
    expect([smallest, largest, headingsDefault, endsDefault].every(Number.isFinite)).toBe(true);
    // 24px is the smallest row the menu may use; below that it scrolls.
    expect(smallest).toBe(24);
    expect(rows).toBeGreaterThan(20);
  });

  it("beside the account card, on every window from 760px tall", () => {
    const seat = px(openInner, "padding-bottom");
    const ends = px(openInner, "--op-rail-ends");
    expect(seat).toBe(84);
    expect(heights.filter((height) => !(menuHeight(height, seat, ends) <= height))).toEqual([]);
  });

  it("collapsed, on every window from 760px tall", () => {
    const seat = px(rule(".op-cart-rail__inner"), "padding-bottom");
    expect(heights.filter((height) => !(menuHeight(height, seat, endsDefault) <= height))).toEqual([]);
  });
});
