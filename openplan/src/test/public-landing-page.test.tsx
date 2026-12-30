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

/**
 * THE COPY CHANGED; THE POSTURE DID NOT.
 *
 * These assertions were written against the old engineering-voice headings
 * ("Open the map and scenario workspace", "Proof path for the Apache-2.0
 * claim"). They exist to hold the POSTURE — self-serve sign-up leads, sign-in
 * stays secondary, the licence claim is next to a link that proves it, and the
 * signed-in surfaces route to sign-up rather than pretending to be public
 * previews. Every one of those still holds; only the words a planner reads
 * changed. Matching on the exact old phrasing would have made the guard a
 * copy-freeze rather than a posture guard.
 */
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

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Your maps, public comments and reports in one place",
      }),
    ).toBeInTheDocument();

    // Posture flip: the primary CTA is a free self-serve sign-up, not a
    // founder access queue.
    const primary = screen.getByRole("link", { name: /Create your free workspace/i });
    expect(primary).toHaveAttribute("href", "/sign-up?source=landing");
    expect(primary).toHaveClass("public-primary-link");
    expect(screen.queryByRole("link", { name: /^Request access$/i })).not.toBeInTheDocument();
    const signIn = screen.getByRole("link", { name: "Sign in" });
    expect(signIn).toHaveClass("public-secondary-link");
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
    expect(screen.getByText(/Getting started/i)).toBeInTheDocument();
    expect(screen.queryByText(/Current motion/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/dashboard theater/i)).not.toBeInTheDocument();
  });

  it("distinguishes four observed counts from the five-site study and links to the complete comparison", () => {
    render(<PublicLandingPage />);
    const figure = screen.getByRole("figure", { name: "Grass Valley traffic counts" });
    const map = within(figure).getByRole("group", { name: "Caltrans count locations" });
    expect(map).toHaveAccessibleDescription(/2023 average daily traffic from Caltrans. Four of five sites are shown/);
    expect(within(map).getAllByRole("button")).toHaveLength(4);
    const live = map.querySelector('[aria-live="polite"]');
    expect(live).toHaveTextContent("35,500 vehicles per day");
    for (const [station, count] of [
      ["SR 20 at Jct Rte 49", "45,500"],
      ["SR 49 at South Grass Valley", "26,000"],
      ["SR 174 at Brunswick Rd", "10,300"],
      ["SR 20 at Brunswick Rd", "35,500"],
    ]) {
      const button = within(map).getByRole("button", { name: station });
      fireEvent.click(button);
      expect(within(map).getByRole("button", { pressed: true })).toBe(button);
      expect(live).toHaveTextContent(station);
      expect(live).toHaveTextContent(count + " vehicles per day");
    }
    expect(within(figure).getByRole("link", { name: "View the study" })).toHaveAttribute("href", "/examples");
  });

  it("does not expose gated app routes as public previews", () => {
    render(<PublicLandingPage />);

    expect(screen.queryByRole("link", { name: /^Analysis Studio preview$/i })).not.toBeInTheDocument();
    // The workspace surfaces now route to self-serve sign-up, not a request
    // queue, and carry the signed-in-workspace framing honestly.
    expect(screen.getByRole("link", { name: /Run your first corridor study/i })).toHaveAttribute(
      "href",
      "/sign-up?source=landing&intent=modeling",
    );
    expect(screen.getByRole("link", { name: /Collect public comments on a map/i })).toHaveAttribute(
      "href",
      "/sign-up?source=landing&intent=engagement",
    );
    expect(screen.queryByText(/operator surface/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/operator review/i)).not.toBeInTheDocument();
  });

  it("explains the coverage limit at the point where a planner starts a corridor study", () => {
    render(<PublicLandingPage />);
    const study = screen.getByRole("link", { name: /Run your first corridor study/i });
    expect(study).toHaveTextContent(/Check census, transit and safety data for a corridor/i);
    expect(study).toHaveTextContent(/gaps in coverage may rule out a screening score/i);
    expect(document.body).not.toHaveTextContent(/get a scored corridor|score (?:it|any corridor)|anywhere in the United States/i);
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
