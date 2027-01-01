import { existsSync } from "node:fs";
import path from "node:path";

import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentPropsWithoutRef } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: ComponentPropsWithoutRef<"a"> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/top-nav", () => ({ TopNav: () => <header /> }));

import PublicLayout from "@/app/(public)/layout";
import ContactPage from "@/app/(public)/contact/page";
import LegalPage from "@/app/(public)/legal/page";
import PrivacyPage from "@/app/(public)/privacy/page";
import TermsPage from "@/app/(public)/terms/page";
import PublicLandingPage from "@/app/(public)/page";
import AuthLayout from "@/app/(auth)/layout";

import { APP_NAV_ENTRIES, APP_NAV_SHORTCUTS } from "@/components/nav/nav-registry";

describe("PublicLandingPage", () => {
  it.each([
    ["homepage", <PublicLandingPage key="homepage" />],
    ["account access", <AuthLayout key="account-access"><p>Account access</p></AuthLayout>],
  ])("%s does not claim established adoption without evidence", (_surface, content) => {
    // The September 2026 product direction records zero users.
    const { container } = render(content);
    const text = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    while (text.nextNode()) parts.push(text.currentNode.textContent ?? "");
    expect(parts.join(" ")).not.toMatch(/\b(?:used|trusted|adopted) by\b|\b(?:planners|teams) use it\b/i);
  });

  it("leads with self-serve sign-up, keeps sign-in secondary, and shows source/license proof near the Apache claim", () => {
    render(<PublicLandingPage />);

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/Plan a project\./i);
    const primary = screen.getByRole("link", { name: /Create your free workspace/i });
    expect(primary).toHaveAttribute("href", "/sign-up?source=landing");
    expect(primary).toHaveClass("public-primary-link");
    expect(screen.queryByRole("link", { name: /^Request access$/i })).not.toBeInTheDocument();
    const signIn = screen.getByRole("link", { name: "Sign in" });
    expect(signIn).toHaveAttribute("href", "/sign-in");
    expect(screen.getByText("Free, open-source planning software")).toBeInTheDocument();
    expect(screen.getByText(/There is no paid tier, per-seat charge or payment step/)).toBeInTheDocument();

    const proofPath = screen.getByRole("navigation", { name: "Source code and license" });
    expect(proofPath.closest("section")).toHaveTextContent("Access and licensing");
    expect(within(proofPath).getByRole("link", { name: /Source repository/i })).toHaveAttribute(
      "href",
      "https://github.com/nfredmond/openplan",
    );
    expect(within(proofPath).getByRole("link", { name: /Apache-2.0 license text/i })).toHaveAttribute(
      "href",
      "https://github.com/nfredmond/openplan/blob/main/LICENSE",
    );
  });

  it("keeps the public tour about planning work and away from the retired study and private routes", () => {
    const { container } = render(<PublicLayout><PublicLandingPage /></PublicLayout>);
    expect(container).not.toHaveTextContent(/Grass Valley|Nevada County|evidence catalog|Caltrans count/i);
    expect(container.querySelector('img[src*="grass-valley"]')).toBeNull();
    for (const link of screen.getAllByRole("link")) {
      const url = new URL(link.getAttribute("href")!, "https://example.org");
      if (url.origin !== "https://example.org") continue;
      expect(url.pathname).not.toBe("/examples");
      expect(APP_NAV_ENTRIES.some(({ href }) => url.pathname === href || url.pathname.startsWith(href + "/"))).toBe(false);
      if (url.hash) expect(document.getElementById(url.hash.slice(1)), url.hash).not.toBeNull();
    }
    for (const id of ["project", "modules", "planner-agent"]) {
      expect(document.querySelector(`section#${id}`)).toHaveAccessibleName();
    }
    expect(screen.getByRole("link", { name: /Start with public engagement/i })).toHaveAttribute(
      "href", "/sign-up?source=landing&intent=engagement",
    );
  });

  it("shows each workspace destination and shortcut once, with a task and screening limits", () => {
    render(<PublicLandingPage />);
    const guide = document.getElementById("modules")!;
    const rows = [...guide.querySelectorAll("dt")];
    const labels = [...APP_NAV_ENTRIES, ...APP_NAV_SHORTCUTS].map(({ label }) => label);
    expect(rows.map((row) => row.textContent).sort()).toEqual(labels.sort());
    for (const row of rows) {
      expect(row.nextElementSibling?.tagName, row.textContent ?? "").toBe("DD");
      expect(row.nextElementSibling).toHaveTextContent(/\w+ \w+/);
    }
    expect(guide).toHaveTextContent(/coverage|missing data/i);
    expect(guide).toHaveTextContent(/screening/i);
    expect(guide).not.toHaveTextContent(/validated forecasts?|score any corridor/i);
  });

  it("lets a visitor follow one example from a public comment to the response", () => {
    render(<PublicLandingPage />);
    const project = document.getElementById("project")!;
    const stages = within(project).getAllByRole("radio");
    expect(stages).toHaveLength(4);
    expect(stages[0]).toBeChecked();
    for (const stage of stages) {
      fireEvent.click(stage);
      expect(stage).toBeChecked();
      expect(stages.filter((input) => (input as HTMLInputElement).checked)).toEqual([stage]);
      expect(stage).toHaveAccessibleName();
      const record = document.getElementById(stage.getAttribute("aria-controls")!);
      expect(record).toHaveAccessibleName();
      expect(project).toContainElement(record);
    }
    expect(project).toHaveTextContent(/Engagement/);
    expect(project).toHaveTextContent(/Safety/);
    expect(project).toHaveTextContent(/Grants/);
    expect(project).toHaveTextContent(/Reports/);
  });

  it("explains optional AI, provider cost and the planner's approval role", () => {
    render(<PublicLandingPage />);
    const agent = document.getElementById("planner-agent");
    expect(agent).toHaveTextContent(/optional/i);
    expect(agent).toHaveTextContent(/provider/i);
    expect(agent).toHaveTextContent(/approve/i);
    expect(agent).toHaveTextContent(/source/i);
  });

  it("promises only the exports that exist, and shows the public no build notes", () => {
    render(<PrivacyPage />);
    // There is no whole-workspace export, and not every module has one of its
    // own (Plans, Scenarios and Data hub do not), so the page may not say "each".
    expect(document.body).toHaveTextContent(
      /Some modules export their records, including projects, engagement campaigns and work programs\./,
    );
    expect(document.body).not.toHaveTextContent(/(?:each|every|all) modules? exports?/i);
    // Each module the sentence names has an export route behind it.
    for (const route of [
      "projects/export/workbook",
      "engagement/campaigns/[campaignId]/export",
      "programs/[programId]/work-program/export",
    ]) {
      expect(existsSync(path.join(process.cwd(), "src/app/api", route, "route.ts")), route).toBe(true);
    }
    expect(document.body).toHaveTextContent(/There is no single export of a whole workspace\./);
    expect(document.body).not.toHaveTextContent(/export their workspace data at any time/i);
    // The limit on screening results stays; the internal names for modules go.
    expect(document.body).toHaveTextContent(/screening-grade or prototype only are never presented as planning-grade/);
    expect(document.body).not.toHaveTextContent(/internal prototype|modeling runtime/i);
  });

  it.each([PrivacyPage, TermsPage, LegalPage])("names the local operator in %s and the footer", (Page) => {
    vi.stubEnv("OPENPLAN_OPERATOR_NAME", "  Example Transit  ");
    vi.stubEnv("OPENPLAN_OPERATOR_CONTACT", "service@example.org");
    try {
      render(<PublicLayout><Page /></PublicLayout>);
      for (const region of [screen.getByRole("main"), screen.getByRole("contentinfo")]) {
        expect(region).toHaveTextContent("Example Transit");
        expect(region).toHaveTextContent("service@example.org");
        expect(region).not.toHaveTextContent("Nat Ford Planning");
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("keeps the original operator text with blank settings", () => {
    vi.stubEnv("OPENPLAN_OPERATOR_NAME", " ");
    vi.stubEnv("OPENPLAN_OPERATOR_CONTACT", "");
    try {
      render(<PublicLayout><LegalPage /></PublicLayout>);
      expect(screen.getByRole("main")).toHaveTextContent("Nat Ford Planning builds and operates OpenPlan.");
      expect(screen.getByRole("contentinfo")).toHaveTextContent("Free, open-source planning software from Nat Ford Planning");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([
    ["home", PublicLandingPage],
    ["contact", ContactPage],
    ["legal", LegalPage],
    ["privacy", PrivacyPage],
    ["terms", TermsPage],
  ] as const)("keeps the %s page in one main landmark with a working skip target", (_route, Page) => {
    render(<PublicLayout><Page /></PublicLayout>);
    const main = screen.getByRole("main");
    expect(main).toHaveAttribute("id", "main-content");
    expect(main).toHaveAttribute("tabindex", "-1");
    expect(within(main).getByRole("heading", { level: 1 })).toBeInTheDocument();
    expect(main.querySelector("main, [role=main]")).toBeNull();
    main.focus();
    expect(main).toHaveFocus();
  });
});
