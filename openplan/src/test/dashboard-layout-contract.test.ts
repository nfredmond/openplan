import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (relative: string) => readFileSync(path.join(process.cwd(), relative), "utf8");

function ruleBody(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  expect(match, `missing CSS rule for ${selector}`).not.toBeNull();
  return match?.[1] ?? "";
}

function balancedBlock(source: string, marker: string): string {
  const start = source.indexOf(marker);
  expect(start, `missing ${marker}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", start);
  expect(open).toBeGreaterThan(start);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(open + 1, index);
  }
  throw new Error(`unclosed CSS block for ${marker}`);
}

function balancedBlocks(source: string, marker: string): string[] {
  const blocks: string[] = [];
  let offset = 0;
  while (offset < source.length) {
    const relativeStart = source.slice(offset).indexOf(marker);
    if (relativeStart < 0) break;
    const start = offset + relativeStart;
    const block = balancedBlock(source.slice(start), marker);
    blocks.push(block);
    offset = start + marker.length + block.length;
  }
  return blocks;
}

describe("dashboard layout contracts", () => {
  const cartographic = read("src/app/cartographic.css");
  const globals = read("src/app/globals.css");
  const header = read("src/components/cartographic/cartographic-header.tsx");
  const switcher = read("src/components/workspaces/workspace-switcher.tsx");
  const dashboard = read("src/app/(app)/dashboard/page.tsx");

  it.each([".dashboard-needs-title", ".dashboard-rail-title", ".module-record-title"])(
    "lets a pasted URL wrap inside %s",
    (selector) => {
      const title = ruleBody(globals, selector);
      expect(title).toMatch(/min-width:\s*0;/);
      expect(title).toMatch(/overflow-wrap:\s*anywhere;/);
    }
  );

  it("keeps the header in workspace, search, appearance order, and gives the workspace name its room first", () => {
    // The name's track is not flexible and search's is, so the browser grows
    // the name to its full length before search takes the rest.
    expect(ruleBody(cartographic, ".op-cart-hdr")).toMatch(
      /grid-template-columns:\s*minmax\(0,\s*max-content\)\s+minmax\(44px,\s*1fr\)\s+auto/
    );
    // Two columns are the phone's one row. No width in between may divide the
    // header another way: that cut the name shorter at 1024 and 1199 than at 768.
    const columns = [...cartographic.matchAll(/\.op-cart-hdr \{([^}]*)\}/g)].flatMap(([, body]) => /grid-template-columns:\s*([^;]+)/.exec(body)?.[1] ?? []);
    expect(columns).toEqual(["minmax(0, max-content) minmax(44px, 1fr) auto", "minmax(0, 1fr) auto"]);
    // Neither the card nor the switcher may stop the name short of its track.
    expect(ruleBody(cartographic, ".op-cart-hdr > .op-cart-pill:first-child")).not.toMatch(/max-width/);
    expect(switcher).toContain('<span className="min-w-0 truncate">{currentWorkspaceName}</span>');

    const workspace = header.indexOf('<div className="op-cart-pill">');
    const search = header.indexOf('className="op-cart-pill op-cart-search"');
    const appearance = header.indexOf('className="op-cart-hdr__actions"');
    expect([workspace, search, appearance].every((index) => index >= 0)).toBe(true);
    expect(workspace).toBeLessThan(search);
    expect(search).toBeLessThan(appearance);
  });

  it("drops search's shortcut, then its words, by the room search has", () => {
    expect(ruleBody(cartographic, ".op-cart-search")).toMatch(/container:\s*header-search\s*\/\s*inline-size/);
    const [shortcut, words] = balancedBlocks(cartographic, "@container header-search");
    expect(ruleBody(shortcut, ".op-cart-kbd")).toMatch(/display:\s*none/);
    expect(ruleBody(words, ".op-cart-search__placeholder")).toMatch(/display:\s*none/);
    expect(header).toContain('aria-label="Find a project, plan or page"');
  });

  it("keeps the narrow-window account actions full-size and side by side", () => {
    // Password and Sign out were 26px tall and stacked with nothing between.
    const action = ruleBody(cartographic, ":is(.op-cart-mobile-account, .op-cart-navsheet__ft) .op-cart-account__signout");
    expect(Number(/min-height:\s*(\d+)px/.exec(action)?.[1])).toBeGreaterThanOrEqual(40);
    expect(cartographic).not.toMatch(/\.op-cart-mobile-account \.op-cart-account__(actions|signout)\s*\{/);
    // The room for them on a tablet comes from the Planner Agent button's label.
    const tablet = balancedBlock(cartographic, "@media (min-width: 721px) and (max-width: 1023px)");
    expect(ruleBody(tablet, ".op-cart-shell")).toMatch(/--op-cart-launch-seat:\s*76px/);
    expect(ruleBody(tablet, ".op-cart-shell .op-cart-copilot-launch > span")).toMatch(/display:\s*none/);
    expect(cartographic.match(/padding: 0 var\(--op-cart-launch-seat, 196px\) 0 24px/g)).toHaveLength(2);
  });

  it("puts Needs you and Coming up side by side on wide screens, top-aligned", () => {
    // October 10, 2026 (docs/reviews/2026-10-10-ui-overhaul/PLAN.md, section 3):
    // the two lists that answer "what do I owe" lead the page together.
    expect(dashboard).toContain('className="dashboard-lead"');
    expect(dashboard.indexOf("<NeedsYouList")).toBeLessThan(dashboard.indexOf("<ComingUpRail"));
    expect(dashboard.indexOf("<ComingUpRail")).toBeLessThan(dashboard.indexOf("<DashboardInsights"));
    const wide = balancedBlocks(globals, "@media (min-width: 1024px)").find((block) =>
      block.includes(".dashboard-lead")
    );
    expect(wide, "missing the wide dashboard-lead rule").toBeDefined();
    const lead = ruleBody(wide ?? "", ".dashboard-lead");
    expect(lead).toMatch(/grid-template-columns:/);
    expect(lead).toMatch(/align-items:\s*start/);
  });

});
