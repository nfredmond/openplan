/**
 * Rules in `globals.css` that jsdom cannot apply: chapter text on screen, and
 * the printed public pages.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");

/** Every declaration block whose selector list matches. */
const blocks = (selector: RegExp) =>
  [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selectors]) => selector.test(selectors)).map(([, , body]) => body);

describe("chapter text", () => {
  it("numbers and bullets its lists, which the reset clears", () => {
    expect(blocks(/\.chapter-markdown ol\s*$/).join()).toMatch(/list-style:\s*decimal/);
    expect(blocks(/\.chapter-markdown ul\s*$/).join()).toMatch(/list-style:\s*disc/);
  });

  it("never paints a surface with --muted, which is a text color", () => {
    expect(blocks(/\.chapter-markdown/).join()).not.toMatch(/background[^;]*var\(--muted\b(?!-)/);
    expect(blocks(/\.chapter-markdown th\s*$/).join()).toMatch(/[^-]color:\s*var\(--secondary-foreground\)/);
  });
});

describe("a printed public page", () => {
  it("does not bring back a table heading row the page hides", () => {
    expect(blocks(/\.published-reading thead/)).toEqual([]);
  });

  it("keeps boxes, project rows and the line above a heading together", () => {
    const whole = [...CSS.matchAll(/(\.published-reading :is\([^{}]*)\{\s*break-inside: avoid/g)].map(([, s]) => s).join();
    expect(whole).toContain(" li,");
    expect(whole).toContain(".rounded-lg.border");
    // A table breaks between its rows, or it would leave most of a page blank.
    expect(whole).toContain("tr,");
    expect(whole).not.toMatch(/\btable\b/);
    const kept = [...CSS.matchAll(/(\.published-reading :is\([^{}]*)\{\s*break-after: avoid/g)].map(([, s]) => s).join();
    expect(kept).toContain("p:first-child:has(+ :is(h1, h2, h3, h4))");
  });
});
