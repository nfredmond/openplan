import Link from "next/link";
import { ExternalLink, LifeBuoy } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";

import { APP_NAV_ENTRIES, buildRailGroups } from "@/components/nav/nav-registry";
import { AI_KEY_FEATURES } from "@/lib/help/ai-key-features";
import { MODULE_DESCRIPTIONS } from "@/lib/help/module-descriptions";
import {
  SCREENING_GRADE_NOT_SAFE_TO_CONCLUDE,
  SCREENING_GRADE_SAFE_TO_CONCLUDE,
  SCREENING_GRADE_SUMMARY,
  SCREENING_GRADE_TITLE,
  SCREENING_GRADE_YOUR_RUN_NOTE,
} from "@/lib/help/screening-grade";
import { describePublishedComparison } from "@/lib/examples/published-ceiling";
import { NEW_WORKSPACE_GETTING_STARTED_STEPS } from "@/lib/onboarding/getting-started";
import { moduleMetadata } from "@/lib/ui/page-title";

export const metadata = moduleMetadata(
  "Help",
  "OpenPlan workspace setup, screening guidance, module directory and troubleshooting."
);

/**
 * The same repository the public contact page points at. The docs linked below
 * are written for whoever installs or operates OpenPlan; linking them from
 * inside the app means a planner can hand the right guide to that person
 * without leaving the product.
 */
const REPO_URL = "https://github.com/nfredmond/openplan";

const OPERATOR_DOCS = [
  {
    href: `${REPO_URL}/blob/main/README.md`,
    label: "Single-computer installation",
    description:
      "Installation instructions for Node and Docker on Windows, macOS and Linux.",
  },
  {
    href: `${REPO_URL}/blob/main/openplan/docs/FIRST_DEPLOYMENT.md`,
    label: "First deployment for a team",
    description:
      "A checklist for putting OpenPlan somewhere a whole team can reach it.",
  },
  {
    href: `${REPO_URL}/blob/main/openplan/docs/SELF_HOSTING.md`,
    label: "Self-hosting reference",
    description:
      "Service settings, requirements and troubleshooting.",
  },
] as const;

export default function HelpPage() {
  const groups = buildRailGroups();
  const specialistPages = APP_NAV_ENTRIES.filter((entry) => entry.railHidden);

  return (
    /*
      A READING PAGE. Plain headed sections in one column 38rem wide, with body
      text at 16px, so a line holds about 75 characters. It was a stack of full-width section
      cards; the card-nesting audit measured a 207-character line here.
    */
    <section className="module-page mx-auto w-full max-w-[38rem]">
      <PageHeader
        title="Help"
        description="OpenPlan is free, open-source software for transportation analysis, public engagement, project management and grants. There is no paid tier or payment step."
      />

      {/* Getting started: the same list the workspace bootstrap API returns,
          rendered where a person can actually read it. */}
      <article className="border-t border-border/60 pt-6">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Getting started</h2>
            <p className="module-section-description">
              In order. The dashboard checklist tracks the same steps.
            </p>
          </div>
        </div>
        <ol className="mt-4 list-decimal space-y-2 pl-6 text-base text-foreground/90">
          {NEW_WORKSPACE_GETTING_STARTED_STEPS.map((step) => (
            <li key={step.href}>
              <Link href={step.href} className="underline underline-offset-4 hover:text-foreground">
                {step.text}
              </Link>
            </li>
          ))}
        </ol>
      </article>

      {/* Every screening badge links to this explanation. Legal cites the same dated example. */}
      <article id="screening-grade" className="border-t border-border/60 pt-6 scroll-mt-24">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">{SCREENING_GRADE_TITLE}</h2>
            <p className="module-section-description">{SCREENING_GRADE_SUMMARY}</p>
          </div>
        </div>

        <div className="mt-4 grid gap-6">
          <div>
            <h3 className="text-base font-semibold text-foreground">
              Supported uses
            </h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-6 text-base leading-6 text-foreground/90">
              {SCREENING_GRADE_SAFE_TO_CONCLUDE.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-base font-semibold text-foreground">
              Limits on interpretation
            </h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-6 text-base leading-6 text-foreground/90">
              {SCREENING_GRADE_NOT_SAFE_TO_CONCLUDE.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-5 border-l-2 border-border pl-4">
          <h3 className="text-base font-semibold text-foreground">
            Published traffic comparison
          </h3>
          <p className="mt-2 text-base leading-6 text-foreground/90">
            {describePublishedComparison()}
          </p>
          <p className="mt-2 text-base leading-6 text-muted-foreground">
            {SCREENING_GRADE_YOUR_RUN_NOTE}
          </p>
        </div>

        <p className="mt-4 text-base leading-6 text-muted-foreground">
          For guidance on publishing results, see the{" "}
          <a
            href="/legal"
            className="font-semibold underline underline-offset-4 hover:text-foreground"
          >
            legal notice
          </a>
          .
        </p>
      </article>

      {/* AI features and requirements. The key list is AI_KEY_FEATURES, the same list
          the dashboard checklist's AI step names, so the two cannot disagree. */}
      <article className="border-t border-border/60 pt-6">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">AI features and requirements</h2>
            <p className="module-section-description">
              OpenPlan itself is free. AI features run on your own account with an AI provider, and
              usage is billed by the provider, not by OpenPlan.
            </p>
          </div>
        </div>
        <h3 className="mt-4 text-base font-semibold">Features that require an Anthropic key</h3>
        <ul aria-label="Features that need an Anthropic key" className="mt-2 list-disc space-y-1.5 pl-6 text-base text-foreground/90">
          {AI_KEY_FEATURES.map((feature) => (
            <li key={feature.short}>{feature.help}</li>
          ))}
        </ul>
        <p className="mt-3 text-base leading-6 text-muted-foreground">
          A workspace owner or admin adds the key on the{" "}
          <Link
            href="/workspace#workspace-integrations"
            className="font-semibold underline underline-offset-4 hover:text-foreground"
          >
            Workspace setup &amp; health page
          </Link>
          .
        </p>
        <h3 className="mt-4 text-base font-semibold">Other AI connections</h3>
        <ul aria-label="Features that need AI set up another way" className="mt-2 list-disc space-y-1.5 pl-6 text-base text-foreground/90">
          <li>Maps. Claude Fable 5.1 makes map packages on your own computer. Uploading a package you already have needs no AI.</li>
          <li>Suggested comment themes. These need an AI connection, and whoever installed OpenPlan must turn them on.</li>
        </ul>
        <p className="mt-3 text-base leading-6 text-muted-foreground">
          Everything else works without AI, including staff review of comments.
        </p>
      </article>

      {/* The modules, using the nav's own labels and groups so this page can
          never disagree with the rail about what a module is called. */}
      <article className="border-t border-border/60 pt-6">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Module directory</h2>
            <p className="module-section-description">
              Modules follow the same order as the main navigation.
            </p>
          </div>
        </div>
        <div className="mt-4 space-y-6">
          {groups.map((group) => (
            <div key={group.title}>
              <h3 className="text-base font-semibold text-foreground">
                {group.title}
              </h3>
              <ul className="mt-2 divide-y divide-border/60">
                {group.items.map((item) => (
                  <li key={item.href} className="py-3">
                    <Link
                      href={item.href}
                      className="text-base font-semibold text-foreground hover:underline"
                    >
                      {item.label}
                    </Link>
                    <p className="mt-1 text-base leading-6 text-muted-foreground">
                      {MODULE_DESCRIPTIONS[item.href] ??
                        "No description has been written for this module yet."}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {specialistPages.length > 0 ? (
            <div>
              <h3 className="text-base font-semibold text-foreground">
                Specialist modeling pages
              </h3>
              <p className="mt-1 text-base leading-6 text-muted-foreground">
                These pages are part of Travel modeling and remain available from the command palette without adding a second rail.
              </p>
              <ul className="mt-2 divide-y divide-border/60">
                {specialistPages.map((item) => (
                  <li key={item.href} className="py-3">
                    <Link href={item.href} className="text-base font-semibold text-foreground hover:underline">
                      {item.label}
                    </Link>
                    <p className="mt-1 text-base leading-6 text-muted-foreground">{MODULE_DESCRIPTIONS[item.href]}</p>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </article>

      {/* Who fixes what. Worded so a planner knows which problems are theirs
          to solve and which belong to whoever runs the deployment. */}
      <article className="border-t border-border/60 pt-6">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">
              Server configuration issues
            </h2>
          </div>
        </div>
        <div className="mt-3 space-y-3 text-base leading-6 text-muted-foreground">
          <p>
            Maps, Census data and modeling services depend on server settings. A notice that a
            feature is disabled or limited by configuration describes the installation. It says
            nothing about the data available for your area.
          </p>
          <p>
            Send the notice to the person who manages your OpenPlan installation. They can check
            the service settings and any provider charges. For workspace AI keys, contact a
            workspace owner or administrator.
          </p>
        </div>
      </article>

      {/* The operator guides, linked from inside the app so a planner can hand
          the right document to the right person. */}
      <article className="border-t border-border/60 pt-6">
        <div className="module-section-header">
          <div className="module-section-heading">
            <h2 className="module-section-title">Setup and operating guides</h2>
            <p className="module-section-description">
              Written for whoever installs or runs OpenPlan. They open on GitHub, where the
              OpenPlan source code lives.
            </p>
          </div>
        </div>
        <ul className="mt-4 divide-y divide-border/60">
          {OPERATOR_DOCS.map((doc) => (
            <li key={doc.href} className="py-3">
              <a
                href={doc.href}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-base font-semibold text-foreground hover:underline"
              >
                {doc.label}
                <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              </a>
              <p className="mt-1 text-base leading-6 text-muted-foreground">{doc.description}</p>
            </li>
          ))}
        </ul>
        <p className="mt-4 flex items-start gap-2 border-t border-border/60 pt-4 text-base leading-7 text-muted-foreground">
          <LifeBuoy className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            Found something wrong, or something this page does not answer? OpenPlan is open
            source. Questions and problem reports go to{" "}
            <a
              href={`${REPO_URL}/issues`}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-4 hover:text-foreground"
            >
              the project&apos;s issue tracker
            </a>
            , and anyone can file one.
          </span>
        </p>
      </article>
    </section>
  );
}
