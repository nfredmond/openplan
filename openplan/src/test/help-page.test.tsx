import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import HelpPage from "@/app/(app)/help/page";
import { APP_NAV_ENTRIES } from "@/components/nav/nav-registry";
import { AI_KEY_FEATURES } from "@/lib/help/ai-key-features";
import { MODULE_DESCRIPTIONS } from "@/lib/help/module-descriptions";
import { NEW_WORKSPACE_GETTING_STARTED_STEPS } from "@/lib/onboarding/getting-started";
import { toPosixPath } from "./helpers/posix-path";

const HELP_KEY_LINK = "/workspace#workspace-integrations";

describe("HelpPage", () => {
  /**
   * The description map and the nav registry must cover each other exactly:
   * a module added to the nav without a Help paragraph fails here, and so does
   * a paragraph for a module that no longer exists.
   */
  it("has a description for every registered module, and no stale ones", () => {
    const registered = APP_NAV_ENTRIES.map((entry) => entry.href).sort();
    const described = Object.keys(MODULE_DESCRIPTIONS).sort();
    expect(described).toEqual(registered);

    render(<HelpPage />);
    for (const entry of APP_NAV_ENTRIES) {
      expect(
        screen.getByRole("link", { name: entry.label }),
        `no module link for ${entry.href}`
      ).toHaveAttribute("href", entry.href);
    }
    expect(
      screen.queryByText(/No description has been written for this module yet/)
    ).not.toBeInTheDocument();
  });

  it("renders every getting-started step as a link to the page it is done on", () => {
    render(<HelpPage />);

    const registered = new Set(APP_NAV_ENTRIES.map((entry) => entry.href));
    for (const step of NEW_WORKSPACE_GETTING_STARTED_STEPS) {
      expect(screen.getByRole("link", { name: step.text })).toHaveAttribute("href", step.href);
      // A step may only point at a page the rail also reaches.
      expect(registered.has(step.href.split("#")[0]), step.href).toBe(true);
    }
  });

  it("starts where the dashboard checklist starts, and in its order", () => {
    const hrefs = NEW_WORKSPACE_GETTING_STARTED_STEPS.map((step) => step.href);
    // Help used to open with "Confirm the workspace owner" and never mention a
    // project, which the dashboard calls step one.
    expect(hrefs[0]).toBe("/projects#create-project");
    const project = hrefs.indexOf("/projects#create-project");
    const geography = hrefs.indexOf("/workspace#workspace-geography");
    const corridor = hrefs.indexOf("/explore");
    expect(geography).toBeGreaterThan(project);
    expect(corridor).toBeGreaterThan(geography);
    // The optional steps come last, as on the dashboard.
    expect(hrefs.slice(-2)).toEqual(["/workspace#workspace-integrations", "/workspace#workspace-team"]);

    const text = NEW_WORKSPACE_GETTING_STARTED_STEPS.map((step) => step.text).join(" ");
    // No screen is called this.
    expect(text).not.toMatch(/source transparency panel/i);
    for (const step of NEW_WORKSPACE_GETTING_STARTED_STEPS) {
      expect(step.text.split(/\s+/).length, step.text).toBeLessThanOrEqual(12);
    }
  });

  it("says who can do the two steps only an owner or admin can do", () => {
    // Members and viewers read this list too. For them the key panel and the
    // team panel render nothing, so a bare "add a key" link leads nowhere.
    const managerOnly = NEW_WORKSPACE_GETTING_STARTED_STEPS.filter((step) =>
      ["/workspace#workspace-integrations", "/workspace#workspace-team"].includes(step.href),
    );
    expect(managerOnly).toHaveLength(2);
    for (const step of managerOnly) {
      expect(step.text).toMatch(/^Optional: an owner or admin can /);
    }
  });

  it("gives the same list the same heading in Corridor Analysis", () => {
    // Two of the steps are optional, so the heading may not call them requirements.
    const workbench = readFileSync(
      path.join(process.cwd(), "src/app/(app)/explore/_components/explore-workbench.tsx"),
      "utf8",
    );
    const heading = workbench.match(
      /analysis-studio-inline-meta-label">([^<]+)<\/p>\s*<ul className="analysis-studio-checklist">\s*\{bootstrapChecklist\.map/,
    );
    render(<HelpPage />);
    expect(screen.getByRole("heading", { name: "Getting started" })).toBeInTheDocument();
    expect(heading?.[1]).toBe("Getting started");
  });

  it("does not say the dashboard checklist tracks every step listed here", () => {
    const checklist = readFileSync(
      path.join(process.cwd(), "src/components/onboarding/first-run-checklist.tsx"),
      "utf8",
    );
    // The checklist has no report step, so "the same steps" would be untrue.
    const untracked = NEW_WORKSPACE_GETTING_STARTED_STEPS.filter(
      (step) => !checklist.includes(`"${step.href}"`),
    ).map((step) => step.href);
    expect(untracked).toEqual(["/reports"]);

    render(<HelpPage />);
    expect(screen.getByText("In order. The dashboard checklist tracks the main ones.")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/tracks (?:the same|all|every|each)/i);
  });

  it("links the operator guides on GitHub", () => {
    render(<HelpPage />);

    const hrefs = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).toContain("https://github.com/nfredmond/openplan/blob/main/README.md");
    expect(hrefs).toContain(
      "https://github.com/nfredmond/openplan/blob/main/openplan/docs/FIRST_DEPLOYMENT.md"
    );
    expect(hrefs).toContain(
      "https://github.com/nfredmond/openplan/blob/main/openplan/docs/SELF_HOSTING.md"
    );
  });

  /**
   * Help used to list three AI features and say everything else worked without
   * a key. Reading figures from an earlier RTP also refuses without one, and
   * Maps needs Claude on the planner's own computer. The key list is now the
   * shared AI_KEY_FEATURES, which the dashboard checklist names too.
   */
  it("lists every feature that needs an AI key, plus the two that need AI set up another way", () => {
    render(<HelpPage />);

    expect(screen.getByRole("heading", { name: "AI features and requirements" })).toBeInTheDocument();

    const keyList = within(screen.getByRole("list", { name: "Features that need an Anthropic key" }));
    const keyItems = keyList.getAllByRole("listitem").map((item) => item.textContent);
    expect(keyItems).toEqual(AI_KEY_FEATURES.map((feature) => feature.help));
    expect(keyList.getByText(/Reading figures from an earlier plan document into an RTP/)).toBeInTheDocument();
    expect(keyList.getByText(/The Planner Agent/)).toBeInTheDocument();
    // Staff can type a campaign translation without a key, so only the machine
    // part may be listed.
    expect(keyList.getByText(/^Machine translation of comments and campaign text/)).toBeInTheDocument();
    expect(AI_KEY_FEATURES.map((feature) => feature.short)).toContain("machine translation");

    const otherList = within(screen.getByRole("list", { name: "Features that need AI set up another way" }));
    expect(otherList.getByText(/^Maps\. Claude Fable 5\.1 makes map packages on your own computer\./)).toBeInTheDocument();
    expect(otherList.getByText(/Suggested comment themes/)).toBeInTheDocument();

    // Theme generation exists (the staff Analysis tab requests it), so Help no
    // longer says it is unavailable.
    expect(screen.queryByText(/not yet available/)).not.toBeInTheDocument();
    expect(screen.getByText(/Everything else works without AI, including staff review of comments\./)).toBeInTheDocument();

    // Who pays whom: the provider bills the workspace's own account, never OpenPlan.
    expect(screen.getByText(/usage is billed by the provider, not by OpenPlan/)).toBeInTheDocument();
    // And the path to fix it: the section of the workspace page that holds the
    // key form. The link used to name an anchor that page does not have.
    expect(screen.getByRole("link", { name: "Workspace setup & health page" })).toHaveAttribute("href", HELP_KEY_LINK);
    expect(HELP_KEY_LINK.split("#")[0]).toBe("/workspace");
    expect(readFileSync("src/app/(app)/workspace/page.tsx", "utf8")).toContain(`id="${HELP_KEY_LINK.split("#")[1]}"`);
  });

  // The translation entry once named a module no page reached any more.
  it("names, for each key feature, files that check for the key and that a route reaches", () => {
    const routes = readdirSync("src/app/api", { recursive: true, encoding: "utf8" })
      .map((file) => `src/app/api/${toPosixPath(file)}`)
      .filter((file) => file.endsWith("/route.ts"));
    const routeSources = routes.map((file) => readFileSync(path.join(process.cwd(), file), "utf8"));
    for (const feature of AI_KEY_FEATURES) {
      for (const file of feature.checkedIn.split(", ")) {
        const source = readFileSync(path.join(process.cwd(), file), "utf8");
        expect(source, `${feature.short}: ${file}`).toMatch(/hasAnthropicAccess\(\)|await prepareWorkspaceTranslationSelection\(/);
        const specifier = `from "${file.replace(/^src\//, "@/").replace(/\.ts$/, "")}"`;
        expect(
          routes.includes(file) || routeSources.some((route) => route.includes(specifier)),
          `no API route reaches ${file}`
        ).toBe(true);
      }
    }
  });

  it("tells planners plainly which fixes belong to whoever operates the deployment", () => {
    render(<HelpPage />);

    expect(
      screen.getByRole("heading", { name: /Server configuration issues/ })
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Send the notice to the person who manages your OpenPlan installation/i)
    ).toBeInTheDocument();
  });

  it("speaks planner, not engineer: no environment-variable names or table names", () => {
    const { container } = render(<HelpPage />);
    const text = container.textContent ?? "";

    // Env-var shapes and internal identifiers stay out of this page — the
    // operator docs it links to carry those.
    expect(text).not.toMatch(/OPENPLAN_[A-Z_]+/);
    expect(text).not.toMatch(/NEXT_PUBLIC_[A-Z_]+/);
    expect(text).not.toMatch(/assistant_action_executions|workspace_members/);
  });
});
