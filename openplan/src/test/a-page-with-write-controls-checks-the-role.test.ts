import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A read-only member opened eight pages and saw enabled "New project", "Add a
 * milestone" and "Save" controls. Every one of those writes was refused 403 by
 * its route, so the page was offering a button that could only fail.
 *
 * The rule this pins: a signed-in page that mounts a control whose name says it
 * creates or edits a record must make the role decision on the server, with the
 * same role matrix the route uses, and leave the control out for a member the
 * route would refuse.
 */
const APP_DIR = path.join(process.cwd(), "src", "app", "(app)");

const WRITE_CONTROL = /(Creator|Composer|Importer|Editor|Uploader|Applier|Builder)$/;
const ROLE_DECISION = /\b(canAccessWorkspaceAction|isReadOnlyWorkspaceRole)\(/;

/** Pages with the gap when this guard was written. Remove a page when it is fixed; never add one. */
const NOT_YET_GATED = new Set([
  "aerial/missions/[missionId]/edit/page.tsx",
  "maps/page.tsx",
  "models/page.tsx",
  "programs/[programId]/page.tsx",
  "scenarios/[scenarioSetId]/page.tsx",
  "scenarios/page.tsx",
]);

function signedInPages(): string[] {
  return (readdirSync(APP_DIR, { recursive: true }) as string[])
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => file === "page.tsx" || file.endsWith("/page.tsx"));
}

function writeControlsImported(source: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+"[^"]+"/g)) {
    for (const raw of match[1].split(",")) {
      const name = raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0];
      if (WRITE_CONTROL.test(name)) names.push(name);
    }
  }
  return names;
}

function offersWritesWithoutRoleDecision(source: string): boolean {
  return writeControlsImported(source).length > 0 && !ROLE_DECISION.test(source);
}

describe("a page that mounts write controls decides the role on the server", () => {
  it("flags a page that imports a creator and never asks the role matrix", () => {
    const ungated = `import { PlanCreator } from "@/components/plans/plan-creator";\nexport default function Page() { return <PlanCreator />; }`;
    const gated = `import { canAccessWorkspaceAction } from "@/lib/auth/role-matrix";\n${ungated}\nconst ok = canAccessWorkspaceAction("plans.write", role);`;

    expect(offersWritesWithoutRoleDecision(ungated)).toBe(true);
    expect(offersWritesWithoutRoleDecision(gated)).toBe(false);
    expect(offersWritesWithoutRoleDecision(`import { StatusBadge } from "@/components/ui/status-badge";`)).toBe(false);
  });

  it("finds no signed-in page with the gap outside the recorded list", () => {
    const pages = signedInPages();
    // A walk that matched nothing would pass this guard for the wrong reason.
    expect(pages.length).toBeGreaterThan(40);
    expect(pages).toContain("projects/page.tsx");

    const offenders = pages
      .filter((page) => !NOT_YET_GATED.has(page))
      .filter((page) => offersWritesWithoutRoleDecision(readFileSync(path.join(APP_DIR, page), "utf8")))
      .sort();

    expect(offenders).toEqual([]);
  });

  it("keeps the recorded list to pages that exist", () => {
    const pages = new Set(signedInPages());
    expect([...NOT_YET_GATED].filter((page) => !pages.has(page))).toEqual([]);
  });
});
