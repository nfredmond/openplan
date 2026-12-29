/**
 * The single source of truth for the authenticated (app) navigation surface.
 *
 * The authenticated navigation and auth proxy consume this registry. The
 * cartographic rail and command palette stay aligned with the protected routes,
 * so a module cannot appear in one and drift out of another, and a routable
 * surface cannot exist without a sign-in gate in front of it.
 *
 * Pure data and pure functions only: `src/proxy.ts` imports this module in the
 * middleware runtime, so it must never carry "use client", React, component
 * imports, or side effects. Icons are therefore NAMES here; the rail resolves
 * them to components against its own ICONS map.
 *
 * Group order is deliberate: daily operating context first (Workspace), then
 * the documents planners maintain (Plans & Programming), the money that
 * delivers them (Funding), the evidence that justifies them (Analysis &
 * Modeling), the public that reviews them (Community), and the reference
 * material under it all (Library).
 *
 * Operator-only surfaces do not exist in this registry — there are none left
 * in the product (the /admin console is deleted), and the nav is for everyone.
 */

export type AppNavRailGroup =
  | "workspace"
  | "plans"
  | "funding"
  | "analysis"
  | "community"
  | "library";

export type AppNavEntry = {
  /** Route prefix of the surface — also its auth-protection prefix. */
  href: string;
  /** Full name in the rail, navigation sheet and command palette. */
  label: string;
  /** Short name when the current destination also appears in the phone bar. */
  phoneLabel?: string;
  /** Which rail group the surface belongs to. */
  railGroup: AppNavRailGroup;
  /** Icon NAME, resolved against the ICONS map in cartographic-rail.tsx. */
  icon: string;
  /** Extra command-palette search terms beyond the label and group. */
  paletteKeywords?: string;
  /**
   * A surface deliberately kept off the compact rail. It stays in the command
   * palette and behind the auth proxy — hidden from one nav, never unlisted.
   */
  railHidden?: boolean;
};

const RAIL_GROUP_TITLES: Record<AppNavRailGroup, string> = {
  workspace: "Workspace",
  plans: "Plans & programming",
  funding: "Funding",
  analysis: "Analysis & modeling",
  community: "Community",
  library: "Library",
};

/**
 * Entries are in rail order, group by group. buildRailGroups() preserves this
 * order, so reordering here reorders the rail.
 */
export const APP_NAV_ENTRIES: AppNavEntry[] = [
  {
    href: "/dashboard",
    // "Dashboard" since October 10, 2026: Nathaniel's own word for this page.
    label: "Dashboard",
    railGroup: "workspace",
    icon: "overview",
    // "command center" kept so the old name for the dashboard's cross-domain
    // queue still lands here from the palette.
    paletteKeywords: "home dashboard overview command center operations cross-domain",
  },
  {
    href: "/workspace",
    label: "Workspace setup & health",
    phoneLabel: "Workspace",
    railGroup: "workspace",
    icon: "admin",
    paletteKeywords: "settings configuration geography team keys integrations deployment health stage gates",
  },
  {
    // Second in the group, directly under Overview: the workspace's own state
    // first, then the reader's. Everything below it is a module you go INTO;
    // this is the one surface that comes to you, so it sits above Projects
    // rather than inside them.
    href: "/my-work",
    label: "My work",
    railGroup: "workspace",
    icon: "work",
    paletteKeywords: "my work assigned to me deadlines due overdue unassigned tasks queue",
  },
  {
    href: "/projects",
    label: "Projects",
    railGroup: "workspace",
    icon: "projects",
    paletteKeywords: "delivery control room milestones",
  },
  {
    href: "/reports",
    label: "Reports",
    railGroup: "workspace",
    icon: "reports",
    // "packets" is a never-rendered search term only — an old habit for what
    // reports were once called, kept so the palette still answers it.
    paletteKeywords: "packets exports provenance",
  },
  {
    // Beside Reports: both are deliverables a planner hands to someone else.
    href: "/maps",
    label: "Maps",
    railGroup: "workspace",
    icon: "maps",
    paletteKeywords: "map package figures map book gis qgis arcgis kmz exhibits fable",
  },
  {
    href: "/assistant-activity",
    label: "Planner Agent activity",
    phoneLabel: "Activity",
    railGroup: "workspace",
    icon: "activity",
    paletteKeywords: "agent activity audit ledger govern",
  },
  {
    href: "/rtp",
    label: "Regional plan (RTP)",
    phoneLabel: "RTP",
    railGroup: "plans",
    icon: "rtp",
    // "mtp" and "lrtp" are what the same plan is called outside California.
    // Keywords match from the start of a word, so each short name is its own
    // word here: "rtp" alone would not answer "lrtp".
    paletteKeywords: "regional transportation plan rtp cycles mtp lrtp metropolitan long range",
  },
  {
    href: "/land-use-plans",
    label: "Land use plans",
    phoneLabel: "Land use",
    railGroup: "plans",
    icon: "plans",
    paletteKeywords: "general plan comprehensive plan specific plan land use elements policies adoption amendments",
  },
  { href: "/plans", label: "Plans", railGroup: "plans", icon: "plans" },
  {
    href: "/programs",
    label: "Programming cycles",
    phoneLabel: "Programs",
    railGroup: "plans",
    icon: "programs",
    // "local measure" and its neighbours are here because a voter-approved
    // sales-tax fund lives at /programs/<id>/measure, a CHILD of a program
    // record, since the measure IS a program (`program_type = 'local_measure'`).
    // No registry entry can point at it: entries are static prefixes and that
    // path has an id in the middle. APP_NAV_SHORTCUTS below gives the palette
    // its own named rows for the measure funds and the work programs.
    // Each short name of an improvement program is its own word because
    // keywords match from the start of a word: "rtip" does not answer "tip".
    paletteKeywords:
      "tip rtip stip ftip fstip mtip transportation improvement program funding windows programs local measure " +
      "sales tax self-help ordinance oversight committee allocation claims",
  },
  {
    href: "/grants",
    label: "Grants",
    railGroup: "funding",
    icon: "grants",
    paletteKeywords: "funding opportunities narrative bca nofo",
  },
  {
    // "Billing" is not a concept in OpenPlan — it is free, with no plan and no
    // checkout. What is real here is the Caltrans LAPM grant-reimbursement
    // invoice register: an agency invoicing ITS FUNDER — which is why the
    // label says "Invoices & reimbursements", never anything that could be
    // read as OpenPlan charging the user. The "billing" keyword is kept so a
    // saved habit still finds the right page, and "govern" so the palette
    // group the entry used to sit under still matches a search.
    href: "/invoicing",
    label: "Invoices & reimbursements",
    phoneLabel: "Invoices",
    railGroup: "funding",
    icon: "invoicing",
    paletteKeywords: "billing invoicing LAPM reimbursement govern",
  },
  {
    href: "/models",
    label: "Travel modeling",
    phoneLabel: "Modeling",
    railGroup: "analysis",
    icon: "models",
    paletteKeywords: "travel demand model run baseline build aequilibrae activitysim any place",
  },
  {
    href: "/scenarios",
    label: "Scenarios",
    railGroup: "analysis",
    icon: "scenarios",
    paletteKeywords: "baseline comparison",
  },
  {
    href: "/county-runs",
    label: "Model validation",
    phoneLabel: "Validation",
    railGroup: "analysis",
    icon: "county",
    paletteKeywords:
      "county validation county runs counts calibration onboarding screening",
  },
  {
    href: "/explore",
    label: "Corridor analysis",
    phoneLabel: "Corridor",
    railGroup: "analysis",
    icon: "analysis",
    // "analysis studio" was this module's old name; kept searchable.
    paletteKeywords: "corridor analysis studio explore",
  },
  {
    href: "/safety",
    label: "Safety",
    railGroup: "analysis",
    icon: "safety",
    paletteKeywords: "crash collision injury screening",
  },
  {
    // Deliberately a one-item group: it headlines the flagship public-input
    // module and leaves room for future public-facing entries.
    href: "/engagement",
    label: "Engagement",
    railGroup: "community",
    icon: "engagement",
    paletteKeywords: "community public map comments",
  },
  {
    href: "/data-hub",
    label: "Data hub",
    railGroup: "library",
    icon: "data",
    paletteKeywords: "datasets geometry",
  },
  {
    // The Document Library grew out of the Knowledge Base (2026-08-11): the
    // page now indexes every file OpenPlan holds for the workspace, so the
    // label says what a planner is looking for ("where are my files?") while
    // the href stays /knowledge-base — the path rename is deliberately
    // deferred, and "knowledge base" stays searchable as the retired name.
    href: "/knowledge-base",
    label: "Documents",
    railGroup: "library",
    icon: "knowledge",
    paletteKeywords:
      "documents files knowledge base plans studies grounding citations reports exports imagery artifacts library",
  },
  {
    href: "/aerial",
    label: "Aerial imagery",
    phoneLabel: "Aerial",
    railGroup: "library",
    icon: "aerial",
    paletteKeywords: "aerial ops drone mission imagery",
  },
  {
    // Last in Library on purpose: reference material about the reference
    // material. What OpenPlan is, what each module does, the setup guides, and
    // which fixes belong to whoever operates the deployment.
    href: "/help",
    label: "Help",
    railGroup: "library",
    icon: "help",
    paletteKeywords: "help documentation guides getting started modules support docs",
  },
];

/**
 * Command-palette rows for places INSIDE a registered module. They are not
 * surfaces: no rail item, no auth prefix of their own (each href sits under a
 * registered, protected prefix, which the nav-registry test checks). They exist
 * because a finished capability whose only door is a child route reads, to a
 * planner, as a capability that does not exist.
 */
export type AppNavShortcut = {
  href: string;
  label: string;
  railGroup: AppNavRailGroup;
  paletteKeywords?: string;
};

export const APP_NAV_SHORTCUTS: AppNavShortcut[] = [
  {
    // The section on Programming cycles that lists every work program.
    // UPWP is the federal name (23 CFR 450.308); several states, California
    // among them, call the same document an OWP.
    href: "/programs#work-programs",
    label: "Work programs (OWP/UPWP)",
    railGroup: "plans",
    paletteKeywords: "overall work program unified planning work program annual planning budget",
  },
  {
    href: "/programs?programType=local_measure",
    label: "Local measure funds",
    railGroup: "plans",
    paletteKeywords: "local measure sales tax self-help ordinance oversight committee allocation claims",
  },
];

export type AppNavRailGroupDefinition = {
  title: string;
  items: Array<Pick<AppNavEntry, "href" | "label" | "phoneLabel" | "icon">>;
};

/** The rail's groups, in registry order, without rail-hidden surfaces. */
export function buildRailGroups(): AppNavRailGroupDefinition[] {
  return (Object.keys(RAIL_GROUP_TITLES) as AppNavRailGroup[]).map((group) => ({
    title: RAIL_GROUP_TITLES[group],
    items: APP_NAV_ENTRIES.filter(
      (entry) => entry.railGroup === group && !entry.railHidden,
    ).map(({ href, label, phoneLabel, icon }) => ({ href, label, phoneLabel, icon })),
  }));
}

export type AppNavPaletteCommand = {
  label: string;
  href: string;
  group: string;
  keywords?: string;
};

/** Every registered surface, then every shortcut, as a command grouped like the rail. */
export function buildPaletteCommands(): AppNavPaletteCommand[] {
  return [...APP_NAV_ENTRIES, ...APP_NAV_SHORTCUTS].map((entry) => ({
    label: entry.label,
    href: entry.href,
    group: RAIL_GROUP_TITLES[entry.railGroup],
    ...(entry.paletteKeywords ? { keywords: entry.paletteKeywords } : {}),
  }));
}

/**
 * Route prefixes the auth proxy puts behind sign-in: every registered surface,
 * plus two carried-forward prefixes — "/billing" (survives only as a redirect stub into
 * /invoicing, so the stub redirects through sign-in like its target), and
 * "/command-center" (survives only as a redirect stub into /dashboard, kept
 * protected for the same reason).
 */
export function protectedRoutePrefixes(): string[] {
  return [
    ...APP_NAV_ENTRIES.map((entry) => entry.href),
    "/billing",
    "/command-center",
  ];
}

/**
 * The canonical label for a registered href. Falls back to the href itself so
 * an unregistered surface renders as its path instead of crashing a nav.
 */
export function navLabel(href: string): string {
  return APP_NAV_ENTRIES.find((entry) => entry.href === href)?.label ?? href;
}
