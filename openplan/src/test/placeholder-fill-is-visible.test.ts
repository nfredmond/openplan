/**
 * A SHAPE THAT HOLDS NO TEXT STILL HAS TO SHOW.
 *
 * WHY THIS EXISTS
 *
 * `bg-muted` paints `--secondary`, a surface text is measured on. In dark mode
 * that surface is within 1.04:1 of the panel in every palette, so everything
 * drawn with a `bg-muted` tint and no text nearly vanished: the bars of the
 * loading screen, the empty track of a progress bar and the box a map loads
 * into (KI-2026-11-17-070). A record page loaded as an almost blank screen.
 *
 * Those shapes now use `bg-placeholder`, the text ink at low strength. This
 * file reads the class each shape really carries, follows it through the
 * `@theme` block to its token, and measures the painted colour against the
 * page and the panel for six palettes in light and dark.
 *
 * WHAT THIS CANNOT SEE
 *
 * The pulse animation halves a shape's opacity at its low point, so a loading
 * bar is fainter than this for part of each second. The numbers are sRGB
 * compositing arithmetic for the resting fill. A browser reading of the screen
 * is the check for the rest.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

import { PALETTES } from "@/lib/theme/palettes";
import { stripSourceComments } from "./helpers/source-text";

/** A shape reads as a shape from about here. Not a WCAG number: these hold no text. */
const SHAPE_FLOOR = 1.3;

/** WCAG 2 AA 1.4.11 for the filled part of a bar against the empty part. */
const BAR_FILL_FLOOR = 3;

type Rgb = [number, number, number];
type Paint = { rgb: Rgb; alpha: number };
type Tokens = Record<string, string>;

const sheet = postcss.parse(readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8"));

/** Custom properties of every top-level rule whose selector list includes `selector`. */
function seedsOf(selector: string): Tokens {
  const tokens: Tokens = {};
  sheet.each((node) => {
    if (node.type !== "rule") return;
    const selectors = node.selector
      .replace(/\s+/g, " ")
      .split(/,(?![^()]*\))/)
      .map((part) => part.trim());
    if (!selectors.includes(selector)) return;
    node.walkDecls((decl) => {
      if (decl.prop.startsWith("--")) tokens[decl.prop] = decl.value.trim();
    });
  });
  return tokens;
}

function parseHex(value: string): Rgb {
  const hex = value.replace("#", "");
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

/** A token as a colour and a strength: a hex, a reference, or an ink mixed with transparent. */
function paintOf(token: string, tokens: Tokens, depth = 0): Paint {
  const value = tokens[token];
  if (value === undefined) throw new Error(`${token} is not declared`);
  if (depth > 8) throw new Error(`${token} does not resolve to a colour`);
  const reference = value.match(/^var\((--[\w-]+)\)$/);
  if (reference) return paintOf(reference[1], tokens, depth + 1);
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value)) return { rgb: parseHex(value), alpha: 1 };
  const mixed = value.match(/^color-mix\(in srgb, var\((--[\w-]+)\) ([\d.]+)%, transparent\)$/);
  if (mixed) {
    const ink = paintOf(mixed[1], tokens, depth + 1);
    return { rgb: ink.rgb, alpha: ink.alpha * (Number(mixed[2]) / 100) };
  }
  throw new Error(`${token} is "${value}", which this test cannot measure`);
}

function solid(token: string, tokens: Tokens): Rgb {
  const paint = paintOf(token, tokens);
  if (paint.alpha !== 1) throw new Error(`${token} is not a solid colour`);
  return paint.rgb;
}

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

/** `paint` over `under`, source-over. */
function over(paint: Paint, under: Rgb): Rgb {
  return paint.rgb.map((channel, i) => channel * paint.alpha + under[i] * (1 - paint.alpha)) as Rgb;
}

type Combination = { palette: string; mode: "light" | "dark"; tokens: Tokens };

function combinations(): Combination[] {
  const light = seedsOf(":root");
  const dark = { ...light, ...seedsOf(".dark") };
  return PALETTES.flatMap(({ id }) => [
    {
      palette: id,
      mode: "light" as const,
      tokens: { ...light, ...seedsOf(`:root:not(.dark)[data-palette="${id}"]`) },
    },
    {
      palette: id,
      mode: "dark" as const,
      tokens: { ...dark, ...seedsOf(`.dark[data-palette="${id}"]`) },
    },
  ]);
}

/** What a Tailwind colour utility paints: its `--color-*` mapping in the `@theme` block. */
function themeToken(name: string): string {
  let value: string | undefined;
  sheet.walkAtRules("theme", (rule) => {
    rule.walkDecls(`--color-${name}`, (decl) => {
      value = decl.value.trim();
    });
  });
  const reference = value?.match(/^var\((--[\w-]+)\)$/);
  if (!reference) throw new Error(`bg-${name} is not mapped to a token in the @theme block`);
  return reference[1];
}

/** `bg-placeholder`, `bg-muted/50` or `bg-foreground/70` as the colour it paints. */
function paintOfClass(utility: string, tokens: Tokens): Paint {
  const match = utility.match(/^bg-([a-z-]+?)(?:\/(\d+))?$/);
  if (!match) throw new Error(`${utility} is not a token fill this test can measure`);
  const paint = paintOf(themeToken(match[1]), tokens);
  return { rgb: paint.rgb, alpha: paint.alpha * (match[2] ? Number(match[2]) / 100 : 1) };
}

const BACKGROUND_UTILITY = /(?<![\w:-])bg-[^\s"'`}]+/g;

function source(file: string): string {
  return stripSourceComments(readFileSync(path.join(process.cwd(), file), "utf8"));
}

/** The background utilities on the one line of `file` that contains `marker`. */
function fillsOnLine(file: string, marker: string): string[] {
  const lines = source(file)
    .split(/\r?\n/)
    .filter((line) => line.includes(marker));
  if (lines.length !== 1) throw new Error(`${file}: expected one line with ${marker}, found ${lines.length}`);
  return lines[0].match(BACKGROUND_UTILITY) ?? [];
}

const SKELETON = "src/components/ui/module-page-skeleton.tsx";

/** Each shape that holds no text, and where its class is written. */
const SHAPES: { name: string; fills: string[] }[] = [
  { name: "loading screen bars", fills: source(SKELETON).match(BACKGROUND_UTILITY) ?? [] },
  {
    name: "aerial processing progress track",
    fills: fillsOnLine("src/components/aerial/aerial-processing-jobs-panel.tsx", "h-1.5 w-full overflow-hidden rounded-full"),
  },
  {
    name: "model run progress track",
    fills: fillsOnLine("src/components/models/model-run-manager.tsx", "h-2 w-full overflow-hidden rounded-full"),
  },
  {
    name: "contract schedule timeline track",
    fills: fillsOnLine("src/components/invoicing/contracts/schedule-timeline.tsx", 'className="relative h-5 rounded').slice(0, 1),
  },
  {
    name: "traffic map loading box",
    fills: fillsOnLine("src/components/models/model-run-manager.tsx", "h-[520px] w-full animate-pulse"),
  },
  {
    name: "study area map loading box",
    fills: fillsOnLine("src/components/models/study-area-picker.tsx", "h-[300px] w-full animate-pulse"),
  },
  {
    name: "project map loading box",
    fills: fillsOnLine("src/components/projects/project-map-presence.tsx", "h-[300px] w-full animate-pulse"),
  },
];

/** The filled part of each progress bar, written on the line after its track. */
const BAR_FILLS: { name: string; track: string; fill: string }[] = [
  {
    name: "aerial processing progress",
    track: fillsOnLine("src/components/aerial/aerial-processing-jobs-panel.tsx", "h-1.5 w-full overflow-hidden rounded-full")[0],
    fill: fillsOnLine("src/components/aerial/aerial-processing-jobs-panel.tsx", 'className="h-full rounded-full')[0],
  },
  {
    name: "contract schedule timeline",
    track: fillsOnLine("src/components/invoicing/contracts/schedule-timeline.tsx", 'className="relative h-5 rounded')[0],
    fill: fillsOnLine("src/components/invoicing/contracts/schedule-timeline.tsx", 'className="relative h-5 rounded')[1],
  },
  {
    name: "model run progress",
    track: fillsOnLine("src/components/models/model-run-manager.tsx", "h-2 w-full overflow-hidden rounded-full")[0],
    fill: fillsOnLine("src/components/models/model-run-manager.tsx", 'className="h-full rounded-full')[0],
  },
];

/** `bg-[color:var(--accent)]` reads the token directly; the rest go through the theme. */
function paintOfFill(utility: string, tokens: Tokens): Paint {
  const direct = utility.match(/^bg-\[color:var\((--[\w-]+)\)\]$/);
  return direct ? paintOf(direct[1], tokens) : paintOfClass(utility, tokens);
}

const SURFACES = [
  { name: "the page", token: "--background" },
  { name: "a panel", token: "--card" },
];

function lowest(rows: { label: string; ratio: number }[]) {
  return rows.reduce((least, row) => (row.ratio < least.ratio ? row : least));
}

function shapeRows(utility: string) {
  return combinations().flatMap(({ palette, mode, tokens }) =>
    SURFACES.map((surface) => {
      const under = solid(surface.token, tokens);
      return {
        label: `${palette} ${mode}: ${utility} on ${surface.name}`,
        ratio: contrast(over(paintOfClass(utility, tokens), under), under),
      };
    }),
  );
}

describe("a shape with no text shows on the page and on a panel", () => {
  it("reads twelve palette and mode combinations from the stylesheet", () => {
    const all = combinations();
    expect(all.map(({ palette, mode }) => `${palette} ${mode}`)).toEqual(
      PALETTES.flatMap(({ id }) => [`${id} light`, `${id} dark`]),
    );
    expect(all).toHaveLength(12);
    // A selector that stopped matching would leave a palette measured with the
    // default seeds. Each other palette must restate the seeds measured here.
    for (const { id } of PALETTES) {
      if (id === "cartographic") continue;
      for (const selector of [`:root:not(.dark)[data-palette="${id}"]`, `.dark[data-palette="${id}"]`]) {
        const block = seedsOf(selector);
        for (const seed of ["--bg", "--panel-solid", "--ink"]) {
          expect(block[seed], `${selector} ${seed}`).toMatch(/^#[0-9a-f]{6}$/i);
        }
      }
    }
  });

  /**
   * NEGATIVE CONTROL. The fill these shapes had before is measured the same
   * way and falls under the floor, so the measurement can fail.
   */
  it("measures the old bg-muted tints under the floor in dark", () => {
    for (const utility of ["bg-muted/50", "bg-muted", "bg-muted/20"]) {
      const dark = shapeRows(utility).filter((row) => row.label.includes(" dark: ") && row.label.endsWith("a panel"));
      expect(dark).toHaveLength(6);
      for (const row of dark) expect(row.ratio, row.label).toBeLessThan(1.1);
    }
  });

  it.each(SHAPES)("$name use one fill that clears the floor in every palette", ({ fills }) => {
    expect(fills.length).toBeGreaterThan(0);
    for (const utility of new Set(fills)) {
      const rows = shapeRows(utility);
      expect(rows).toHaveLength(24);
      const least = lowest(rows);
      expect(least.ratio, `${least.label} measures ${least.ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(SHAPE_FLOOR);
    }
  });

  it("draws every loading screen bar with the same fill", () => {
    const fills = source(SKELETON).match(BACKGROUND_UTILITY) ?? [];
    expect([...new Set(fills)]).toEqual(["bg-placeholder"]);
  });

  it.each(BAR_FILLS)("$name keeps its filled part 3:1 clear of the track", ({ track, fill }) => {
    const rows = combinations().flatMap(({ palette, mode, tokens }) =>
      SURFACES.map((surface) => {
        const empty = over(paintOfClass(track, tokens), solid(surface.token, tokens));
        return {
          label: `${palette} ${mode}: ${fill} on the ${track} track on ${surface.name}`,
          ratio: contrast(over(paintOfFill(fill, tokens), empty), empty),
        };
      }),
    );
    expect(rows).toHaveLength(24);
    const least = lowest(rows);
    expect(least.ratio, `${least.label} measures ${least.ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(BAR_FILL_FLOOR);
  });
});
